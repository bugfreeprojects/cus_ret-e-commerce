create extension if not exists pgcrypto;

create table if not exists public.users (
    id uuid primary key references auth.users (id) on delete cascade,
    email text not null unique,
    full_name text not null,
    role text not null check (role in ('customer', 'retailer')),
    created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.products (
    id uuid primary key default gen_random_uuid(),
    sku text not null unique,
    name text not null,
    category text not null,
    description text not null,
    image_url text,
    active boolean not null default true,
    created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.sellers (
    id uuid primary key default gen_random_uuid(),
    product_id uuid not null references public.products (id) on delete cascade,
    retailer_user_id uuid not null references public.users (id) on delete cascade,
    seller_name text not null,
    price numeric(12,2) not null check (price >= 0),
    delivery_days integer not null check (delivery_days >= 1 and delivery_days <= 60),
    rating numeric(3,1) not null check (rating >= 0 and rating <= 5),
    stock integer not null check (stock >= 0),
    active boolean not null default true,
    created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.cart_items (
    id uuid primary key default gen_random_uuid(),
    customer_user_id uuid not null references public.users (id) on delete cascade,
    product_id uuid not null references public.products (id) on delete cascade,
    seller_id uuid not null references public.sellers (id) on delete cascade,
    quantity integer not null check (quantity >= 1 and quantity <= 50),
    created_at timestamptz not null default timezone('utc', now()),
    unique (customer_user_id, product_id, seller_id)
);

create table if not exists public.orders (
    id uuid primary key default gen_random_uuid(),
    customer_user_id uuid not null references public.users (id) on delete cascade,
    status text not null check (status in ('pending', 'payment_pending', 'paid', 'failed', 'cancelled')) default 'pending',
    total_amount numeric(12,2) not null check (total_amount >= 0),
    currency text not null default 'usd',
    payment_provider text,
    payment_order_id text,
    payment_id text,
    line_items jsonb not null default '[]'::jsonb,
    shipping_address jsonb not null,
    created_at timestamptz not null default timezone('utc', now())
);

alter table public.orders add column if not exists payment_provider text;
alter table public.orders add column if not exists payment_order_id text;
alter table public.orders add column if not exists payment_id text;
do $$
begin
    if exists (
        select 1
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'orders'
          and column_name = 'payment_intent_id'
    ) then
        update public.orders
        set payment_order_id = payment_intent_id
        where payment_order_id is null and payment_intent_id is not null;
    end if;
end $$;

create index if not exists idx_products_category on public.products (category);
create index if not exists idx_sellers_product_id on public.sellers (product_id);
create index if not exists idx_sellers_retailer_user_id on public.sellers (retailer_user_id);
create index if not exists idx_cart_items_customer_user_id on public.cart_items (customer_user_id);
create index if not exists idx_orders_customer_user_id on public.orders (customer_user_id);
create unique index if not exists idx_orders_payment_order_id on public.orders (payment_order_id) where payment_order_id is not null;

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    insert into public.users (id, email, full_name, role)
    values (
        new.id,
        coalesce(new.email, ''),
        coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, 'user'), '@', 1)),
        coalesce(new.raw_user_meta_data ->> 'role', 'customer')
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_auth_user();

alter table public.users enable row level security;
alter table public.products enable row level security;
alter table public.sellers enable row level security;
alter table public.cart_items enable row level security;
alter table public.orders enable row level security;

create policy "Users can read own profile"
on public.users
for select
to authenticated
using (auth.uid() = id);

create policy "Products are visible to everyone"
on public.products
for select
to anon, authenticated
using (active = true);

create policy "Retailers can manage their own sellers"
on public.sellers
for all
to authenticated
using (auth.uid() = retailer_user_id)
with check (auth.uid() = retailer_user_id);

create policy "Active sellers are visible to marketplace users"
on public.sellers
for select
to anon, authenticated
using (active = true);

create policy "Customers manage only their own cart"
on public.cart_items
for all
to authenticated
using (auth.uid() = customer_user_id)
with check (auth.uid() = customer_user_id);

create policy "Customers create and read only their own orders"
on public.orders
for select
to authenticated
using (auth.uid() = customer_user_id);

create policy "Customers insert only their own orders"
on public.orders
for insert
to authenticated
with check (auth.uid() = customer_user_id);

create policy "Customers update only their own pending orders"
on public.orders
for update
to authenticated
using (auth.uid() = customer_user_id)
with check (auth.uid() = customer_user_id);
