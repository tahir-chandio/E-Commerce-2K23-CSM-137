import fs from "node:fs";
import path from "node:path";
import type { Client } from "pg";

export const ROOT = path.resolve(__dirname, "..");
export const MIGRATIONS_DIR = path.join(ROOT, "supabase", "migrations");
export const SEED_FILE = path.join(ROOT, "supabase", "seed.sql");

/** Fixed ids so demos and tests can refer to the local development users. */
export const DEV_ADMIN_ID = "00000000-0000-4000-8000-0000000000a1";
export const DEV_CUSTOMER_ID = "00000000-0000-4000-8000-0000000000c1";

/** Apply every supabase/migrations/*.sql file that has not been applied yet, in name order. */
export async function applyMigrations(client: Client): Promise<string[]> {
  await client.query(
    "create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz not null default now())",
  );
  const done = new Set((await client.query("select name from public.schema_migrations")).rows.map((r) => r.name));
  const applied: string[] = [];
  for (const file of fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into public.schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
    } catch (e) {
      await client.query("rollback");
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    }
    applied.push(file);
  }
  return applied;
}

/** Run supabase/seed.sql (idempotent). On plain Postgres also create two local demo users. */
export async function runSeed(client: Client): Promise<void> {
  await client.query(fs.readFileSync(SEED_FILE, "utf8"));
  const hasAuth = (await client.query(
    "select 1 from information_schema.tables where table_schema = 'auth' and table_name = 'users'",
  )).rowCount;
  if (!hasAuth) {
    await client.query(
      `insert into public.users (id, email, full_name, role) values
         ($1, 'admin@example.test',    'Dev Admin',    'admin'),
         ($2, 'customer@example.test', 'Dev Customer', 'customer')
       on conflict (id) do nothing`,
      [DEV_ADMIN_ID, DEV_CUSTOMER_ID],
    );
  }
}
