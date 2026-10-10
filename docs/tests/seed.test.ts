import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runSeed } from "../scripts/lib";
import { pool, resetDb } from "./helpers";

let client: Client;
beforeAll(async () => {
  await resetDb();
  client = new Client({ connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/ecom_test" });
  await client.connect();
});
afterAll(async () => {
  await client.end();
  await resetDb();
});

const count = async (sql: string) => (await pool.query(sql)).rows[0].n as number;

describe("seed data reproduces the demonstration on a clean database", () => {
  it("loads a rich, valid catalog", async () => {
    await runSeed(client);

    expect(await count("select count(*)::int n from categories where parent_id is null")).toBeGreaterThanOrEqual(2);
    expect(await count("select count(*)::int n from categories where parent_id is not null")).toBeGreaterThanOrEqual(1); // >= 2 levels
    expect(await count("select count(*)::int n from products")).toBeGreaterThanOrEqual(3);
    expect(await count("select count(*)::int n from skus")).toBeGreaterThanOrEqual(4);

    // one product with several variants
    expect(await count("select max(c)::int n from (select count(*) c from variants group by product_id) t")).toBeGreaterThan(1);

    // product with no variants -> default SKU; draft product with no SKU
    expect(await count("select count(*)::int n from skus where variant_id is null")).toBe(1);
    expect(await count("select count(*)::int n from products p where status = 'draft' and not exists (select 1 from skus s where s.product_id = p.id)")).toBe(1);

    // all three availability states are represented
    const states = (await pool.query("select distinct availability from sku_availability order by 1")).rows.map((r) => r.availability);
    expect(states).toEqual(["in_stock", "out_of_stock", "unavailable"]);
  });

  it("the intentionally unavailable combination (size 7 + black-ip) does not exist anywhere", async () => {
    const n = await count(
      `select count(*)::int n from variants v join products p on p.id = v.product_id
       where p.slug = 'classic-316l-band-ring' and v.option_values = '{"size":"7","finish":"black-ip"}'::jsonb`);
    expect(n).toBe(0);
    expect(await count("select count(*)::int n from skus where code = 'RING-BAND-7-BLK'")).toBe(0);
  });

  it("is idempotent: running the seed twice gives identical data", async () => {
    const snapshot = async () => JSON.stringify((await pool.query(
      `select (select count(*) from categories) c, (select count(*) from products) p,
              (select count(*) from variants) v, (select count(*) from skus) s,
              (select string_agg(code || ':' || price || ':' || stock_quantity, ',' order by code) from skus) detail`)).rows[0]);
    const first = await snapshot();
    await runSeed(client);
    expect(await snapshot()).toBe(first);
  });
});
