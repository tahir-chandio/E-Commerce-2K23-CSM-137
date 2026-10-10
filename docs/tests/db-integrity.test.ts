import { Client } from "pg";
import { beforeEach, describe, expect, it } from "vitest";
import { call, makeCategory, makeProduct, makeSku, pool, resetDb, CUSTOMER_ID } from "./helpers";

beforeEach(resetDb);

/** Run SQL straight against the database, bypassing the API, and return the PG error code. */
async function sqlError(sql: string, values: unknown[] = []): Promise<{ code?: string; constraint?: string } | null> {
  try {
    await pool.query(sql, values);
    return null;
  } catch (e) {
    return e as { code?: string; constraint?: string };
  }
}

describe("CAT05 the database itself enforces integrity (API validation is not the only guard)", () => {
  it("negative stock is rejected by a CHECK constraint", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const s = await makeSku(p.id, "ABC");
    const err = await sqlError("update skus set stock_quantity = -1 where id = $1", [s.id]);
    expect(err).toMatchObject({ code: "23514", constraint: "skus_stock_non_negative" });
  });

  it("zero / negative price is rejected by a CHECK constraint", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const err = await sqlError("insert into skus (product_id, code, price) values ($1, 'ZERO', 0)", [p.id]);
    expect(err).toMatchObject({ code: "23514", constraint: "skus_price_positive" });
  });

  it("duplicate SKU code and duplicate slugs are rejected by UNIQUE constraints", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id, "prod-1");
    await makeSku(p.id, "DUP");
    expect(await sqlError("insert into skus (product_id, code, price) values ($1, 'DUP', 5)", [p.id]))
      .toMatchObject({ code: "23505", constraint: "skus_code_key" });
    expect(await sqlError("insert into products (category_id, name, slug) values ($1, 'x', 'prod-1')", [c.id]))
      .toMatchObject({ code: "23505", constraint: "products_slug_key" });
    expect(await sqlError("insert into categories (name, slug) values ('x', 'rings')"))
      .toMatchObject({ code: "23505", constraint: "categories_slug_key" });
  });

  it("a lower-case SKU code cannot be stored (so 'abc' and 'ABC' can never coexist)", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    expect(await sqlError("insert into skus (product_id, code, price) values ($1, 'abc', 5)", [p.id]))
      .toMatchObject({ code: "23514", constraint: "skus_code_format" });
  });

  it("foreign keys: SKU needs an existing product; product needs an existing category", async () => {
    expect(await sqlError("insert into skus (product_id, code, price) values (999, 'X1X', 5)")).toMatchObject({ code: "23503" });
    expect(await sqlError("insert into products (category_id, name, slug) values (999, 'x', 'x-one')")).toMatchObject({ code: "23503" });
  });

  it("category tree cannot contain a cycle even via raw SQL", async () => {
    const a = await makeCategory("cat-a");
    const b = await makeCategory("cat-b", { parent_id: a.id });
    expect(await sqlError("update categories set parent_id = $1 where id = $2", [b.id, a.id])).toMatchObject({ code: "CT001" });
    expect(await sqlError("update categories set parent_id = id where id = $1", [a.id])).toMatchObject({ code: "CT001" });
  });

  it("money columns are exact decimals, never floating point", async () => {
    const { rows } = await pool.query(
      `select table_name, column_name, data_type, numeric_scale from information_schema.columns
       where table_schema = 'public' and column_name in ('price', 'unit_price', 'total_amount')
       order by table_name`);
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const r of rows) {
      expect(r.data_type, `${r.table_name}.${r.column_name}`).toBe("numeric");
      expect(r.numeric_scale).toBe(2);
    }
  });

  it("specifications JSONB rule: flat object of scalars, max 20 keys", async () => {
    const c = await makeCategory("rings");
    const ok = await sqlError(`insert into products (category_id, name, slug, specifications) values ($1, 'a', 'spec-ok', '{"weight_g": 4.2, "waterproof": true, "grade": "316L"}')`, [c.id]);
    expect(ok).toBeNull();
    const nested = await sqlError(`insert into products (category_id, name, slug, specifications) values ($1, 'b', 'spec-bad1', '{"a": {"b": 1}}')`, [c.id]);
    expect(nested).toMatchObject({ code: "23514", constraint: "products_specs_valid" });
    const array = await sqlError(`insert into products (category_id, name, slug, specifications) values ($1, 'c', 'spec-bad2', '[1,2]')`, [c.id]);
    expect(array).toMatchObject({ code: "23514" });
    const many = JSON.stringify(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`k${i}`, i])));
    const tooMany = await sqlError("insert into products (category_id, name, slug, specifications) values ($1, 'd', 'spec-bad3', $2::jsonb)", [c.id, many]);
    expect(tooMany).toMatchObject({ code: "23514" });
  });
});

describe("delete / update policies toward the Sprint 1 entities (planned connection)", () => {
  it("cart_items follow the SKU (CASCADE) while order_items protect it (RESTRICT)", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const inCart = await makeSku(p.id, "IN-CART");
    await pool.query("insert into cart_items (user_id, sku_id, quantity) values ($1, $2, 2)", [CUSTOMER_ID, inCart.id]);
    expect((await call("DELETE", `/skus/${inCart.id}`)).status).toBe(204);
    expect((await pool.query("select count(*)::int n from cart_items")).rows[0].n).toBe(0);

    const p2 = await makeProduct(c.id, "prod-2");
    const sold = await makeSku(p2.id, "SOLD");
    const o = await pool.query("insert into orders (user_id, total_amount) values ($1, 10) returning id", [CUSTOMER_ID]);
    await pool.query(
      "insert into order_items (order_id, sku_id, product_name, sku_code, quantity, unit_price) values ($1,$2,'n','SOLD',1,10)",
      [o.rows[0].id, sold.id]);
    expect((await call("DELETE", `/skus/${sold.id}`)).status).toBe(409);
  });

  it("cart quantity must be positive and a user cannot hold the same SKU twice", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const s = await makeSku(p.id, "ABC");
    expect(await sqlError("insert into cart_items (user_id, sku_id, quantity) values ($1,$2,0)", [CUSTOMER_ID, s.id]))
      .toMatchObject({ code: "23514" });
    await pool.query("insert into cart_items (user_id, sku_id) values ($1,$2)", [CUSTOMER_ID, s.id]);
    expect(await sqlError("insert into cart_items (user_id, sku_id) values ($1,$2)", [CUSTOMER_ID, s.id]))
      .toMatchObject({ code: "23505" });
  });
});

describe("row level security", () => {
  it("is enabled on every catalog table (no public policies until Sprint 3)", async () => {
    const { rows } = await pool.query(
      `select relname, relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace
         and relname in ('categories','products','variants','skus','assets','cart_items','orders','order_items','users')`);
    expect(rows).toHaveLength(9);
    for (const r of rows) expect(r.relrowsecurity, r.relname).toBe(true);
    const policies = await pool.query("select count(*)::int n from pg_policies where schemaname = 'public'");
    expect(policies.rows[0].n).toBe(0);
  });
});

describe("assets (schema only)", () => {
  it("has the required columns and allows only one primary image per product", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    await pool.query("insert into assets (product_id, storage_key, role, alt_text) values ($1,'a/1.jpg','primary','front view')", [p.id]);
    expect(await sqlError("insert into assets (product_id, storage_key, role) values ($1,'a/2.jpg','primary')", [p.id]))
      .toMatchObject({ code: "23505" });
    const cols = (await pool.query(
      "select column_name from information_schema.columns where table_name='assets' and table_schema='public'")).rows.map((r) => r.column_name);
    for (const col of ["id", "product_id", "variant_id", "storage_key", "role", "alt_text", "sort_order"]) expect(cols).toContain(col);
  });
});

// a Client import keeps the type in the bundle for editors; not used at runtime
void Client;
