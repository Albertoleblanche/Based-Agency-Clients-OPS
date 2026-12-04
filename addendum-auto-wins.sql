-- Wins that send themselves (Dec 1). A rule in Settings → Updates (kept in app_storage 'settings' as
-- autoWins) covers the clients whose only service is the rule's. On a client's win day Radar writes its
-- win from the week's work with Email on, approved by the rule, and sends it at the rule's time unless
-- someone holds it (lib/auto-wins.js). These three columns mark such a draft:
--   auto_rule     the rule that wrote it (its id in settings.autoWins)
--   auto_send_at  when it sends (empty for a draft only: a rule's first two weeks, or written without the AI)
--   auto_held     someone held it, or an approver is sending it: Radar won't send it
-- A person writing, rewriting or sending back a draft in the same row clears all three (the app's saveDraftFor).
-- Until this runs, rules can be made in Settings but nothing is written or sent by them.
alter table public.client_drafts add column if not exists auto_rule text;
alter table public.client_drafts add column if not exists auto_send_at timestamptz;
alter table public.client_drafts add column if not exists auto_held boolean not null default false;
