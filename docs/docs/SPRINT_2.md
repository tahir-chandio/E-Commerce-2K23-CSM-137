# E-Commerce SDLC Assignment — Sprint 2: Catalog Data Foundation

**Project:** Premium Stainless Steel Jewelry E-Commerce Platform
**Course:** E-Commerce — Department of Computer Science / AI, Institute of Mathematics & Computer Science, University of Sindh, Jamshoro
**Sprint:** 2 — Catalog Data Foundation (15 days)
**Document Path:** `/docs/SPRINT_2.md`
**Repository:** `E-Commerce-2K23-CSM-137` (the same repository as Sprint 1)
**Prepared by:** _<Name / Roll No.>_

---

## 1. Sprint goal and scope boundary

**Sprint goal.** Given a product catalog administrator, the system persists categories, products, variants and SKUs without losing identity, relationship, price or inventory meaning.

In Sprint 1 the whole catalog was one `PRODUCTS` table that carried `sku`, `price`, `stock_quantity` and `image_url` directly. That is fine for a diagram, but it cannot express "this ring exists in size 8 in black PVD, costs 2,099 and is out of stock, while size 8 in gold costs 1,899 and has 9 pieces". Sprint 2 fixes that by separating three ideas that were mixed together:

| Concept | Question it answers | Example |
|---|---|---|
| **Product** | *What is it?* (identity, description, category, status) | "Classic 316L Band Ring" |
| **Variant** | *Which valid combination of options?* | `{"size": "8", "finish": "black-ip"}` |
| **SKU** | *What exactly can be sold, at what price, with how many in stock?* | `RING-BAND-8-BLK`, PKR 2,099.00, stock 0 |

### In scope (delivered)

- Category tree with stable ids and unique slugs, cycle prevention, deactivation (CAT01).
- Product create/edit with status and category assignment (CAT02).
- Variants and SKUs: unique codes, own price, own stock, active flag (CAT03).
- Only valid combinations exist; a missing combination is never stored as a fake or zero-stock SKU (CAT04).
- Constraints enforced **by the database**, not only by the API (CAT05).
- Authenticated, administrator-only admin API (CAT06): 14 routes under `/api/v1/admin`.
- Migrations, seed data, 120 automated tests, README setup section.

### Out of scope (not claimed)

Dynamic specifications, asset upload, public catalog search/reads, publication workflows, payment, order placement, shipping and the shopper checkout flow belong to Sprint 3 or later.

Three things exist in the **schema only**, because the manual's required data model lists them, but they have **no API and no UI** in Sprint 2:

- `assets` table (storage key, role, alt text, sort order);
- `products.specifications` JSONB column with its validation rule (see §3.4);
- `cart_items`, `orders`, `order_items` stubs, created so the foreign keys from SKUs to the Sprint 1 commerce tables are real and testable.

---

## 2. Link to Sprint 1 decisions (reused vs. changed)

Source: [`docs/SPRINT_1.md`](./SPRINT_1.md).

| Sprint 1 decision | Sprint 2 treatment | Why |
|---|---|---|
| **Domain:** stainless steel jewelry only (316L, PVD / IP finishes, no precious metals) | **Reused.** `material_grade` and `waterproof` stay on `products`. Finish moved into variant options (`finish: gold-pvd / black-ip`). | A finish changes price and stock per piece, so it belongs to the variant, not to the product. |
| **MVP scope:** catalog + admin inventory management are High priority | **Reused.** Sprint 2 builds exactly the admin/inventory half. Browsing, search, photos and checkout stay for later sprints. | Keeps Sprint 2 inside its boundary. |
| **Stack:** Next.js, Supabase (PostgreSQL, Auth), Stripe | **Reused.** Migrations live in `supabase/migrations/` (Supabase CLI layout). Admin API is a Next.js route handler. Admin identity comes from Supabase Auth tokens. Stripe untouched. | One backend, as decided in Sprint 1. |
| **PostgreSQL because integrity belongs in the database** | **Reused and expanded.** UNIQUE, CHECK, FK and trigger rules do the real enforcement (§5). | This was the main argument for PostgreSQL in Sprint 1; Sprint 2 is where it pays off. |
| **Supabase auto-generated API (PostgREST)** | **Changed for admin writes.** The admin API connects to Postgres directly (`pg`, server-side `DATABASE_URL`). | Rules like "stock update + published-product guard" need transactions/triggers and clear error mapping, and a direct connection lets the whole suite run in CI on plain PostgreSQL without a Supabase project. RLS stays enabled so the auto-generated API cannot reach these tables. |
| **RLS: users only see their own rows** | **Reused.** RLS is enabled on every table. No public policies exist yet for catalog tables (public reads = Sprint 3). Owner-only policies for carts/orders arrive with checkout. | Deny-by-default is the safe starting point. |
| **ERD:** `USERS`, `CATEGORIES`, `PRODUCTS`, `CART_ITEMS`, `ORDERS`, `ORDER_ITEMS` | **Extended, not replaced** (§3.1). | See change list below. |
| **Personas:** Hina (finish/plating), Bilal (simple price), Sana (needs to see stock) | **Used as requirements.** Finish is a variant option; every SKU has one clear price; stock and an `availability` value are exposed per SKU. | Sana's "see stock before ordering" requires stock per SKU. |
| **Not in MVP:** reseller tiers, loyalty, live chat, multi-warehouse | **Still out.** Stock is a single number per SKU. | Unchanged. |

### Changes to the Sprint 1 ERD (and why)

| Sprint 1 | Sprint 2 | Reason |
|---|---|---|
| `PRODUCTS.sku`, `.price`, `.stock_quantity` | moved to `SKUS` | One product has many sellable units with different prices/stock. |
| `PRODUCTS.finish_type` | now a variant option (`variants.option_values`) | Finish defines a variant. |
| `PRODUCTS.image_url` | replaced by `ASSETS` (schema only) | Many images per product/variant, with role, alt text and order. |
| `CATEGORIES(id, name, slug)` | + `parent_id`, `is_active`, timestamps | Category tree and deactivation (CAT01). |
| `PRODUCTS` | + `slug`, `status`, `updated_at`, `specifications` | CAT02 and the specification decision. |
| `CART_ITEMS.product_id`, `ORDER_ITEMS.product_id` | now `sku_id` | A cart line or order line must identify the exact sellable unit. The product is reachable via `sku -> product`, so no information is lost. |
| `ORDER_ITEMS.unit_price` | kept, plus `product_name`, `sku_code` snapshots | Order history must survive later catalog edits. |
| `USERS.password_hash` | not stored in `public.users` | Credentials live only in Supabase Auth (`auth.users`); duplicating a hash would be a security smell. `role` is kept for admin checks. |

---

## 3. Updated ERD and data dictionary

### 3.1 ER diagram

The diagram shows the Sprint 1 entities (`USERS`, `CART_ITEMS`, `ORDERS`, `ORDER_ITEMS`) connected to the new catalog entities. The manual's baseline links are all present: `CATEGORIES→PRODUCTS`, `PRODUCTS→VARIANTS`, `VARIANTS→SKUS`, `PRODUCTS→ASSETS`, `SKUS→ORDER_ITEMS`. The cart link is drawn to `SKUS` (see change list above) and reaches `PRODUCTS` through the SKU.

```mermaid
erDiagram
    CATEGORIES |o--o{ CATEGORIES : "parent of"
    CATEGORIES ||--o{ PRODUCTS : contains
    PRODUCTS ||--o{ VARIANTS : has
    PRODUCTS ||--o{ SKUS : sold_as
    VARIANTS |o--o{ SKUS : materializes
    PRODUCTS ||--o{ ASSETS : displays
    VARIANTS |o--o{ ASSETS : illustrated_by
    USERS ||--o{ CART_ITEMS : owns
    SKUS ||--o{ CART_ITEMS : selected_as
    USERS ||--o{ ORDERS : places
    ORDERS ||--|{ ORDER_ITEMS : contains
    SKUS ||--o{ ORDER_ITEMS : sold_in

    USERS {
        uuid id PK "= auth.users.id"
        varchar_255 email UK
        varchar_120 full_name
        varchar_30 phone
        varchar_20 role "customer or admin"
        timestamptz created_at
    }
    CATEGORIES {
        int id PK
        int parent_id FK "nullable, self reference"
        varchar_80 name
        varchar_80 slug UK
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    PRODUCTS {
        int id PK
        int category_id FK "NOT NULL, one canonical category"
        varchar_120 name
        varchar_100 slug UK
        text description
        varchar_60 material_grade
        boolean waterproof
        jsonb specifications "validated, schema only"
        varchar_12 status "draft, published, archived"
        timestamptz created_at
        timestamptz updated_at
    }
    VARIANTS {
        int id PK
        int product_id FK
        jsonb option_values "UK with product_id"
        timestamptz created_at
        timestamptz updated_at
    }
    SKUS {
        int id PK
        int product_id FK
        int variant_id FK "nullable, composite FK with product_id"
        varchar_40 code UK
        numeric price "numeric 12 2, greater than 0"
        char_3 currency "default PKR"
        int stock_quantity "CHECK >= 0"
        boolean is_active
        timestamptz created_at
        timestamptz updated_at
    }
    ASSETS {
        int id PK
        int product_id FK
        int variant_id FK "nullable"
        varchar_300 storage_key
        varchar_20 role "primary, gallery, swatch"
        varchar_200 alt_text
        int sort_order
        timestamptz created_at
    }
    CART_ITEMS {
        int id PK
        uuid user_id FK
        int sku_id FK
        int quantity "greater than 0"
        timestamptz added_at
    }
    ORDERS {
        int id PK
        uuid user_id FK
        numeric total_amount "numeric 12 2"
        varchar_20 status
        varchar_500 shipping_address
        varchar_120 stripe_payment_id
        timestamptz created_at
    }
    ORDER_ITEMS {
        int id PK
        int order_id FK
        int sku_id FK
        varchar_120 product_name "snapshot"
        varchar_40 sku_code "snapshot"
        int quantity
        numeric unit_price "numeric 12 2, price at sale time"
    }
```

Mermaid cannot print `varchar(80)` or `numeric(12,2)` with commas, so sizes are written with underscores (`varchar_80`). Exact types are in the data dictionary below.

### 3.2 Cardinality

| Relationship | Cardinality | Meaning |
|---|---|---|
| Category → Category | 0..1 : 0..N | A category has at most one parent and any number of children (tree). |
| Category → Product | 1 : 0..N | A product has exactly **one** canonical category. |
| Product → Variant | 1 : 0..N | A product may have no variants (simple product). |
| Product → SKU | 1 : 1..N when published (0..N while draft) | Every SKU belongs to one product. |
| Variant → SKU | 0..1 : 0..N | A SKU may point to a variant (product with options) or to none (default SKU). |
| Product → Asset, Variant → Asset | 1 : 0..N, 0..1 : 0..N | An image belongs to a product and optionally to one variant. |
| User → Cart item / Order | 1 : 0..N | |
| SKU → Cart item / Order item | 1 : 0..N | Carts and orders reference the sellable unit. |
| Order → Order item | 1 : 1..N | An order has at least one line. |

### 3.3 Foreign-key delete / update policies

Every foreign key states its policy explicitly in the migrations.

| Foreign key | ON DELETE | ON UPDATE | Reason |
|---|---|---|---|
| `categories.parent_id → categories.id` | **RESTRICT** | CASCADE | A category with children cannot be deleted by accident; deactivate it instead. |
| `products.category_id → categories.id` | **RESTRICT** | CASCADE | Products must never silently lose their category. |
| `variants.product_id → products.id` | CASCADE | CASCADE | A variant has no meaning without its product. |
| `skus.product_id → products.id` | CASCADE | CASCADE | Same reason. |
| `skus (variant_id, product_id) → variants (id, product_id)` | CASCADE | CASCADE | Composite key guarantees the variant belongs to the **same** product. NULL `variant_id` is allowed (default SKU). |
| `assets.product_id → products.id` | CASCADE | CASCADE | Images follow the product. |
| `assets (variant_id, product_id) → variants` | **SET NULL** (`variant_id` only) | CASCADE | Deleting a variant keeps the product photo. |
| `cart_items.user_id → users.id` | CASCADE | CASCADE | A cart belongs to the user. |
| `cart_items.sku_id → skus.id` | CASCADE | CASCADE | A cart is transient; lines of a deleted SKU disappear. |
| `orders.user_id → users.id` | **RESTRICT** | CASCADE | Orders are business records. |
| `order_items.order_id → orders.id` | CASCADE | CASCADE | Lines belong to the order. |
| `order_items.sku_id → skus.id` | **RESTRICT** | CASCADE | **A SKU that was ever sold can never be hard-deleted.** |
| `users.id → auth.users.id` (Supabase only) | CASCADE | CASCADE | Profile follows the Auth account. |

### 3.4 Data dictionary

**`categories`**

| Column | Type | Null | Rules |
|---|---|---|---|
| `id` | integer, identity | no | PK |
| `parent_id` | integer | yes | FK self; CHECK `<> id`; trigger blocks cycles |
| `name` | varchar(80) | no | not blank |
| `slug` | varchar(80) | no | **UNIQUE**; CHECK `^[a-z0-9]+(-[a-z0-9]+)*$` |
| `is_active` | boolean | no | default true |
| `created_at`, `updated_at` | timestamptz | no | `updated_at` maintained by trigger |

**`products`**

| Column | Type | Null | Rules |
|---|---|---|---|
| `id` | integer, identity | no | PK |
| `category_id` | integer | no | FK → categories |
| `name` | varchar(120) | no | not blank |
| `slug` | varchar(100) | no | **UNIQUE** (whole catalog), slug-format CHECK |
| `description` | text | no | default `''` |
| `material_grade` | varchar(60) | yes | e.g. "316L Surgical Steel" (Sprint 1 field) |
| `waterproof` | boolean | no | default false (Sprint 1 field) |
| `specifications` | jsonb | no | default `{}`; see rule below |
| `status` | varchar(12) | no | CHECK in (`draft`, `published`, `archived`); publishing needs an active SKU |

**Specification decision (written validation rule).** We chose **validated JSONB on `products`** over the EAV tables: jewelry specs (weight, plating thickness, chain length) are descriptive, rarely filtered in the MVP, and EAV would add three tables and a join for every product read. Rule enforced by `CHECK (is_valid_specifications(specifications))`: the value must be a JSON **object**, with **at most 20 keys**, and every value must be a **string, number or boolean** (no nesting, no arrays, no null). Example: `{"weight_g": 4.2, "plating": "18K gold PVD", "hypoallergenic": true}`. The column exists and is protected in Sprint 2; reading/writing it through the API and per-category key lists are Sprint 3 work.

**`variants`**

| Column | Type | Null | Rules |
|---|---|---|---|
| `id` | integer, identity | no | PK |
| `product_id` | integer | no | FK → products |
| `option_values` | jsonb | no | object of 1–4 `lowercase_name → non-empty string`; **UNIQUE (`product_id`, `option_values`)** so the same combination cannot exist twice (JSON key order does not matter) |

Extra rules (trigger): all variants of one product use the **same option names** (always `size`+`finish`, never `size` for one and `colour` for another); a product that already has a default SKU cannot gain variants.

**`skus`**

| Column | Type | Null | Rules |
|---|---|---|---|
| `id` | integer, identity | no | PK |
| `product_id` | integer | no | FK → products |
| `variant_id` | integer | yes | composite FK with `product_id`; NULL only if the product has no variants |
| `code` | varchar(40) | no | **UNIQUE**; CHECK upper-case `A-Z0-9` with hyphens, so `abc` and `ABC` can never coexist |
| `price` | **numeric(12,2)** | no | CHECK `> 0`; exact decimal, never float |
| `currency` | char(3) | no | default `PKR` |
| `stock_quantity` | integer | no | **CHECK `>= 0`** |
| `is_active` | boolean | no | default true |

Indexes: `skus_one_default_per_product` (partial unique on `product_id` where `variant_id IS NULL`), plus FK indexes. View `sku_availability` derives `in_stock | out_of_stock | unavailable`.

**`assets`** (schema only): `id`, `product_id`, `variant_id`, `storage_key varchar(300)`, `role` (`primary` / `gallery` / `swatch`), `alt_text`, `sort_order >= 0`; one `primary` image per product (partial unique index).

**`users`, `cart_items`, `orders`, `order_items`**: Sprint 1 entities (see ERD). Constraints worth noting: `cart_items` has `UNIQUE (user_id, sku_id)` and `quantity > 0`; `orders.status` is restricted to `pending, processing, shipped, delivered, cancelled` (as in Sprint 1); `order_items.quantity > 0`.

---

## 4. Administration route table with examples

All routes are under `/api/v1/admin`, implemented as a single Next.js catch-all route (`src/app/api/v1/admin/[...path]/route.ts`) that calls `handleAdminRequest` in `src/lib/admin/router.ts`. Every route needs `Authorization: Bearer <Supabase access token>` of a user whose `public.users.role = 'admin'`.

### 4.1 Route table

The seven **baseline routes** required by the manual are marked ★. The others complete create/read/update/delete (variants, deletion, category updates).

| | Method | Route | Purpose | Success |
|---|---|---|---|---|
| ★ | `POST` | `/api/v1/admin/products` | Create a **draft** product | 201 |
| ★ | `PATCH` | `/api/v1/admin/products/:id` | Update content, category or status | 200 |
| ★ | `POST` | `/api/v1/admin/products/:id/skus` | Add a validated SKU | 201 |
| ★ | `PATCH` | `/api/v1/admin/skus/:id` | Update price, stock or active status | 200 |
| ★ | `GET` | `/api/v1/admin/products` | List admin product records (filters, paging) | 200 |
| ★ | `POST` | `/api/v1/admin/categories` | Create a category | 201 |
| ★ | `GET` | `/api/v1/admin/categories` | Category **tree** | 200 |
| | `GET` | `/api/v1/admin/products/:id` | One product with variants and SKUs | 200 |
| | `DELETE` | `/api/v1/admin/products/:id` | Hard delete (only if never sold) | 204 |
| | `POST` | `/api/v1/admin/products/:id/variants` | Add a valid option combination | 201 |
| | `DELETE` | `/api/v1/admin/variants/:id` | Delete a variant and its SKUs | 204 |
| | `DELETE` | `/api/v1/admin/skus/:id` | Delete a SKU (only if never sold) | 204 |
| | `PATCH` | `/api/v1/admin/categories/:id` | Rename, re-parent, **deactivate** | 200 |
| | `DELETE` | `/api/v1/admin/categories/:id` | Delete an empty category | 204 |

### 4.2 Conventions

- **Success body:** `{ "data": ... }`; lists add `"meta": { "total", "limit", "offset" }`. `DELETE` returns `204` with no body.
- **Error body (always the same shape, never a traceback):**
  ```json
  { "error": { "code": "DUPLICATE_SLUG", "message": "This slug is already in use. Slugs must be unique.", "details": [ { "field": "slug", "message": "..." } ] } }
  ```
  `details` appears only for validation errors.
- **Bodies are strict:** unknown fields are rejected (e.g. sending `price` when creating a product). `PATCH` needs at least one field.
- **Money** is sent and returned as an exact decimal **string** (`"1899.00"`). Numbers are accepted but never stored as floats.
- **Timestamps** are ISO-8601 UTC (omitted from the examples below for brevity).

### 4.3 Status codes and error codes

| Status | `error.code` | When |
|---|---|---|
| 400 | `INVALID_JSON` | Body is not a JSON object |
| 401 | `UNAUTHENTICATED` | No / malformed / invalid / expired token |
| 403 | `FORBIDDEN` | Valid user, but not an administrator |
| 404 | `NOT_FOUND` | Unknown route or record |
| 405 | `METHOD_NOT_ALLOWED` | Route exists, method does not |
| 409 | `DUPLICATE_SLUG`, `DUPLICATE_SKU_CODE`, `DUPLICATE_VARIANT`, `DUPLICATE_DEFAULT_SKU` | Uniqueness violated |
| 409 | `IN_USE` | Delete blocked because the record is referenced (e.g. SKU in an order, category with children) |
| 422 | `VALIDATION_ERROR` | Field-level validation failed (`details` lists each field) |
| 422 | `REFERENCE_NOT_FOUND` | `category_id`, `parent_id` or `variant_id` does not exist / belongs to another product |
| 422 | `CATEGORY_CYCLE`, `CATEGORY_PARENT_INACTIVE` | Category hierarchy rules |
| 422 | `PRODUCT_NEEDS_ACTIVE_SKU` | Publishing (or deactivating the last SKU of a published product) |
| 422 | `VARIANT_RULE_VIOLATION`, `VARIANT_OPTION_KEYS_MISMATCH` | Combination rules |
| 422 | `NEGATIVE_STOCK`, `INVALID_PRICE`, `CONSTRAINT_VIOLATION`, `INVALID_VALUE` | Database-level safety net |
| 503 | `AUTH_UNAVAILABLE` | Supabase Auth unreachable |
| 500 | `INTERNAL_ERROR` | Anything unexpected (generic message; details only in the server log) |

### 4.4 Baseline endpoints in detail

**1. `POST /api/v1/admin/categories`** — create a category. *Auth: admin.*

| Field | Type | Required | Rule |
|---|---|---|---|
| `name` | string | yes | 1–120 chars |
| `slug` | string | yes | 2–80 chars, `a-z 0-9 -`, unique |
| `parent_id` | integer \| null | no | existing category; must not create a cycle; parent must be active |
| `is_active` | boolean | no | default `true` |

Response `201`: `{ "data": { "id", "parent_id", "name", "slug", "is_active", ... } }`. Errors: 401, 403, 409 `DUPLICATE_SLUG`, 422 `VALIDATION_ERROR` / `REFERENCE_NOT_FOUND` / `CATEGORY_PARENT_INACTIVE`.

*Worked example:* see §6.3, step 1 (create a category).

**2. `GET /api/v1/admin/categories`** — returns the whole tree as nested `children` arrays, each node with `product_count`. Response `200`: `{ "data": [ { "id", "name", "slug", "is_active", "product_count", "children": [ ... ] } ] }`. Errors: 401, 403.

**3. `POST /api/v1/admin/products`** — create a **draft** product. *Auth: admin.*

| Field | Type | Required | Rule |
|---|---|---|---|
| `name` | string | yes | 1–120 chars |
| `slug` | string | yes | 2–100 chars, unique across the catalog |
| `category_id` | integer | yes | existing category |
| `description` | string | no | up to 5000 chars |
| `material_grade` | string \| null | no | up to 60 chars |
| `waterproof` | boolean | no | default `false` |
| `status` | `"draft"` | no | products are always created as draft |

Response `201`: the product row with `"status": "draft"`. Errors: 401, 403, 409 `DUPLICATE_SLUG`, 422 `VALIDATION_ERROR` / `REFERENCE_NOT_FOUND`.

*Worked example:* see §6.3, step 2 (create a draft product).

**4. `PATCH /api/v1/admin/products/:id`** — any of `name`, `slug`, `category_id`, `description`, `material_grade`, `waterproof`, `status` (`draft` / `published` / `archived`). Response `200`: updated product. Errors: 401, 403, 404, 409 `DUPLICATE_SLUG`, 422 `PRODUCT_NEEDS_ACTIVE_SKU` (publishing without an active SKU), 422 `VALIDATION_ERROR`.

*Worked example:* see §6.3, step 5 (publish a product).

**5. `POST /api/v1/admin/products/:id/skus`** — add a SKU. *Auth: admin.*

| Field | Type | Required | Rule |
|---|---|---|---|
| `code` | string | yes | 3–40 chars, letters/digits/hyphens, stored **upper-case**, unique |
| `price` | decimal string or number | yes | greater than 0, max 2 decimals |
| `stock_quantity` | integer | no | `>= 0`, default 0 |
| `is_active` | boolean | no | default `true` |
| `variant_id` | integer \| null | conditional | **required** if the product has variants; **must be null/omitted** if it has none; must belong to this product |

Response `201`: `{ "data": { "id", "product_id", "variant_id", "code", "price", "currency", "stock_quantity", "is_active", "availability" } }`. Errors: 401, 403, 404, 409 `DUPLICATE_SKU_CODE` / `DUPLICATE_DEFAULT_SKU`, 422 `VALIDATION_ERROR` / `VARIANT_RULE_VIOLATION` / `REFERENCE_NOT_FOUND`.

*Worked example:* see §6.3, step 4 (add a SKU).

**6. `PATCH /api/v1/admin/skus/:id`** — any of `price`, `stock_quantity`, `is_active`. The `code` cannot be changed (orders keep a snapshot of it). Response `200`: updated SKU. Errors: 401, 403, 404, 422 (`stock_quantity` negative, `price` invalid, deactivating the last active SKU of a published product).

```http
PATCH /api/v1/admin/skus/8        { "stock_quantity": 0 }
-> 200 { "data": { "id": 8, "code": "PEND-ANCHOR-18", "stock_quantity": 0, "availability": "out_of_stock", ... } }
```

**7. `GET /api/v1/admin/products`** — list. Query: `status`, `category_id`, `q` (name/slug search), `limit` (default 20, max 100), `offset`. Each row has `variant_count`, `sku_count`, `active_sku_count` and `min_price` so the admin sees stock health without opening each product.

```http
GET /api/v1/admin/products?status=published&limit=2
-> 200 { "data": [ { "id": 1, "name": "Classic 316L Band Ring", "slug": "classic-316l-band-ring",
                     "status": "published", "category_name": "Band Rings",
                     "variant_count": 4, "sku_count": 4, "active_sku_count": 3, "min_price": "1899.00" }, ... ],
         "meta": { "total": 3, "limit": 2, "offset": 0 } }
```

**Variants and reading back.** `POST /products/:id/variants` takes `{ "option_values": { "size": "8", "finish": "gold-pvd" } }` (1–4 lowercase option names, non-empty string values) and returns `201`. `GET /products/:id` returns the product with `variants[]` (each with its `skus[]`) and `default_skus[]` (SKUs of a product without variants). Worked examples: §6.3, steps 3 and 6.

---

## 5. Data integrity and authorization decisions

### 5.1 Where each rule is enforced

The manual (CAT05) says API validation alone is not enough. We use **three layers**: the API gives friendly field-level errors (zod), the **database is the authority** (constraints and triggers), and the API translates database errors into clean 4xx responses instead of tracebacks (`mapDbError`).

| Rule | Database mechanism | API behaviour |
|---|---|---|
| Unique category / product slug | `UNIQUE` (`categories_slug_key`, `products_slug_key`) | 409 `DUPLICATE_SLUG` |
| Unique SKU code | `UNIQUE` (`skus_code_key`) + CHECK upper-case | 409 `DUPLICATE_SKU_CODE` |
| Price is exact money, positive | `numeric(12,2)` + `CHECK (price > 0)` | 422 field error |
| Stock never negative | `CHECK (stock_quantity >= 0)` | 422 field error (`NEGATIVE_STOCK` if it ever reaches the DB) |
| No category cycles | BEFORE trigger walks the ancestor chain (`CT001`) + `CHECK (parent_id <> id)` | 422 `CATEGORY_CYCLE` |
| Valid combinations only | `UNIQUE (product_id, option_values)`; composite FK `skus(variant_id, product_id)`; trigger forces SKUs of a product with variants to reference a variant (`CT004`); trigger keeps option names consistent (`CT005`) | 409 / 422 |
| Published ⇒ has an active SKU | trigger on `products` (publish) and on `skus` (deactivate/delete last one) (`CT003`) | 422 `PRODUCT_NEEDS_ACTIVE_SKU` |
| Sold SKUs are never deleted | `order_items.sku_id → skus.id ON DELETE RESTRICT` | 409 `IN_USE` |

All of these were also tested with **raw SQL that bypasses the API** (`tests/db-integrity.test.ts`).

### 5.2 Authorization (CAT06)

1. **Authentication.** The client sends the Supabase access token as `Authorization: Bearer <token>`. The server asks Supabase Auth (`/auth/v1/user`) who owns it. No token, a malformed header, or a token Supabase rejects → **401 `UNAUTHENTICATED`**.
2. **Authorization.** The user id is looked up in `public.users`; only `role = 'admin'` passes. A logged-in customer — or a valid account with no profile row — gets **403 `FORBIDDEN`**. The role is never read from the request.
3. **Order of checks.** Authentication runs **before routing and before reading the body**, for *every* path. A stranger therefore gets 401 even on a non-existing route and cannot discover which admin routes exist; reads (`GET`) are protected too, not just writes.
4. **Defense in depth.** RLS is enabled on every table with no public policies, so the Supabase auto-generated API (anon / authenticated roles) cannot read or write the catalog directly. The admin API uses a server-side `DATABASE_URL` connection, which bypasses RLS by design; that connection string must **never** be exposed to the browser (no `NEXT_PUBLIC_` prefix).
5. **Making an admin.** An admin is created by signing up normally and then running `update public.users set role = 'admin' where email = '...'` once (README). There is deliberately no API to self-promote.

### 5.3 Business rules and edge cases (manual §8)

**1. Can a draft product have no SKU? Can a published product have no sellable SKU?**
A **draft may have no SKU** — the seed product *Twisted Rope Bracelet* is exactly that (photos and sizes not ready). A **published product must have at least one active SKU**: moving it to `published` without one is rejected (`PRODUCT_NEEDS_ACTIVE_SKU`), and so is deactivating or deleting its *last* active SKU. "Sellable" means *active*; a SKU with stock 0 is still sellable-but-out-of-stock, because the shopper should still see the item (see question 4). Tests: `products.test.ts › status rules`.

**2. One canonical category, many categories, or both?**
**One canonical category** (`products.category_id NOT NULL`). Reasons: one unambiguous breadcrumb and URL (`/rings/band-rings/classic-316l-band-ring`), no duplicate listings, simpler filters for Bilal's "gift for her" browsing. Cross-cutting groupings such as "gift for her" or "bestsellers" are a different concept (collections/tags) and are planned for Sprint 3 as a separate join table without changing `products`.

**3. What happens when a parent category is deactivated?**
**All descendants are deactivated in the same transaction** (trigger `categories_cascade_deactivate`). Products are **not** touched or deleted — they keep their status and stay editable in the admin; the public catalog (Sprint 3) will hide products whose category chain is inactive. An active category cannot be created under, or moved under, an inactive parent. Reactivation is deliberately **not** automatic for children: re-activating a parent does not silently re-publish a whole subtree, the admin re-activates children one by one (a child cannot be reactivated while its parent is inactive). Tests: `categories.test.ts › deactivating categories`.

**4. How is an out-of-stock SKU represented in a public response?**
The SKU stays **visible with its price**, and carries a derived `availability` field: `in_stock` (active, stock > 0), `out_of_stock` (active, stock = 0) or `unavailable` (inactive/discontinued), plus `stock_quantity` (Sana's persona needs to see quantities). It is **never** represented by deleting the SKU or by a negative number. The value is computed by the `sku_availability` view and already appears in the admin responses; Sprint 3 will reuse it for public reads. Seed examples: `RING-BAND-8-BLK` (`out_of_stock`) and `RING-BAND-9-GLD` (`unavailable`).

**5. Can two SKUs share a price? Can a SKU have a price override?**
**Yes, prices may repeat** (seed: `RING-BAND-7-GLD` and `RING-BAND-8-GLD` are both 1,899.00; tested). There is **no unique rule on price** and no concept of an "override", because the price is stored **only on the SKU** — there is no product-level base price to override. Each SKU simply owns its price. A future sale price would be an additional column/table in a later sprint; the price paid is frozen in `order_items.unit_price`.

**6. What prevents negative stock and duplicate SKU codes?**
Negative stock: API validation (`stock_quantity >= 0`, whole numbers) **and** `CHECK (stock_quantity >= 0)` in the database. Duplicate codes: `UNIQUE (code)`, plus a CHECK forcing upper-case so `abc` and `ABC` are the same code. Both are proven by API tests and by raw-SQL tests. Note: an *absolute* admin update ("set stock to 5") is last-write-wins; atomic decrement at checkout (`UPDATE ... SET stock_quantity = stock_quantity - n WHERE stock_quantity >= n`) is a Sprint 3 item.

**7. What happens to a product referenced by a future cart or order after it is deactivated?**
- **Orders keep their history.** `order_items.sku_id` is `ON DELETE RESTRICT`, and each line stores snapshots (`product_name`, `sku_code`, `unit_price`). A sold product or SKU **cannot be hard-deleted** (409 `IN_USE`); the admin **archives** it (`status = 'archived'`) or deactivates the SKU instead, and the order still shows the right name and price.
- **Carts keep their rows** when a product is archived or a SKU deactivated (no data is destroyed); Sprint 3's cart/checkout validation must refuse or flag lines whose SKU is inactive, out of stock or whose product is archived. Carts are transient, so a *hard-deleted* (never-sold) SKU removes its cart lines (`ON DELETE CASCADE`). Tested in `db-integrity.test.ts › delete / update policies`.

---

## 6. Seed-data and demonstration instructions

### 6.1 Reproduce on a clean database

```bash
cp .env.example .env.local        # set DATABASE_URL to a local / dev PostgreSQL
npm install
npm run db:reset                  # local databases only: drops & recreates the public schema, applies migrations
npm run db:seed                   # loads supabase/seed.sql (safe to run again; idempotent)
npm run demo                      # prints the request/response transcript used below
```

`db:reset` refuses to run against a non-local host. `db:seed` on plain PostgreSQL also creates two local dev users (admin and customer); on Supabase the admin is created via normal sign-up (README).

### 6.2 What the seed contains

| Requirement | Seed content |
|---|---|
| ≥ 2 category levels | `Rings → Band Rings`, `Chains → Cuban Chains` (+ roots `Bracelets`, `Earrings`) |
| ≥ 3 products | 4 products: ring (published), chain (published), earrings (published), bracelet (**draft, no SKU**) |
| One product with multiple variants | *Classic 316L Band Ring*: 4 variants (`size` × `finish`); *Cuban Link Chain*: 2 variants (`length`) |
| ≥ 4 valid SKUs | **7 SKUs** (6 variant SKUs + 1 default SKU for the earrings, which have no variants) |
| One intentionally unavailable combination | **size 7 + black-ip is not sold**: no variant row exists, and no fake zero-stock SKU stands in for it |
| Different availability states | in stock, `RING-BAND-8-BLK` out of stock (0), `RING-BAND-9-GLD` unavailable (inactive) |

The seed test (`tests/seed.test.ts`) verifies all of this and that running the seed twice gives identical data.

### 6.3 Demonstration: administrator creates category → product → variant → SKU, then reads them back

The transcript below comes from `npm run demo`, which calls the real admin handler (the same function the Next.js route uses) against the seeded database. The token is shown as a placeholder (`<ADMIN_TOKEN>`); `created_at` / `updated_at` are omitted for brevity. The complete transcript, including all rejection cases, is in [`docs/SPRINT_2_DEMO.md`](./SPRINT_2_DEMO.md).

#### Step 1 — Create a category

```http
POST /api/v1/admin/categories
Authorization: Bearer <ADMIN_TOKEN>
Content-Type: application/json

{
  "name": "Pendants",
  "slug": "demo-pendants"
}
```
```json
HTTP 201
{
  "data": {
    "id": 7,
    "parent_id": null,
    "name": "Pendants",
    "slug": "demo-pendants",
    "is_active": true
  }
}
```

#### Step 2 — Create a draft product

```http
POST /api/v1/admin/products
Authorization: Bearer <ADMIN_TOKEN>
Content-Type: application/json

{
  "name": "Anchor Pendant",
  "slug": "demo-anchor-pendant",
  "category_id": 7,
  "description": "Anchor pendant in 316L steel.",
  "material_grade": "316L Surgical Steel",
  "waterproof": true
}
```
```json
HTTP 201
{
  "data": {
    "id": 5,
    "category_id": 7,
    "name": "Anchor Pendant",
    "slug": "demo-anchor-pendant",
    "description": "Anchor pendant in 316L steel.",
    "material_grade": "316L Surgical Steel",
    "waterproof": true,
    "specifications": {},
    "status": "draft"
  }
}
```

#### Step 3 — Add a variant (one valid combination)

```http
POST /api/v1/admin/products/5/variants
Authorization: Bearer <ADMIN_TOKEN>
Content-Type: application/json

{
  "option_values": {
    "length": "18in"
  }
}
```
```json
HTTP 201
{
  "data": {
    "id": 7,
    "product_id": 5,
    "option_values": {
      "length": "18in"
    }
  }
}
```

#### Step 4 — Add a SKU for that variant

```http
POST /api/v1/admin/products/5/skus
Authorization: Bearer <ADMIN_TOKEN>
Content-Type: application/json

{
  "code": "PEND-ANCHOR-18",
  "price": "1299.00",
  "stock_quantity": 25,
  "variant_id": 7
}
```
```json
HTTP 201
{
  "data": {
    "id": 8,
    "product_id": 5,
    "variant_id": 7,
    "code": "PEND-ANCHOR-18",
    "price": "1299.00",
    "currency": "PKR",
    "stock_quantity": 25,
    "is_active": true,
    "availability": "in_stock"
  }
}
```

#### Step 5 — Publish the product (allowed: it now has an active SKU)

```http
PATCH /api/v1/admin/products/5
Authorization: Bearer <ADMIN_TOKEN>
Content-Type: application/json

{
  "status": "published"
}
```
```json
HTTP 200
{
  "data": {
    "id": 5,
    "category_id": 7,
    "name": "Anchor Pendant",
    "slug": "demo-anchor-pendant",
    "description": "Anchor pendant in 316L steel.",
    "material_grade": "316L Surgical Steel",
    "waterproof": true,
    "specifications": {},
    "status": "published"
  }
}
```

#### Step 6 — Read the product back (product / variant / SKU are distinct)

```http
GET /api/v1/admin/products/5
Authorization: Bearer <ADMIN_TOKEN>
```
```json
HTTP 200
{
  "data": {
    "id": 5,
    "name": "Anchor Pendant",
    "slug": "demo-anchor-pendant",
    "description": "Anchor pendant in 316L steel.",
    "status": "published",
    "category_id": 7,
    "category_name": "Pendants",
    "material_grade": "316L Surgical Steel",
    "waterproof": true,
    "variants": [
      {
        "id": 7,
        "option_values": {
          "length": "18in"
        },
        "skus": [
          {
            "id": 8,
            "product_id": 5,
            "variant_id": 7,
            "code": "PEND-ANCHOR-18",
            "price": "1299.00",
            "currency": "PKR",
            "stock_quantity": 25,
            "is_active": true,
            "availability": "in_stock"
          }
        ]
      }
    ],
    "default_skus": []
  }
}
```

### 6.4 Rejection paths from the same run

| # | Request | Result |
|---|---|---|
| 9 | `POST /products` with an existing slug | **409** `DUPLICATE_SLUG` |
| 10 | `POST /products/:id/skus` with an existing code (`pend-anchor-18`, lower-case) | **409** `DUPLICATE_SKU_CODE` |
| 11 | `PATCH /skus/:id` with `stock_quantity: -1` | **422** `VALIDATION_ERROR` (`stock_quantity cannot be negative`) |
| 12 | `PATCH /categories/:id` making a category its own parent | **422** `CATEGORY_CYCLE` |
| 13 | Deactivating the last active SKU of a published product | **422** `PRODUCT_NEEDS_ACTIVE_SKU` |
| 14 | Any write with no token | **401** `UNAUTHENTICATED` |
| 15 | Any write with a customer (non-admin) token | **403** `FORBIDDEN` |

---

## 7. Test strategy, command and result

**Strategy.** Tests run against a **real PostgreSQL** database (not mocks), because most of the business rules live in constraints and triggers. Before each run the throwaway test database is rebuilt from the real migrations, and every test starts from an empty catalog. Tests call the same `handleAdminRequest` function as the Next.js route, with a stand-in for Supabase Auth that knows two tokens (admin, customer). For every major rule there is at least one **success** test and one **rejection** test.

**Command**

```bash
npm test          # = vitest run ; uses TEST_DATABASE_URL (local test database only, it is wiped)
```

**Result** (PostgreSQL 16, Node 22):

```
 ✓ tests/skus.test.ts          (25 tests)
 ✓ tests/products.test.ts      (17 tests)
 ✓ tests/db-integrity.test.ts  (12 tests)
 ✓ tests/categories.test.ts    (15 tests)
 ✓ tests/auth.test.ts          (48 tests)
 ✓ tests/seed.test.ts          ( 3 tests)

 Test Files  6 passed (6)
      Tests  120 passed (120)
```

`npm run typecheck` and `npm run build` (Next.js production build) also pass.

**Coverage against the manual's required test list**

| Manual requirement | Where |
|---|---|
| Product and SKU creation with required fields | `products.test.ts › CAT02 products`, `skus.test.ts › CAT03 SKU creation` (missing code/price/name/slug/category) |
| Duplicate slug and duplicate SKU rejection | `categories`, `products`, `skus › duplicate SKU code rejection`, `db-integrity` (also via raw SQL) |
| Category hierarchy validation, including cycle prevention | `categories.test.ts › category hierarchy validation` (self-parent, A>B>C then A under C), `db-integrity` (raw SQL cycle) |
| Variant / SKU combination and stock rules | `skus.test.ts › CAT04…` and `› stock and availability rules` |
| Authorization failure for administrative endpoints | `auth.test.ts`: **all 14 routes** × (no token, forged token, customer token) |
| One failure path per major business rule | §5.3 questions 1–7 each map to a test (published needs SKU, one category, deactivation cascade, availability, shared price, negative stock, sold SKU restrict) |

**Not covered automatically:** the real Supabase token check (`supabaseVerifier`) needs a live Supabase project; it is a thin `fetch` wrapper and is replaced by a stand-in in tests. It should be checked once by hand with a real session token (README, "Manual check").

---

## 8. Known limitations and Sprint 3 backlog

### Known limitations

- **Variants cannot be edited in place** (no `PATCH /variants/:id`); delete and re-create instead. SKUs hanging on the variant go with it.
- **`specifications` and `assets` are schema-only**: no API, no upload, no per-category key list.
- **Stock updates are absolute** (last write wins). Concurrent checkout needs atomic decrement.
- **No audit log** of who changed price or stock, and no rate limiting on the admin API.
- **Category tree is returned whole** (fine for a jewelry store, would need paging for thousands of nodes).
- **Auth check calls Supabase on every request** (no token cache).
- **RLS policies for carts/orders** (`user_id = auth.uid()`) are not written yet; the tables are deny-by-default.
- **Single currency** (`PKR` default); `currency` exists per SKU, but there is no conversion.

### Sprint 3 backlog (what can safely be built on this foundation)

Sprint 3 consumes these tables and SKU identities and must not duplicate price or product logic.

1. Dynamic specifications: API + per-category key lists on top of `products.specifications`.
2. Assets: Supabase Storage upload, `assets` API, primary/gallery/swatch rules.
3. Public catalog reads: read-only policies/endpoints returning only published products in active category chains, using `sku_availability`.
4. Search and filters (category, price, finish) using variant `option_values`.
5. Publication rules and workflow (drafts → review → published) on top of the `status` field and the existing "needs an active SKU" guard.
6. Catalog-to-cart readiness: cart API on `cart_items(sku_id)`, validation of inactive/out-of-stock SKUs, atomic stock decrement, owner-only RLS policies.
7. Collections/tags (many-to-many) for "gift for her" style browsing.
8. `PATCH /variants/:id`, admin audit trail.

**Safe to rely on:** `skus.id` and `skus.code` are stable identities; `price` is always an exact `numeric(12,2)`; a published product always has an active SKU; sold SKUs are never deleted; slugs and SKU codes are unique.
