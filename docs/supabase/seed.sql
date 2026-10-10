-- Sprint 2 seed data (catalog only). Safe to re-run: every insert is conflict-guarded.
-- Run with:  npm run db:seed
--
-- What it demonstrates
--   * 2-level category tree (4 roots, 2 children)
--   * 4 products: ring (2 option keys, 4 variants), chain (1 option key, 2 variants),
--     earrings (NO variants -> single default SKU), bracelet (draft, NO SKU yet)
--   * 7 SKUs: in stock, out of stock (stock 0), inactive/discontinued
--   * 1 intentionally unavailable combination: ring size 7 + black-ip is NOT sold, so no
--     variant row and no fake zero-stock SKU exists for it (CAT04).

begin;

-- ---------------------------------------------------------------- categories
insert into categories (name, slug) values
    ('Rings',     'rings'),
    ('Chains',    'chains'),
    ('Bracelets', 'bracelets'),
    ('Earrings',  'earrings')
on conflict (slug) do nothing;

insert into categories (parent_id, name, slug)
select p.id, v.name, v.slug
from (values ('rings',  'Band Rings',   'band-rings'),
             ('chains', 'Cuban Chains', 'cuban-chains')) as v(parent_slug, name, slug)
join categories p on p.slug = v.parent_slug
on conflict (slug) do nothing;

-- ------------------------------------------------------------------ products
-- All created as drafts; publishing happens after their SKUs exist (publish guard).
insert into products (category_id, name, slug, description, material_grade, waterproof)
select c.id, v.name, v.slug, v.description, v.material_grade, v.waterproof
from (values
    ('band-rings',   'Classic 316L Band Ring',   'classic-316l-band-ring',
     'Everyday band ring in 316L steel. PVD finish that survives showers and the gym.', '316L Surgical Steel', true),
    ('cuban-chains', 'Cuban Link Chain',          'cuban-link-chain',
     'Heavy Cuban link chain, tarnish-free 316L steel.',                                '316L Surgical Steel', true),
    ('earrings',     'Minimalist Stud Earrings',  'minimalist-stud-earrings',
     'Small round studs for daily wear. One size, one finish.',                         '316L Surgical Steel', true),
    ('bracelets',    'Twisted Rope Bracelet',     'twisted-rope-bracelet',
     'Draft: photos and sizes are not ready yet, so it has no SKU.',                    '316L Surgical Steel', true)
) as v(category_slug, name, slug, description, material_grade, waterproof)
join categories c on c.slug = v.category_slug
on conflict (slug) do nothing;

-- ------------------------------------------------------------------ variants
insert into variants (product_id, option_values)
select p.id, v.opts::jsonb
from (values
    ('classic-316l-band-ring', '{"size":"7","finish":"gold-pvd"}'),
    ('classic-316l-band-ring', '{"size":"8","finish":"gold-pvd"}'),
    ('classic-316l-band-ring', '{"size":"8","finish":"black-ip"}'),
    ('classic-316l-band-ring', '{"size":"9","finish":"gold-pvd"}'),
    -- NOT created on purpose: {"size":"7","finish":"black-ip"} (never manufactured)
    ('cuban-link-chain',       '{"length":"20in"}'),
    ('cuban-link-chain',       '{"length":"22in"}')
) as v(product_slug, opts)
join products p on p.slug = v.product_slug
on conflict (product_id, option_values) do nothing;

-- ---------------------------------------------------------------------- skus
insert into skus (product_id, variant_id, code, price, stock_quantity, is_active)
select p.id, va.id, v.code, v.price, v.stock, v.active
from (values
    ('classic-316l-band-ring', '{"size":"7","finish":"gold-pvd"}', 'RING-BAND-7-GLD', 1899.00, 12, true),
    ('classic-316l-band-ring', '{"size":"8","finish":"gold-pvd"}', 'RING-BAND-8-GLD', 1899.00,  9, true),   -- same price as above (allowed)
    ('classic-316l-band-ring', '{"size":"8","finish":"black-ip"}', 'RING-BAND-8-BLK', 2099.00,  0, true),   -- out of stock
    ('classic-316l-band-ring', '{"size":"9","finish":"gold-pvd"}', 'RING-BAND-9-GLD', 1899.00,  4, false),  -- discontinued
    ('cuban-link-chain',       '{"length":"20in"}',                'CHAIN-CUBAN-20',  3499.00, 15, true),
    ('cuban-link-chain',       '{"length":"22in"}',                'CHAIN-CUBAN-22',  3799.00,  6, true)
) as v(product_slug, opts, code, price, stock, active)
join products p  on p.slug = v.product_slug
join variants va on va.product_id = p.id and va.option_values = v.opts::jsonb
on conflict (code) do nothing;

-- product without variants -> one default SKU (variant_id NULL)
insert into skus (product_id, variant_id, code, price, stock_quantity)
select p.id, null, 'EAR-STUD-STD', 799.00, 40
from products p where p.slug = 'minimalist-stud-earrings'
on conflict (code) do nothing;

-- ------------------------------------------------------------------ publish
-- Allowed now because each of these products has at least one active SKU.
update products set status = 'published'
where slug in ('classic-316l-band-ring', 'cuban-link-chain', 'minimalist-stud-earrings')
  and status = 'draft';

commit;
