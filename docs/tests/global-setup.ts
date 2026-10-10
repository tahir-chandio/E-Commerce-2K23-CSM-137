import { Client } from "pg";
import { applyMigrations } from "../scripts/lib";

/** Rebuilds the throwaway test database from the real migrations before every `npm test`. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/ecom_test";
  const host = new URL(url).hostname;
  if (!["localhost", "127.0.0.1"].includes(host)) {
    throw new Error(`Refusing to wipe a non-local test database (${host}).`);
  }
  process.env.TEST_DATABASE_URL = url;
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("drop schema public cascade; create schema public;");
    await applyMigrations(client);
  } finally {
    await client.end();
  }
}
