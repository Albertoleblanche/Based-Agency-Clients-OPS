// When Radar's Slack messages reach someone (Dec 4). Each person chooses in Settings → Notifications
// (team_profiles.slack_mode, addendum-slack-brief.sql):
//
//   brief  (the default) One message at the start of their day (lib/slack-brief.js) with what's due
//          today, past due, overdue client updates, follow-ups, WhatsApp items and sprint check-ins.
//          Those kinds don't go to Slack one by one any more (BRIEF_TYPES): they're in the message.
//          Through the day Slack gets only what's new: a task given to them, a meeting starting,
//          WhatsApp items that are urgent or waiting too long (the connector's alerts), and so on.
//   all    Everything as it happens, as before.
//
// Either way, nothing goes before their day starts (team_profiles.slack_brief_at, 9:00 AM unless
// they set it, in their own time zone, team_profiles.time_zone, else the team's): what comes earlier
// waits in slack_queue and goes when the day starts, in the morning message or as one message.
// A meeting that's starting (ANYTIME), and what someone sends themselves (opts.anyDay in
// lib/slack-notify.js), never wait.
//
// Before addendum-slack-brief.sql is run (no slack_mode column), nothing here applies: Slack works
// as it did.
const { teamTimezone } = require('./workdays');
const { holidayOn } = require('./us-holidays');

const BRIEF_TYPES = new Set(['task_due', 'task_overdue', 'task_wrap_up', 'plan_reminder', 'update_behind', 'reminder_follow_up_due']);
const ANYTIME = new Set(['meeting_soon']);
const DEFAULT_START = '09:00';
const SQL_NOTE = 'Run addendum-slack-brief.sql in Supabase first.';

// null: the addendum isn't run yet, so Slack works as before
function modeOf(p) {
  if (!p || !Object.prototype.hasOwnProperty.call(p, 'slack_mode')) return null;
  return p.slack_mode === 'all' ? 'all' : 'brief';
}
const validHm = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
function startOf(p) { return p && validHm(p.slack_brief_at) ? p.slack_brief_at : DEFAULT_START; }
const minOf = hhmm => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
function validZone(z) { if (!z || typeof z !== 'string') return ''; try { new Intl.DateTimeFormat('en-US', { timeZone: z.trim() }); return z.trim(); } catch (e) { return ''; } }

// Where someone is in their own day: their date, minutes since midnight, and the zone's offset (ms)
function zoneNow(zone, now) {
  now = now ? new Date(now) : new Date();
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map(x => [x.type, x.value]));
  const y = Number(p.year), mo = Number(p.month), d = Number(p.day), h = Number(p.hour) % 24, mi = Number(p.minute), s = Number(p.second);
  const off = Date.UTC(y, mo - 1, d, h, mi, s) - Math.floor(now.getTime() / 1000) * 1000;
  return { ds: `${p.year}-${p.month}-${p.day}`, min: h * 60 + mi, off, weekday: new Date(Date.UTC(y, mo - 1, d)).getUTCDay() };
}
// A wall time on their day, as a real instant
function instantOn(ds, hhmm, off) {
  const [y, m, d] = ds.split('-').map(Number), [h, mi] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, h, mi) - off);
}
const isWorkday = (ds, weekday) => weekday !== 0 && weekday !== 6 && !holidayOn(ds);

async function personZone(admin, p) { return validZone(p && p.time_zone) || await teamTimezone(admin); }
// Their day right now: { zone, ds, min, start, startMin, startAt, workday, before }
async function dayOf(admin, p, now) {
  const zone = await personZone(admin, p), z = zoneNow(zone, now), start = startOf(p);
  return { zone, ds: z.ds, min: z.min, off: z.off, start, startMin: minOf(start), startAt: instantOn(z.ds, start, z.off),
    workday: isWorkday(z.ds, z.weekday), before: z.min < minOf(start) };
}

// Asked by lib/slack-notify.js before every send: null to send now, or why it doesn't go now.
async function slackGate(admin, p, type, text, opts) {
  const mode = modeOf(p);
  if (!mode) return null;
  if (mode === 'brief' && BRIEF_TYPES.has(type)) return { sent: false, reason: 'in_brief' };
  if (ANYTIME.has(type) || (opts && opts.queued)) return null;
  let day; try { day = await dayOf(admin, p, opts && opts.now); } catch (e) { return null; }
  if (!day.before) return null;
  // before their day starts: it waits, and goes with the morning message (or by itself in "all")
  const { error } = await admin.from('slack_queue').insert({ user_id: p.id, type, text: String(text || '').slice(0, 3800), send_after: day.startAt.toISOString() });
  if (error) return null;   // no slack_queue yet: send it as before
  return { sent: false, reason: 'held', until: day.startAt.toISOString() };
}

module.exports = { slackGate, modeOf, startOf, dayOf, zoneNow, instantOn, isWorkday, personZone, validHm, minOf, BRIEF_TYPES, ANYTIME, DEFAULT_START, SQL_NOTE };
