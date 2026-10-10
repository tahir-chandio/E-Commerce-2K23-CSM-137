import { beforeEach, describe, expect, it } from "vitest";
import { call, makeCategory, makeProduct, resetDb } from "./helpers";

beforeEach(resetDb);

describe("CAT01 categories", () => {
  it("creates a category and lists it as a tree", async () => {
    const rings = await makeCategory("rings");
    const band = await makeCategory("band-rings", { parent_id: rings.id });
    const r = await call("GET", "/categories");
    expect(r.status).toBe(200);
    expect(r.body.data).toHaveLength(1);
    expect(r.body.data[0].slug).toBe("rings");
    expect(r.body.data[0].children.map((c: { id: number }) => c.id)).toEqual([band.id]);
  });

  it("requires name and slug", async () => {
    const r = await call("POST", "/categories", { body: { name: "No slug" } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
    expect(r.body.error.details[0].field).toBe("slug");
  });

  it("rejects a badly formatted slug", async () => {
    const r = await call("POST", "/categories", { body: { name: "X", slug: "Not A Slug!" } });
    expect(r.status).toBe(422);
  });

  it("rejects a duplicate slug with 409 (not a server error)", async () => {
    await makeCategory("rings");
    const r = await call("POST", "/categories", { body: { name: "Other", slug: "rings" } });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("DUPLICATE_SLUG");
  });

  it("rejects a parent that does not exist", async () => {
    const r = await call("POST", "/categories", { body: { name: "Orphan", slug: "orphan", parent_id: 9999 } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("REFERENCE_NOT_FOUND");
  });

  it("updates a category", async () => {
    const c = await makeCategory("rings");
    const r = await call("PATCH", `/categories/${c.id}`, { body: { name: "Finger Rings" } });
    expect(r.status).toBe(200);
    expect(r.body.data.name).toBe("Finger Rings");
  });

  it("PATCH with an empty body is rejected", async () => {
    const c = await makeCategory("rings");
    expect((await call("PATCH", `/categories/${c.id}`, { body: {} })).status).toBe(422);
  });

  it("returns 404 for a missing category", async () => {
    expect((await call("PATCH", "/categories/9999", { body: { name: "x" } })).status).toBe(404);
  });
});

describe("category hierarchy validation (cycle prevention)", () => {
  it("a category cannot be its own parent", async () => {
    const a = await makeCategory("cat-a");
    const r = await call("PATCH", `/categories/${a.id}`, { body: { parent_id: a.id } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("CATEGORY_CYCLE");
  });

  it("a category cannot become the descendant of its own descendant (A > B > C, A under C)", async () => {
    const a = await makeCategory("cat-a");
    const b = await makeCategory("cat-b", { parent_id: a.id });
    const c = await makeCategory("cat-c", { parent_id: b.id });
    const r = await call("PATCH", `/categories/${a.id}`, { body: { parent_id: c.id } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("CATEGORY_CYCLE");
    // and the tree is unchanged
    const tree = await call("GET", "/categories");
    expect(tree.body.data).toHaveLength(1);
    expect(tree.body.data[0].slug).toBe("cat-a");
  });

  it("re-parenting to a valid, unrelated category is fine", async () => {
    const a = await makeCategory("cat-a");
    const b = await makeCategory("cat-b");
    const r = await call("PATCH", `/categories/${a.id}`, { body: { parent_id: b.id } });
    expect(r.status).toBe(200);
  });
});

describe("deactivating categories (business rule Q3)", () => {
  it("deactivating a parent deactivates all descendants, leaving products untouched", async () => {
    const root = await makeCategory("root");
    const mid = await makeCategory("mid", { parent_id: root.id });
    const leaf = await makeCategory("leaf", { parent_id: mid.id });
    const sibling = await makeCategory("sibling");
    const p = await makeProduct(leaf.id, "ring-in-leaf");

    const r = await call("PATCH", `/categories/${root.id}`, { body: { is_active: false } });
    expect(r.status).toBe(200);

    const tree = await call("GET", "/categories");
    const find = (n: any, slug: string): any =>
      n.slug === slug ? n : n.children.map((c: any) => find(c, slug)).find(Boolean);
    const rootNode = tree.body.data.find((n: any) => n.slug === "root");
    expect(find(rootNode, "root").is_active).toBe(false);
    expect(find(rootNode, "mid").is_active).toBe(false);
    expect(find(rootNode, "leaf").is_active).toBe(false);
    expect(tree.body.data.find((n: any) => n.slug === sibling.slug).is_active).toBe(true);

    const prod = await call("GET", `/products/${p.id}`);
    expect(prod.status).toBe(200); // product row still exists and is still editable
  });

  it("an active child cannot be created under an inactive parent", async () => {
    const root = await makeCategory("root");
    await call("PATCH", `/categories/${root.id}`, { body: { is_active: false } });
    const r = await call("POST", "/categories", { body: { name: "Kid", slug: "kid", parent_id: root.id } });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("CATEGORY_PARENT_INACTIVE");
  });

  it("reactivating a child while its parent is inactive is rejected; parent first works", async () => {
    const root = await makeCategory("root");
    const kid = await makeCategory("kid", { parent_id: root.id });
    await call("PATCH", `/categories/${root.id}`, { body: { is_active: false } });
    const bad = await call("PATCH", `/categories/${kid.id}`, { body: { is_active: true } });
    expect(bad.status).toBe(422);
    expect((await call("PATCH", `/categories/${root.id}`, { body: { is_active: true } })).status).toBe(200);
    expect((await call("PATCH", `/categories/${kid.id}`, { body: { is_active: true } })).status).toBe(200);
  });
});

describe("deleting categories", () => {
  it("is blocked while the category has children or products (409), allowed when empty", async () => {
    const root = await makeCategory("root");
    const kid = await makeCategory("kid", { parent_id: root.id });
    expect((await call("DELETE", `/categories/${root.id}`)).status).toBe(409);
    await makeProduct(kid.id, "p1");
    expect((await call("DELETE", `/categories/${kid.id}`)).status).toBe(409);

    const empty = await makeCategory("empty");
    expect((await call("DELETE", `/categories/${empty.id}`)).status).toBe(204);
    expect((await call("DELETE", `/categories/${empty.id}`)).status).toBe(404);
  });
});
