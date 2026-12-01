-- Member emails that work for both the website and the app (2026-12-01).
-- 1. Website-only accounts (no paid plan) are not let into the app, so their email buttons open the website's "My bookings" page.
-- 2. A new member gets "You are a member" at the moment the 10-minute sync unlocks their access. Switch app_flags 'member_welcome': off | test | on.
-- 3. Wording: nothing tells people they must use the app (email_overrides, editable in the back office).

create or replace function public.queue_email(p_template text, p_user_id uuid, p_to text, p_vars jsonb, p_key text) returns void
language plpgsql security definer set search_path to 'public', 'extensions', 'pg_temp' as $function$
declare secret text; uid uuid := p_user_id; v jsonb := coalesce(p_vars, '{}'::jsonb);
begin
  select (regexp_match(command, 'x-cron-secret\"?\s*[:=]>?\s*\"?''?([A-Za-z0-9_\-]{16,})'))[1] into secret from cron.job where jobname = 'sync-timetable';
  if secret is null then return; end if;
  begin
    if uid is null and coalesce(p_to, '') <> '' then select id into uid from auth.users where lower(email) = lower(btrim(p_to)) limit 1; end if;
    if uid is not null and public._is_web_account(uid)
       and not exists (select 1 from public.profiles where id = uid and is_admin) and not exists (select 1 from public.staff where user_id = uid)
       and not exists (select 1 from auth.users u join public.wix_orders o on lower(o.email) = lower(u.email) where u.id = uid and o.status = 'ACTIVE' and o.plan_name !~* 'payg|pay as you go')
       and not exists (select 1 from auth.users u join public.manual_members m on lower(m.email) = lower(u.email) where u.id = uid and m.plan_name !~* 'payg|pay as you go' and m.start_date <= current_date) then
      -- every template button is "{{app_url}}#something", so this lands on the same section of the website page
      v := v || jsonb_build_object('app_url', case when (select mode from public.app_flags where key = 'web_signup') = 'on'
        then 'https://www.mygymlondon.co.uk/my-bookings.html' else 'https://nevespedropt-prog.github.io/mygym-website-and-backoffice/site/my-bookings.html' end);
    end if;
  exception when others then null;
  end;
  perform net.http_post(
    url := 'https://ldmksxyilykyfnqnuytv.supabase.co/functions/v1/send-email',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', secret),
    body := jsonb_build_object('template', p_template, 'user_id', p_user_id, 'to', p_to, 'vars', v, 'dedupe_key', p_key)
  );
exception when others then
  null;
end $function$;
revoke all on function public.queue_email(text, uuid, text, jsonb, text) from public, anon, authenticated;

insert into public.app_flags (key, mode, test_emails) values ('member_welcome', 'off', array[]::text[]) on conflict (key) do nothing;

create or replace function public._member_welcome() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare m text; t text[]; first text;
begin
  if new.email is null or btrim(new.email) = '' or new.status is distinct from 'ACTIVE' then return new; end if;
  if tg_op = 'UPDATE' then
    if old.status is not distinct from 'ACTIVE' or old.status = 'PAUSED' then return new; end if;
  end if;
  if new.plan_name ~* 'payg|pay as you go' or coalesce(new.cycle_unit, '') = '' then return new; end if;
  -- only a membership that has just started, never the old copies
  if new.cycle_started is null or new.cycle_started < now() - interval '2 days' or new.cycle_started > now() + interval '1 day' or coalesce(new.cycle_index, 0) > 1 then return new; end if;
  -- someone who already has (or just had) another membership is changing plan, not joining
  if exists (select 1 from public.wix_orders o where lower(o.email) = lower(new.email) and o.order_id <> new.order_id and o.status in ('ACTIVE', 'PAUSED') and o.plan_name !~* 'payg|pay as you go') then return new; end if;
  select mode, test_emails into m, t from public.app_flags where key = 'member_welcome';
  m := coalesce(m, 'off');
  if m = 'off' or (m = 'test' and not (lower(new.email) = any (select lower(x) from unnest(coalesce(t, '{}'::text[])) x))) then return new; end if;
  first := coalesce(nullif(btrim(new.first_name), ''), nullif(split_part(coalesce(new.full_name, ''), ' ', 1), ''), 'there');
  -- same key as the payments sync, so nobody can get it twice
  perform public.queue_email('welcome-member', null, lower(btrim(new.email)), jsonb_build_object('first_name', first, 'plan_name', new.plan_name), 'wixpay:' || new.order_id || ':welcome-member');
  return new;
exception when others then
  return new;
end $$;
revoke all on function public._member_welcome() from public, anon, authenticated;
drop trigger if exists wix_orders_member_welcome on public.wix_orders;
create trigger wix_orders_member_welcome after insert or update of status on public.wix_orders for each row execute function public._member_welcome();

insert into public.email_overrides (template_id, body, enabled, updated_at) values
('booking-confirmation', jsonb_build_object('blocks', $j$[{"p":"Hi {{first_name}},"},{"kv":[["Class","{{class_name}}"],["When","{{when}} (UK time)"],["Coach","{{coach}}","coach"],["Where","{{gym_address}}"]]},{"muted":"Need to cancel? You can cancel up to {{cancel_minutes}} minutes before it starts, in the MyGym app or on our website: sign in, open your bookings and tap Cancel. The app also works in your web browser, with nothing to install."}]$j$::jsonb), true, now()),
('class-cancelled-by-gym', jsonb_build_object('blocks', $j$[{"p":"Hi {{first_name}},"},{"p":"We are sorry, but we have had to cancel this class:"},{"kv":[["Class","{{class_name}}"],["When","{{when}}"],["Reason","{{reason}}","reason"]]},{"p":"Your booking has been removed and nothing is owed on your side. You can pick another class in the MyGym app or on our website."},{"muted":"Sorry again for the change. If you have questions, just reply to this email."}]$j$::jsonb), true, now()),
('subscription-started', jsonb_build_object('blocks', $j$[{"p":"Hi {{first_name}},"},{"p":"Welcome aboard. Your membership is active."},{"kv":[["Plan","{{plan_name}}"],["Price","{{amount}} {{billing_period}}"],["Started","{{start_date}}"],["Next payment","{{next_payment_date}}"],["Includes","{{plan_includes}}","plan_includes"]]},{"note":"Just joined? Classes and member access can take about 10 minutes to unlock."},{"muted":"Want to pause or cancel? You can ask from your account, in the MyGym app or on our website. {{cancellation_terms}}"}]$j$::jsonb), true, now()),
('welcome-member', jsonb_build_object('blocks', $j$[{"p":"Hi {{first_name}},"},{"p":"Your {{plan_name}} membership is now active. You are part of the MY GYM London team."},{"note":"Your member access is ready. If something your plan includes is not showing yet, wait 10 minutes, then sign out and sign in again."},{"p":"Here is how to get started:"},{"list":["Use the MyGym app or our website, whichever you prefer. We recommend the app, and it also works in your web browser with nothing to install.","Sign in with the same email you used to join.","Open the timetable, pick what your plan includes and tap Book. You will get a confirmation straight away.","Complete your short health form (in the app, under Profile) so you are ready for your first session."]},{"muted":"Any questions? Just reply to this email. We are always happy to help."}]$j$::jsonb), true, now()),
('renewal-reminder', jsonb_build_object('blocks', $j$[{"p":"Hi {{first_name}},"},{"p":"Your {{plan_name}} membership renews on {{renewal_date}} for {{amount}}. You do not need to do anything."},{"muted":"Want to change plan or cancel before then? You can ask from your account, in the MyGym app or on our website."}]$j$::jsonb), true, now())
on conflict (template_id) do update set body = excluded.body, updated_at = now();
