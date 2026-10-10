/**
 * Database helper:  npm run db:migrate | db:seed | db:reset
 * Reads DATABASE_URL from the environment or from .env.local.
 */
import fs from "node:fs";
import { Client } from "pg";
import { applyMigrations, runSeed } from "./lib";

if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

async function main() {
  const cmd = process.argv[2];
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (copy .env.example to .env.local)");

  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    if (cmd === "reset") {
      const host = new URL(url).hostname;
      if (!["localhost", "127.0.0.1"].includes(host)) {
        throw new Error(`Refusing to reset a non-local database (${host}).`);
      }
      await client.query("drop schema public cascade; create schema public;");
      console.log("public schema dropped and recreated");
      console.log("migrations applied:", await applyMigrations(client));
    } else if (cmd === "migrate") {
      const applied = await applyMigrations(client);
      console.log(applied.length ? `applied: ${applied.join(", ")}` : "database is already up to date");
    } else if (cmd === "seed") {
      await runSeed(client);
      console.log("seed data loaded");
    } else {
      throw new Error("usage: tsx scripts/db.ts <migrate|seed|reset>");
    }
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
