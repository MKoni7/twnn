-- Hand-written: triggers, integrity rules, RLS lockdown and privileges.
-- CHECK constraints, partial/expression unique indexes, the order number sequence, the generated
-- haul freight column and per-table ENABLE ROW LEVEL SECURITY are in 0001_schema.sql (generated).

-- ── updated_at ───────────────────────────────────────────────────────────────
create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  for t in
    select c.table_name from information_schema.columns c
    join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'updated_at' and tb.table_type = 'BASE TABLE'
  loop
    execute format('create trigger %I before update on public.%I for each row execute function public.set_updated_at()', t || '_set_updated_at', t);
  end loop;
end $$;
--> statement-breakpoint

-- ── insert-only tables ───────────────────────────────────────────────────────
create or replace function public.reject_mutation() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception '% is insert-only (% rejected)', tg_table_name, tg_op using errcode = 'restrict_violation';
end $$;

create trigger settings_versions_insert_only before update or delete on public.settings_versions
  for each row execute function public.reject_mutation();
create trigger settings_versions_no_truncate before truncate on public.settings_versions
  for each statement execute function public.reject_mutation();
create trigger audit_logs_insert_only before update or delete on public.audit_logs
  for each row execute function public.reject_mutation();
create trigger audit_logs_no_truncate before truncate on public.audit_logs
  for each statement execute function public.reject_mutation();
--> statement-breakpoint

-- ── categories: max depth 2 ──────────────────────────────────────────────────
create or replace function public.categories_check_depth() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if new.parent_id is null then return new; end if;
  if new.parent_id = new.id then
    raise exception 'category cannot be its own parent' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.categories p where p.id = new.parent_id and p.parent_id is not null) then
    raise exception 'category depth is limited to 2 levels' using errcode = 'check_violation';
  end if;
  if exists (select 1 from public.categories c where c.parent_id = new.id) then
    raise exception 'category with children cannot become a subcategory' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger categories_depth before insert or update of parent_id on public.categories
  for each row execute function public.categories_check_depth();
--> statement-breakpoint

-- ── products: search vector ──────────────────────────────────────────────────
create or replace function public.products_set_search_vector() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare cat_names text;
begin
  select string_agg(c.name, ' ') into cat_names
  from public.categories c
  where c.id = new.category_id or c.id = (select parent_id from public.categories where id = new.category_id);
  new.search_vector :=
    setweight(to_tsvector('english', coalesce(new.name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(new.brand, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(cat_names, '')), 'C');
  return new;
end $$;

create trigger products_search_vector before insert or update of name, brand, category_id on public.products
  for each row execute function public.products_set_search_vector();

-- Category rename / re-parent refreshes the vectors of affected products.
create or replace function public.categories_refresh_product_search() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  update public.products set name = name
  where category_id = new.id or category_id in (select id from public.categories where parent_id = new.id);
  return null;
end $$;

create trigger categories_refresh_product_search after update of name, parent_id on public.categories
  for each row execute function public.categories_refresh_product_search();
--> statement-breakpoint

-- ── products: activation rules ───────────────────────────────────────────────
create or replace function public.products_check_activation() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare became_active boolean;
begin
  if new.status <> 'active' then return new; end if;
  became_active := tg_op = 'INSERT' or old.status is distinct from 'active';
  if became_active then
    if not exists (select 1 from public.product_quality_tiers t
                   where t.product_id = new.id and t.active and t.current_price_cents is not null) then
      raise exception 'active product requires at least one active tier with a price' using errcode = 'check_violation';
    end if;
    if not exists (select 1 from public.product_images i where i.product_id = new.id) then
      raise exception 'active product requires at least one image' using errcode = 'check_violation';
    end if;
  end if;
  if new.brand is not null and (became_active or old.brand is distinct from new.brand) then
    if not exists (select 1 from public.product_internal pi where pi.product_id = new.id and pi.brand_attested_at is not null) then
      raise exception 'branded product requires brand attestation before activation' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

create trigger products_activation before insert or update of status, brand on public.products
  for each row execute function public.products_check_activation();
--> statement-breakpoint

-- ── order_items: pricing snapshot freeze once paid ───────────────────────────
-- Writable while the order is request_submitted / quote_confirmed / awaiting_payment (and
-- quote_expired, which can be re-issued). Frozen for paid, ready, completed and for orders
-- cancelled after payment. Mutable after freeze: fulfillment_status, fulfillment_updated_at,
-- cancelled_reason (and updated_at).
create or replace function public.order_items_freeze() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare o record; frozen boolean; target uuid;
begin
  target := case when tg_op = 'INSERT' then new.order_id else old.order_id end;
  select status, paid_at into o from public.orders where id = target;
  frozen := o.status in ('paid', 'ready', 'completed') or (o.status = 'cancelled' and o.paid_at is not null);
  if not frozen then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op in ('INSERT', 'DELETE') then
    raise exception 'order items of a paid order are frozen (% rejected)', tg_op using errcode = 'restrict_violation';
  end if;
  if (new.order_id, new.line_no, new.product_id, new.tier_id, new.variant_id, new.quantity,
      new.product_name, new.tier_display_name, new.size, new.colour, new.image_key,
      new.unit_price_cents, new.line_total_cents, new.recommended_unit_price_cents,
      new.est_unit_cost_fen, new.est_unit_domestic_fen, new.pricing_fx_rate,
      new.est_unit_acquisition_cents, new.value_tier, new.markup_rate, new.min_profit_cents,
      new.est_unit_weight_g, new.weight_source, new.primary_source_id, new.settings_version_id)
     is distinct from
     (old.order_id, old.line_no, old.product_id, old.tier_id, old.variant_id, old.quantity,
      old.product_name, old.tier_display_name, old.size, old.colour, old.image_key,
      old.unit_price_cents, old.line_total_cents, old.recommended_unit_price_cents,
      old.est_unit_cost_fen, old.est_unit_domestic_fen, old.pricing_fx_rate,
      old.est_unit_acquisition_cents, old.value_tier, old.markup_rate, old.min_profit_cents,
      old.est_unit_weight_g, old.weight_source, old.primary_source_id, old.settings_version_id)
  then
    raise exception 'pricing snapshot of a paid order item is immutable' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;

create trigger order_items_freeze before insert or update or delete on public.order_items
  for each row execute function public.order_items_freeze();
--> statement-breakpoint

-- ── reviews: completed orders only ───────────────────────────────────────────
create or replace function public.reviews_check_eligibility() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if not exists (
    select 1 from public.order_items oi join public.orders o on o.id = oi.order_id
    where oi.id = new.order_item_id and o.status = 'completed'
      and oi.fulfillment_status not in ('cancelled', 'refunded')
  ) then
    raise exception 'reviews are only allowed for non-cancelled items of completed orders' using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger reviews_eligibility before insert or update of order_item_id on public.reviews
  for each row execute function public.reviews_check_eligibility();
--> statement-breakpoint

-- ── purchasing batch quantity ≤ order item quantity ──────────────────────────
create or replace function public.batch_items_check_quantity() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare item_qty int; other_qty int;
begin
  if new.status = 'cancelled' then return new; end if;
  select quantity into item_qty from public.order_items where id = new.order_item_id for update;
  select coalesce(sum(quantity), 0) into other_qty from public.purchasing_batch_items
  where order_item_id = new.order_item_id and status <> 'cancelled' and id <> new.id;
  if other_qty + new.quantity > item_qty then
    raise exception 'batched quantity (%) exceeds order item quantity (%)', other_qty + new.quantity, item_qty
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

create trigger batch_items_quantity before insert or update of quantity, status, order_item_id on public.purchasing_batch_items
  for each row execute function public.batch_items_check_quantity();
--> statement-breakpoint

-- ── RLS lockdown ─────────────────────────────────────────────────────────────
-- Every table has RLS enabled and NO policies for anon/authenticated. The loop is a safety net for
-- any table created without .enableRLS(); later migrations must enable RLS for their own tables.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;
