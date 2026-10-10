import { Pool } from "pg";
import { handleAdminRequest, type Deps } from "../src/lib/admin/router";
import type { AuthVerifier } from "../src/lib/admin/auth";

export const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
export const CUSTOMER_ID = "22222222-2222-4222-8222-222222222222";

export const pool = new Pool({
  connectionString: process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/ecom_test",
  max: 4,
});

/** Fake Supabase: two known tokens. Everything else is "invalid / expired". */
const verify: AuthVerifier = async (token) =>
  token === "admin-token" ? { id: ADMIN_ID } : token === "customer-token" ? { id: CUSTOMER_ID } : null;

const deps: Deps = { db: pool, verify };

/** Start every test from an empty catalog with one admin and one customer. */
export async function resetDb() {
  await pool.query(
    "truncate order_items, orders, cart_items, assets, skus, variants, products, categories, users restart identity cascade",
  );
  await pool.query(
    `insert into users (id, email, role) values
       ($1, 'admin@test.local', 'admin'), ($2, 'customer@test.local', 'customer')`,
    [ADMIN_ID, CUSTOMER_ID],
  );
}

export async function call(
  method: string,
  path: string,
  opts: { token?: string | null; body?: unknown; rawBody?: string } = {},
) {
  const token = opts.token === undefined ? "admin-token" : opts.token;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const req = new Request(`http://localhost/api/v1/admin${path}`, {
    method,
    headers,
    body: method === "GET" ? undefined : (opts.rawBody ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body))),
  });
  const res = await handleAdminRequest(req, deps);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

// Small builders used by many tests --------------------------------------------------------
export async function makeCategory(slug = "rings", extra: Record<string, unknown> = {}) {
  const r = await call("POST", "/categories", { body: { name: slug.toUpperCase(), slug, ...extra } });
  if (r.status !== 201) throw new Error(`makeCategory failed: ${JSON.stringify(r.body)}`);
  return r.body.data as { id: number; slug: string };
}

export async function makeProduct(categoryId: number, slug = "test-ring", extra: Record<string, unknown> = {}) {
  const r = await call("POST", "/products", { body: { name: "Test Ring", slug, category_id: categoryId, ...extra } });
  if (r.status !== 201) throw new Error(`makeProduct failed: ${JSON.stringify(r.body)}`);
  return r.body.data as { id: number; slug: string; status: string };
}

export async function makeVariant(productId: number, option_values: Record<string, string>) {
  const r = await call("POST", `/products/${productId}/variants`, { body: { option_values } });
  if (r.status !== 201) throw new Error(`makeVariant failed: ${JSON.stringify(r.body)}`);
  return r.body.data as { id: number };
}

export async function makeSku(productId: number, code: string, extra: Record<string, unknown> = {}) {
  const r = await call("POST", `/products/${productId}/skus`, { body: { code, price: "1500.00", stock_quantity: 5, ...extra } });
  if (r.status !== 201) throw new Error(`makeSku failed: ${JSON.stringify(r.body)}`);
  return r.body.data as { id: number; code: string };
}
