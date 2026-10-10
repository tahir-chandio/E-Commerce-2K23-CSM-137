-- Migration 0002: Sprint 2 catalog foundation
-- categories -> products -> variants -> skus  (+ assets schema)
-- Custom SQLSTATE codes raised by the business-rule triggers:
--   CT001 category cycle              CT002 active category under inactive parent
--   CT003 published needs active SKU  CT004 SKU/variant combination rule
--   CT005 variant option keys mismatch

-- ---------------------------------------------------------------- categories
create table public.categories (
    id          integer generated always as identity primary key,
    parent_id   integer references public.categories (id)
                    on delete restrict on update cascade,
    name        varchar(80)  not null,
    slug        varchar(80)  not null,
    is_active   boolean      not null default true,
    created_at  timestamptz  not null default now(),
    updated_at  timestamptz  not null default now(),
    constraint categories_slug_key        unique (slug),
    constraint categories_slug_format     check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    constraint categories_name_not_blank  check (length(btrim(name)) > 0),
    constraint categories_no_self_parent  check (parent_id is null or parent_id <> id)
);
create index categories_parent_id_idx on public.categories (parent_id);

-- Cycle prevention + "no active child under an inactive parent".
create function public.categories_guard() returns trigger
language plpgsql as $$
declare
    cur       integer;
    hops      integer := 0;
    p_active  boolean;
begin
    if new.parent_id is null then
        return new;
    end if;

    -- Walk up the ancestor chain; meeting the row itself means it would become its own ancestor.
    cur := new.parent_id;
    while cur is not null loop
        if cur = new.id then
            raise exception 'category % cannot become its own ancestor', new.id
                using errcode = 'CT001';
        end if;
        select parent_id into cur from public.categories where id = cur;
        hops := hops + 1;
        if hops > 100 then
            raise exception 'category tree too deep or corrupted' using errcode = 'CT001';
        end if;
    end loop;

    select is_active into p_active from public.categories where id = new.parent_id;
    -- A missing parent is left to the foreign key to report (it runs after this trigger).
    if found and new.is_active and not p_active then
        raise exception 'an active category cannot sit under an inactive parent'
            using errcode = 'CT002';
    end if;
    return new;
end;
$$;

create trigger categories_guard_trg
    before insert or update of parent_id, is_active on public.categories
    for each row execute function public.categories_guard();

-- Deactivating a parent deactivates every descendant (same transaction).
create function public.categories_cascade_deactivate() returns trigger
language plpgsql as $$
begin
    with recursive d as (
        select id from public.categories where parent_id = new.id
        union all
        select c.id from public.categories c join d on c.parent_id = d.id
    )
    update public.categories set is_active = false
    where id in (select id from d) and is_active;
    return null;
end;
$$;

create trigger categories_cascade_deactivate_trg
    after update of is_active on public.categories
    for each row
    when (old.is_active and not new.is_active)
    execute function public.categories_cascade_deactivate();

create trigger categories_updated_at before update on public.categories
    for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------- products
-- Specification decision: validated JSONB on products (flat object of scalars, max 20 keys).
create function public.is_valid_specifications(s jsonb) returns boolean
language sql immutable as $$
    select jsonb_typeof(s) = 'object'
       and (select count(*) from jsonb_object_keys(s)) <= 20
       and not exists (select 1 from jsonb_each(s) e
                       where jsonb_typeof(e.value) not in ('string', 'number', 'boolean'))
$$;

create table public.products (
    id              integer generated always as identity primary key,
    category_id     integer      not null references public.categories (id)
                        on delete restrict on update cascade,
    name            varchar(120) not null,
    slug            varchar(100) not null,
    description     text         not null default '',
    material_grade  varchar(60),
    waterproof      boolean      not null default false,
    specifications  jsonb        not null default '{}'::jsonb,
    status          varchar(12)  not null default 'draft',
    created_at      timestamptz  not null default now(),
    updated_at      timestamptz  not null default now(),
    constraint products_slug_key         unique (slug),
    constraint products_slug_format      check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
    constraint products_name_not_blank   check (length(btrim(name)) > 0),
    constraint products_status_valid     check (status in ('draft', 'published', 'archived')),
    constraint products_specs_valid      check (public.is_valid_specifications(specifications))
);
create index products_category_id_idx on public.products (category_id);
create index products_status_idx      on public.products (status);

create trigger products_updated_at before update on public.products
    for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------- variants
-- A variant is one *valid* combination of option values, e.g. {"size":"8","finish":"gold-pvd"}.
-- A combination that is not sold simply has no row (CAT04): no fake / zero-stock SKU.
create function public.is_valid_option_values(o jsonb) returns boolean
language sql immutable as $$
    select jsonb_typeof(o) = 'object'
       and (select count(*) from jsonb_object_keys(o)) between 1 and 4
       and not exists (select 1 from jsonb_each(o) e
                       where jsonb_typeof(e.value) <> 'string'
                          or length(btrim(e.value #>> '{}')) = 0
                          or e.key !~ '^[a-z][a-z0-9_]*$')
$$;

create table public.variants (
    id             integer generated always as identity primary key,
    product_id     integer     not null references public.products (id)
                       on delete cascade on update cascade,
    option_values  jsonb       not null,
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now(),
    constraint variants_option_values_valid check (public.is_valid_option_values(option_values)),
    constraint variants_product_option_values_key unique (product_id, option_values),
    constraint variants_id_product_key unique (id, product_id)  -- target of composite FKs from skus/assets
);

-- skus is created below; the guard only runs at INSERT time, after both tables exist.
create function public.variants_guard() returns trigger
language plpgsql as $$
declare
    my_keys    text[];
    other_keys text[];
begin
    -- (1) A product with a variant-less default SKU cannot start having variants.
    if exists (select 1 from public.skus where product_id = new.product_id and variant_id is null) then
        raise exception 'product % already has a default SKU without a variant', new.product_id
            using errcode = 'CT004';
    end if;

    -- (2) All variants of one product must use the same option keys.
    select array_agg(k order by k) into my_keys from jsonb_object_keys(new.option_values) k;
    select array_agg(k order by k) into other_keys
    from jsonb_object_keys((select v.option_values from public.variants v
                            where v.product_id = new.product_id and v.id <> new.id
                            limit 1)) k;
    if other_keys is not null and other_keys is distinct from my_keys then
        raise exception 'option keys % do not match the product''s existing variants %',
            my_keys, other_keys using errcode = 'CT005';
    end if;
    return new;
end;
$$;

create trigger variants_updated_at before update on public.variants
    for each row execute function public.set_updated_at();

-- --------------------------------------------------------------------- skus
create table public.skus (
    id              integer generated always as identity primary key,
    product_id      integer       not null references public.products (id)
                        on delete cascade on update cascade,
    variant_id      integer,
    code            varchar(40)   not null,
    price           numeric(12,2) not null,
    currency        char(3)       not null default 'PKR',
    stock_quantity  integer       not null default 0,
    is_active       boolean       not null default true,
    created_at      timestamptz   not null default now(),
    updated_at      timestamptz   not null default now(),
    constraint skus_code_key             unique (code),
    constraint skus_code_format          check (code ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$'),
    constraint skus_price_positive       check (price > 0),
    constraint skus_stock_non_negative   check (stock_quantity >= 0),
    -- the variant must belong to the same product; NULL variant_id = product has no variants
    constraint skus_variant_fkey foreign key (variant_id, product_id)
        references public.variants (id, product_id) on delete cascade on update cascade
);
create index skus_product_id_idx on public.skus (product_id);
create index skus_variant_id_idx on public.skus (variant_id);
-- at most one default SKU for a product that has no variants
create unique index skus_one_default_per_product on public.skus (product_id) where variant_id is null;

create trigger variants_guard_trg before insert on public.variants
    for each row execute function public.variants_guard();

create function public.skus_guard() returns trigger
language plpgsql as $$
declare
    p_status text;
begin
    if tg_op in ('INSERT', 'UPDATE') then
        -- A product that has variants must attach every SKU to one of them (CAT04).
        if new.variant_id is null
           and exists (select 1 from public.variants where product_id = new.product_id) then
            raise exception 'product % has variants; the SKU must reference a variant', new.product_id
                using errcode = 'CT004';
        end if;
    end if;

    -- A published product must always keep at least one active (sellable) SKU.
    if (tg_op = 'DELETE' and old.is_active)
       or (tg_op = 'UPDATE' and old.is_active and not new.is_active) then
        select status into p_status from public.products where id = old.product_id;
        -- p_status is NULL when the product itself is being deleted (cascade): allow.
        if p_status = 'published'
           and not exists (select 1 from public.skus
                           where product_id = old.product_id and is_active and id <> old.id) then
            raise exception 'published product % must keep at least one active SKU', old.product_id
                using errcode = 'CT003';
        end if;
    end if;

    if tg_op = 'DELETE' then
        return old;
    end if;
    return new;
end;
$$;

create trigger skus_guard_trg before insert or update or delete on public.skus
    for each row execute function public.skus_guard();
create trigger skus_updated_at before update on public.skus
    for each row execute function public.set_updated_at();

-- A product can only become `published` if it already has an active SKU.
create function public.products_publish_guard() returns trigger
language plpgsql as $$
begin
    if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
        if not exists (select 1 from public.skus where product_id = new.id and is_active) then
            raise exception 'product % needs at least one active SKU before it can be published', new.id
                using errcode = 'CT003';
        end if;
    end if;
    return new;
end;
$$;

create trigger products_publish_guard_trg
    before insert or update of status on public.products
    for each row execute function public.products_publish_guard();

-- ------------------------------------------------------------------- assets
-- SCHEMA ONLY in Sprint 2. Upload / storage handling belongs to Sprint 3.
create table public.assets (
    id          integer generated always as identity primary key,
    product_id  integer      not null references public.products (id)
                    on delete cascade on update cascade,
    variant_id  integer,
    storage_key varchar(300) not null,
    role        varchar(20)  not null default 'gallery',
    alt_text    varchar(200) not null default '',
    sort_order  integer      not null default 0,
    created_at  timestamptz  not null default now(),
    constraint assets_role_valid   check (role in ('primary', 'gallery', 'swatch')),
    constraint assets_sort_order   check (sort_order >= 0),
    constraint assets_variant_fkey foreign key (variant_id, product_id)
        references public.variants (id, product_id) on delete set null (variant_id) on update cascade
);
create index assets_product_sort_idx on public.assets (product_id, sort_order);
create unique index assets_one_primary_per_product on public.assets (product_id) where role = 'primary';

-- ------------------------------------------------- availability (read helper)
-- How a SKU is represented to readers: in_stock | out_of_stock | unavailable.
create view public.sku_availability as
select s.id as sku_id, s.code, s.product_id, s.variant_id, s.price, s.currency,
       s.stock_quantity,
       case when not s.is_active      then 'unavailable'
            when s.stock_quantity = 0 then 'out_of_stock'
            else 'in_stock' end as availability
from public.skus s;

-- ---------------------------------------------------------------------- RLS
-- RLS on, no policies: Supabase's anon/authenticated roles (PostgREST) cannot touch
-- catalog tables yet. The admin API connects server-side with DATABASE_URL.
-- Public read policies are Sprint 3 work.
alter table public.categories enable row level security;
alter table public.products   enable row level security;
alter table public.variants   enable row level security;
alter table public.skus       enable row level security;
alter table public.assets     enable row level security;
