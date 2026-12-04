-- 2026-12-04, applied live. Kids Gym is for ages 8 to 15; scheduled calls wait 60 seconds instead of 5.
create or replace function public._kids_registration_age() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare dob date; years int;
begin
  if new.form_id <> 'kids-registration' then return new; end if;
  begin dob := (new.data ->> 'child_dob')::date; exception when others then raise exception 'Kids Gym is for ages 8 to 15'; end;
  years := date_part('year', age((now() at time zone 'Europe/London')::date, dob));
  if years is null or years < 8 or years > 15 then raise exception 'Kids Gym is for ages 8 to 15'; end if;
  return new;
end $$;
revoke all on function public._kids_registration_age() from public, anon, authenticated;
drop trigger if exists form_submissions_kids_age on public.form_submissions;
create trigger form_submissions_kids_age before insert on public.form_submissions for each row execute function public._kids_registration_age();

update public.classes set info = replace(info, 'ages 8+', 'ages 8 to 15') where info like '%ages 8+%';

do $$
declare j record;
begin
  for j in select jobid, command from cron.job where command like '%net.http_post(%' and command not like '%timeout_milliseconds%' loop
    perform cron.alter_job(j.jobid, command := replace(j.command, 'net.http_post(', 'net.http_post(timeout_milliseconds := 60000, '));
  end loop;
end $$;
