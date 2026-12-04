-- ============================================================================
-- addendum-win-match.sql
-- Radar marks a WhatsApp win sent more reliably (Dec 3). Run after
-- addendum-weekly-wins.sql, in Supabase -> SQL Editor. Safe to run more than once.
--
-- What changes:
--   * A shortened or reworded win counts. A message in the client's group is the
--     win when it has at least 60% of the win's words (was 70%), or at least 40%
--     with nearly all of its own words (70%) from the win: part of the win, sent
--     on its own. Words are the win's words of 4+ letters; a win needs 5 of them,
--     and the shorter path needs 12 in common. An ordinary chat message doesn't
--     come close to either.
--   * Who sent it: whoever clicked Copy for WhatsApp, if they did before it was
--     posted; otherwise the teammate who posted it. (A copy after someone else
--     already posted no longer takes the credit.)
--   * A win approved after it was posted: Radar looks at the group's messages
--     when it's approved, not only when a message comes in.
--   * Last, it checks every approved win that isn't marked sent against what's
--     already in its group, and lists the ones it marks (the query's result).
--
-- Nothing is ever posted to WhatsApp; this only reads what Radar already stored.
-- ============================================================================

-- ---- the match ------------------------------------------------------------------------
create or replace function public.wa_win_match(msg text, win text) returns boolean
language sql immutable as $$
  with w as (select distinct x from regexp_split_to_table(public.wa_norm(win), ' ') x where length(x) > 3),
       m as (select distinct x from regexp_split_to_table(public.wa_norm(msg), ' ') x where length(x) > 3),
       s as (select (select count(*) from w) as nw,
                    (select count(*) from m) as nm,
                    (select count(*) from w where w.x in (select m.x from m)) as hit)
  select s.nw >= 5
     and (s.hit::numeric / s.nw >= 0.6
          or (s.hit >= 12 and s.hit::numeric / s.nw >= 0.4 and s.hit::numeric / greatest(s.nm, 1) >= 0.7))
  from s;
$$;

-- ---- who sent it ----------------------------------------------------------------------
-- The one who copied it, if they copied it before it went out (a couple of minutes'
-- leeway for the phone's clock); else the teammate who posted it; else the copier.
create or replace function public.wa_win_sender(copied_by text, copied_at timestamptz, sent_at timestamptz, from_team boolean, sender text)
returns text
language sql immutable as $$
  select coalesce(
    case when nullif(copied_by, '') is not null and (copied_at is null or copied_at <= sent_at + interval '2 minutes') then copied_by end,
    case when from_team then nullif(sender, '') end,
    nullif(copied_by, ''),
    'WhatsApp');
$$;

-- ---- a message comes in -----------------------------------------------------------------
create or replace function public.wa_mark_win_sent() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cid text;
  r record;
begin
  if char_length(coalesce(new.text, '')) < 40 then return new; end if;
  select g.client_id into cid from public.wa_groups g where g.jid = new.group_jid;
  if cid is null then return new; end if;
  for r in
    select d.client_id, d.author, d.draft, d.wa_copied_by, d.wa_copied_at, d.draft_pending_since from public.client_drafts d
    where d.client_id::text = cid and d.draft_status = 'approved' and d.draft_sent_at is null and coalesce(d.draft, '') <> ''
  loop
    if new.ts >= coalesce(r.draft_pending_since, '-infinity'::timestamptz) - interval '1 day'
       and public.wa_win_match(new.text, r.draft) then
      update public.client_drafts d
         set draft_sent_at = new.ts,
             draft_sent_by = public.wa_win_sender(r.wa_copied_by, r.wa_copied_at, new.ts, new.from_team, new.sender),
             sent_via = 'whatsapp', wa_seen_at = now()
       where d.client_id = r.client_id and d.author = r.author and d.draft_sent_at is null;
    end if;
  end loop;
  return new;
exception when others then
  return new;  -- never get in the way of the connector saving messages
end $$;

drop trigger if exists wa_messages_mark_win_sent on public.wa_messages;
create trigger wa_messages_mark_win_sent after insert on public.wa_messages
  for each row execute function public.wa_mark_win_sent();

-- ---- look at what's already in the group ----------------------------------------------
-- For each approved win not marked sent (one client and author, or all): the first
-- message in its client's groups since it went for review (a day's leeway) that is the
-- win. Marks it sent then, and returns what it marked.
create or replace function public.wa_recheck_wins(p_client text default null, p_author text default null)
returns table (client text, win_by text, posted_at timestamptz, sent_by text)
language plpgsql security definer set search_path = public as $$
declare
  r record;
  m record;
  who text;
begin
  for r in
    select d.client_id, d.author, d.draft, d.wa_copied_by, d.wa_copied_at, d.draft_pending_since from public.client_drafts d
    where d.draft_status = 'approved' and d.draft_sent_at is null and coalesce(d.draft, '') <> ''
      and (p_client is null or d.client_id::text = p_client)
      and (p_author is null or d.author = p_author)
  loop
    select x.ts, x.from_team, x.sender into m
      from public.wa_messages x
      join public.wa_groups g on g.jid = x.group_jid and g.client_id = r.client_id::text
     where x.ts >= coalesce(r.draft_pending_since, '-infinity'::timestamptz) - interval '1 day'
       and char_length(coalesce(x.text, '')) >= 40
       and public.wa_win_match(x.text, r.draft)
     order by x.ts
     limit 1;
    if found then
      who := public.wa_win_sender(r.wa_copied_by, r.wa_copied_at, m.ts, m.from_team, m.sender);
      update public.client_drafts d
         set draft_sent_at = m.ts, draft_sent_by = who, sent_via = 'whatsapp', wa_seen_at = now()
       where d.client_id = r.client_id and d.author = r.author and d.draft_sent_at is null;
      client := (select c.name from public.clients c where c.id::text = r.client_id::text);
      client := coalesce(client, r.client_id::text);
      win_by := r.author; posted_at := m.ts; sent_by := who;
      return next;
    end if;
  end loop;
end $$;
-- only the triggers and this file use it
revoke all on function public.wa_recheck_wins(text, text) from public;
revoke all on function public.wa_recheck_wins(text, text) from anon, authenticated;

-- ---- a win is approved ------------------------------------------------------------------
create or replace function public.wa_win_approved() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.draft_status = 'approved' and old.draft_status is distinct from 'approved' and new.draft_sent_at is null then
    perform public.wa_recheck_wins(new.client_id::text, new.author);
  end if;
  return null;
exception when others then
  return null;  -- never get in the way of approving
end $$;

drop trigger if exists client_drafts_win_approved on public.client_drafts;
create trigger client_drafts_win_approved after update of draft_status on public.client_drafts
  for each row execute function public.wa_win_approved();

-- ---- once now: every approved win already posted in its group ---------------------------
select * from public.wa_recheck_wins();
