import { beforeEach, describe, expect, it } from "vitest";
import { call, makeCategory, makeProduct, makeSku, makeVariant, resetDb } from "./helpers";

let categoryId: number;
beforeEach(async () => {
  await resetDb();
  categoryId = (await makeCategory("rings")).id;
});

describe("CAT03 SKU creation", () => {
  it("creates a SKU with its own price and stock; code is stored upper-case; availability is derived", async () => {
    const p = await makeProduct(categoryId);
    const r = await call("POST", `/products/${p.id}/skus`, { body: { code: "ring-std-1", price: "1899.00", stock_quantity: 12 } });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({
      code: "RING-STD-1", price: "1899.00", currency: "PKR", stock_quantity: 12, is_active: true, availability: "in_stock", variant_id: null,
    });
  });

  it("price is an exact decimal: numbers are stored without float noise", async () => {
    const p = await makeProduct(categoryId);
    const r = await call("POST", `/products/${p.id}/skus`, { body: { code: "ABC", price: 1899.5 } });
    expect(r.status).toBe(201);
    expect(r.body.data.price).toBe("1899.50");
  });

  it.each([
    ["missing code", { price: "10.00" }, "code"],
    ["missing price", { code: "ABC" }, "price"],
    ["3 decimal places", { code: "ABC", price: "10.999" }, "price"],
    ["zero price", { code: "ABC", price: "0" }, "price"],
    ["negative price", { code: "ABC", price: "-5" }, "price"],
    ["non-numeric price", { code: "ABC", price: "free" }, "price"],
    ["bad code characters", { code: "bad code!", price: "10" }, "code"],
    ["fractional stock", { code: "ABC", price: "10", stock_quantity: 1.5 }, "stock_quantity"],
  ])("rejects %s with a field-level 422", async (_label, body, field) => {
    const p = await makeProduct(categoryId);
    const r = await call("POST", `/products/${p.id}/skus`, { body });
    expect(r.status).toBe(422);
    expect(r.body.error.details.map((d: { field: string }) => d.field)).toContain(field);
  });

  it("rejects negative stock on creation", async () => {
    const p = await makeProduct(categoryId);
    const r = await call("POST", `/products/${p.id}/skus`, { body: { code: "ABC", price: "10", stock_quantity: -1 } });
    expect(r.status).toBe(422);
    expect(r.body.error.details[0].message).toMatch(/negative/);
  });

  it("returns 404 when the product does not exist", async () => {
    expect((await call("POST", "/products/9999/skus", { body: { code: "ABC", price: "10" } })).status).toBe(404);
  });
});

describe("duplicate SKU code rejection", () => {
  it("rejects the same code (409 DUPLICATE_SKU_CODE), even on another product and in other letter case", async () => {
    const p1 = await makeProduct(categoryId, "prod-1");
    const p2 = await makeProduct(categoryId, "prod-2");
    await makeSku(p1.id, "RING-001");
    const r = await call("POST", `/products/${p2.id}/skus`, { body: { code: "ring-001", price: "10" } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("DUPLICATE_SKU_CODE");
    expect(JSON.stringify(r.body)).not.toMatch(/stack|at \w+\.|pg_|constraint/i);
  });
});

describe("CAT04 variants and valid combinations only", () => {
  it("a variant is one valid combination; the same combination cannot exist twice (any key order)", async () => {
    const p = await makeProduct(categoryId);
    await makeVariant(p.id, { size: "8", finish: "gold-pvd" });
    const dup = await call("POST", `/products/${p.id}/variants`, { body: { option_values: { finish: "gold-pvd", size: "8" } } });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE_VARIANT");
  });

  it("a missing combination is simply absent: no fake or zero-stock SKU is created", async () => {
    const p = await makeProduct(categoryId);
    const v1 = await makeVariant(p.id, { size: "7", finish: "gold-pvd" });
    const v2 = await makeVariant(p.id, { size: "8", finish: "black-ip" });
    await makeSku(p.id, "R-7-GLD", { variant_id: v1.id });
    await makeSku(p.id, "R-8-BLK", { variant_id: v2.id });
    // size 7 + black-ip is intentionally not sold
    const detail = (await call("GET", `/products/${p.id}`)).body.data;
    const combos = detail.variants.map((v: any) => JSON.stringify(v.option_values));
    expect(combos).not.toContain(JSON.stringify({ finish: "black-ip", size: "7" }));
    expect(detail.variants.flatMap((v: any) => v.skus)).toHaveLength(2);
    expect(detail.variants.every((v: any) => v.skus.every((s: any) => s.stock_quantity > 0))).toBe(true);
  });

  it("all variants of a product must use the same option names", async () => {
    const p = await makeProduct(categoryId);
    await makeVariant(p.id, { size: "8", finish: "gold-pvd" });
    const r = await call("POST", `/products/${p.id}/variants`, { body: { option_values: { colour: "red" } } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("VARIANT_OPTION_KEYS_MISMATCH");
  });

  it("rejects malformed option values", async () => {
    const p = await makeProduct(categoryId);
    for (const option_values of [{}, { Size: "8" }, { size: "" }, { size: 8 }]) {
      const r = await call("POST", `/products/${p.id}/variants`, { body: { option_values } });
      expect(r.status, JSON.stringify(option_values)).toBe(422);
    }
  });

  it("a product that has variants cannot get a SKU without a variant", async () => {
    const p = await makeProduct(categoryId);
    await makeVariant(p.id, { size: "8" });
    const r = await call("POST", `/products/${p.id}/skus`, { body: { code: "NO-VARIANT", price: "10" } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("VARIANT_RULE_VIOLATION");
  });

  it("a SKU cannot point at a variant of a different product", async () => {
    const a = await makeProduct(categoryId, "prod-a");
    const b = await makeProduct(categoryId, "prod-b");
    const vb = await makeVariant(b.id, { size: "8" });
    const r = await call("POST", `/products/${a.id}/skus`, { body: { code: "CROSS", price: "10", variant_id: vb.id } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("REFERENCE_NOT_FOUND");
  });

  it("a product without variants has exactly one default SKU", async () => {
    const p = await makeProduct(categoryId);
    await makeSku(p.id, "DEFAULT-1");
    const r = await call("POST", `/products/${p.id}/skus`, { body: { code: "DEFAULT-2", price: "10" } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("DUPLICATE_DEFAULT_SKU");
    // ...and it can no longer grow variants behind that SKU's back
    const v = await call("POST", `/products/${p.id}/variants`, { body: { option_values: { size: "8" } } });
    expect(v.status).toBe(422);
    expect(v.body.error.code).toBe("VARIANT_RULE_VIOLATION");
  });

  it("two SKUs may share a price (price belongs to the SKU, not to a unique rule)", async () => {
    const p = await makeProduct(categoryId);
    const v1 = await makeVariant(p.id, { size: "7" });
    const v2 = await makeVariant(p.id, { size: "8" });
    expect((await call("POST", `/products/${p.id}/skus`, { body: { code: "S-7", price: "1899.00", variant_id: v1.id } })).status).toBe(201);
    expect((await call("POST", `/products/${p.id}/skus`, { body: { code: "S-8", price: "1899.00", variant_id: v2.id } })).status).toBe(201);
  });

  it("deleting a variant removes its SKUs; unknown variant is 404", async () => {
    const p = await makeProduct(categoryId);
    const v = await makeVariant(p.id, { size: "8" });
    await makeSku(p.id, "S-8", { variant_id: v.id });
    expect((await call("DELETE", `/variants/${v.id}`)).status).toBe(204);
    expect((await call("GET", `/products/${p.id}`)).body.data.variants).toEqual([]);
    expect((await call("DELETE", `/variants/${v.id}`)).status).toBe(404);
  });
});

describe("stock and availability rules", () => {
  it("PATCH updates price, stock and active status", async () => {
    const p = await makeProduct(categoryId);
    const s = await makeSku(p.id, "ABC");
    const r = await call("PATCH", `/skus/${s.id}`, { body: { price: "2099.00", stock_quantity: 0 } });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ price: "2099.00", stock_quantity: 0, availability: "out_of_stock" });
    const off = await call("PATCH", `/skus/${s.id}`, { body: { is_active: false } });
    expect(off.body.data.availability).toBe("unavailable");
  });

  it("stock cannot become negative through a normal update (422)", async () => {
    const p = await makeProduct(categoryId);
    const s = await makeSku(p.id, "ABC", { stock_quantity: 3 });
    const r = await call("PATCH", `/skus/${s.id}`, { body: { stock_quantity: -1 } });
    expect(r.status).toBe(422);
    const after = await call("GET", `/products/${p.id}`);
    expect(after.body.data.default_skus[0].stock_quantity).toBe(3);
  });

  it("the SKU code is immutable and unknown fields are refused", async () => {
    const p = await makeProduct(categoryId);
    const s = await makeSku(p.id, "ABC");
    expect((await call("PATCH", `/skus/${s.id}`, { body: { code: "NEW" } })).status).toBe(422);
    expect((await call("PATCH", `/skus/${s.id}`, { body: {} })).status).toBe(422);
    expect((await call("PATCH", "/skus/9999", { body: { stock_quantity: 1 } })).status).toBe(404);
  });
});
