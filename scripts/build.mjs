/**
 * The Next build behind `npm run build`.
 *
 * `next build` prerenders pages, and those pages read the database. A host
 * that builds from git in its own container often cannot reach the database
 * from there, or reaches one with no tables yet, and one failed query takes
 * the whole deploy down with an error that hides its cause.
 *
 * So this asks the database first. If it answers, the build is the ordinary
 * one. If it does not, this prints why and builds without prerendering: every
 * page is then rendered on request by the running app, which is where the
 * database has to be reachable anyway.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import mariadb from "mariadb";

if (existsSync(".env")) process.loadEnvFile(".env");

/** Why prerendering cannot work, or null when the database answers. Never prints the password. */
async function databaseProblem() {
  // The same names lib/prisma.ts reads: DB_* from a host that links the database, else DATABASE_*.
  const env = process.env;
  const DATABASE_HOST = env.DB_HOST ?? env.DATABASE_HOST;
  const DATABASE_USER = env.DB_USER ?? env.DATABASE_USER;
  const DATABASE_PASSWORD = env.DB_PASSWORD ?? env.DATABASE_PASSWORD;
  const DATABASE_NAME = env.DB_NAME ?? env.DATABASE_NAME;
  if (!DATABASE_HOST || !DATABASE_USER || !DATABASE_NAME) {
    return "database host, user or name not set in the build environment (DB_* or DATABASE_*)";
  }

  const port = Number(env.DB_PORT ?? env.DATABASE_PORT ?? 3306);
  let connection;
  try {
    // The same connection lib/prisma.ts makes.
    connection = await mariadb.createConnection({
      host: DATABASE_HOST,
      port,
      user: DATABASE_USER,
      password: DATABASE_PASSWORD,
      database: DATABASE_NAME,
      connectTimeout: 5000,
      allowPublicKeyRetrieval: true,
    });
    // Reachable is not enough: an empty database fails the first page just the same.
    await connection.query("SELECT 1 FROM `Setting` LIMIT 1");
    return null;
  } catch (error) {
    // A refused connection arrives as an AggregateError with an empty message.
    const reason = error.sqlMessage || error.message || error.errors?.[0]?.message || error.code;
    return `${DATABASE_USER}@${DATABASE_HOST}:${port}/${DATABASE_NAME} -- ${reason}`;
  } finally {
    await connection?.end().catch(() => {});
  }
}

const args = ["node_modules/next/dist/bin/next", "build"];
const problem = await databaseProblem();
if (problem) {
  console.warn(
    [
      "",
      `[build] The database did not answer: ${problem}`,
      "[build] Building without prerendering. Pages will be rendered on request, so the",
      "[build] running app needs the database settings (DB_* or DATABASE_*), SESSION_SECRET and",
      "[build] SITE_URL, and a database that holds the data.",
      "",
    ].join("\n"),
  );
  args.push("--experimental-build-mode", "compile");
}

process.exit(spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1);
