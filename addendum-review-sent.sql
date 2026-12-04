-- When a draft was sent for review (Nov 30). The Queue uses it to tell work logged after you sent your
-- update (New) from work that was simply left out of it. Until this runs, Radar uses when the draft was
-- written instead.
alter table public.client_drafts add column if not exists review_sent_at timestamptz;
