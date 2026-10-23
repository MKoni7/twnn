-- Once an order has been paid its estimate and quote figures are immutable (DATABASE.md snapshot rules).
-- There is no admin re-open path yet; add an explicit one (and relax this) when it exists.
create or replace function public.orders_freeze_paid_figures() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if old.paid_at is not null and (
    (new.est_subtotal_cents, new.est_logistics_cents, new.est_total_cents, new.est_weight_g,
     new.quoted_subtotal_cents, new.quoted_logistics_cents, new.adjustments_total_cents, new.quoted_total_cents)
    is distinct from
    (old.est_subtotal_cents, old.est_logistics_cents, old.est_total_cents, old.est_weight_g,
     old.quoted_subtotal_cents, old.quoted_logistics_cents, old.adjustments_total_cents, old.quoted_total_cents)
  ) then
    raise exception 'estimate and quote figures of a paid order are immutable' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger orders_freeze_paid_figures before update on public.orders
  for each row execute function public.orders_freeze_paid_figures();
