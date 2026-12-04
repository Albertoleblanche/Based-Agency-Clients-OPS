import { config } from './config.js';
import { db, check, loadProfiles, logRun, lastDigestTime } from './db.js';
import { ROLES, matchProfile } from './roles.js';
import { analyzeGroup } from './extract.js';
import { slackDM } from './slack.js';
import { loadClients, matchClient, cleanGroupName } from './clients.js';
import { summaryPlan } from './slack-hours.js';

const KIND = { request: 'Request', question: 'Question', promise: 'Promise', issue: 'Issue' };   // words, no emojis (Nov 23)
const ago = (iso) => { const d = Math.floor((Date.now() - new Date(iso)) / 86400000); return d <= 0 ? 'today' : d === 1 ? '1d' : `${d}d`; };
// The client as Radar knows it ("Nico Pro"), not the WhatsApp group's name (Dec 4)
export function clientNamer(groups, clients){
  const byJid = new Map((groups || []).map(g => [g.jid, g]));
  return t => { const g = byJid.get(t.group_jid); const c = g ? matchClient(g, clients || []) : null; return c ? c.name : cleanGroupName(g ? g.name : t.client); };
}
export const lineWith = nameOf => (t) => `• ${t.priority === 'high' ? '*High priority:* ' : ''}*${nameOf(t)}*: ${t.title} _(${[KIND[t.kind], ago(t.first_seen)].filter(Boolean).join(', ')})_`;

// notify: false for Check Now from Radar — it reads the groups and updates the list, but sends no
// Slack messages (those go at the set times).
export async function runDigest({ dry = false, notify = true } = {}){
  const startedAt = new Date().toISOString();
  const since = await lastDigestTime();
  const profiles = await loadProfiles();
  const groups = check(await db().from('wa_groups').select('jid,name,client_id').eq('active', true), 'load groups');

  let seen = 0, created = 0, resolved = 0, reopened = 0, failures = 0;
  const fresh = [];
  for(const g of groups){
    const r = await analyzeGroup(g, since);
    seen += r.seen; created += r.created; resolved += r.resolved; reopened += r.reopened || 0; if(r.failed) failures++;
    fresh.push(...(r.items || []));
    if(r.created || r.resolved || r.reopened) console.log(`  ${g.name}: +${r.created} new, ${r.reopened || 0} reopened (the client followed up), ${r.resolved} resolved`);
  }

  // Link owners to Radar users (done here so newly added teammates are picked up).
  for(const role of ROLES){
    const p = matchProfile(role, profiles);
    if(p) await db().from('wa_tasks').update({ owner_user_id: p.id }).eq('owner_key', role.key).is('owner_user_id', null).eq('status', 'open');
  }

  // Each new or reopened item reaches its owner in Radar too, on every check (Check Now included):
  // the bell, and a push on their phone (Nov 23)
  if(!dry) { try { await notifyRadar(fresh, profiles); } catch(e){ console.error('  Radar notifications failed:', e.message); } }

  const open = check(await db().from('wa_tasks').select('*').eq('status', 'open').order('first_seen', { ascending: true }), 'load open');
  const link = config.radarUrl ? `\n<${config.radarUrl}|Open in Radar>` : '';
  let sent = 0, held = 0;
  const line = lineWith(clientNamer(groups, await loadClients().catch(() => [])));

  const byOwner = (key, list = open) => list.filter(t => t.owner_key === key);
  const muted = p => (p.muted_notification_types || []).includes('whatsapp_digest');
  // Their morning message in Radar lists what's open, so later only what's new since it; nothing
  // before their day starts (Dec 4, slack-hours.js). null: nothing goes to them this time.
  const forThem = async (p, list) => {
    const plan = await summaryPlan(p).catch(() => ({ send: true, since: null }));
    if(!plan.send){ held++; return null; }
    return { since: plan.since, list: plan.since ? list.filter(t => new Date(t.first_seen) > new Date(plan.since)) : list };
  };
  // The whole team's list, with the reader's own items first. No time in the title (Dec 4).
  const fullView = (key, heading, list = open, since = null) => {
    const sections = [...ROLES].sort((a, b) => (b.key === key) - (a.key === key)).map(r => ({ r, items: byOwner(r.key, list) })).filter(s => s.items.length)
      .map(s => `*${s.r.name}* (${s.items.length})\n${s.items.slice(0, 12).map(line).join('\n')}`);
    const head = since ? `${list.length} new since your morning message · ${open.length} open in all` : `${open.length} open · +${created} new · ${resolved} answered since last check`;
    return `*${heading}*\n${head}\n\n${sections.join('\n\n') || '_Nothing open._'}${link}`;
  };
  const testers = config.pilotIds;

  if(!notify){
    console.log('Checked from Radar, so no Slack messages this time.');
  } else if(testers === null){
    console.log('Radar settings not loaded, so no Slack messages this time.');
  } else if(testers.length){
    // Test mode: only the testers hear about it, and they get the full view. Nobody else is messaged.
    for(const id of testers){
      const p = profiles.find(x => String(x.id) === id);
      if(!p?.slack_user_id || muted(p)) continue;
      const role = ROLES.find(r => matchProfile(r, [p]));
      const them = await forThem(p, open);
      if(!them || (them.since && !them.list.length)) continue;
      const text = fullView(role ? role.key : '', them.since ? 'New WhatsApp client items (test mode, only you get this)' : 'WhatsApp client items (test mode, only you get this)', them.list, them.since);
      if(dry) console.log(`\n[dry] TEST MODE → ${p.name}\n${text}`); else if(await slackDM(p.slack_user_id, text)) sent++;
    }
  } else for(const role of ROLES){
    const p = matchProfile(role, profiles);
    if(!p?.slack_user_id || config.adminKeys.includes(role.key)) continue; // admins get the full view below
    if(muted(p)) continue;
    const them = await forThem(p, byOwner(role.key));
    const mine = them ? them.list : [];
    if(!mine.length) continue;
    const text = `*${them.since ? 'New WhatsApp client items for you' : 'WhatsApp client items for you'}* (${mine.length} ${them.since ? 'new since your morning message' : 'open'})\n${mine.slice(0, 25).map(line).join('\n')}${mine.length > 25 ? `\n…and ${mine.length - 25} more` : ''}${link}`;
    if(dry) console.log(`\n[dry] DM → ${role.name}\n${text}`); else if(await slackDM(p.slack_user_id, text)) sent++;
  }

  // Full view for Eric and Dan (live only).
  if(notify && testers && !testers.length) for(const key of config.adminKeys){
    const role = ROLES.find(r => r.key === key); const p = role && matchProfile(role, profiles);
    if(!p?.slack_user_id || muted(p)) continue;
    const them = await forThem(p, open);
    if(!them || (them.since && !them.list.length)) continue;
    const text = fullView(key, them.since ? 'New WhatsApp client items, the full team view' : 'WhatsApp client items, the full team view', them.list, them.since);
    if(dry) console.log(`\n[dry] FULL VIEW → ${role.name}\n${text}`); else if(await slackDM(p.slack_user_id, text)) sent++;
  }

  if(notify) await db().from('wa_tasks').update({ last_reminded_at: new Date().toISOString() }).eq('status', 'open');
  await logRun({ kind: 'digest', started_at: startedAt, finished_at: new Date().toISOString(), ok: failures === 0 || failures < groups.length,
    connection: 'open', messages_seen: seen, tasks_new: created + reopened, tasks_closed: resolved,
    note: `${groups.length} groups, ${open.length} open${reopened ? `, ${reopened} reopened (the client followed up)` : ''}, ${sent} Slack messages${held ? ` (${held} people waited for their morning message or their day)` : ''}${failures ? `, ${failures} groups failed` : ''}${notify ? '' : ', Check Now from Radar'}${dry ? ' (dry run)' : ''}` });
  console.log(`Digest done: ${groups.length} groups, +${created} new, ${reopened} reopened, ${resolved} answered, ${open.length} open, ${sent} Slack DMs.`);
}

// The team's weekend, in the connector's time zone (Radar's WhatsApp settings).
export function isWeekend(when = new Date()){
  const d = new Intl.DateTimeFormat('en-US', { timeZone: config.tz, weekday: 'short' }).format(when);
  return d === 'Sat' || d === 'Sun';
}
// An alert on a Saturday or Sunday waits for Monday's first check (sendHeldAlerts), so nobody is
// messaged on the weekend. Only the latest of each kind is kept.
const held = new Map();
export async function sendHeldAlerts(){
  if(isWeekend() || !held.size) return;
  const list = [...held.values()]; held.clear();
  for(const text of list) await alertAdmins(text);
}

export async function alertAdmins(text){
  if(isWeekend()){ held.set(text, text); console.log('Weekend, so this alert goes out Monday morning:', text); return; }
  const profiles = await loadProfiles();
  const testers = config.pilotIds;
  if(testers === null){ console.error('Not sent to Slack (Radar settings not loaded):', text); return; }
  if(testers.length){   // test mode: only the testers
    for(const id of testers){ const p = profiles.find(x => String(x.id) === id); if(p?.slack_user_id) await slackDM(p.slack_user_id, text); }
    return;
  }
  for(const key of config.adminKeys){
    const role = ROLES.find(r => r.key === key); const p = role && matchProfile(role, profiles);
    if(p?.slack_user_id) await slackDM(p.slack_user_id, text);
  }
}

// ---- Radar notifications (Nov 23) -----------------------------------------------------------------
// One notification per person per check ("2 new WhatsApp requests"), in the bell, and a push through
// Radar (RADAR_URL; Radar holds the push keys). Muting "A client asks you for something in WhatsApp"
// in Radar's Settings → Notifications (everywhere, or just in the app or on the phone) is honored.
// In test mode only the testers hear about it.
const TYPE = 'whatsapp_request';
export async function notifyRadar(items, profiles, deps){
  const DB = (deps && deps.db) || db, get = (deps && deps.fetch) || fetch;
  if(!items.length || config.pilotIds === null) return;
  const per = new Map();
  for(const it of items){
    const role = ROLES.find(r => r.key === it.owner_key), p = role && matchProfile(role, profiles);
    if(!p) continue;
    if(config.pilotIds.length && !config.pilotIds.includes(String(p.id))) continue;
    if(!per.has(p.id)) per.set(p.id, { p, list: [] });
    per.get(p.id).list.push(it);
  }
  const pushes = [];
  for(const { p, list } of per.values()){
    const m = p.muted_notification_types || [];
    if(m.includes(TYPE)) continue;
    const again = list.filter(x => x.reopened).length, high = list.some(x => x.high);
    const title = list.length === 1 ? `${list[0].client} on WhatsApp${list[0].reopened ? ', again' : ''}` : `${list.length} new WhatsApp requests${again ? ` (${again} again)` : ''}`;
    const body = list.slice(0, 3).map(x => list.length === 1 ? x.title : `${x.client}: ${x.title}`).join(' · ') + (list.length > 3 ? ` · and ${list.length - 3} more` : '') + (high ? ' (high priority)' : '');
    if(!m.includes('app:' + TYPE)){
      // one request: the bell opens it (Nov 24); more: the WhatsApp screen
      const row = { user_id: p.id, type: TYPE, title, body, target_view: 'whatsapp', read: false };
      if(list.length === 1 && list[0].id) row.target_id = String(list[0].id);
      const { error } = await DB().from('notifications').insert(row);
      if(error) console.error('  notification failed:', error.message);
    }
    if(!m.includes('push:' + TYPE)) pushes.push({ userId: p.id, title, body, view: 'whatsapp' });
  }
  // RADAR_URL may carry a screen (…/#whatsapp, as in .env.example): the push goes to the site itself
  let origin = ''; try { origin = new URL(config.radarUrl).origin; } catch(e) {}
  if(!pushes.length || !origin || origin === 'null') return;
  const res = await get(`${origin}/api/integrations?route=service-push`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-radar-service-key': config.supabaseKey() }, body: JSON.stringify({ pushes }),
  });
  if(!res.ok) console.error(`  Radar push failed: ${res.status}`);
  else { const r = await res.json().catch(() => ({})); console.log(`  Radar: ${per.size} notified, ${r.sent || 0} push${r.sent === 1 ? '' : 'es'} sent`); }
}
