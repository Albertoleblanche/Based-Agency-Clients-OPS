-- ============================================================================
-- addendum-slack-brief.sql
-- Slack: one morning message, urgent only through the day (Dec 4). Run in
-- Supabase -> SQL Editor; safe to run more than once.
--
-- Each person chooses in Settings -> Notifications -> Slack:
--   * One morning message + urgent only (the default): when their day starts,
--     one message with what's due today, past due, overdue client updates,
--     follow-ups, WhatsApp items and sprint check-ins. Through the day, Slack
--     gets only what's new (a task given to them, a meeting starting, an urgent
--     WhatsApp message).
--   * Everything as it happens: each reminder on its own, as before.
-- Either way nothing reaches Slack before their day starts (9:00 AM in their
-- own time unless they change it); what comes earlier waits until then.
--
-- Until this is run, Slack works as before.
-- ============================================================================

-- What they chose: 'brief' (empty is the same) or 'all'; and when their day starts, 'HH:MM' in their
-- own time zone (time_zone, kept from their browser; empty: the team's time).
alter table public.team_profiles add column if not exists slack_mode text;
alter table public.team_profiles add column if not exists slack_brief_at text;
alter table public.team_profiles add column if not exists time_zone text;
do $$ begin
  alter table public.team_profiles add constraint team_profiles_slack_mode_check
    check (slack_mode is null or slack_mode in ('brief', 'all'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.team_profiles add constraint team_profiles_slack_brief_at_check
    check (slack_brief_at is null or slack_brief_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
exception when duplicate_object then null; end $$;

-- One row per person and day: their morning message went (or had nothing in it), so it goes once,
-- and the WhatsApp summary later that day lists only what's new since it.
create table if not exists public.slack_briefs (
  user_id    uuid not null references public.team_profiles(id) on delete cascade,
  day        date not null,                 -- their day, in their time
  status     text not null default 'sending' check (status in ('sending', 'sent', 'empty', 'failed')),
  sent_at    timestamptz,
  counts     jsonb not null default '{}'::jsonb,   -- how many of each part
  note       text,                          -- why it didn't go, in words
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- Slack messages that came before someone's day started: they go when it starts.
create table if not exists public.slack_queue (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.team_profiles(id) on delete cascade,
  type       text not null,
  text       text not null,
  send_after timestamptz not null,
  sent_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists slack_queue_waiting on public.slack_queue (user_id, send_after) where sent_at is null;

-- The reminders about your own tasks (due today, past due, before you wrap up) went today: once a day
-- means once, even after you clear the bell.
create table if not exists public.nudge_log (
  user_id    uuid not null default auth.uid() references public.team_profiles(id) on delete cascade,
  type       text not null,
  day        date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, type, day)
);

alter table public.slack_briefs enable row level security;
alter table public.slack_queue enable row level security;
alter table public.nudge_log enable row level security;

-- Each person reads their own morning messages; Radar's server writes them.
grant select on public.slack_briefs to authenticated;
drop policy if exists "slack_briefs: read your own" on public.slack_briefs;
create policy "slack_briefs: read your own" on public.slack_briefs
  for select to authenticated using (user_id = auth.uid());

-- slack_queue: only Radar's server (no policies for anyone signed in).

-- Each person's app keeps their own nudges.
grant select, insert on public.nudge_log to authenticated;
drop policy if exists "nudge_log: your own" on public.nudge_log;
create policy "nudge_log: your own" on public.nudge_log
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "nudge_log: add your own" on public.nudge_log;
create policy "nudge_log: add your own" on public.nudge_log
  for insert to authenticated with check (user_id = auth.uid());

-- Old rows go after a few weeks.
delete from public.slack_queue where created_at < now() - interval '30 days';
delete from public.nudge_log where day < current_date - 60;
