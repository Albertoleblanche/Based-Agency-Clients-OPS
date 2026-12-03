-- ============================================================================
-- addendum-time-auto.sql
-- Time that takes care of itself (Dec 3). Run in Supabase -> SQL Editor; safe to
-- run more than once.
--
-- Two switches each person turns on for themselves in Settings -> Profile:
--   * Send my daily summary for me: on workdays, once they've logged 8 hours,
--     Radar sends their daily summary to Slack (6:30 PM team time, or 9:00 PM if
--     they reach 8 hours later). A heads-up 30 minutes before; under 8 hours it
--     asks instead.
--   * Submit my week for me: on the week's last workday, once the week is full
--     (8 hours a workday: 40, less in a holiday week), Radar submits it for
--     approval in Harvest at 7:00 PM. A heads-up 30 minutes before; short of it,
--     it asks, and looks again the next week's first morning.
-- Nothing happens for anyone until they turn it on.
--
-- time_auto_runs keeps one row per person, kind ('day' or 'week') and day or
-- week: what Radar told them and what happened. Each person can read their own;
-- only the server writes (Send Now and Don't Send go through Radar's server).
-- ============================================================================

alter table public.team_profiles add column if not exists auto_daily_summary boolean not null default false;
alter table public.team_profiles add column if not exists auto_week_submit boolean not null default false;
-- Their own time zone (from their browser, when they turn a switch on), so Radar's messages give
-- times in their clock, as Time does. Empty: the team's time.
alter table public.team_profiles add column if not exists time_zone text;

create table if not exists public.time_auto_runs (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.team_profiles(id) on delete cascade,
  kind           text not null check (kind in ('day', 'week')),
  period_start   date not null,             -- the day, or the week's Monday
  period_end     date not null,             -- the day, or the week's Sunday
  minutes        int  not null default 0,   -- logged when Radar last looked
  target_minutes int  not null default 0,   -- 8 hours a workday
  round          smallint not null default 1,
  status         text not null check (status in ('waiting', 'sending', 'short', 'done', 'stopped', 'failed')),
  go_at          timestamptz,               -- when it goes out (waiting)
  done_at        timestamptz,
  done_by        text,                      -- 'radar' or 'you'
  note           text,                      -- what happened, in words
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (user_id, kind, period_start)
);
create index if not exists time_auto_runs_due on public.time_auto_runs (status, go_at);

alter table public.time_auto_runs enable row level security;
drop policy if exists "time_auto_runs: read your own" on public.time_auto_runs;
create policy "time_auto_runs: read your own" on public.time_auto_runs
  for select to authenticated using (user_id = auth.uid());

-- Each person turns their own switches on and off: the profile's own update policy covers them.
-- (Radar's server, with the service key, does everything else.)
