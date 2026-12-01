-- A paid "PAYG Gym Visit" (2026-12-01) becomes one gym hour that can be booked on the website or in the app, valid 7 days,
-- the same time Wix gives it. It is stored as a credit with source 'payg_gym' and can only be used for the gym.
alter table public.class_credits drop constraint if exists class_credits_source_check;
alter table public.class_credits add constraint class_credits_source_check check (source = any (array['staff', 'payg_cancel', 'system', 'welcome', 'payg_gym']));

create or replace function public._payg_gym_pass() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.email is null or new.plan_name !~* '^\s*payg gym' or new.last_payment_status is distinct from 'PAID' or new.status not in ('ACTIVE', 'ENDED') then return new; end if;
  -- only a payment just made, never old copies
  if new.cycle_started is null or new.cycle_started < now() - interval '7 days' then return new; end if;
  if exists (select 1 from public.class_credits c where c.source = 'payg_gym' and c.source_ref = new.order_id) then return new; end if;
  insert into public.class_credits (email, credits, reason, source, source_ref, status, expires_at)
  values (lower(btrim(new.email)), 1, 'Paid gym visit (pay as you go)', 'payg_gym', new.order_id, 'available', new.cycle_started + interval '7 days');
  return new;
exception when others then
  return new;
end $$;
revoke all on function public._payg_gym_pass() from public, anon, authenticated;
drop trigger if exists wix_orders_payg_gym on public.wix_orders;
create trigger wix_orders_payg_gym after insert or update of status, last_payment_status on public.wix_orders for each row execute function public._payg_gym_pass();

create or replace function public._gym_credit_available(p_email text) returns boolean
language sql stable security definer set search_path = public, auth, pg_temp as $$
  select exists (select 1 from public.class_credits c where c.email = lower(coalesce(p_email, '')) and c.status = 'available' and (c.expires_at is null or c.expires_at >= now())
    and (c.source = 'payg_gym'
      or (c.source = 'welcome' and exists (select 1 from auth.users u where lower(u.email) = c.email and u.raw_app_meta_data->>'web_account' = 'true'))));
$$;

-- the existing functions are changed in place, one phrase each
do $do$
declare d text; n text;
  procedure_list constant text[][] := array[
    -- a gym hour may be paid with a welcome credit or a paid gym visit (the one that runs out first goes first)
    array['public.enforce_booking_rules()', $a$x.source = 'welcome' and x.status = 'available' and (x.expires_at is null or x.expires_at >= now()) order by x.created_at$a$,
          $b$x.source in ('welcome', 'payg_gym') and x.status = 'available' and (x.expires_at is null or x.expires_at >= now()) order by x.expires_at nulls last, x.created_at$b$],
    -- a paid gym visit can never be spent on a class
    array['public.consume_class_credit(text,text,text)', $a$where email = e and status = 'available'$a$, $b$where email = e and source <> 'payg_gym' and status = 'available'$b$],
    array['public._class_booking_allowed(text)', $a$and c.status = 'available'$a$, $b$and c.source <> 'payg_gym' and c.status = 'available'$b$],
    array['public.my_membership()', $a$from public.class_credits where email = e and status = 'available'$a$, $b$from public.class_credits where email = e and source <> 'payg_gym' and status = 'available'$b$],
    array['public.my_features()', $a$'welcome_credits',$a$, $b$'gym_passes', (select count(*) from public.class_credits x where x.email = em and x.source = 'payg_gym' and x.status = 'available' and (x.expires_at is null or x.expires_at >= now())),
    'welcome_credits',$b$]];
  i int;
begin
  for i in 1 .. array_length(procedure_list, 1) loop
    d := pg_get_functiondef(procedure_list[i][1]::regprocedure);
    if position(procedure_list[i][3] in d) > 0 then continue; end if;
    n := replace(d, procedure_list[i][2], procedure_list[i][3]);
    if n = d then raise exception 'text not found in %', procedure_list[i][1]; end if;
    execute n;
  end loop;
end $do$;
