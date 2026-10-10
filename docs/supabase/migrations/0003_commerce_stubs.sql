-- Migration 0003: Sprint 1 commerce entities, connected to the Sprint 2 catalog.
-- STUBS ONLY. No API, no checkout logic (Sprint 3+). They exist so that the
-- foreign-key / delete policies toward SKUs are real, documented and testable.
--
-- Change vs Sprint 1 ERD: cart_items / order_items point to SKUS (the sellable unit),
-- not PRODUCTS, because price and stock now live on the SKU.

create table public.cart_items (
    id        integer generated always as identity primary key,
    user_id   uuid        not null references public.users (id)
                  on delete cascade on update cascade,
    sku_id    integer     not null references public.skus (id)
                  on delete cascade on update cascade,   -- a cart is transient: drop lines of a deleted SKU
    quantity  integer     not null default 1,
    added_at  timestamptz not null default now(),
    constraint cart_items_quantity_positive check (quantity > 0),
    constraint cart_items_user_sku_key unique (user_id, sku_id)
);
create index cart_items_sku_id_idx on public.cart_items (sku_id);

create table public.orders (
    id                 integer generated always as identity primary key,
    user_id            uuid          not null references public.users (id)
                           on delete restrict on update cascade,
    total_amount       numeric(12,2) not null,
    status             varchar(20)   not null default 'pending',
    shipping_address   varchar(500),
    stripe_payment_id  varchar(120),
    created_at         timestamptz   not null default now(),
    constraint orders_total_non_negative check (total_amount >= 0),
    constraint orders_status_valid check
        (status in ('pending', 'processing', 'shipped', 'delivered', 'cancelled'))
);

create table public.order_items (
    id            integer generated always as identity primary key,
    order_id      integer       not null references public.orders (id)
                      on delete cascade on update cascade,
    sku_id        integer       not null references public.skus (id)
                      on delete restrict on update cascade,   -- sold SKUs can never be hard-deleted
    product_name  varchar(120)  not null,                     -- snapshots: history survives catalog edits
    sku_code      varchar(40)   not null,
    quantity      integer       not null,
    unit_price    numeric(12,2) not null,
    constraint order_items_quantity_positive check (quantity > 0),
    constraint order_items_price_non_negative check (unit_price >= 0)
);
create index order_items_order_id_idx on public.order_items (order_id);
create index order_items_sku_id_idx   on public.order_items (sku_id);

alter table public.cart_items  enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;
-- Owner-only RLS policies (user_id = auth.uid()) arrive with the cart/checkout sprint.
