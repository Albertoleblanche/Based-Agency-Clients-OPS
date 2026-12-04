// One Slack message at the start of someone's day (Dec 4), in place of five or six separate ones.
// For everyone on "One morning message + urgent only" (Settings → Notifications, the default; see
// lib/slack-hours.js), on their workdays, when their day starts (9:00 AM in their own time unless
// they set it). Each part has a count, the first few items and a link to that page in Radar:
//
//   Due today                tasks given to them, due today                  (task_due)
//   Past due                 their open tasks past the due date              (task_overdue)
//   Client updates overdue   updates waiting on them, as Radar's reminders   (update_behind)
//   Follow-ups due           follow-ups they asked for that are due          (reminder_follow_up_due)
//   WhatsApp client items    WhatsApp items open for them                    (whatsapp_request)
//   Sprint check-ins today   their sprints' reminders for today              (plan_reminder)
//
// A part they turned off for Slack in Settings → Notifications is left out; with nothing at all,
// nothing is sent. What waited for their day to start (slack_queue) comes in the same message. For
// people on "Everything as it happens", what waited goes when their day starts, as one message.
// One row per person and day in slack_briefs, so it goes once (and WhatsApp's later summary knows
// what's new since). Run by the five-minute tick (api/integrations.js calendar-tick), within three
// hours of their day starting.
const H = require('./slack-hours');
const U = require('./update-automations');
const { sendSlackDM } = require('./slack-notify');

const TYPE = 'slack_brief';
const WINDOW_MIN = 180;
const TOP = 3;
const MISSING = e => !!e && /slack_briefs|slack_queue|slack_mode|does not exist|schema cache/i.test(String(e.message || e));

// ---- words --------------------------------------------------------------------------------------
const shortDay = ds => new Date(String(ds).slice(0, 10) + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekdayOf = ds => new Date(ds + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const firstName = p => String((p && p.name) || '').trim().split(/\s+/)[0] || 'Hi';
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
const PRI = { high: 0, medium: 1, low: 2 };
const muted = (p, type) => { const m = (p && p.muted_notification_types) || []; return m.includes(type) || m.includes('slack:' + type); };

// WhatsApp items say the client as Radar knows it ("Nico Pro"), not the group's name ("Nico Pro
// Construction - Based Agency"). The connector's matchClient rule (whatsapp-connector/src/clients.js).
const norm = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
function cleanGroupName(n) {
  let s = String(n || '').trim();
  s = s.replace(/(?:\s*[|\-–—:&+×]\s*|\s+x\s+)based\s+agency\b.*$/i, '').trim();
  for (let i = 0; i < 3; i++) {
    const t = s.replace(/\s*[|\-–—:]\s*(based\s+agency(\s+marketing)?|marketing)\s*$/i, '').trim();
    if (t === s) break; s = t;
  }
  return s || String(n || '');
}
function waClientName(t, groups, clients) {
  const g = groups.get(t.group_jid);
  if (g && g.client_id) { const c = clients.find(x => String(x.id) === String(g.client_id)); if (c) return c.name; }
  const n = norm(cleanGroupName((g && g.name) || t.client));
  const c = n && (clients.find(x => norm(x.name) === n)
    || clients.find(x => { const cn = norm(x.name); return Math.min(cn.length, n.length) > 4 && (cn.startsWith(n + ' ') || n.startsWith(cn + ' ')); }));
  return c ? c.name : cleanGroupName((g && g.name) || t.client);
}

// ---- what's in it -------------------------------------------------------------------------------
async function tryRows(p) { try { const { data, error } = await p; return error ? [] : data || []; } catch (e) { return []; } }
async function loadData(admin, settings, now) {
  const [tasks, clients, reminders, wa, groups, sprints, people] = await Promise.all([
    tryRows(admin.from('tasks').select('*').neq('status', 'done')),
    tryRows(admin.from('clients').select('id, name, deleted_at')),
    tryRows(admin.from('client_reminders').select('*').eq('status', 'waiting')),
    tryRows(admin.from('wa_tasks').select('*').eq('status', 'open')),
    tryRows(admin.from('wa_groups').select('jid, name, client_id')),
    tryRows(admin.from('plan_sprints').select('*').is('done_at', null)),
    tryRows(admin.from('team_profiles').select('id, name, role, access_revoked')),
  ]);
  let weeks = [];
  try { weeks = await U.updateWeeksNow(admin, settings, now); } catch (e) {}
  return { tasks: tasks.filter(t => !t.cancelled_at && !t.deleted_at && !t.archived_at), clients, reminders, wa, groups: new Map(groups.map(g => [g.jid, g])), sprints, people, weeks };
}

function section(title, n, lines, view, env, extra) {
  if (!n) return null;
  const more = n > lines.length ? `\n…and ${n - lines.length} more` : '';
  const link = env.appUrl ? `\n<${env.appUrl}/#${view}|Open in Radar>` : '';
  return `*${title} (${n})*${extra ? `\n_${extra}_` : ''}\n${lines.map(l => `• ${l}`).join('\n')}${more}${link}`;
}

// The message for one person on their day (ds), and how many of each
function composeBrief(p, data, ds, env, queued) {
  const cname = id => { const c = id != null && data.clients.find(x => String(x.id) === String(id)); return c ? c.name : ''; };
  const mine = data.tasks.filter(t => t.assignee_id === p.id && !t.hidden_by_assignee);
  const byPri = (a, b) => (PRI[a.priority] ?? 3) - (PRI[b.priority] ?? 3) || String(a.due_date || '').localeCompare(String(b.due_date || ''));
  const taskLine = (t, withDue) => {
    const bits = [cname(t.client_id), withDue && t.due_date ? `due ${shortDay(t.due_date)}` : ''].filter(Boolean);
    return `${t.priority === 'high' ? '*High priority:* ' : ''}${t.title}${bits.length ? ` (${bits.join(', ')})` : ''}`;
  };
  const counts = {}, parts = [];
  const add = (key, type, title, list, line, view, extra) => {
    if (muted(p, type) || !list.length) return;
    counts[key] = list.length;
    parts.push(section(title, list.length, list.slice(0, TOP).map(line), view, env, extra));
  };
  add('dueToday', 'task_due', 'Due today', mine.filter(t => t.due_date === ds).sort(byPri), t => taskLine(t, false), 'tasks');
  add('pastDue', 'task_overdue', 'Past due', mine.filter(t => t.due_date && t.due_date < ds).sort(byPri), t => taskLine(t, true), 'tasks');
  // client updates overdue: the ones waiting on them, as Radar's overdue reminders pick
  const behind = data.weeks.filter(w => !w.c.deleted_at && !w.sent && w.daysLeft < 0 && U.behindPeople(w, data.people).some(x => x.id === p.id))
    .sort((a, b) => a.due - b.due);
  add('updates', 'update_behind', 'Client updates overdue', behind, w => `${w.c.name}: ${U.STEP_SHORT[w.behind] || 'not sent'} (due ${U.fmtDateW(w.due)})`, 'approve');
  const fups = data.reminders.filter(r => r.asked_by === p.id && r.follow_up_date && String(r.follow_up_date).slice(0, 10) <= ds)
    .sort((a, b) => String(a.follow_up_date).localeCompare(String(b.follow_up_date)));
  const mate = id => { const x = data.people.find(q => q.id === id); return x ? firstName(x) : 'a teammate'; };
  add('followUps', 'reminder_follow_up_due', 'Follow-ups due', fups, r => `${r.waiting_on ? `Check with ${mate(r.waiting_on)}` : cname(r.client_id) || 'A client'}: ${r.question || 'a reply'}`, 'reminders');
  // WhatsApp: theirs (an admin also sees how many are open across the team)
  if (!muted(p, 'whatsapp_digest')) {
    const wa = data.wa.filter(t => t.owner_user_id === p.id).sort((a, b) => (a.priority === 'high' ? 0 : 1) - (b.priority === 'high' ? 0 : 1) || String(a.first_seen).localeCompare(String(b.first_seen)));
    const team = p.role === 'admin' && data.wa.length > wa.length ? `${data.wa.length} open across the team` : '';
    add('whatsapp', 'whatsapp_request', 'WhatsApp client items', wa, t => `${t.priority === 'high' ? '*High priority:* ' : ''}${waClientName(t, data.groups, data.clients)}: ${t.title}`, 'whatsapp', team);
  }
  // sprint check-ins: their sprints' reminders that fall today, in their time
  const checks = [];
  data.sprints.filter(s => s.user_id === p.id).forEach(s => (Array.isArray(s.reminders) ? s.reminders : []).forEach(r => {
    if (!r || !r.at) return;
    let d = ''; try { d = H.zoneNow(env.zone, new Date(r.at)).ds; } catch (e) {}
    if (d === ds) checks.push({ s, r });
  }));
  checks.sort((a, b) => new Date(a.r.at) - new Date(b.r.at));
  add('sprints', 'plan_reminder', 'Sprint check-ins today', checks, x => `${x.r.label || 'Check-in'}: ${x.s.title}${cname(x.s.client_id) ? ` (${cname(x.s.client_id)})` : ''}`, 'plan');
  // what waited for the day to start
  if (queued && queued.length) {
    counts.waited = queued.length;
    parts.push(`*Also this morning*\n${queued.map(q => `• ${String(q.text).split('\n').map(l => l.replace(/^\*(.+)\*$/, '$1')).filter(Boolean).join(': ').slice(0, 300)}`).join('\n')}`);
  }
  if (!parts.length) return { text: '', counts };
  const head = [counts.dueToday && `${counts.dueToday} due today`, counts.pastDue && `${counts.pastDue} past due`, counts.updates && plural(counts.updates, 'update overdue', 'updates overdue'),
    counts.followUps && plural(counts.followUps, 'follow-up'), counts.whatsapp && plural(counts.whatsapp, 'WhatsApp item'), counts.sprints && plural(counts.sprints, 'check-in')].filter(Boolean).join(' · ');
  return { text: `*${firstName(p)}, here’s your ${weekdayOf(ds)}*${head ? `\n${head}` : ''}\n\n${parts.join('\n\n')}`, counts };
}

// ---- sending ------------------------------------------------------------------------------------
// What waited for their day to start, claimed so only one tick sends it
async function claimQueued(admin, userId, now) {
  const { data, error } = await admin.from('slack_queue').select('*').eq('user_id', userId).is('sent_at', null).lte('send_after', now.toISOString()).order('created_at', { ascending: true });
  if (error || !data || !data.length) return [];
  const { data: got } = await admin.from('slack_queue').update({ sent_at: now.toISOString() }).in('id', data.map(r => r.id)).is('sent_at', null).select();
  const ids = new Set((got || []).map(r => r.id));
  // one copy of each (two open tabs can ask for the same one)
  const seen = new Set();
  return data.filter(r => ids.has(r.id) && !seen.has(r.text) && seen.add(r.text));
}

async function briefTick(admin, opts) {
  const now = (opts && opts.now) || new Date(), deadline = (opts && opts.deadline) || Date.now() + 15000;
  const { data: profiles, error } = await admin.from('team_profiles').select('*');
  if (error) return { error: String(error.message || error) };
  const list = (profiles || []).filter(p => !p.access_revoked && p.slack_user_id && H.modeOf(p));
  if (!(profiles || []).some(p => H.modeOf(p))) return { skipped: H.SQL_NOTE };
  const settings = await U.getJson(admin, 'settings', {});
  const appUrl = String(process.env.APP_URL || '').replace(/\/+$/, '');
  const out = { sent: 0, empty: 0, waited: 0, failed: 0 };
  // where each of them is in their day
  const due = [];
  for (const p of list) {
    const day = await H.dayOf(admin, p, now);
    if (!day.workday || day.before) continue;
    due.push({ p, day, mode: H.modeOf(p), inWindow: day.min - day.startMin <= WINDOW_MIN });
  }
  if (!due.length) return out;
  const { data: briefs, error: bErr } = await admin.from('slack_briefs').select('user_id, day, status').in('user_id', due.map(x => x.p.id)).in('day', [...new Set(due.map(x => x.day.ds))]);
  if (bErr) return MISSING(bErr) ? { skipped: H.SQL_NOTE } : { error: String(bErr.message || bErr) };
  const had = new Set((briefs || []).map(b => `${b.user_id}|${String(b.day).slice(0, 10)}`));
  let data = null;
  for (const x of due) {
    if (Date.now() > deadline) { out.leftForNextRun = true; break; }
    const { p, day } = x, key = `${p.id}|${day.ds}`;
    const env = { appUrl, zone: day.zone };
    try {
      if (x.mode === 'brief' && !had.has(key) && x.inWindow) {
        // claim the day first, so two ticks can't both send it
        const { error: cErr } = await admin.from('slack_briefs').insert({ user_id: p.id, day: day.ds, status: 'sending' });
        if (cErr) { if (MISSING(cErr)) return { ...out, skipped: H.SQL_NOTE }; continue; }
        if (!data) data = await loadData(admin, settings, now);
        const queued = await claimQueued(admin, p.id, now);
        const { text, counts } = composeBrief(p, data, day.ds, env, queued);
        if (!text) { await admin.from('slack_briefs').update({ status: 'empty', counts }).eq('user_id', p.id).eq('day', day.ds); out.empty++; continue; }
        const r = await sendSlackDM(admin, p.id, TYPE, text, null, { queued: true, now });
        await admin.from('slack_briefs').update({ status: r.sent ? 'sent' : 'failed', sent_at: r.sent ? new Date().toISOString() : null, counts, note: r.sent ? null : String(r.reason || 'not sent') })
          .eq('user_id', p.id).eq('day', day.ds);
        if (r.sent) out.sent++; else out.failed++;
        continue;
      }
      // the rest: what waited for their day to start goes now, as one message
      const queued = await claimQueued(admin, p.id, now);
      if (!queued.length) continue;
      const text = queued.map(q => q.text).join('\n\n');
      const r = await sendSlackDM(admin, p.id, queued.length === 1 ? queued[0].type : TYPE, text, null, { queued: true, now });
      if (r.sent) out.waited += queued.length; else out.failed++;
    } catch (e) { out.error = String(e.message || e); }
  }
  // what went more than 30 days ago is let go, once a morning message has gone
  if (out.sent) { try { await admin.from('slack_queue').delete().lt('sent_at', new Date(now.getTime() - 30 * 864e5).toISOString()); } catch (e) {} }
  return out;
}

// The latest morning message someone got (the WhatsApp connector's later summary lists only what's
// new since it)
async function lastBrief(admin, userId, sinceIso) {
  const { data } = await admin.from('slack_briefs').select('*').eq('user_id', userId).eq('status', 'sent').gte('sent_at', sinceIso).order('sent_at', { ascending: false }).limit(1);
  return (data && data[0]) || null;
}

module.exports = { briefTick, composeBrief, loadData, claimQueued, lastBrief, waClientName, cleanGroupName, TYPE };
