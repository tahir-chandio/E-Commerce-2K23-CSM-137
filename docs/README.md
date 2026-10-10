# Premium Stainless Steel Jewelry E-Commerce Platform

E-Commerce course project (University of Sindh, Jamshoro). Stack from Sprint 1: Next.js, Supabase (PostgreSQL + Auth), Stripe.

| Sprint | Document |
|---|---|
| 1. Architecture & scope | [`docs/SPRINT_1.md`](docs/SPRINT_1.md) |
| 2. Catalog data foundation | [`docs/SPRINT_2.md`](docs/SPRINT_2.md) (demo transcript: [`docs/SPRINT_2_DEMO.md`](docs/SPRINT_2_DEMO.md)) |

## Local setup (Sprint 2)

**Requirements:** Node.js 20.12+ (22 recommended) and PostgreSQL 15+ (or a Supabase project).

```bash
git clone https://github.com/tahir-chandio/E-Commerce-2K23-CSM-137.git
cd E-Commerce-2K23-CSM-137
npm install

cp .env.example .env.local        # then edit the values (see table below)

createdb ecom_dev                 # local development database
createdb ecom_test                # throwaway database for the tests

npm run db:migrate                # applies supabase/migrations/*.sql in order
npm run db:seed                   # loads sample catalog (safe to run repeatedly)
npm run dev                       # http://localhost:3000, admin API under /api/v1/admin
```

Start over on a local database at any time with `npm run db:reset && npm run db:seed` (it refuses to run on non-local hosts).

### Environment variables

Real values go in `.env.local` (git-ignored). **Never commit secrets.** `.env.example` contains placeholders only.

| Variable | Used by | Meaning |
|---|---|---|
| `DATABASE_URL` | admin API, `db:*` scripts, demo | Server-side PostgreSQL connection string. Supabase: *Project Settings → Database → Connection string*. **Server only; never prefix with `NEXT_PUBLIC_`.** |
| `NEXT_PUBLIC_SUPABASE_URL` | admin API | Supabase project URL, used to verify the caller's access token. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | admin API | Supabase anon (public) key, sent as `apikey` when verifying tokens. |
| `TEST_DATABASE_URL` | `npm test` | A **throwaway local** database. It is dropped and rebuilt on every test run (the test setup refuses non-local hosts). Defaults to `postgresql://postgres:postgres@localhost:5432/ecom_test`. |

### Using a Supabase project instead of local PostgreSQL

1. Put the project's connection string in `DATABASE_URL` and run `npm run db:migrate`. (Or copy `supabase/migrations/*.sql` into the Supabase SQL editor / use the Supabase CLI.) The migrations detect Supabase and link `public.users` to `auth.users` automatically.
2. Run the catalog seed with `npm run db:seed` (on Supabase it skips the fake dev users).
3. Create the first administrator: sign up through Supabase Auth, then in the SQL editor run
   ```sql
   update public.users set role = 'admin' where email = 'you@example.com';
   ```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `npm run build` | Next.js development server / production build |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:seed` | Load `supabase/seed.sql` (idempotent) |
| `npm run db:reset` | Local only: drop schema, re-apply migrations |
| `npm run demo` | Print the admin-API request/response transcript used in `docs/SPRINT_2.md` |
| `npm test` | Run the 120 automated tests against `TEST_DATABASE_URL` |
| `npm run typecheck` | TypeScript check |

## Admin API (summary)

All routes under `/api/v1/admin`, administrator only (`Authorization: Bearer <Supabase access token>`). Full contract, request fields, status codes and examples: [`docs/SPRINT_2.md` §4](docs/SPRINT_2.md).

```
GET/POST        /categories            PATCH/DELETE  /categories/:id
GET/POST        /products              GET/PATCH/DELETE /products/:id
POST            /products/:id/variants DELETE        /variants/:id
POST            /products/:id/skus     PATCH/DELETE  /skus/:id
```

### Manual check with a real Supabase token

The automated tests replace Supabase Auth with a stand-in. Once, with your real project:

```bash
# 1. sign in (any method) and copy the access token, then:
curl -i http://localhost:3000/api/v1/admin/categories                        # 401, no token
curl -i -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/v1/admin/categories   # 200 if role = admin, 403 otherwise
```

## Project layout

```
docs/                      SPRINT_1.md, SPRINT_2.md, SPRINT_2_DEMO.md
supabase/migrations/       0001 users, 0002 catalog, 0003 cart/order stubs
supabase/seed.sql          reproducible demo catalog
src/app/api/v1/admin/      Next.js catch-all route (thin)
src/lib/admin/             router, handlers, zod schemas, auth, error mapping
scripts/                   db.ts (migrate/seed/reset), demo.ts
tests/                     auth, categories, products, skus, db-integrity, seed
```
