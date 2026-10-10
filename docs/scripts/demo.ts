/**
 * Demonstration for docs/SPRINT_2.md:  npm run db:reset && npm run db:seed && npm run demo
 * Calls the real admin API code in-process (same handler as the Next.js route) and prints
 * request/response pairs. The token is a placeholder; a stand-in verifier maps it to the dev admin.
 */
import fs from "node:fs";
import { Pool } from "pg";
import { handleAdminRequest } from "../src/lib/admin/router";
import { DEV_ADMIN_ID, DEV_CUSTOMER_ID } from "./lib";

if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const verify = async (t: string) =>
  t === "ADMIN_TOKEN" ? { id: DEV_ADMIN_ID } : t === "CUSTOMER_TOKEN" ? { id: DEV_CUSTOMER_ID } : null;

const strip = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(strip)
  : v && typeof v === "object"
    ? Object.fromEntries(Object.entries(v).filter(([k]) => !["created_at", "updated_at"].includes(k)).map(([k, x]) => [k, strip(x)]))
    : v;

let step = 0;
async function call(title: string, method: string, path: string, body?: unknown, token: string | null = "ADMIN_TOKEN") {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await handleAdminRequest(
    new Request(`http://localhost:3000/api/v1/admin${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    { db: pool, verify },
  );
  const text = await res.text();
  const out = text ? JSON.parse(text) : null;
  console.log(`\n### ${++step}. ${title}\n`);
  console.log("```http");
  console.log(`${method} /api/v1/admin${path}`);
  console.log(`Authorization: ${token ? `Bearer <${token}>` : "(none)"}`);
  if (body !== undefined) console.log("Content-Type: application/json\n\n" + JSON.stringify(body, null, 2));
  console.log("```\n```json");
  console.log(`HTTP ${res.status}${out ? "\n" + JSON.stringify(strip(out), null, 2) : ""}`);
  console.log("```");
  return { status: res.status, body: out };
}

async function main() {
  // make the demo re-runnable
  await pool.query("delete from products where slug like 'demo-%'");
  await pool.query("delete from categories where slug like 'demo-%'");

  console.log("## Happy path: category -> product -> variant -> SKU -> read back");
  const cat = await call("Create a category", "POST", "/categories", { name: "Pendants", slug: "demo-pendants" });
  const prod = await call("Create a draft product", "POST", "/products", {
    name: "Anchor Pendant", slug: "demo-anchor-pendant", category_id: cat.body.data.id,
    description: "Anchor pendant in 316L steel.", material_grade: "316L Surgical Steel", waterproof: true,
  });
  const pid = prod.body.data.id;
  const variant = await call("Add a variant (one valid combination)", "POST", `/products/${pid}/variants`, { option_values: { length: "18in" } });
  await call("Add a SKU for that variant", "POST", `/products/${pid}/skus`, {
    code: "PEND-ANCHOR-18", price: "1299.00", stock_quantity: 25, variant_id: variant.body.data.id,
  });
  await call("Publish the product (allowed: it now has an active SKU)", "PATCH", `/products/${pid}`, { status: "published" });
  await call("Read the product back (product / variant / SKU are distinct)", "GET", `/products/${pid}`);
  await call("List administrative product records (filtered)", "GET", "/products?q=demo-anchor");
  await call("Category tree (excerpt shows the new category)", "GET", "/categories");

  console.log("\n## Rejection paths");
  await call("Duplicate slug", "POST", "/products", { name: "Copy", slug: "demo-anchor-pendant", category_id: cat.body.data.id });
  await call("Duplicate SKU code", "POST", `/products/${pid}/skus`, { code: "pend-anchor-18", price: "10.00", variant_id: variant.body.data.id });
  const sku = (await pool.query("select id from skus where code = 'PEND-ANCHOR-18'")).rows[0].id;
  await call("Negative stock", "PATCH", `/skus/${sku}`, { stock_quantity: -1 });
  await call("Category cycle (parent becomes its own child)", "PATCH", `/categories/${cat.body.data.id}`, { parent_id: cat.body.data.id });
  await call("Last active SKU of a published product cannot be deactivated", "PATCH", `/skus/${sku}`, { is_active: false });
  await call("No token", "POST", "/categories", { name: "Hack", slug: "demo-hack" }, null);
  await call("Customer (not admin) token", "POST", "/categories", { name: "Hack", slug: "demo-hack" }, "CUSTOMER_TOKEN");

  await pool.query("delete from products where slug like 'demo-%'");
  await pool.query("delete from categories where slug like 'demo-%'");
  await pool.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
