import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma 7 keeps the datasource URL, schema location, migration output and seed
// command here rather than in schema.prisma.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env["DATABASE_URL"],
  },
});
