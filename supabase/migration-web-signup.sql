-- MY GYM London: people without a plan may create an account on the website (written 2026-12-01, owner decision).
-- DORMANT: nothing changes until app_flags 'web_signup' is set to 'test' (listed emails only) or 'on'. Needs migration-class-plan-check.sql.
-- An account made this way carries app_metadata.web_account = true (only the server can write app_metadata; the person cannot change it).
-- Rules for such an account, ALWAYS, even while the 'class_plan_check' switch is off:
--   * a class needs an active plan that includes classes, or one class credit
--   * Kids Gym needs an active Kids Gym plan
--   * the Open Gym already needs a gym plan (unchanged)
-- Existing accounts have no such mark, so nothing changes for them.
insert into public.app_flags (key, mode, test_emails) values ('web_signup', 'off', array['nevespedro.pt@gmail.com']) on conflict (key) do nothing;

create or replace function public._is_web_account(p_user uuid) returns boolean
language sql stable security definer set search_path = public, auth, pg_temp as $$
  select coalesce((select u.raw_app_meta_data->>'web_account' = 'true' from auth.users u where u.id = p_user), false);
$$;
revoke all on function public._is_web_account(uuid) from public, anon, authenticated;

create or replace function public._has_kids_plan(p_email text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.wix_orders o where lower(o.email) = lower(coalesce(p_email, '')) and o.status = 'ACTIVE' and o.plan_name ~* 'kids')
      or exists (select 1 from public.manual_members m where lower(m.email) = lower(coalesce(p_email, '')) and m.plan_name ~* 'kids' and m.start_date <= current_date);
$$;
revoke all on function public._has_kids_plan(text) from public, anon, authenticated;

-- the website asks how the sign-up form should look: 'off', 'test' or 'on' (says nothing about any person)
create or replace function public.web_signup_mode() returns text
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select mode from public.app_flags where key = 'web_signup'), 'off');
$$;
revoke all on function public.web_signup_mode() from public;
grant execute on function public.web_signup_mode() to anon, authenticated;

create or replace function public.enforce_booking_rules() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare
  c public.classes%rowtype;
  d date;
  today date := (now() at time zone 'Europe/London')::date;
  now_hm text := to_char(now() at time zone 'Europe/London', 'HH24:MI');
  taken int;
  em text;
  cid uuid;
  web boolean;
begin
  if auth.uid() is null and new.source = 'wix' then
    return new;
  end if;
  if auth.uid() is not null then
    new.source := 'app';
    new.wix_booking_id := null;
    new.credit_id := null;          -- a member can never choose this themselves
  end if;

  if new.date !~ '^\d{4}-\d{2}-\d{2}$' then
    raise exception 'Invalid date' using errcode = 'P0001';
  end if;
  begin d := new.date::date; exception when others then
    raise exception 'Invalid date' using errcode = 'P0001';
  end;
  if d < today then raise exception 'You can''t book a past class' using errcode = 'P0001'; end if;
  if d > today + 60 then raise exception 'You can only book up to 60 days ahead' using errcode = 'P0001'; end if;

  select * into c from public.classes where id = new.class_id and active for update;
  if not found then raise exception 'Class not available' using errcode = 'P0001'; end if;
  if trim(to_char(d, 'Day')) <> c.day_name then
    raise exception 'That class doesn''t run on this date' using errcode = 'P0001';
  end if;

  if exists (select 1 from public.class_cancellations x where x.class_id = new.class_id and x.date = new.date) then
    raise exception '%', case when c.kind = 'gym' then 'That hour has been cancelled' else 'That class has been cancelled' end using errcode = 'P0001';
  end if;

  if d = today and c.start_time <= now_hm then
    raise exception '%', case when c.kind = 'gym' then 'That hour has already started' else 'That class has already started' end
      using errcode = 'P0001';
  end if;

  if c.kind = 'gym' then
    if not public.is_admin() and not exists (
      select 1 from public.member_access m
      where m.user_id = new.user_id and m.gym_access and m.checked_at > now() - interval '24 hours'
    ) then
      raise exception 'Gym booking is for Gym & Exercise Class members' using errcode = 'P0001';
    end if;
  end if;

  select (select count(*) from public.class_bookings where class_id = new.class_id and date = new.date)
       + (select count(*) from public.wix_other_bookings where class_id = new.class_id and date = new.date)
    into taken;
  if taken >= c.capacity then raise exception 'This class is full' using errcode = 'P0001'; end if;

  -- classes: a class membership, or one class credit (when the switch is on, and ALWAYS for website-made accounts)
  if auth.uid() is not null and c.kind = 'class' and not public.is_admin() then
    select lower(u.email) into em from auth.users u where u.id = new.user_id;
    web := public._is_web_account(new.user_id);
    if c.name = 'Kids Gym' then
      if web and not public._has_kids_plan(em) then
        raise exception 'Kids Gym is booked with a Kids Gym plan. See our memberships, or pay as you go on our website.' using errcode = 'P0001';
      end if;
    elsif (web or public._flag_on('class_plan_check', em)) and not public._has_class_plan(em) then
      cid := public.consume_class_credit(em, c.name || ' on ' || new.date, null);
      if cid is null then
        raise exception 'Classes are for members. Join a plan, or use a class credit if you have one. Paid as you go? Book on our website.' using errcode = 'P0001';
      end if;
      new.credit_id := cid;
    end if;
  end if;
  return new;
end $function$;

-- used by the booking function BEFORE it touches Wix, so a refused booking never appears in Wix at all
create or replace function public._class_booking_allowed(p_email text) returns boolean
language sql stable security definer set search_path = public, auth, pg_temp as $$
  select (not public._flag_on('class_plan_check', p_email)
          and not exists (select 1 from auth.users u where lower(u.email) = lower(coalesce(p_email, '')) and u.raw_app_meta_data->>'web_account' = 'true'))
      or public._has_class_plan(p_email)
      or exists (select 1 from public.class_credits c where c.email = lower(coalesce(p_email, '')) and c.status = 'available' and (c.expires_at is null or c.expires_at >= now()));
$$;
revoke all on function public._class_booking_allowed(text) from public, anon, authenticated;

create or replace function public.my_features() returns jsonb
language plpgsql security definer set search_path to 'public', 'auth', 'pg_temp' as $function$
declare uid uuid := auth.uid(); em text; fp boolean;
begin
  if uid is null then raise exception 'Please sign in.'; end if;
  select lower(email) into em from auth.users where id = uid;
  fp := public._flag_on('friend_pass', em);
  return jsonb_build_object('waitlist', public._flag_on('member_waitlist', em), 'friend_pass', fp, 'referral_code', case when fp then public._my_ref_code(uid) end,
    'class_plan_check', public._flag_on('class_plan_check', em) or public._is_web_account(uid), 'class_plan', public._has_class_plan(em));
end $function$;

-- is the signed-in person a website-only account without a plan? (the member app uses this to stay members-only)
create or replace function public.my_app_access() returns boolean
language plpgsql stable security definer set search_path = public, auth, pg_temp as $$
declare uid uuid := auth.uid(); em text;
begin
  if uid is null then raise exception 'Please sign in.'; end if;
  if not public._is_web_account(uid) or exists (select 1 from public.profiles where id = uid and is_admin) or exists (select 1 from public.staff where user_id = uid) then return true; end if;
  select lower(email) into em from auth.users where id = uid;
  return exists (select 1 from public.wix_orders o where lower(o.email) = em and o.status = 'ACTIVE' and o.plan_name !~* 'payg|pay as you go')
      or exists (select 1 from public.manual_members m where lower(m.email) = em and m.plan_name !~* 'payg|pay as you go' and m.start_date <= current_date);
end $$;
revoke all on function public.my_app_access() from public, anon;
grant execute on function public.my_app_access() to authenticated;
notify pgrst, 'reload schema';
