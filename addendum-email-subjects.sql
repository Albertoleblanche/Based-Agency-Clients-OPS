-- Each email's own subject (Dec 1). Until now every weekly update went out as "Your weekly update from
-- <app name>". Now the AI writes a short subject about that week's win with each draft, kept here; the
-- Queue and Review show it, and it can be changed while editing the draft or in the send window. The
-- subject an email went out with is kept too. A draft without one (written without the AI, or before
-- this) goes out as "<client>: this week's wins". Until this runs, that's what every email goes out as.
alter table public.client_drafts add column if not exists draft_subject text;
