import "dotenv/config";
import { execFileSync } from "node:child_process";
import { readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/generated/prisma/client";

/**
 * What to run before a deploy takes a real order. `npm run preflight`.
 *
 * Every check here is something that cannot be caught by a type, a lint rule
 * or a test, because it is a fact about the environment rather than the code:
 * an unset variable, a migration that exists on this disk but not in the
 * repository, a database with no owner account, a mail sink still pointed at
 * the log. Each one has been an actual way to ship a broken shop.
 *
 * Three verdicts. FAIL is "this deploy will not work, or will leak"; WARN is
 * "this works, and is probably not what you meant"; ok is ok. The exit code
 * is 1 if anything failed, so this can gate a release script.
 *
 * It never prints a secret -- a length, or the fact that something is set, is
 * as close as it gets.
 */

type Verdict = "ok" | "warn" | "fail";

const results: { verdict: Verdict; label: string; detail: string }[] = [];

function record(verdict: Verdict, label: string, detail: string): void {
  results.push({ verdict, label, detail });
}

const ok = (label: string, detail: string) => record("ok", label, detail);
const warn = (label: string, detail: string) => record("warn", label, detail);
const fail = (label: string, detail: string) => record("fail", label, detail);

const env = (name: string): string => process.env[name]?.trim() ?? "";

// ------------------------------------------------------------- environment

function checkRuntime(): void {
  const mode = process.env.NODE_ENV ?? "(unset)";
  if (mode === "production") {
    ok("NODE_ENV", "production -- session cookies will be Secure, so serve over HTTPS");
  } else {
    warn(
      "NODE_ENV",
      `${mode}. Run this with NODE_ENV=production to check what the deploy will see; ` +
        "session cookies are only marked Secure in production.",
    );
  }
}

function checkSessionSecret(): void {
  const secret = env("SESSION_SECRET");
  if (!secret) {
    fail(
      "SESSION_SECRET",
      "not set. It signs the admin session and order-receipt cookies and derives the key " +
        'that encrypts the stored SMTP password. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'base64url\'))"',
    );
    return;
  }
  if (secret.length < 32) {
    fail("SESSION_SECRET", `only ${secret.length} characters. Use at least 32 -- 64 is better.`);
    return;
  }
  ok("SESSION_SECRET", `set, ${secret.length} characters`);
}

function checkSiteUrl(): void {
  const raw = env("SITE_URL");
  if (!raw) {
    fail(
      "SITE_URL",
      "not set. Canonical URLs, the sitemap, Open Graph tags and the order-lookup link in " +
        "every confirmation email are built from it; in production the app now refuses to start without it.",
    );
    return;
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail("SITE_URL", `"${raw}" is not a valid absolute URL. Expected something like https://shop.example.com`);
    return;
  }

  const host = url.hostname.toLowerCase().replace(/^\[/, "").replace(/\]$/, "");
  const loopback =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host === "::" ||
    /^127\./.test(host);

  if (loopback) {
    fail(
      "SITE_URL",
      `${raw} -- only this machine can open that. Every order confirmation email would carry a link no customer can follow.`,
    );
    return;
  }
  if (url.protocol !== "https:") {
    fail(
      "SITE_URL",
      `${raw} is not https. Session cookies are Secure in production, so an http origin cannot hold a login at all.`,
    );
    return;
  }
  if (raw.endsWith("/")) {
    warn("SITE_URL", `${raw} has a trailing slash. It is stripped when read, but drop it to keep logs readable.`);
    return;
  }
  ok("SITE_URL", raw);
}

function checkDatabaseEnv(): void {
  for (const name of ["DATABASE_HOST", "DATABASE_USER", "DATABASE_NAME"]) {
    if (!env(name)) fail(name, "not set");
  }
  const password = env("DATABASE_PASSWORD");
  if (!password) {
    fail("DATABASE_PASSWORD", "not set. A database reachable without a password is reachable by anything on its host.");
  } else if (password.length < 12) {
    warn(
      "DATABASE_PASSWORD",
      `${password.length} characters. Short enough to be worth replacing before this is exposed to a network; ` +
        "development credentials should not travel to production.",
    );
  } else {
    ok("DATABASE_PASSWORD", `set, ${password.length} characters`);
  }

  if (env("SEED_ADMIN_PASSWORD")) {
    warn(
      "SEED_ADMIN_PASSWORD",
      "still present. It is only needed by db:bootstrap and db:seed; leaving it in a production " +
        "environment keeps a standing admin credential where anything that can read the environment can read it.",
    );
  }
}

function checkProxyHops(): void {
  const raw = env("TRUSTED_PROXY_HOPS");
  if (!raw || raw === "0") {
    warn(
      "TRUSTED_PROXY_HOPS",
      "0 or unset, so no caller can be attributed an address and the rate limits that bound ONE HOST'S " +
        "volume (sign-ups, login attempts, order lookups) are switched off. Set it to the number of " +
        "reverse proxies in front of the app -- usually 1. The per-email, per-order-number and " +
        "per-account limits and the bcrypt ceiling work either way.",
    );
    return;
  }
  const hops = Number.parseInt(raw, 10);
  if (!Number.isInteger(hops) || hops < 0) {
    fail("TRUSTED_PROXY_HOPS", `"${raw}" is not a whole number. Unparseable means unattributed, same as 0.`);
    return;
  }
  ok("TRUSTED_PROXY_HOPS", `${hops} -- the ${hops === 1 ? "last hop" : `last ${hops} hops`} of X-Forwarded-For are trusted`);
}

// ----------------------------------------------------------------- the repo

async function checkMigrationsCommitted(): Promise<string[]> {
  const dir = path.join(process.cwd(), "prisma", "migrations");
  let onDisk: string[] = [];
  try {
    onDisk = (await readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    fail("migrations", `cannot read ${dir}`);
    return [];
  }

  if (onDisk.length === 0) {
    fail("migrations", "none on disk. Did you run prisma migrate dev?");
    return [];
  }

  let tracked: string;
  try {
    tracked = execFileSync("git", ["ls-files", "prisma/migrations"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    warn("migrations", `${onDisk.length} on disk; git is unavailable here, so whether they are committed is unchecked.`);
    return onDisk;
  }

  const missing = onDisk.filter((name) => !tracked.includes(`prisma/migrations/${name}/`));
  if (missing.length > 0) {
    fail(
      "migrations",
      `${missing.length} of ${onDisk.length} exist on this disk but are NOT COMMITTED: ${missing.join(", ")}. ` +
        "A deploy from the repository would apply the rest and leave their tables missing. Commit them.",
    );
    return onDisk;
  }
  ok("migrations", `${onDisk.length} on disk, all committed`);
  return onDisk;
}

/**
 * Will the migration history replay on a CASE-SENSITIVE MySQL?
 *
 * MySQL on Windows and macOS folds table names (lower_case_table_names=1);
 * on Linux it does not. Prisma writes ALTER TABLE statements using the name
 * as the database reported it, so a migration generated on a folding server
 * says `ALTER TABLE product` while the CREATE TABLE that made it says
 * `Product`. Identical locally, fatal on the deploy host:
 *
 *   Error: P3018   Table 'shop.product' doesn't exist
 *
 * It cannot be caught by a test or a type, and it only ever fails on a
 * FRESH database -- so it survives every incremental deploy and then breaks
 * the one that matters. This is a string comparison over the SQL, which is
 * the only place the mistake exists.
 */
async function checkMigrationCase(onDisk: string[]): Promise<void> {
  if (onDisk.length === 0) return;

  const created = new Set<string>();
  const problems: string[] = [];
  const statement = /(CREATE TABLE(?: IF NOT EXISTS)?|ALTER TABLE|DROP TABLE|REFERENCES)\s+`([^`]+)`/gi;

  for (const name of onDisk) {
    let sql: string;
    try {
      sql = await readFile(
        path.join(process.cwd(), "prisma", "migrations", name, "migration.sql"),
        "utf8",
      );
    } catch {
      warn("migration case", `${name} has no migration.sql to read`);
      continue;
    }

    let match: RegExpExecArray | null;
    while ((match = statement.exec(sql)) !== null) {
      const table = match[2];
      if (match[1].toUpperCase().startsWith("CREATE")) {
        created.add(table);
        continue;
      }
      if (created.has(table)) continue;
      const folded = [...created].find((candidate) => candidate.toLowerCase() === table.toLowerCase());
      problems.push(
        folded
          ? `${name}: \`${table}\` was created as \`${folded}\``
          : `${name}: \`${table}\` is never created`,
      );
    }
  }

  if (problems.length > 0) {
    fail(
      "migration case",
      `${problems.length} table name(s) spelled differently than the CREATE TABLE that made them, ` +
        `which fails on a case-sensitive (Linux) MySQL: ${problems.join("; ")}. ` +
        "Correct the spelling in the migration SQL to match the model name.",
    );
    return;
  }
  ok("migration case", `${created.size} tables, every reference matches its CREATE TABLE`);
}

// ------------------------------------------------------------- the database

const adapter = new PrismaMariaDb({
  host: process.env.DATABASE_HOST,
  port: Number(process.env.DATABASE_PORT ?? 3306),
  user: process.env.DATABASE_USER,
  password: process.env.DATABASE_PASSWORD,
  database: process.env.DATABASE_NAME,
  connectionLimit: 2,
  allowPublicKeyRetrieval: true,
});

const prisma = new PrismaClient({ adapter });

async function checkDatabase(onDisk: string[]): Promise<void> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    ok("database", `reachable at ${env("DATABASE_HOST")}:${env("DATABASE_PORT") || "3306"}/${env("DATABASE_NAME")}`);
  } catch (error) {
    fail("database", `cannot connect -- ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    return;
  }

  // Applied migrations, read from Prisma's own ledger.
  try {
    const rows = await prisma.$queryRawUnsafe<{ migration_name: string; finished_at: Date | null }[]>(
      "SELECT migration_name, finished_at FROM _prisma_migrations",
    );
    const applied = new Set(rows.filter((row) => row.finished_at !== null).map((row) => row.migration_name));
    const pending = onDisk.filter((name) => !applied.has(name));
    if (pending.length > 0) {
      fail("schema", `${pending.length} migration(s) not applied here: ${pending.join(", ")}. Run npm run db:deploy.`);
    } else {
      ok("schema", `all ${onDisk.length} migrations applied`);
    }
  } catch {
    fail("schema", "no _prisma_migrations table -- this database has never been migrated. Run npm run db:deploy.");
    return;
  }

  const owners = await prisma.adminUser.count({ where: { role: "OWNER", isActive: true } });
  const admins = await prisma.adminUser.count();
  if (admins === 0) {
    fail("admin", "no admin accounts at all. Nobody can sign in to /admin. Run npm run db:bootstrap.");
  } else if (owners === 0) {
    fail("admin", `${admins} admin account(s) but no active OWNER, so nothing can change settings or manage accounts.`);
  } else {
    ok("admin", `${admins} account(s), ${owners} active owner${owners === 1 ? "" : "s"}`);
  }

  // Mail, read straight from the settings rows so this does not import the
  // server-only mail module.
  const settings = new Map(
    (await prisma.setting.findMany({ where: { key: { startsWith: "mail." } } })).map((row) => [row.key, row.value]),
  );
  const read = (key: string): unknown => {
    const raw = settings.get(key);
    if (raw === undefined) return undefined;
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  };
  const mode = read("mail.mode") ?? "off";
  const host = String(read("mail.host") ?? "");
  if (mode === "off") {
    warn(
      "mail",
      "mode is off, so no order confirmation reaches a customer and no new-order notice reaches the shop. " +
        "Orders are still placed. Configure SMTP at /admin/settings.",
    );
  } else if (mode === "log") {
    fail(
      "mail",
      "mode is log. Nothing is sent, and every recipient's address is written to the server log instead. " +
        "That is a development sink, not a production one.",
    );
  } else if (!host) {
    fail("mail", `mode is ${String(mode)} but no SMTP host is set, so every send fails.`);
  } else {
    ok("mail", `${String(mode)} via ${host}`);
    if (!read("mail.notifyAddress")) {
      warn("mail", "no notification address, so the shop is not told when an order arrives.");
    }
  }

  // The seeded pages send a customer to "the contact details in the footer",
  // and db:seed deliberately stores none. A shop that takes orders with all
  // three still blank has pages that point at nothing.
  const contact = await prisma.setting.findMany({
    where: { key: { in: ["store.supportEmail", "store.phone", "store.whatsappNumber"] } },
    select: { value: true },
  });
  if (!contact.some((row) => row.value.replace(/"/g, "").trim() !== "")) {
    warn(
      "contact",
      "no support email, phone or WhatsApp number is set at /admin/settings, so customers have no way to reach the shop. " +
        "Prices and the delivery charge from db:seed are demo figures too: check them before taking an order.",
    );
  }
}

// -------------------------------------------------------------- the uploads

async function checkUploads(): Promise<void> {
  const dir = path.join(process.cwd(), "storage", "uploads");
  const probe = path.join(dir, `.preflight-${process.pid}`);
  try {
    await writeFile(probe, "", "utf8");
    await unlink(probe);
    ok("uploads", `${dir} is writable`);
  } catch (error) {
    fail(
      "uploads",
      `cannot write to ${dir} -- ${error instanceof Error ? error.message.split("\n")[0] : String(error)}. ` +
        "Admin image uploads need it, it is outside public/ and outside the repository, and on a host with " +
        "ephemeral disk it should be a mounted volume that is backed up.",
    );
  }
}

// ------------------------------------------------------------------- report

async function main(): Promise<void> {
  checkRuntime();
  checkSessionSecret();
  checkSiteUrl();
  checkDatabaseEnv();
  checkProxyHops();
  const onDisk = await checkMigrationsCommitted();
  await checkMigrationCase(onDisk);
  await checkUploads();
  await checkDatabase(onDisk);

  const width = Math.max(...results.map((row) => row.label.length));
  console.log("");
  for (const row of results) {
    const tag = row.verdict === "ok" ? "  ok  " : row.verdict === "warn" ? " WARN " : " FAIL ";
    console.log(`[${tag}] ${row.label.padEnd(width)}  ${row.detail}`);
  }

  const failures = results.filter((row) => row.verdict === "fail").length;
  const warnings = results.filter((row) => row.verdict === "warn").length;
  console.log("");
  if (failures > 0) {
    console.log(`${failures} blocking problem${failures === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}. Not ready.`);
    process.exitCode = 1;
    return;
  }
  console.log(
    warnings > 0
      ? `No blocking problems, ${warnings} warning${warnings === 1 ? "" : "s"} to read before launch.`
      : "All clear.",
  );
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
