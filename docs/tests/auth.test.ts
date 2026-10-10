import { beforeEach, describe, expect, it } from "vitest";
import { call, resetDb } from "./helpers";

beforeEach(resetDb);

// Every documented admin route. Writes AND reads must be protected.
const ROUTES: [string, string][] = [
  ["GET", "/categories"], ["POST", "/categories"], ["PATCH", "/categories/1"], ["DELETE", "/categories/1"],
  ["GET", "/products"], ["POST", "/products"], ["GET", "/products/1"], ["PATCH", "/products/1"], ["DELETE", "/products/1"],
  ["POST", "/products/1/variants"], ["DELETE", "/variants/1"],
  ["POST", "/products/1/skus"], ["PATCH", "/skus/1"], ["DELETE", "/skus/1"],
];

describe("CAT06 authentication & authorization", () => {
  it.each(ROUTES)("%s %s rejects a request with no token (401)", async (method, path) => {
    const r = await call(method, path, { token: null, body: {} });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("UNAUTHENTICATED");
  });

  it.each(ROUTES)("%s %s rejects an invalid token (401)", async (method, path) => {
    const r = await call(method, path, { token: "forged-token", body: {} });
    expect(r.status).toBe(401);
  });

  it.each(ROUTES)("%s %s rejects a logged-in non-admin customer (403)", async (method, path) => {
    const r = await call(method, path, { token: "customer-token", body: {} });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("FORBIDDEN");
  });

  it("a rejected write changes nothing in the database", async () => {
    await call("POST", "/categories", { token: "customer-token", body: { name: "Rings", slug: "rings" } });
    const r = await call("GET", "/categories");
    expect(r.body.data).toEqual([]);
  });

  it("a valid user that is missing from public.users is not an admin (403)", async () => {
    const { pool, ADMIN_ID } = await import("./helpers");
    await pool.query("delete from users where id = $1", [ADMIN_ID]);
    const r = await call("GET", "/categories");
    expect(r.status).toBe(403);
  });

  it("rejects a malformed Authorization header", async () => {
    const res = await fetchWithHeader("Token abc");
    expect(res.status).toBe(401);
  });

  it("the admin is allowed through", async () => {
    const r = await call("GET", "/categories");
    expect(r.status).toBe(200);
  });

  it("unknown routes are 401 for strangers and 404 for admins (no route discovery)", async () => {
    expect((await call("GET", "/secrets", { token: null })).status).toBe(401);
    expect((await call("GET", "/secrets")).status).toBe(404);
  });

  it("unsupported methods return 405", async () => {
    expect((await call("DELETE", "/categories")).status).toBe(405);
  });
});

async function fetchWithHeader(value: string) {
  const { handleAdminRequest } = await import("../src/lib/admin/router");
  const { pool } = await import("./helpers");
  return handleAdminRequest(
    new Request("http://localhost/api/v1/admin/categories", { headers: { authorization: value } }),
    { db: pool, verify: async () => ({ id: "x" }) },
  );
}
