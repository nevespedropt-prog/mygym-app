-- A member who keeps their membership (withdraws a booked cancellation), or staff who decline it, must also stop the
-- cancellation that was waiting for one more payment (2026-12-03).
create or replace function public._stop_scheduled_cancellation() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.status in ('withdrawn', 'declined') and old.status = 'received' then
    update public.scheduled_cancellations set status = 'stopped', done_at = now() where request_id = new.id and status = 'waiting';
  end if;
  return new;
end $$;
revoke all on function public._stop_scheduled_cancellation() from public, anon, authenticated;
drop trigger if exists membership_requests_stop_scheduled on public.membership_requests;
create trigger membership_requests_stop_scheduled after update of status on public.membership_requests for each row execute function public._stop_scheduled_cancellation();
