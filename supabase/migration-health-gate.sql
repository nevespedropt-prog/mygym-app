-- Website accounts must have done the health check before they can book (owner decision 2026-12-08).
-- The app already requires it for members; this also covers the website and anyone calling the database directly.
create or replace function public._health_ok(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.member_health h
                 where h.user_id = p_user and h.consent_health and h.consented_at > now() - interval '365 days');
$$;
revoke all on function public._health_ok(uuid) from public, anon, authenticated;
grant execute on function public._health_ok(uuid) to service_role;

-- add the check to the booking rules (website accounts only; staff and the Wix sync are not affected)
do $do$
declare d text := pg_get_functiondef('public.enforce_booking_rules()'::regprocedure);
        anchor text := E'  if c.kind = ''gym'' then\n    if not public.is_admin()';
begin
  if position('_health_ok' in d) > 0 then return; end if;
  if position(anchor in d) = 0 then raise exception 'booking rules changed: add the health check by hand'; end if;
  d := replace(d, anchor,
    E'  if auth.uid() is not null and not public.is_admin() and public._is_web_account(new.user_id) and not public._health_ok(new.user_id) then\n'
    || E'    raise exception ''Please complete your health check before booking.'' using errcode = ''P0001'';\n  end if;\n' || anchor);
  execute d;
end $do$;
