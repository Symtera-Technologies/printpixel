/**
 * Packs the shop for cPanel shared hosting ("Setup Node.js App"), where
 * nothing can be built or installed: a self-contained server with the
 * uploaded images, and the database as one SQL file.
 *
 *   npm run package:cpanel -- https://www.example.com
 *   npm run package:cpanel -- https://www.example.com --update
 *
 * The first form is a whole shop for a new server. `--update` is a later
 * release: code only, so the live .env, uploads and database are left alone.
 * Output goes to deploy/cpanel/; docs/deploy-cpanel.md is what to do with it.
 *
 * Needs the local database running (the build prerenders from it and the
 * dump reads it) and no `next dev` or `next start` running in this folder.
 * MYSQLDUMP names the mysqldump binary when it is not on PATH.
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

process.loadEnvFile(".env");

const die = (message) => {
  console.error(`\nNOT PACKAGED: ${message}`);
  process.exit(1);
};

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options, env: { ...process.env, ...options.env } });
  if (result.status !== 0) die(`${path.basename(command)} failed${result.error ? `: ${result.error.message}` : ""}`);
}

const [address, flag] = process.argv.slice(2);
const update = flag === "--update";
let site;
try {
  site = new URL(address);
} catch {
  // reported below
}
// https only: the sign-in cookies are marked Secure in production, so nobody could sign in over http.
if (!site || site.protocol !== "https:" || site.pathname !== "/" || (flag && !update)) {
  die("give the live address, for example: npm run package:cpanel -- https://www.example.com [--update]");
}

const out = path.resolve("deploy/cpanel");
const stage = path.join(out, "upload");
const app = path.join(stage, "site");
const copy = (from, to) => cpSync(from, path.join(app, to), { recursive: true, dereference: true });

// ------------------------------------------------------------------ build

run(process.execPath, ["node_modules/prisma/build/index.js", "generate"]);
// SITE_URL is baked into the prerendered pages (canonical links, sitemap), so it has to be the live one here.
run(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
  env: { BUILD_STANDALONE: "1", SITE_URL: site.origin },
});

// ---------------------------------------------------------------- the site

rmSync(stage, { recursive: true, force: true });
mkdirSync(app, { recursive: true });

// The build traces the whole project into .next/standalone, the local .env
// included, because uploads are read from a path worked out at run time.
// Only these four are the server. `dereference` turns the links Turbopack
// makes under .next/node_modules into real folders, which a zip can carry.
for (const part of ["server.js", "package.json", ".next", "node_modules"]) copy(path.join(".next/standalone", part), part);
copy(".next/static", ".next/static");
copy("public", "public");

// sharp's binary for this machine is no use on the server. Without one it
// falls back to its WebAssembly build, which runs on any Linux.
const img = path.join(app, "node_modules/@img");
for (const name of readdirSync(img)) {
  if (name.startsWith("sharp-") && name !== "sharp-wasm32") rmSync(path.join(img, name), { recursive: true });
}

// cPanel starts this file. The shop sits one folder down so that this folder
// never holds a node_modules directory, which cPanel insists on owning.
writeFileSync(path.join(stage, "server.js"), 'require("./site/server.js");\n');

if (!update) {
  copy("storage", "storage");
  writeFileSync(
    path.join(app, ".env"),
    [
      "# Print Pixel on the live server. Fill in the three CHANGE_ME values, then restart the app.",
      "# Use a database password of letters and numbers only: a $ or a quote in it is read wrongly here.",
      'DATABASE_HOST="localhost"',
      "DATABASE_PORT=3306",
      'DATABASE_NAME="CHANGE_ME"',
      'DATABASE_USER="CHANGE_ME"',
      'DATABASE_PASSWORD="CHANGE_ME"',
      "",
      "# Signs the sign-in cookies. Made for this server: keep it secret and leave it as it is.",
      `SESSION_SECRET="${randomBytes(32).toString("hex")}"`,
      "",
      `SITE_URL="${site.origin}"`,
      "",
    ].join("\n"),
  );
  dumpDatabase(path.join(out, "database.sql"));
}

for (const needed of ["server.js", ".next/BUILD_ID", ".next/static", "public", "node_modules/@img/sharp-wasm32"]) {
  if (!existsSync(path.join(app, needed))) die(`site/${needed} is missing from the package`);
}

const zip = path.join(out, update ? "printpixel-update.zip" : "printpixel-site.zip");
rmSync(zip, { force: true });
// Windows' own tar writes a zip with forward slashes; PowerShell's Compress-Archive does not, and Linux then unpacks one flat folder of odd names.
if (process.platform === "win32") {
  run(path.join(process.env.SystemRoot, "System32", "tar.exe"), ["-a", "-cf", zip, "-C", stage, "."]);
} else {
  run("zip", ["-qr", zip, "."], { cwd: stage });
}

console.log(`\nPackaged for ${site.origin} in ${out}`);
console.log(`  ${path.basename(zip)}   upload and extract in the application folder`);
if (!update) console.log("  database.sql          import in phpMyAdmin");
console.log("Steps: docs/deploy-cpanel.md");

// --------------------------------------------------------------- database

function dumpDatabase(file) {
  const { DATABASE_HOST, DATABASE_PORT, DATABASE_USER, DATABASE_PASSWORD, DATABASE_NAME } = process.env;
  run(
    process.env.MYSQLDUMP ?? "mysqldump",
    [
      `--host=${DATABASE_HOST}`,
      `--port=${DATABASE_PORT ?? 3306}`,
      `--user=${DATABASE_USER}`,
      "--single-transaction",
      "--default-character-set=utf8mb4",
      "--hex-blob",
      // Each of these is something a shared host refuses, or that names a table a second time.
      "--no-tablespaces",
      "--set-gtid-purged=OFF",
      "--skip-add-locks",
      "--skip-disable-keys",
      "--skip-comments",
      `--result-file=${file}`,
      DATABASE_NAME,
    ],
    { env: { MYSQL_PWD: DATABASE_PASSWORD } },
  );

  // MySQL on Windows stores table names in lower case. Linux matches them
  // exactly, and Prisma asks for `Product`, not `product`.
  const models = [...readFileSync("prisma/schema.prisma", "utf8").matchAll(/^model (\w+) \{/gm)].map((m) => m[1]);
  const exact = new Map(models.map((model) => [model.toLowerCase(), model]));
  const fix = (_, before, table) => `${before} \`${exact.get(table.toLowerCase()) ?? table}\``;
  const sql = readFileSync(file, "utf8")
    .replace(/^(DROP TABLE IF EXISTS|CREATE TABLE|INSERT INTO) `(\w+)`/gm, fix)
    .replace(/^( {2}CONSTRAINT .* REFERENCES) `(\w+)`/gm, fix);

  const created = new Set([...sql.matchAll(/^CREATE TABLE `(\w+)`/gm)].map((m) => m[1]));
  const missing = models.filter((model) => !created.has(model));
  if (missing.length) die(`database.sql has no table named exactly: ${missing.join(", ")}`);
  writeFileSync(file, sql);
}
