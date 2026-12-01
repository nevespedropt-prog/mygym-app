-- Website payments and "manage my membership" (2026-12-01). Wix is only the payment page; the website does the rest.
-- Switches in app_flags: off | test (only test_emails) | on. Both start OFF.
insert into public.app_flags (key, mode, test_emails) values ('web_pay', 'off', array[]::text[]), ('web_manage', 'off', array[]::text[]) on conflict (key) do nothing;

-- every payment page the website opens (also stops one account creating them without limit)
create table if not exists public.web_checkouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('plan', 'class')),
  what text not null,
  cart_id text,
  wix_booking_id text,
  created_at timestamptz not null default now()
);
alter table public.web_checkouts enable row level security;      -- no policies: only the server reads and writes
create index if not exists web_checkouts_user_idx on public.web_checkouts (user_id, created_at desc);

-- a member who cancels with less than a week to go pays once more; this finishes the cancellation after that payment
create table if not exists public.scheduled_cancellations (
  id uuid primary key default gen_random_uuid(),
  order_id text not null unique,
  email text not null,
  request_id uuid references public.membership_requests(id) on delete set null,
  period_end timestamptz not null,
  status text not null default 'waiting' check (status in ('waiting', 'done', 'stopped')),
  created_at timestamptz not null default now(),
  done_at timestamptz
);
alter table public.scheduled_cancellations enable row level security;

-- every hour, only when something is waiting
select cron.schedule('membership-cancellations', '20 * * * *', $cron$
  select net.http_post(
    url := 'https://ldmksxyilykyfnqnuytv.supabase.co/functions/v1/my-subscription',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
      (select (regexp_match(command, 'x-cron-secret\"?\s*[:=]>?\s*\"?''?([A-Za-z0-9_\-]{16,})'))[1] from cron.job where jobname = 'sync-timetable')),
    body := '{"action":"run-due"}'::jsonb)
  where exists (select 1 from public.scheduled_cancellations where status = 'waiting' and period_end < now())
$cron$);
