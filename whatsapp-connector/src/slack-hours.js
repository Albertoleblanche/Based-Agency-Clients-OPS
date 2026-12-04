// When the WhatsApp summary reaches someone in Slack (Dec 4), by what they chose in Radar → Settings →
// Notifications (Radar's lib/slack-hours.js has the same rules):
//   • "One morning message + urgent only" (the default): Radar's morning message already lists their
//     WhatsApp items, so a summary later in the day lists only what's new since it, and none goes
//     before that message has gone (or when nothing is new).
//   • "Everything as it happens": the summary as before, but not before their day starts.
// Before Radar's addendum-slack-brief.sql is run (no slack_mode on profiles), the summary goes as before.
import { config } from './config.js';
import { db } from './db.js';

const DEFAULT_START = '09:00';
export function modeOf(p){
  if(!p || !Object.prototype.hasOwnProperty.call(p, 'slack_mode')) return null;
  return p.slack_mode === 'all' ? 'all' : 'brief';
}
const validZone = z => { if(!z || typeof z !== 'string') return ''; try { new Intl.DateTimeFormat('en-US', { timeZone: z.trim() }); return z.trim(); } catch(e){ return ''; } };
export const startOf = p => (p && /^([01]\d|2[0-3]):[0-5]\d$/.test(p.slack_brief_at || '')) ? p.slack_brief_at : DEFAULT_START;
// minutes since midnight in their time (their time zone, else the team's)
export function minutesNow(p, now = new Date()){
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: validZone(p && p.time_zone) || config.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map(x => [x.type, x.value]));
  return (Number(parts.hour) % 24) * 60 + Number(parts.minute);
}
const minOf = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

// What a summary for this person should hold now:
//   { send: false, why }              nothing goes to them this time
//   { send: true, since: null }       everything open, as before
//   { send: true, since: '<iso>' }    only what's new since their morning message
export async function summaryPlan(p, { now = new Date(), DB = db } = {}){
  const mode = modeOf(p);
  if(!mode) return { send: true, since: null };
  const min = minutesNow(p, now), start = minOf(startOf(p));
  if(min < start) return { send: false, why: 'before their day starts' };
  if(mode === 'all') return { send: true, since: null };
  // today's morning message (sent, or nothing in it to send): what's new since it
  const { data, error } = await DB().from('slack_briefs').select('status, sent_at, created_at').eq('user_id', p.id)
    .gte('created_at', new Date(now.getTime() - 16 * 3600e3).toISOString()).order('created_at', { ascending: false }).limit(1);
  if(error) return { send: true, since: null };
  const brief = data && data[0];
  if(brief) return { send: true, since: brief.sent_at || brief.created_at };
  // none yet: it's coming, and lists them; none at all today (Radar missed its time): everything
  return min - start > 180 ? { send: true, since: null } : { send: false, why: 'their morning message lists them' };
}
