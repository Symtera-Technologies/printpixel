import "dotenv/config";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { PrismaClient } from "../src/generated/prisma/client";

/**
 * Makes a freshly migrated database usable: the first owner account, and the
 * directory uploads are written to. Nothing else.
 *
 * This is not `db:seed`. The seed builds the Print Pixel catalogue with demo
 * prices -- categories, products, pages, settings -- and it opens with
 * wipe(), which deletes every order, admin account and setting in the
 * database. That is right for development and for the first install, and
 * catastrophic on a shop that has taken an order. This script is the way to
 * create the first owner without it.
 *
 * Everything else a shop needs has a default in code -- SETTING_DEFAULTS,
 * LIMIT_DEFAULTS and THEME_DEFAULTS -- so a database holding nothing but an
 * owner renders the storefront, and the owner fills in the shop's name,
 * palette and mail server from the admin screens.
 *
 * Deliberately additive and idempotent, so it can sit in a deploy script
 * after `prisma migrate deploy` and run on every release:
 *
 *   - it creates nothing and changes nothing when an admin account already
 *     exists, and says so rather than failing;
 *   - it never deletes, never overwrites a password, and never touches the
 *     catalogue, the settings table or an order.
 *
 * Changing the first owner's password later is /admin/users' job (or the
 * forgotten-password path), not this script's: a bootstrap that reset a
 * password every time it ran would hand anyone who can read the deploy
 * environment a standing key to the admin.
 */

// Its own client, for the same reason the seed has one: src/lib/prisma.ts is
// marked "server-only" and throws outside a React Server Component.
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

const UPLOAD_DIR = path.join(process.cwd(), "storage", "uploads");

async function main(): Promise<void> {
  // Same two variables and the same floor as the seed, checked before
  // anything is written. A default owner password here would be a committed
  // credential, and /admin/login has no network gate in front of it.
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const name = process.env.SEED_ADMIN_NAME?.trim() || "Store Owner";

  if (!email) {
    throw new Error(
      "SEED_ADMIN_EMAIL is not set. Put the first owner's address in the environment before bootstrapping.",
    );
  }
  if (!password || password.length < 10) {
    throw new Error(
      'SEED_ADMIN_PASSWORD is missing or under 10 characters -- the same floor /admin/users enforces. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(18).toString(\'base64url\'))"',
    );
  }

  // The uploads directory, because the admin cannot create it: /media serves
  // from storage/uploads, which is outside public/ and outside the repository,
  // so on a new machine it does not exist until something makes it. On a host
  // with ephemeral disk this is also the line that should be a mounted volume.
  await mkdir(UPLOAD_DIR, { recursive: true });
  console.log(`uploads:  ${UPLOAD_DIR}`);

  const existing = await prisma.adminUser.count();
  if (existing > 0) {
    const owners = await prisma.adminUser.count({
      where: { role: "OWNER", isActive: true },
    });
    console.log(
      `admins:   ${existing} already exist (${owners} active owner${owners === 1 ? "" : "s"}) -- nothing to create.`,
    );
    if (owners === 0) {
      console.log(
        "warning:  no ACTIVE OWNER account. Staff cannot change settings or manage accounts.\n" +
          "          Reactivate or promote one at /admin/users with an owner's session, or\n" +
          "          promote a row directly: UPDATE AdminUser SET role='OWNER', isActive=1 WHERE email='...';",
      );
    }
    return;
  }

  await prisma.adminUser.create({
    data: {
      email,
      name,
      role: "OWNER",
      passwordHash: await bcrypt.hash(password, 12),
      // Display only -- lib/admins.ts explains why it is not a control.
      passwordChangedAt: new Date(),
    },
  });

  console.log(`owner:    ${email} (password from SEED_ADMIN_PASSWORD)`);
  console.log(
    [
      "",
      "Done. The database holds one owner and no catalogue -- every other",
      "setting falls back to its default in code until it is saved.",
      "",
      "Next, signed in at /admin:",
      "  1. /admin/settings    the shop's name, currency and contact details",
      "  2. /admin/settings    the mail server, or no order email is sent",
      "  3. /admin/products    the first product, its minimum quantity and its mockup",
      "",
      "And before taking a real order, run: npm run preflight",
    ].join("\n"),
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
