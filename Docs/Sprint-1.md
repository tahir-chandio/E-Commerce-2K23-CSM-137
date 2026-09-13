# E-Commerce SDLC Assignment — Sprint 1: Architecture & Scope Definition

**Project:** Premium Stainless Steel Jewelry E-Commerce Platform
**Course:** E-Commerce
**Sprint:** 1 — System Architecture & Scope Definition
**Document Path:** `/docs/SPRINT_1.md`

---

## Section 1: Target Audience & Market Focus

**Domain Scope:** Fashion Jewelry (Retail) — the store deals exclusively in high-quality stainless steel jewelry (rings, chains, bracelets, earrings). No gold, silver, or precious-stone products are sold; the whole value proposition is built around 316L-grade steel that doesn't tarnish, doesn't fade, and is waterproof enough for everyday wear, at a price point far below fine jewelry.

**Core Pain Point:** Most stainless steel jewelry sold online is either cheap and looks it, or sellers exaggerate the "premium" tag without actually using surgical-grade steel or proper PVD plating. Buyers can't tell the difference until the piece turns their skin green in two weeks. The platform needs to build trust around material quality and durability, not around "precious metal" status, since that's not what's being sold.

**Primary Personas:**

- **Hina, 23, University Student.** Shops mostly from her phone late at night, follows jewelry pages on Instagram before deciding what to buy. Wants pieces that look expensive in photos but survive daily wear — showering, gym, humidity — without going dull. Price sensitive, but will pay a bit more if reviews and photos convince her the plating actually lasts.

- **Bilal, 27, works a 9-to-5, buying for his girlfriend.** Doesn't know much about jewelry and gets overwhelmed by too many options. Wants a clean, simple browsing experience where he can filter by "gift for her," see a clear price, and check out fast without creating a headache-inducing account process. Cares about the item arriving in decent packaging.

- **Sana, 31, runs a small resale page on Instagram/WhatsApp.** Buys 15–20 pieces at a time to resell locally. Needs to see stock quantity before ordering, wants a simple repeat-order flow since she buys the same bestsellers monthly, and doesn't want to deal with a complicated checkout every time.

---

## Section 2: Minimum Viable Product (MVP) Feature Scope

The MVP covers everything needed to actually run the store for a semester-length build: people can browse, save what they like, put it in a cart, pay, and the store owner can manage stock. Anything beyond that is parked for later.

**Table 1 — Feature Scope Matrix**

| Category | Feature Name | Description | Priority |
|---|---|---|---|
| Authentication | User Sign Up & Login | Email/password and Google login through Supabase Auth; users get a persistent session and a basic profile with saved shipping address. | High (MVP) |
| Catalog | Product Browsing & Search | Browse by category (rings, chains, bracelets, earrings) with filters for price and finish (gold-tone, silver-tone, black PVD); each product page shows material grade, size options, and real customer photos. | High (MVP) |
| Wishlist | Save for Later | Lets a logged-in user bookmark items they're still deciding on, separate from the cart — most jewelry buyers don't purchase on the first visit. | Medium |
| Cart | Cart Management | Add, update quantity, remove items; cart stays saved to the account, not just the browser, so it survives across devices. | High (MVP) |
| Checkout | Order Placement & Payment | Stripe-based checkout (test mode for the course build) that captures the shipping address and creates the order once payment goes through. | High (MVP) |
| Orders | Order Tracking | Customer can see their past orders and current status — Pending, Processing, Shipped, Delivered. | Medium |
| Admin | Inventory Management | A simple back-office screen for the store owner to add products, update stock counts, and mark items out of stock. | High (MVP) |
| Media | Product Photo Uploads | Product images are uploaded and served from Supabase Storage, since jewelry sells almost entirely on how good the photos look. | Medium |

**Not in MVP scope:** bulk-reseller pricing tiers, loyalty/rewards program, live chat support, and multi-warehouse inventory. These are realistic v2 features once the store has actual sales data to justify building them.

---

## Section 3: Tech Stack Selection & Justification

- **Frontend Framework:** Next.js (React)
  *Justification:* Jewelry sells on visuals, so page load speed and image handling matter more than usual — Next.js's built-in image optimization and server-side rendering keep product pages fast without extra tooling, and it's SEO-friendly enough that product pages can actually get found on Google, which matters for a small store with no ad budget.

- **Backend Infrastructure:** Supabase (BaaS)
  *Justification:* Given the one-semester timeline, building a custom auth system and REST API from scratch isn't a good use of time. Supabase gives a real PostgreSQL database plus auto-generated APIs, so the team gets a production-style backend without maintaining separate server infrastructure.

- **Database Management System:** PostgreSQL (via Supabase)
  *Justification:* Orders, order items, products, and categories are all relational by nature — an order item has to point to a real order and a real product, and that kind of integrity is exactly what a relational database enforces. A NoSQL store would mean handling those checks manually in application code instead of letting the database guarantee them.

- **Authentication:** Supabase Auth
  *Justification:* Handles session tokens and login out of the box, and pairs directly with PostgreSQL Row Level Security so a user's cart, wishlist, and orders are only ever visible to that user — enforced at the database level, not just hidden in the UI.

- **File Storage:** Supabase Storage
  *Justification:* Product photos are the whole selling point for this kind of store, so they need to load fast and stay organized by product. Storage lives in the same Supabase project as the database and auth, which keeps the whole backend in one place instead of juggling a separate image CDN.

- **Payments:** Stripe (test mode)
  *Justification:* Standard, PCI-compliant checkout that plugs into Next.js API routes for webhook-based order confirmation — no card data ever touches the app's own servers.

**Why this stack fits the project:** the combination gets a working store up fast without giving up a proper relational data model, which matters once the inventory grows past a handful of test products. It's also a stack that could realistically keep running past the semester if the store actually launches, instead of needing a rebuild.

---

## Section 4: Entity-Relationship Diagram (ERD)

**Entities covered:** Users, Products, Categories, Orders, Order_Items, Cart/Cart_Items.

**Cardinality:**
- A user can place many orders (1:N).
- A user's cart can hold many cart items (1:N).
- An order contains many order items, and each order item belongs to exactly one order (1:N).
- A product can appear in many order items and many carts, across different users (1:N each direction).
- A category groups many products; each product sits under one category (1:N).

```mermaid
erDiagram
    USERS ||--o{ ORDERS : places
    USERS ||--o{ CART_ITEMS : owns
    ORDERS ||--|{ ORDER_ITEMS : contains
    PRODUCTS ||--o{ ORDER_ITEMS : ordered_in
    PRODUCTS ||--o{ CART_ITEMS : added_to
    CATEGORIES ||--o{ PRODUCTS : groups

    USERS {
        uuid id PK
        varchar email
        varchar password_hash
        varchar full_name
        varchar phone
        varchar role
        timestamp created_at
    }

    CATEGORIES {
        int id PK
        varchar name
        varchar slug
    }

    PRODUCTS {
        int id PK
        int category_id FK
        varchar sku
        varchar name
        text description
        varchar material_grade
        varchar finish_type
        boolean waterproof
        decimal price
        int stock_quantity
        varchar image_url
        timestamp created_at
    }

    CART_ITEMS {
        int id PK
        uuid user_id FK
        int product_id FK
        int quantity
        timestamp added_at
    }

    ORDERS {
        int id PK
        uuid user_id FK
        decimal total_amount
        varchar status
        varchar shipping_address
        varchar stripe_payment_id
        timestamp created_at
    }

    ORDER_ITEMS {
        int id PK
        int order_id FK
        int product_id FK
        int quantity
        decimal unit_price
    }
```

**Keys & Constraints:**
- `USERS.id` is a UUID, matching Supabase Auth's native user ID, and is the FK target in `ORDERS` and `CART_ITEMS`.
- `PRODUCTS.material_grade` (e.g., "316L Surgical Steel") and `finish_type` (e.g., "18K Gold PVD", "Black IP Plated") replace the carat/stone fields you'd expect in a fine-jewelry schema — these are the actual quality signals for this product category.
- `ORDER_ITEMS.unit_price` locks in the price at the time of sale, so it stays accurate even if `PRODUCTS.price` changes later (e.g., during a sale).
- `ORDERS.status` is restricted to: `pending`, `processing`, `shipped`, `delivered`, `cancelled`.
- Row Level Security on `CART_ITEMS` and `ORDERS` makes sure each user can only read/write their own rows — enforced by the database, not just the frontend.

---

