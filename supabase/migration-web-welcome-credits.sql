-- MY GYM London: every account made on the website gets 2 credits (owner decision 2026-12-01). Needs migration-web-signup.sql.
-- A credit books ONE class or ONE Open Gym hour, in any mix. Given when the email is confirmed, once per email address, ever.
-- Cancelling before the start gives it back (existing refund trigger). Not valid for Kids Gym. A plan that covers the booking is always used first
-- (credits are untouched). Pay-as-you-go and staff credits keep working for classes only.
alter table public.class_credits drop constraint if exists class_credits_source_check;
alter table public.class_credits add constraint class_credits_source_check check (source = any (array['staff', 'payg_cancel', 'system', 'welcome']));

create or replace function public._grant_welcome_credits() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.email_confirmed_at is not null and old.email_confirmed_at is null and new.raw_app_meta_data->>'web_account' = 'true' then
    begin
      if not exists (select 1 from public.class_credits c where c.email = lower(new.email) and c.source = 'welcome') then
        insert into public.class_credits (email, user_id, credits, reason, source, source_ref)
        select lower(new.email), new.id, 1, 'Welcome: free session', 'welcome', 'welcome-' || n || '-' || new.id from generate_series(1, 2) n;
      end if;
    exception when others then
      raise warning 'welcome credits not given: %', sqlerrm;   -- never stop someone confirming their email
    end;
  end if;
  return new;
end $$;
revoke all on function public._grant_welcome_credits() from public, anon, authenticated;
drop trigger if exists grant_welcome_credits on auth.users;
create trigger grant_welcome_credits after update of email_confirmed_at on auth.users for each row execute function public._grant_welcome_credits();

-- may this person book a gym hour with a welcome credit? (asked by the booking function before it touches Wix)
create or replace function public._gym_credit_available(p_email text) returns boolean
language sql stable security definer set search_path = public, auth, pg_temp as $$
  select exists (select 1 from auth.users u where lower(u.email) = lower(coalesce(p_email, '')) and u.raw_app_meta_data->>'web_account' = 'true')
     and exists (select 1 from public.class_credits c where c.email = lower(coalesce(p_email, '')) and c.source = 'welcome' and c.status = 'available' and (c.expires_at is null or c.expires_at >= now()));
$$;
revoke all on function public._gym_credit_available(text) from public, anon, authenticated;

create or replace function public.enforce_booking_rules() returns trigger
language plpgsql security definer set search_path to 'public' as $function$
declare
  c public.classes%rowtype; d date; today date := (now() at time zone 'Europe/London')::date; now_hm text := to_char(now() at time zone 'Europe/London', 'HH24:MI'); taken int; em text; cid uuid; web boolean; gym_credit boolean := false;
begin
  if auth.uid() is null and new.source = 'wix' then return new; end if;
  if auth.uid() is not null then
    new.source := 'app';
    new.wix_booking_id := null;
    new.credit_id := null;          -- a member can never choose this themselves
  end if;
  if new.date !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Invalid date' using errcode = 'P0001'; end if;
  begin d := new.date::date; exception when others then raise exception 'Invalid date' using errcode = 'P0001'; end;
  if d < today then raise exception 'You can''t book a past class' using errcode = 'P0001'; end if;
  if d > today + 60 then raise exception 'You can only book up to 60 days ahead' using errcode = 'P0001'; end if;
  select * into c from public.classes where id = new.class_id and active for update;
  if not found then raise exception 'Class not available' using errcode = 'P0001'; end if;
  if trim(to_char(d, 'Day')) <> c.day_name then raise exception 'That class doesn''t run on this date' using errcode = 'P0001'; end if;
  if exists (select 1 from public.class_cancellations x where x.class_id = new.class_id and x.date = new.date) then
    raise exception '%', case when c.kind = 'gym' then 'That hour has been cancelled' else 'That class has been cancelled' end using errcode = 'P0001';
  end if;
  if d = today and c.start_time <= now_hm then
    raise exception '%', case when c.kind = 'gym' then 'That hour has already started' else 'That class has already started' end using errcode = 'P0001';
  end if;
  if c.kind = 'gym' then
    if not public.is_admin() and not exists (select 1 from public.member_access m where m.user_id = new.user_id and m.gym_access and m.checked_at > now() - interval '24 hours') then
      select lower(u.email) into em from auth.users u where u.id = new.user_id;
      if auth.uid() is not null and public._gym_credit_available(em) then
        gym_credit := true;
      else
        raise exception 'Gym booking is for Gym & Exercise Class members' using errcode = 'P0001';
      end if;
    end if;
  end if;
  select (select count(*) from public.class_bookings where class_id = new.class_id and date = new.date)
       + (select count(*) from public.wix_other_bookings where class_id = new.class_id and date = new.date) into taken;
  if taken >= c.capacity then raise exception 'This class is full' using errcode = 'P0001'; end if;
  -- a gym hour paid with one welcome credit
  if gym_credit then
    update public.class_credits set status = 'used', used_at = now(), used_for = left('Open gym on ' || new.date, 200)
      where id = (select x.id from public.class_credits x where x.email = em and x.source = 'welcome' and x.status = 'available' and (x.expires_at is null or x.expires_at >= now()) order by x.created_at limit 1 for update skip locked)
      returning id into cid;
    if cid is null then raise exception 'You have no credits left. Join a plan, or pay as you go for a gym visit.' using errcode = 'P0001'; end if;
    new.credit_id := cid;
  end if;
  -- classes: a class membership, or one credit (when the switch is on, and ALWAYS for website-made accounts)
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

create or replace function public.my_features() returns jsonb
language plpgsql security definer set search_path to 'public', 'auth', 'pg_temp' as $function$
declare uid uuid := auth.uid(); em text; fp boolean;
begin
  if uid is null then raise exception 'Please sign in.'; end if;
  select lower(email) into em from auth.users where id = uid;
  fp := public._flag_on('friend_pass', em);
  return jsonb_build_object('waitlist', public._flag_on('member_waitlist', em), 'friend_pass', fp, 'referral_code', case when fp then public._my_ref_code(uid) end,
    'class_plan_check', public._flag_on('class_plan_check', em) or public._is_web_account(uid), 'class_plan', public._has_class_plan(em),
    'web_account', public._is_web_account(uid),
    'welcome_credits', (select coalesce(sum(x.credits), 0) from public.class_credits x where x.email = em and x.source = 'welcome' and x.status = 'available' and (x.expires_at is null or x.expires_at >= now())));
end $function$;

-- website accounts have credits, so they do not also get the free-session request form (that would make four)
create or replace function public.my_free_class_eligible() returns jsonb
language plpgsql stable security definer set search_path to 'public', 'auth', 'pg_temp' as $function$
declare uid uuid := auth.uid(); e text; paid boolean; used int; pend int;
begin
  if uid is null then raise exception 'Please sign in.'; end if;
  if public._is_web_account(uid) then return jsonb_build_object('eligible', false, 'remaining', 0, 'used', 0, 'pending', 0, 'used_before', true); end if;
  select lower(email) into e from auth.users where id = uid;
  paid := exists (select 1 from public.wix_orders o where lower(o.email) = e)
       or exists (select 1 from public.class_bookings b where b.user_id = uid)
       or exists (select 1 from public.walkin_bookings w where lower(w.email) = e and w.kind is distinct from 'trial');
  used := greatest(
    (select count(*) from public.form_submissions f where f.form_id in ('free-class', 'trial-class', 'trial-gym') and lower(f.data->>'email') = e and f.status not in ('spam', 'not_now')),
    (select count(*) from public.free_trials t where lower(t.email) = e));
  pend := (select count(*) from public.form_submissions f where f.form_id in ('free-class', 'trial-class', 'trial-gym') and lower(f.data->>'email') = e and f.status in ('new', 'contacted'));
  return jsonb_build_object('eligible', not paid and used < 2, 'remaining', case when paid then 0 else greatest(0, 2 - used) end, 'used', used, 'pending', pend, 'used_before', paid);
end $function$;
notify pgrst, 'reload schema';

-- website accounts get their own emails (confirm link, then "2 free credits"), not the app's welcome email.
-- user_metadata 'news_optin' is only written by the website sign-up and is present the moment the account is inserted; app_metadata can be added a moment later.
create or replace function public.email_hook_welcome() returns trigger
language plpgsql security definer set search_path to 'public', 'extensions', 'pg_temp' as $function$
begin
  if exists (select 1 from auth.users u where u.id = new.id and (u.raw_app_meta_data->>'web_account' = 'true' or u.raw_user_meta_data ? 'news_optin')) then
    return new;
  end if;
  perform public.queue_email('welcome', new.id, null,
    jsonb_build_object('first_name', coalesce(nullif(split_part(trim(coalesce(new.full_name, '')), ' ', 1), ''), 'there')),
    'welcome:' || new.id::text);
  return new;
exception when others then
  return new;
end $function$;
