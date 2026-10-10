import { beforeEach, describe, expect, it } from "vitest";
import { call, makeCategory, makeProduct, makeSku, makeVariant, pool, resetDb, CUSTOMER_ID } from "./helpers";

beforeEach(resetDb);

describe("CAT02 products", () => {
  it("creates a draft product with required fields", async () => {
    const c = await makeCategory("rings");
    const r = await call("POST", "/products", {
      body: { name: "Classic Band", slug: "classic-band", category_id: c.id, description: "316L steel", material_grade: "316L Surgical Steel", waterproof: true },
    });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ name: "Classic Band", slug: "classic-band", status: "draft", category_id: c.id, waterproof: true });
  });

  it("rejects a missing name / slug / category_id with field-level details", async () => {
    const r = await call("POST", "/products", { body: {} });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
    const fields = r.body.error.details.map((d: { field: string }) => d.field).sort();
    expect(fields).toEqual(["category_id", "name", "slug"]);
  });

  it("cannot be created as published", async () => {
    const c = await makeCategory("rings");
    const r = await call("POST", "/products", { body: { name: "X", slug: "x-ring", category_id: c.id, status: "published" } });
    expect(r.status).toBe(422);
  });

  it("rejects unknown fields (strict bodies)", async () => {
    const c = await makeCategory("rings");
    const r = await call("POST", "/products", { body: { name: "X", slug: "x-ring", category_id: c.id, price: 5 } });
    expect(r.status).toBe(422);
  });

  it("rejects a duplicate slug (409 DUPLICATE_SLUG)", async () => {
    const c = await makeCategory("rings");
    await makeProduct(c.id, "same-slug");
    const r = await call("POST", "/products", { body: { name: "Other", slug: "same-slug", category_id: c.id } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("DUPLICATE_SLUG");
  });

  it("rejects an unknown category (422 REFERENCE_NOT_FOUND)", async () => {
    const r = await call("POST", "/products", { body: { name: "X", slug: "ghost-product", category_id: 4242 } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("REFERENCE_NOT_FOUND");
  });

  it("returns a clean 400 for invalid JSON", async () => {
    const r = await call("POST", "/products", { rawBody: "{not json" });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("INVALID_JSON");
  });

  it("updates content, and moves the product to another category", async () => {
    const a = await makeCategory("cat-a");
    const b = await makeCategory("cat-b");
    const p = await makeProduct(a.id);
    const r = await call("PATCH", `/products/${p.id}`, { body: { name: "Renamed", category_id: b.id } });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ name: "Renamed", category_id: b.id });
  });

  it("slug change cannot collide with another product", async () => {
    const c = await makeCategory("cat-a");
    await makeProduct(c.id, "prod-one");
    const two = await makeProduct(c.id, "prod-two");
    const r = await call("PATCH", `/products/${two.id}`, { body: { slug: "prod-one" } });
    expect(r.status).toBe(409);
  });

  it("lists with filters and paging, and shows SKU summary numbers", async () => {
    const c = await makeCategory("rings");
    const p1 = await makeProduct(c.id, "prod-1");
    await makeProduct(c.id, "prod-2");
    await makeSku(p1.id, "PROD1-A", { price: "1000.00" });
    const all = await call("GET", "/products");
    expect(all.body.meta.total).toBe(2);
    const one = all.body.data.find((x: { slug: string }) => x.slug === "prod-1");
    expect(one).toMatchObject({ sku_count: 1, active_sku_count: 1, min_price: "1000.00" });

    const draft = await call("GET", "/products?status=draft&limit=1");
    expect(draft.body.data).toHaveLength(1);
    expect(draft.body.meta).toMatchObject({ total: 2, limit: 1 });
    const search = await call("GET", "/products?q=prod-2");
    expect(search.body.data.map((x: { slug: string }) => x.slug)).toEqual(["prod-2"]);
    expect((await call("GET", "/products?status=bogus")).status).toBe(422);
  });

  it("GET /products/:id separates product, variants and SKUs", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const v = await makeVariant(p.id, { size: "8" });
    await makeSku(p.id, "RING-8", { variant_id: v.id });
    const r = await call("GET", `/products/${p.id}`);
    expect(r.status).toBe(200);
    expect(r.body.data.variants).toHaveLength(1);
    expect(r.body.data.variants[0].option_values).toEqual({ size: "8" });
    expect(r.body.data.variants[0].skus[0].code).toBe("RING-8");
    expect(r.body.data.default_skus).toEqual([]);
    expect((await call("GET", "/products/99999")).status).toBe(404);
  });
});

describe("status rules (business rule Q1)", () => {
  it("a draft product may have no SKU", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const r = await call("GET", `/products/${p.id}`);
    expect(r.body.data.status).toBe("draft");
    expect(r.body.data.default_skus).toEqual([]);
  });

  it("a product without an active SKU cannot be published", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const r = await call("PATCH", `/products/${p.id}`, { body: { status: "published" } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("PRODUCT_NEEDS_ACTIVE_SKU");

    await makeSku(p.id, "ONLY-INACTIVE", { is_active: false });
    expect((await call("PATCH", `/products/${p.id}`, { body: { status: "published" } })).status).toBe(422);
  });

  it("publishes once an active SKU exists, then protects the last active SKU", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const sku = await makeSku(p.id, "RING-A");
    expect((await call("PATCH", `/products/${p.id}`, { body: { status: "published" } })).status).toBe(200);

    const off = await call("PATCH", `/skus/${sku.id}`, { body: { is_active: false } });
    expect(off.status).toBe(422);
    expect(off.body.error.code).toBe("PRODUCT_NEEDS_ACTIVE_SKU");
    expect((await call("DELETE", `/skus/${sku.id}`)).status).toBe(422);
  });

  it("archiving is always possible and keeps the data", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    await makeSku(p.id, "RING-A");
    await call("PATCH", `/products/${p.id}`, { body: { status: "published" } });
    const r = await call("PATCH", `/products/${p.id}`, { body: { status: "archived" } });
    expect(r.status).toBe(200);
    expect(r.body.data.status).toBe("archived");
    expect((await call("GET", `/products/${p.id}`)).body.data.default_skus).toHaveLength(1);
  });
});

describe("deleting products (business rule Q7)", () => {
  it("hard delete works for never-sold products, and removes variants + SKUs with it", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const v = await makeVariant(p.id, { size: "7" });
    const s = await makeSku(p.id, "RING-7", { variant_id: v.id });
    await call("PATCH", `/products/${p.id}`, { body: { status: "published" } });
    expect((await call("DELETE", `/products/${p.id}`)).status).toBe(204);
    const left = await pool.query("select (select count(*) from skus) s, (select count(*) from variants) v");
    expect(left.rows[0]).toEqual({ s: "0", v: "0" });
    expect(s.id).toBeGreaterThan(0);
  });

  it("a product that was ordered cannot be deleted (409 IN_USE); archive instead, history survives", async () => {
    const c = await makeCategory("rings");
    const p = await makeProduct(c.id);
    const s = await makeSku(p.id, "RING-A");
    const order = await pool.query(
      "insert into orders (user_id, total_amount) values ($1, 1500) returning id", [CUSTOMER_ID]);
    await pool.query(
      "insert into order_items (order_id, sku_id, product_name, sku_code, quantity, unit_price) values ($1,$2,'Test Ring','RING-A',1,1500)",
      [order.rows[0].id, s.id]);

    const del = await call("DELETE", `/products/${p.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.code).toBe("IN_USE");
    expect((await call("DELETE", `/skus/${s.id}`)).status).toBe(409);

    expect((await call("PATCH", `/products/${p.id}`, { body: { status: "archived" } })).status).toBe(200);
    const item = await pool.query("select sku_code, unit_price::text from order_items");
    expect(item.rows[0]).toEqual({ sku_code: "RING-A", unit_price: "1500.00" });
  });
});
