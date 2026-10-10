-- Migration 0001: Sprint 1 foundation (USERS) + shared helpers
-- Sprint 1 ERD entity USERS. Credentials stay in Supabase Auth (auth.users);
-- public.users holds the application profile and the `role` used for admin checks.

create table public.users (
    id          uuid primary key,
    email       varchar(255) not null,
    full_name   varchar(120),
    phone       varchar(30),
    role        varchar(20)  not null default 'customer',
    created_at  timestamptz  not null default now(),
    constraint users_email_key unique (email),
    constraint users_role_valid check (role in ('customer', 'admin'))
);

-- Shared trigger function: keeps updated_at honest on every UPDATE.
create function public.set_updated_at() returns trigger
language plpgsql as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

alter table public.users enable row level security;

-- Supabase-only wiring. On plain PostgreSQL (local dev / CI) the `auth` schema
-- does not exist, so the DO block below is skipped and the migration still runs.
create function public.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
    insert into public.users (id, email)
    values (new.id, coalesce(new.email, new.id::text || '@no-email.local'))
    on conflict (id) do nothing;
    return new;
end;
$$;

do $$
begin
    if exists (select 1 from information_schema.tables
               where table_schema = 'auth' and table_name = 'users') then
        alter table public.users
            add constraint users_id_fkey
            foreign key (id) references auth.users (id)
            on delete cascade on update cascade;

        execute 'create trigger on_auth_user_created
                 after insert on auth.users
                 for each row execute function public.handle_new_auth_user()';
    end if;
end;
$$;
