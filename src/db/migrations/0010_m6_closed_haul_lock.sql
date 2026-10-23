-- M6: a closed haul's cost figures and unit list are locked (ORDER_LIFECYCLE §7). Re-opening is a status change
-- (closed -> arrived), done by the admin service with an audit entry; only then can costs be edited again.
create or replace function public.hauls_lock_closed() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if old.status = 'closed' and new.status = 'closed' and (
    (new.route_id, new.cost_currency, new.initial_freight_minor, new.refund_minor, new.actual_fx_to_cad_rate,
     new.final_freight_cad_cents, new.other_direct_costs_cents)
    is distinct from
    (old.route_id, old.cost_currency, old.initial_freight_minor, old.refund_minor, old.actual_fx_to_cad_rate,
     old.final_freight_cad_cents, old.other_direct_costs_cents)
  ) then
    raise exception 'cost figures of a closed haul are locked; re-open the haul to edit them' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
--> statement-breakpoint
create trigger hauls_lock_closed before update on public.hauls
  for each row execute function public.hauls_lock_closed();
--> statement-breakpoint

create or replace function public.haul_children_lock_closed() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  -- Check the old and the new haul: moving a row out of a closed haul is as much a change to it as adding one.
  if exists (
    select 1 from public.hauls h
    where h.status = 'closed'
      and h.id in (case when tg_op <> 'INSERT' then old.haul_id end, case when tg_op <> 'DELETE' then new.haul_id end)
  ) then
    raise exception 'a closed haul is locked; re-open the haul to change its services or units' using errcode = 'restrict_violation';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
--> statement-breakpoint
create trigger haul_services_lock_closed before insert or update or delete on public.haul_services
  for each row execute function public.haul_children_lock_closed();
--> statement-breakpoint
create trigger haul_items_lock_closed before insert or update or delete on public.haul_items
  for each row execute function public.haul_children_lock_closed();
