// The two things Based Radar watches for the team:
//   1. The weekly update — every client gets one a week: an approver checks it and sends it the
//      day it's ready. A client is due on its win day, else 7 days after its last update (never
//      on a weekend), and overdue after that; one that never had one is due once, then late.
//      Each client's update is Sent, Due or Overdue; a client set to "No weekly update" has none.
//   2. Client health — Watch and At risk, worked out every time data changes from what the
//      app already knows: updates sent, hours against budget, work logged, overdue tasks and
//      the owner's own risk flag. Thresholds live in Settings → Updates.

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const UPDATE_EVERY_DAYS = 7;
// Nothing here ever sends to a client: every update is checked and sent by an approver.
const DEFAULT_UPDATE_AUTOMATION = { autoDraft: true, remindBehind: true, mondaySummary: true };
const DEFAULT_HEALTH_SIGNALS = {
  noUpdateDays: [8, 14], lateOfLast4: [2, 3], hoursPacePct: [110, 150], underUsedPct: 50,
  nothingLoggedDays: [7, 14], overdueTasks: [2, 4], ownerFlag: [3, 4], importantBump: true, quietDays: 7,
};
function updateAutomation(){ return Object.assign({}, DEFAULT_UPDATE_AUTOMATION, (typeof settings !== 'undefined' && settings.updatesAutomation) || {}); }
function healthThresholds(){ return Object.assign({}, DEFAULT_HEALTH_SIGNALS, (typeof settings !== 'undefined' && settings.healthSignals) || {}); }
// Focus clients (data.js) are watched closer (Nov 23): "nothing logged" warns a quarter sooner, an
// update not sent turns At risk halfway sooner, one late update of the last four or one overdue
// task is already Watch, and hours under 70% of the month's pace are flagged. The over-budget pace
// and the owner's risk flag stay as they are. The server's Monday summary uses the same rule.
function focusThresholds(T){
  const days = ([w, r]) => { const a = Math.max(1, Math.round(w * .75)); return [a, Math.max(a + 1, Math.round(r * .75))]; };
  const less = ([w, r]) => { const a = Math.max(1, w - 1); return [a, Math.max(a + 1, r - 1)]; };
  return Object.assign({}, T, {
    nothingLoggedDays: days(T.nothingLoggedDays),
    noUpdateDays: [T.noUpdateDays[0], Math.max(T.noUpdateDays[0] + 1, Math.round(T.noUpdateDays[0] + (T.noUpdateDays[1] - T.noUpdateDays[0]) / 2))],
    lateOfLast4: less(T.lateOfLast4), overdueTasks: less(T.overdueTasks),
    underUsedPct: Math.min(90, (T.underUsedPct || 50) + 20),
  });
}
function clientThresholds(c){ const T = healthThresholds(); return typeof isFocus === 'function' && isFocus(c) ? focusThresholds(T) : T; }

// ---- time helpers ------------------------------------------------------------------------
// rNow() is "now" for every rule here. Health's trend re-runs the same rules as of a past day
// (withAsOf), and every rule only counts what already existed by then.
let _asOf = null;
function rNow(){ return _asOf ? new Date(_asOf) : new Date(); }
function withAsOf(d, fn){ const prev = _asOf; _asOf = d; try{ return fn(); } finally { _asOf = prev; } }
function dayStart(d){ const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function addDays(d, n){ const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function atTime(day, hhmm){ const [h, m] = String(hhmm || '00:00').split(':').map(Number); const x = new Date(day); x.setHours(h || 0, m || 0, 0, 0); return x; }
// Dates in words with one formatter each, made once (Dec 1): toLocale…String builds a new formatter on
// every call, and Health's 12 weeks call these thousands of times; same words out.
const _fmtDT = {};
function fmtWith(d, key, opts){ const x = d instanceof Date ? d : new Date(d); return isNaN(x) ? 'Invalid Date' : (_fmtDT[key] || (_fmtDT[key] = new Intl.DateTimeFormat('en-US', opts))).format(x); }
function fmtTime(d){ return fmtWith(d, 't', { hour: 'numeric', minute: '2-digit' }); }

function fmtShortDate(d){ return fmtWith(d, 'md', { month: 'short', day: 'numeric' }); }
function fmtDay(d){ return fmtWith(d, 'wd', { weekday: 'short' }); }
function daysBetween(a, b){ return Math.floor((dayStart(b) - dayStart(a)) / 86400000); }
// "Today" · "Yesterday" · "Monday" (this week) · "Nov 12"
function relDay(d){
  const n = daysBetween(d, rNow());
  if(n <= 0) return 'Today';
  if(n < 7) return DAY_NAMES[new Date(d).getDay()];
  return fmtShortDate(new Date(d));
}
// "1 day 19 hours" · "3 hours 45 minutes" · "12 minutes"
function fmtDuration(ms){
  const mins = Math.max(0, Math.round(ms / 60000)), d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  const p = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if(d) return h ? `${p(d, 'day')} ${p(h, 'hour')}` : p(d, 'day');
  if(h) return m ? `${p(h, 'hour')} ${p(m, 'minute')}` : p(h, 'hour');
  return p(m, 'minute');
}
function fmtWait(since){
  const mins = Math.max(0, Math.round((rNow() - new Date(since)) / 60000));
  if(mins < 60) return `${mins}m`;
  if(mins < 1440) return `${Math.round(mins / 60)}h`;
  return `${Math.round(mins / 1440)}d`;
}

// ---- the week -------------------------------------------------------------------------------
// "This week" is the last 7 days, today included. Each client has its own due day.
function updateCycle(now){
  now = now || rNow();
  const weekStart = dayStart(addDays(now, -(UPDATE_EVERY_DAYS - 1)));
  return { now, weekStart, label: `${fmtShortDate(weekStart)} – ${fmtShortDate(now)}` };
}
// "today" · "Monday" · "Nov 12", for the middle of a sentence.
function relDayLower(d){ const r = relDay(d); return r === 'Today' ? 'today' : r; }
// A time today, else the day: "2:15 PM" · "Monday" · "Nov 12".
function whenShort(d){ return daysBetween(d, rNow()) <= 0 ? fmtTime(new Date(d)) : relDay(d); }
// When a client's next update is due: its win day each week, else 7 days after its last one (a
// weekend moves to the Friday before). One that never had one is due once, then late (below).
function clientDue(c, now){
  now = now || rNow();
  const last = lastCoveredAt(c);   // a skipped week counts (Nov 27)
  // A client with a win day (Monday to Friday) gets its win that day, every calendar week: sent
  // any day this week counts, and next week's is due on next week's win day.
  const wd = typeof winDayNow === 'function' ? winDayNow(c, now) : null;   // a new day from Spread Win Days starts next week
  if(wd){
    const monday = dayStart(addDays(now, -((now.getDay() + 6) % 7))), thisDue = addDays(monday, wd - 1);
    // sent this week: the next one is on next week's day (a new day may start then)
    const done = !!last && last >= monday, next = addDays(monday, 7);
    const due = done ? addDays(next, ((typeof winDayNow === 'function' ? winDayNow(c, next) : null) || wd) - 1) : thisDue;
    return { last, due, daysLeft: daysBetween(now, due), done };
  }
  // Never had one: due a week after the client started (its start date, else when it was added), and
  // never before Radar's first Friday. It used to be "due today" every day until one went out (Nov 22).
  // A new day that starts later (Spread Win Days): once that 7-day due reaches its week, the new day decides.
  const start = typeof winDayStart === 'function' ? winDayStart(c) : null;
  let due;
  if(last) due = dayStart(addDays(last, UPDATE_EVERY_DAYS));
  else {
    const from = clientStartedAt(c), first = new Date(FIRST_UPDATES_DUE + 'T00:00:00');
    due = from ? dayStart(addDays(from, UPDATE_EVERY_DAYS)) : first;
    if(due < first) due = first;
  }
  due = weekdayDue(due);
  if(start && due >= dayStart(addDays(start, -(start.getDay() + 6) % 7))) due = dayStart(start);
  const daysLeft = daysBetween(now, due);
  return { last, due, daysLeft, done: !!last && daysLeft > 0 };
}
// Radar started counting weekly updates the week of Monday Nov 23, 2026. A client that hasn't had one
// through Radar is first due that Friday (or a week after it started, if that's later): due once,
// then late. Before this it showed "Due today" every day until its first update went out.
const FIRST_UPDATES_DUE = '2026-11-27';
// Nothing is due on a weekend: an update that would fall on a Saturday or Sunday is due the Friday before.
function weekdayDue(d){ const k = d.getDay(); return k === 6 ? addDays(d, -1) : k === 0 ? addDays(d, -2) : d; }
function dueText(daysLeft, due){
  if(daysLeft < -59) return 'Months overdue';
  if(daysLeft < -13) return `${Math.floor(-daysLeft / 7)} weeks overdue`;
  if(daysLeft < 0) return `${-daysLeft} day${daysLeft === -1 ? '' : 's'} overdue`;
  if(daysLeft === 0) return 'Due today';
  if(daysLeft === 1) return 'Due tomorrow';
  return 'Due ' + (daysLeft < 7 ? DAY_NAMES[due.getDay()] : fmtShortDate(due));
}
// The dates an update covers: the day after the last one to today ("November 11 to 17").
function updateRangeLabel(c){
  const now = rNow(), sent = c ? lastSentAt(c) : null, out = c ? skipsOf(c).filter(x => x.keep === false).pop() : null;
  const last = out && (!sent || out.t > sent) ? out.t : sent;   // a skip that kept its work: this one covers that week too
  let a = last ? addDays(dayStart(last), 1) : addDays(dayStart(now), -(UPDATE_EVERY_DAYS - 1));
  if(a > now) a = dayStart(now);
  const long = d => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  if(daysBetween(a, now) === 0) return long(now);
  return `${long(a)} to ${a.getMonth() === now.getMonth() ? now.getDate() : long(now)}`;
}

// The person who looks after a client: the one who logged most of its work in the last 60 days
// (falls back to the latest draft's author). Shown as "Owner" and used for reminders.
function clientOwner(c){
  if(!c) return '';
  // Someone removed from the team can't own a client: skip them (once the team has loaded), so
  // the client falls to whoever does its work now, or to "No owner yet".
  const ps = typeof teamProfiles !== 'undefined' ? teamProfiles : [];
  const onTeam = n => !!n && (!ps.length || ps.some(p => p.name === n));
  if(c.customFieldValues && onTeam(c.customFieldValues.owner)) return c.customFieldValues.owner;
  const since = addDays(rNow(), -60), tally = {};
  (c.improvements || []).forEach(i => { if(onTeam(i.author) && new Date(i.date) >= since) tally[i.author] = (tally[i.author] || 0) + 1; });
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  if(top) return top[0];
  const d = (c.drafts || []).filter(x => onTeam(x.author)).sort((a, b) => new Date(b.draftPendingSince || 0) - new Date(a.draftPendingSince || 0))[0];
  return d ? d.author : '';
}
function firstName(name){ return String(name || '').split(' ')[0]; }
function profileByName(name){ return (typeof teamProfiles !== 'undefined' ? teamProfiles : []).find(p => p.name === name); }
function initialsOf(name){ const w = String(name || '?').trim().split(/\s+/); return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); }
function avatarColorIndex(name){ const ps = (typeof teamProfiles !== 'undefined' ? teamProfiles : []); const i = ps.findIndex(p => p.name === name); return ((i < 0 ? String(name).length : i) % 4) + 1; }
function avHtml(name, extra){ return `<span class="av a${avatarColorIndex(name)}"${extra ? ' ' + extra : ''} title="${escapeHtml(name)}" aria-label="${escapeHtml(name)}">${escapeHtml(initialsOf(name))}</span>`; }
function clientMono(c){ return String(c?.name || '?').replace(/[^A-Za-z0-9& ]/g, '').split(/\s+/).filter(w => w && w !== '&').map(w => w[0]).join('').slice(0, 2).toUpperCase(); }
// Each client keeps its own color behind its letters (from its id, so a rename doesn't change it).
// Logo colors go round the eight tints in A–Z order, so no color covers more than ⌈n/8⌉ clients
// and neighbors in an alphabetical list never match. Unknown clients fall back to a hash.
let _monoColors = { sig: '', map: new Map() };
function clientColor(c){
  const all = typeof clients !== 'undefined' && Array.isArray(clients) ? clients : [];
  const sig = all.map(x => x.id + ':' + x.name).join('|');
  if(sig !== _monoColors.sig){
    const map = new Map();
    all.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }) || String(a.id).localeCompare(String(b.id)))
      .forEach((x, i) => map.set(x.id, 'mc' + (i % 8 + 1)));
    _monoColors = { sig, map };
  }
  if(c && _monoColors.map.has(c.id)) return _monoColors.map.get(c.id);
  const k = String((c && (c.id || c.name)) || '?'); let h = 0; for(let i = 0; i < k.length; i++) h = (h * 31 + k.charCodeAt(i)) >>> 0; return 'mc' + (h % 8 + 1);
}
function monoHtml(c, cls){ return `<span class="mono ${clientColor(c)}${cls ? ' ' + cls : ''}" aria-hidden="true">${escapeHtml(clientMono(c))}</span>`; }

// ---- sent history (for "Last 8 weeks" and the late/missed signal) --------------------------
// Kept in app_storage 'update-history' as { clientId: [ISO sent times] }; written whenever an
// update is sent (recordDraftSent → recordUpdateSent, on the desktop and the iPhone).
let updateHistory = {};
async function loadUpdateHistory(){
  const raw = await safeGet('update-history');
  try{ updateHistory = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {}; }catch(e){ updateHistory = {}; }
}
async function recordUpdateSent(clientId, at){
  await loadUpdateHistory();
  const list = updateHistory[clientId] || (updateHistory[clientId] = []);
  const t = at ? new Date(at) : rNow();
  // One send can stamp several drafts (Group & Send, a combined email): count it once.
  if(list.some(x => Math.abs(new Date(x) - t) < 10 * 60000)) return;
  list.push(t.toISOString());
  updateHistory[clientId] = list.slice(-40);
  await safeSet('update-history', JSON.stringify(updateHistory));
}
// ---- updates in one week (Dec 1) -----------------------------------------------------------------
// A client gets one update a week. Nothing stops another one, but when one would take a client past
// the notice (Settings → Weekly updates, "Let me know before a client gets…", default its 2nd), Radar
// says first how many already went this week (Monday to Sunday) and how much work was in them: in
// Review and Queue, and as its own step when you click to send (weekSendGate), before anything opens. Wins that send themselves wait for an
// approver instead (lib/auto-wins.js). settings.updatesWeekNotice: how many a week is fine (0 = never).
function weekNoticeLimit(){ const v = typeof settings !== 'undefined' && settings ? settings.updatesWeekNotice : undefined; return v === 0 || v === '0' ? 0 : Number(v) > 0 ? Number(v) : 1; }
function weekMonday(now){ now = now || rNow(); return dayStart(addDays(now, -((now.getDay() + 6) % 7))); }
function weekSendNotice(c){
  const limit = weekNoticeLimit(); if(!c || !limit) return null;
  const from = weekMonday(), sends = sentTimes(c).filter(t => t >= from);
  if(sends.length < limit) return null;
  const ids = new Set();
  (c.drafts || []).forEach(d => { if(d.draftSentAt && new Date(d.draftSentAt) >= from) (d.draftImprovementIds || []).forEach(i => ids.add(String(i))); });
  return { n: sends.length, last: sends[sends.length - 1], items: ids.size, limit };
}
function nthWord(n){ return ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh'][n] || n + 'th'; }
// { title, text } in plain words, or null when it's fine
function weekSendNoticeWords(c){
  const x = weekSendNotice(c); if(!x) return null;
  const day = relDay(x.last), when = (day === 'Today' ? 'today' : daysBetween(x.last, rNow()) === 1 ? 'yesterday' : day) + ' at ' + fmtTime(x.last);
  return {
    title: `${c.name} already got ${x.n === 1 ? 'an update' : x.n + ' updates'} this week`,
    text: `The last one went ${when}${x.items ? `, with ${x.items} improvement${x.items === 1 ? '' : 's'}` : ''}. This would be the ${nthWord(x.n + 1)} this week. You can still send it.`,
  };
}
// Its own step when you click to send (Dec 1): the notice, then Continue opens the Send Email sheet (or
// copies the WhatsApp win, or the iPhone's send). true to go on.
async function weekSendGate(c){
  const w = weekSendNoticeWords(c); if(!w) return true;
  return !!(await confirmDialog(w.text.replace(/ You can still send it\.$/, ''), { title: w.title, confirmLabel: 'Continue' }));
}
function weekSendWarnHtml(c){
  const w = weekSendNoticeWords(c);
  return w ? `<div class="rvn-warn is-week" role="note">${icon('info')}<div><b>${escapeHtml(w.title)}</b><span>${escapeHtml(w.text)}</span></div></div>` : '';
}
// ---- skipped weeks (Nov 27) ----------------------------------------------------------------------
// An admin or approver can skip a client's update for a week (Review, or the iPhone): nothing goes out,
// and the week counts as skipped, not missed. Kept in app_storage 'update-skips' as
// { clientId: [{ at, by, keep, reason, authors }] } (update-parts.js skipUpdateWeek). A skip covers the
// week the way a send does: the next one is due a week later, nobody is chased, Health doesn't call it
// missed or late. The server reads the same list (lib/update-automations.js).
let updateSkips = {};
async function loadUpdateSkips(){
  const raw = await safeGet('update-skips');
  try{ updateSkips = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {}; }catch(e){ updateSkips = {}; }
}
function skipsOf(c){ return ((c && updateSkips[c.id]) || []).filter(x => x && x.at).map(x => Object.assign({}, x, { t: new Date(x.at) })).filter(x => x.t <= rNow()).sort((a, b) => a.t - b.t); }
// sends and skips together: what "the last one" means for when the next is due
function coveredTimes(c){ return sentTimes(c).concat(skipsOf(c).map(x => x.t)).sort((a, b) => a - b); }
function lastCoveredAt(c){ const s = coveredTimes(c); return s.length ? s[s.length - 1] : null; }
// the skip in a week, if nothing was sent that week
function skipIn(c, from, to){ return skipsOf(c).filter(x => x.t >= from && x.t < to).pop() || null; }
// a week's letter, from sends and skips: o on time · l late (more than 7 days after the one before,
// a skip counting as one before) · s skipped · then whatever the caller says for neither
function weekLetter(c, sends, covered, from, to){
  const t = sends.find(x => x >= from && x < to);
  if(t){ const prev = covered.filter(x => x < t).pop(); return prev && daysBetween(prev, t) > UPDATE_EVERY_DAYS ? 'l' : 'o'; }
  return skipIn(c, from, to) ? 's' : null;
}
// "Sent today" · "Skipped Monday": what happened to this week's update
function weekDoneWord(w){ return `${w.skipped ? 'Skipped' : 'Sent'} ${relDayLower(w.last)}`; }
function sentTimes(c){
  const fromHist = (updateHistory[c.id] || []).map(t => new Date(t));
  (c.drafts || []).forEach(d => { if(d.draftSentAt){ const t = new Date(d.draftSentAt); if(!fromHist.some(x => Math.abs(x - t) < 60000)) fromHist.push(t); } });
  const now = rNow();
  return fromHist.filter(t => t <= now).sort((a, b) => a - b);
}
function lastSentAt(c){ const s = sentTimes(c); return s.length ? s[s.length - 1] : null; }
// The last 8 weeks (Monday to Sunday), oldest first: 'o' sent on time · 'l' sent late (more than
// 7 days after the one before) · 'm' nothing sent · 'p' this week, not sent yet · 'n' before history began.
function weekHistory(c){
  const now = rNow(), sends = sentTimes(c), covered = coveredTimes(c), first = covered[0], out = [];
  const monday = dayStart(addDays(now, -((now.getDay() + 6) % 7)));
  for(let k = 7; k >= 0; k--){
    const from = addDays(monday, -7 * k), to = addDays(from, 7);
    const x = weekLetter(c, sends, covered, from, to);   // o · l · s (skipped, Nov 27)
    if(x){ out.push(x); continue; }
    if(k === 0){ out.push('p'); continue; }
    out.push(!first || first >= to ? 'n' : 'm');
  }
  return out;
}
function onTimeSummary(seq){
  const done = seq.slice(0, 7).filter(x => x !== 'n' && x !== 's');   // a skipped week is neither on time nor late
  return { onTime: done.filter(x => x === 'o').length, total: done.length };
}
function histDotsHtml(seq){
  const late = seq.filter(x => x === 'l' || x === 'm').length;
  const cls = { o: '', l: 'l', m: 'm', p: 'p', n: 'p', s: 's' };
  return `<span class="hist" role="img" aria-label="Last 8 weekly updates: ${late} late or missed">${seq.map(x => cls[x] ? `<i class="${cls[x]}"></i>` : '<i></i>').join('')}</span>`;
}
function weekStripHtml(c){
  const now = rNow(), seq = weekHistory(c), sends = sentTimes(c), monday = dayStart(addDays(now, -((now.getDay() + 6) % 7)));
  const words = { o: 'On time', l: 'Late', m: 'Missed', n: '—', s: 'Skipped' }, cls = { o: '', l: 'l', m: 'm', p: 'p', n: 'p', s: 's' };
  return `<div class="wkstrip" role="list" aria-label="Weekly updates, last 8 weeks">${seq.map((x, i) => {
    const from = addDays(monday, -7 * (7 - i)), sent = sends.find(t => t >= from && t < addDays(from, 7));
    const word = x === 'p' ? dueText(clientDue(c).daysLeft, clientDue(c).due) : words[x];
    return `<div class="${cls[x]}" role="listitem"><i></i><b>${fmtShortDate(sent || from)}</b><span>${word}</span></div>`;
  }).join('')}</div>`;
}

// When a client started with us: its start date, else when it was added to Radar.
function clientStartedAt(c){
  if(c && c.startDate){ const d = new Date(String(c.startDate).slice(0, 10) + 'T12:00:00'); if(!isNaN(d)) return d; }
  if(c && c.createdAt){ const d = new Date(c.createdAt); if(!isNaN(d)) return d; }
  return null;
}

// ---- What to log for next ----------------------------------------------------------------------
// The clients worth logging work for now, best first, each with why: time you tracked for a client
// without logging the work; your clients whose update is due (or nearly) with nothing logged; and
// your clients with nothing logged for a while. Clients already in your Queue aren't repeated.
// Used by the Queue (under its list) and the Log Improvement sheets (desktop and iPhone).
function logSuggestions(limit){
  const me = typeof myName === 'function' ? myName() : '', uid = typeof currentUser !== 'undefined' && currentUser ? currentUser.id : null;
  if(!me || !uid) return [];
  const T = healthThresholds(), now = rNow();
  const entries = (typeof timeEntries !== 'undefined' ? timeEntries : []).filter(e => e.userId === uid && !e.deletedAt && !e.improvementId && !e.logged && e.clientId);
  const canWork = c => typeof waCanWork !== 'function' || waCanWork(c);
  const out = [];
  attentionEligibleClients().filter(canWork).forEach(c => {
    // in your Queue already: work of yours for the email, or a part of yours not sent yet
    const w = clientWeek(c), mine = w.forEmail.filter(i => i.author === me);
    const d = typeof getDraftFor === 'function' ? getDraftFor(c, me) : null;
    const inQueue = mine.length || (d && d.draft && !d.draftSentAt && (d.draftStatus === 'pending' || d.draftStatus === 'approved') && !draftHasNoWork(c, d));
    if(inQueue) return;
    const from = toDateStr(w.since), mins = entries.filter(e => e.clientId === c.id && e.date >= from).reduce((n, e) => n + (e.minutes || 0), 0);
    const owner = clientOwner(c) === me, open = !w.sent && !w.forEmail.length;
    let score = 0; const why = [];
    if(mins){ score += 300 + Math.min(mins, 600) / 10; why.push(`${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')} tracked, no work logged`); }
    if(owner && open && w.daysLeft <= 2){
      score += 200 - w.daysLeft * 10;
      const when = w.late ? `${w.daysLeft === -1 ? '1 day' : `${-w.daysLeft} days`} overdue` : w.daysLeft === 0 ? 'Due today' : w.daysLeft === 1 ? 'Due tomorrow' : `Due ${DAY_NAMES[w.due.getDay()]}`;
      why.push(mins ? when : `${when}, ${w.logged.length ? 'only internal work logged' : 'nothing logged'}`);
    }
    if(owner && !why.length){
      const lastLog = (c.improvements || []).map(i => new Date(i.date)).filter(x => x <= now).sort((a, b) => b - a)[0];
      const q = lastLog || clientStartedAt(c), n = q ? daysBetween(q, now) : 0;
      if(q && n >= clientThresholds(c).nothingLoggedDays[0]){ score += 100 + Math.min(n, 60); why.push(lastLog ? `Nothing logged in ${n} days` : 'Nothing logged yet'); }
    }
    if(!score) return;
    if(why.length > 1) why[1] = why[1].toLowerCase();
    out.push({ c, score, why: why.join(' · '), mins });
  });
  out.sort((a, b) => focusFirst(a.c, b.c) || b.score - a.score || (b.c.importance || 0) - (a.c.importance || 0) || a.c.name.localeCompare(b.c.name));
  return limit ? out.slice(0, limit) : out;
}

// ---- this week's update for one client ------------------------------------------------------
const STEP_NAMES = ['Logged', 'Ready for review', 'Approved', 'Sent'];
// Work is logged for this update, all of it internal: what to do about it, said the same everywhere.
const INTERNAL_ONLY_NOTE = 'Nothing for the email yet: log work or switch an item to Email';
function clientWeek(c){
  const now = rNow(), drafts = c.drafts || [], owner = clientOwner(c);
  const { last, due, daysLeft, done: doneThisWeek } = clientDue(c, now);
  const since = last || addDays(now, -UPDATE_EVERY_DAYS);
  // This update's work: everything logged since the last one went out, plus anything meant for
  // the email that was logged before it but didn't make it in (logged after that draft was
  // written, for example). Sent work is marked out of the email when it's approved, so it never
  // comes back; the carry-over only looks two weeks back.
  // Also (Nov 21): work logged since then with an earlier date (back-dated), and older work someone
  // chose to add to the next update (carryOver, from "Never went out" in the Queue).
  const logged = (c.improvements || []).filter(i => {
    const t = new Date(i.date);
    if(t > now) return false;
    if(t > since) return true;
    if(i.createdAt && new Date(i.createdAt) > since) return true;
    if(i.carryOver && i.includeInEmail !== false) return true;
    return !!last && i.includeInEmail !== false && t > addDays(since, -14);
  });
  // Work meant for the email that never went out: before the two-week carry-over, never sent (sending
  // switches it out of the email), from the last four months. Shown in the Queue, to add or leave out.
  // Only work an update Radar recorded could have taken (Dec 1): logged no earlier than two weeks before
  // the client's first update in Radar. Older work went out (or not) before Radar kept track, so the
  // first update sent from Radar no longer turns months of it into "never went out".
  const first = last ? coveredTimes(c)[0] : null;
  const missed = !last ? [] : (c.improvements || []).filter(i => i.includeInEmail !== false && !i.carryOver && !logged.includes(i)
    && new Date(i.date) <= addDays(since, -14) && new Date(i.date) > addDays(since, -120) && new Date(i.date) > addDays(first, -14)
    && !(c.drafts || []).some(d => d.draftSentAt && (d.draftImprovementIds || []).includes(i.id)));
  // what can go in the email: work marked internal ("Include in email" off) is logged, but there's
  // nothing to write a draft from until something here is meant for the client
  const forEmail = logged.filter(i => i.includeInEmail !== false);
  const w = { c, owner, holder: owner, logged, forEmail, missed, since, last, due, daysLeft, dueText: dueText(daysLeft, due),
    done: 0, behind: null, sent: false, late: false, state: 'due', draft: null };
  const approved = drafts.find(d => d.draftStatus === 'approved' && !d.draftSentAt);
  const inReview = drafts.find(d => d.draftStatus === 'pending' && d.readyToNotify && !draftHasNoWork(c, d, logged));
  const written = drafts.find(d => d.draftStatus === 'pending' && !draftHasNoWork(c, d, logged));   // a draft with nothing behind it isn't a step
  if(approved) Object.assign(w, { done: 3, draft: approved, holder: 'approvers', note: 'Approved · ready to send' });
  else if(inReview) Object.assign(w, { done: 2, draft: inReview, holder: 'approvers', note: `In Review since ${whenShort(inReview.draftPendingSince || now)}` });
  else if(written) Object.assign(w, { done: 1, draft: written, holder: written.author, note: `Draft waiting on ${firstName(written.author)} since ${whenShort(written.draftPendingSince || now)}` });
  else if(forEmail.length) Object.assign(w, { done: 1, note: `${forEmail.length} improvement${forEmail.length === 1 ? '' : 's'} logged · no draft yet` });
  else if(logged.length) w.note = INTERNAL_ONLY_NOTE;
  else {
    const lastLog = (c.improvements || []).map(i => new Date(i.date)).filter(d => d <= now).sort((a, b) => b - a)[0];
    w.note = lastLog ? `Nothing logged since ${fmtShortDate(lastLog)}` : 'Nothing logged yet';
  }
  // Set to "No weekly update" (the agency itself, an internal client): nothing is ever due.
  if(!getsUpdates(c)) return Object.assign(w, { off: true, state: 'off', holder: '', daysLeft: 9999, dueText: 'No weekly update', note: 'No weekly update · work and hours are still logged' });
  // Sent in the last 7 days: done for this week. The next update's progress is kept in w.next.
  if(doneThisWeek){
    const sentDraft = drafts.filter(d => d.draftSentAt).sort((a, b) => new Date(b.draftSentAt) - new Date(a.draftSentAt))[0] || null;
    const ago = daysBetween(last, now), sentWord = ago === 0 ? 'today' : ago === 1 ? 'yesterday' : fmtShortDate(last);
    // skipped rather than sent (Nov 27): the last one is a skip, with nothing sent after it
    const sk = skipsOf(c).pop(), skipped = sk && +sk.t === +last ? sk : null;
    w.next = { done: w.done, draft: w.draft, holder: w.holder, note: w.note };
    return Object.assign(w, { done: 4, sent: true, state: 'sent', draft: skipped ? null : sentDraft, holder: '', skipped,
      note: `${skipped ? `Skipped by ${skipped.by === myName() ? 'you' : firstName(skipped.by)}` : 'Sent'} ${sentWord} · next due ${daysLeft === 1 ? 'tomorrow' : (daysLeft < 7 ? DAY_NAMES[due.getDay()] : fmtShortDate(due))}` });
  }
  // Due or overdue: the next step is the one it's waiting on.
  // Not sent: late, due today, or (a client with a win day later this week) coming up.
  w.behind = w.done; w.late = daysLeft < 0; w.state = w.late ? 'late' : daysLeft > 0 ? 'upcoming' : 'due';
  return w;
}
// A written draft with nothing behind it any more: everything it was written from was deleted or
// switched to Internal (or, for a draft that never recorded its work, nothing of the writer's is
// logged for it). It
// can't be sent for review or approved until it's rewritten from what's logged now.
function draftHasNoWork(c, d, logged){
  if(!c || !d || !d.draft || d.draftSentAt || d.draftStatus !== 'pending') return false;
  const ids = d.draftImprovementIds || [], imps = c.improvements || [];
  // switched to Internal counts as gone too, while the writer still has the draft (Nov 30)
  if(ids.length) return !ids.some(id => imps.some(i => i.id === id && (i.includeInEmail !== false || d.readyToNotify)));
  return !(logged || clientWeek(c).logged).some(i => i.author === d.author && i.includeInEmail !== false);
}
// Work in your draft that you've since switched to Internal (Nov 30): the draft still talks about it,
// so it can't go for review as it is. Only while the writer still has it: once it's sent for review
// the work is locked, and approving switches a draft's work off on purpose.
function draftOutNow(c, d){
  if(!c || !d || !d.draft || d.draftSentAt || d.draftStatus !== 'pending' || d.readyToNotify) return [];
  const ids = d.draftImprovementIds || [];
  return ids.length ? (c.improvements || []).filter(i => ids.includes(i.id) && i.includeInEmail === false) : [];
}
// Due within 2 days but sent last week: show the next update's progress, not last week's send.
function weekView(w){ return w.sent && w.next && w.daysLeft <= 2 ? Object.assign({}, w, w.next, { sent: false, behind: null, upcoming: true }) : w; }
function needsUpdate(w){ return w.state === 'due' || w.state === 'late'; }
function stepsHtml(w){
  if(w.off) return '';
  if(w.sent) return '<span class="steps sent" role="img" aria-label="Sent"><i></i><i></i><i></i><i></i></span>';
  if(w.upcoming){ let o = ''; for(let k = 0; k < 4; k++) o += k < w.done ? '<i class="d"></i>' : '<i></i>'; return `<span class="steps" role="img" aria-label="${w.dueText}: ${w.done ? STEP_NAMES[w.done - 1].toLowerCase() : 'not started'}">${o}</span>`; }
  let out = '';
  for(let k = 0; k < 4; k++) out += k < w.done ? '<i class="d"></i>' : (w.behind === k ? `<i class="b${w.late ? ' r' : ''}"></i>` : '<i></i>');
  const label = `${w.dueText}: ${w.behind != null ? STEP_NAMES[w.behind].toLowerCase() + ' is next' : 'not started'}`;
  return `<span class="steps" role="img" aria-label="${label}">${out}</span>`;
}
// Overdue first (longest first), then due today; most important clients first within each.
// Focus clients first (data.js), then the soonest due, then the most important.
function dueOrder(a, b){ return focusFirst(a.c, b.c) || a.daysLeft - b.daysLeft || (b.c.importance || 0) - (a.c.importance || 0); }
// Approvers and admins see every client; a team member sees the clients they own.
function seesEveryone(){ return typeof canApprove === 'function' && canApprove(); }
// "My clients" is one thing everywhere (Nov 21): your scope of work and what you've worked on lately
// (waYours, work-areas.js), picked with the Show switch on All Clients and on Health. Health, the
// Dashboard's health card and the Health badge count the same clients All Clients shows, so their
// numbers always agree. The switch only exists when that's some of the clients, not none or all.
function myClientsSplit(){
  const ac = activeClients(), yours = typeof waYours === 'function' ? ac.filter(waYours) : ac;
  return { yours, has: yours.length > 0 && yours.length < ac.length };
}
function myClientsOn(){ return myClientsSplit().has && (typeof clientsMine === 'undefined' || clientsMine); }
function healthScopeClients(){
  const all = attentionEligibleClients();
  return myClientsOn() ? all.filter(waYours) : all;
}
function weekSummary(list){
  const ws = list.map(clientWeek);
  return { ws, sent: ws.filter(w => w.sent).length, behind: ws.filter(needsUpdate).length, late: ws.filter(w => w.state === 'late').length,
    due: ws.filter(w => w.state === 'due').length, total: ws.length };
}

// ---- client health --------------------------------------------------------------------------
function monthHours(c, now){
  now = now || rNow();
  const m0 = new Date(now.getFullYear(), now.getMonth(), 1);
  const list = (typeof timeEntries !== 'undefined' ? timeEntries : []).filter(e => e.clientId === c.id && new Date(e.date + 'T12:00:00') >= m0 && new Date(e.date + 'T12:00:00') <= now);
  return list.reduce((s, e) => s + (e.minutes || 0), 0) / 60;
}
function hoursPace(c){
  const now = rNow(), dim = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(), day = now.getDate();
  const used = monthHours(c, now), budget = c.monthlyHourBudget || 0;
  return { used, budget, day, dim, projected: day ? used / day * dim : 0, expected: budget * day / dim };
}
let healthHandled = {};
async function loadHealthHandled(){
  if(typeof loadGranolaLastMet === 'function') await loadGranolaLastMet();   // when the team last met each client (Nov 23)
  const raw = await safeGet('health-handled');
  try{ healthHandled = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : {}; }catch(e){ healthHandled = {}; }
}
// ---- The flag and the work (Nov 25) ----
// A client's Risk (1 to 5) is a person's flag: at 3 Health puts the client on Watch, at 4 or 5 At risk.
// It's shown beside the work (updates, logged work, hours, tasks, meetings, WhatsApp), not instead of
// it, with who set it, when and why. Once the work has been healthy for two weeks since the flag,
// approvers and admins are asked to review it (Keep It, or Clear Flag); Radar never lowers it itself.
// Concerns: anyone on the team raises one, with why; it's Watch until an approver or admin puts the
// client At risk or clears it. See risk-flags.js for the screens, addendum-risk-flags.sql.
const FLAG_REVIEW_DAYS = 14;
function riskRows(c){
  return (typeof dangerHistory !== 'undefined' && Array.isArray(dangerHistory) ? dangerHistory : [])
    .filter(x => x.clientId === c.id).sort((a, b) => (+b.recordedAt || 0) - (+a.recordedAt || 0));   // undated: oldest
}
// The flag on a client now: its level, who set it and when (the change that set it), why, and the
// last review (Keep It). null below Watch, or with the Risk signal turned off in Settings.
// Looking back (a past week on the trail), the Risk is what it was then: the last change on or before
// that day. Before the first change Radar knows of, it's that value only if it predates tracking (no
// one's name on it); a change someone made started then.
function riskRowsThen(c){
  const rows = riskRows(c);
  if(!_asOf) return rows;
  const now = +rNow();
  return rows.filter(x => !(+x.recordedAt > 0) || +x.recordedAt <= now);
}
function riskDangerThen(c){
  if(!_asOf) return c.danger || 0;
  const all = riskRows(c).filter(x => x.kind !== 'kept');
  if(!all.length) return c.danger || 0;
  const then = riskRowsThen(c).find(x => x.kind !== 'kept');
  if(then) return then.danger || 0;
  const first = all[all.length - 1];
  return first.setBy ? 0 : (first.danger || 0);
}
function riskFlag(c){
  const T = clientThresholds(c), d = riskDangerThen(c);
  if(typeof settings !== 'undefined' && settings.ownerRiskFlag === false) return null;
  const l = d >= T.ownerFlag[1] ? 'r' : d >= T.ownerFlag[0] ? 'y' : null;
  if(!l) return null;
  const rows = riskRowsThen(c), set = rows.find(x => x.kind !== 'kept' && x.danger === d) || null;
  const ok = x => x && !isNaN(+x.recordedAt) && +x.recordedAt > 0;
  const at = ok(set) ? set.recordedAt : null;
  const kept = rows.find(x => x.kind === 'kept' && x.danger === d && ok(x) && (!at || +x.recordedAt >= +at)) || null;
  return { l, danger: d, by: (set && set.setBy) || '', at, reason: (set && set.reason) || '', keptBy: kept ? kept.setBy || '' : '', keptAt: kept ? kept.recordedAt : null,
    from: kept ? kept.recordedAt : at };
}
function riskWho(name){ const me = typeof myName === 'function' ? myName() : ''; return !name ? '' : me && name === me ? 'you' : (firstName(name) || name); }
function riskFlagBy(c){
  const f = riskFlag(c) || { danger: c.danger, by: '', at: null, reason: '' }, who = riskWho(f.by);
  const said = f.reason ? `: “${f.reason}”` : '';
  return who
    ? { who, title: `Flagged by ${who}`, text: `Risk ${f.danger} of 5${f.at ? ' since ' + fmtShortDate(f.at) : ''}${said || '.'}` }
    : { who: '', title: `Risk set to ${f.danger} of 5`, text: f.reason ? `“${f.reason}”` : 'Set before Radar kept track of who, or why.' };
}
// Concerns still open for a client, oldest first
// (a few minutes' grace: the server's clock can run a little ahead of this one)
function openConcerns(c){ const by = rNow().getTime() + 10 * 60000; return (typeof clientConcerns !== 'undefined' && Array.isArray(clientConcerns) ? clientConcerns : []).filter(x => x.clientId === c.id && (!x.resolvedAt || new Date(x.resolvedAt).getTime() > by) && new Date(x.createdAt).getTime() <= by); }
// What the team did for a client since a day: updates sent (and how many on time), work logged, tasks
// done, the last meeting. For the flag's side of Health.
function riskFacts(c, from){
  const since = from ? new Date(from) : addDays(rNow(), -30), now = rNow();
  const sent = sentTimes(c).filter(d => d >= since && d <= now);
  const logged = (c.improvements || []).filter(i => { const d = new Date(i.date); return d >= since && d <= now; });
  const done = (typeof tasks !== 'undefined' ? tasks : []).filter(t => t.clientId === c.id && t.status === 'done' && t.completedAt && new Date(t.completedAt) >= since && new Date(t.completedAt) <= now);
  const met = typeof clientLastMet === 'function' ? clientLastMet(c) : null;
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const bits = [sent.length ? `${n(sent.length, 'update')} sent` : 'no update sent', logged.length ? `${logged.length} thing${logged.length === 1 ? '' : 's'} logged` : 'nothing logged',
    done.length ? `${n(done.length, 'task')} done` : '', met && met >= since ? `met ${fmtShortDate(met)}` : ''].filter(Boolean);
  return { sent: sent.length, logged: logged.length, done: done.length, met: met && met >= since ? met : null, words: bits.join(', ') };
}
// Ready to review: the work healthy now and a week ago, two weeks or more since the flag (or its last
// review). Flags from before Radar kept dates count from the first day it can tell.
function flagReview(c, h){
  const f = h ? h.flag : riskFlag(c); if(!f) return null;
  const from = f.from || clientStartedAt(c) || null, now = rNow();
  if(!from || daysBetween(from, now) < FLAG_REVIEW_DAYS) return null;
  const work = h ? h.work.level : clientHealth(c).work.level;
  if(work !== 'g') return null;
  // healthy every day of the last two weeks, not just today
  for(let i = 1; i < FLAG_REVIEW_DAYS; i++) if(withAsOf(addDays(now, -i), () => clientHealth(c).work.level) !== 'g') return null;
  return { from, facts: riskFacts(c, from) };
}
function clientHealth(c){
  const T = clientThresholds(c), now = rNow(), sig = [];
  const lvl = (v, [w, r]) => (v >= r ? 'r' : (v >= w ? 'y' : null));
  const last = lastCoveredAt(c);   // a skipped week was decided, not slipped (Nov 27)
  const noUpd = last ? daysBetween(last, now) : null;
  const w = clientWeek(c);
  // No weekly update (the agency itself, an internal client): Health doesn't watch it, so it never
  // shows Watch or At risk anywhere. Its hours still show in its panel.
  if(!getsUpdates(c)) return { level: 'g', rawLevel: 'g', quiet: false, signals: [], since: null, short: null, hp: hoursPace(c), seq: weekHistory(c), off: true, work: { level: 'g', signals: [] }, flag: null, concerns: [] };
  if(noUpd != null){
    const l = lvl(noUpd, T.noUpdateDays);
    if(l) sig.push({ l, key: 'noupdate', icon: 'mail', title: 'Updates keep slipping', since: addDays(last, T.noUpdateDays[0]),
      text: `No update in ${noUpd} days.` });
  }
  const seq = weekHistory(c), last4 = seq.slice(3, 7).filter(x => x !== 'n'), lateN = last4.filter(x => x === 'l' || x === 'm').length;
  const ll = lvl(lateN, T.lateOfLast4);
  if(ll){
    const ex = sig.find(s => s.key === 'noupdate');
    const txt = `${lateN} of the last 4 were late or missed${w.late ? '; this week’s is overdue' : ''}.`;
    if(ex){ ex.text += ' ' + txt; if(ll === 'r') ex.l = 'r'; }
    else {
      const lastBad = [6, 5, 4, 3].find(i => seq[i] === 'l' || seq[i] === 'm');
      const monday = dayStart(addDays(now, -((now.getDay() + 6) % 7)));
      sig.push({ l: ll, key: 'late', icon: 'mail', title: 'Updates keep slipping', since: lastBad != null ? addDays(monday, -7 * (7 - lastBad)) : now, text: txt.charAt(0).toUpperCase() + txt.slice(1) });
    }
  }
  const hp = hoursPace(c);
  if(hp.budget){
    const pct = hp.projected / hp.budget * 100, l = pct >= T.hoursPacePct[1] ? 'r' : (pct >= T.hoursPacePct[0] ? 'y' : null);
    if(l) sig.push({ l, key: 'hours', icon: 'currency-circle-dollar', title: hp.used > hp.budget ? 'Over budget, and speeding up' : 'On pace to go over budget', since: now,
      text: `${Math.round(hp.used)} of ${hp.budget} hours used by ${fmtShortDate(now)} — on pace for ${Math.round(hp.projected)} by ${fmtShortDate(new Date(now.getFullYear(), now.getMonth(), hp.dim))}.` });
    else if(hp.day >= 15 && hp.used < hp.expected * T.underUsedPct / 100) sig.push({ l: 'y', key: 'under', icon: 'clock', title: 'Hours under-used', since: new Date(now.getFullYear(), now.getMonth(), 16),
      text: `${Math.round(hp.used)} of ${hp.budget} hours used with the month half gone.` });
  }
  // Nothing logged: counted from the last work logged, or, for a client with none ever, from when
  // it started (its start date, else when it was added). It used to skip those clients entirely.
  const lastLog = (c.improvements || []).map(i => new Date(i.date)).filter(d => d <= now).sort((a, b) => b - a)[0];
  const quietFrom = lastLog || clientStartedAt(c);
  if(quietFrom && quietFrom <= now){
    const n = daysBetween(quietFrom, now), l = lvl(n, T.nothingLoggedDays);
    if(l) sig.push({ l, key: 'quiet', icon: 'square-pen', title: 'Nothing logged', since: addDays(quietFrom, T.nothingLoggedDays[0]),
      text: lastLog ? `Nothing logged in ${n} days.` : `Nothing logged since it started, ${n} days ago.` });
  }
  const openAt = t => (t.status !== 'done' || (t.completedAt && new Date(t.completedAt) > now)) && (!t.cancelledAt || new Date(t.cancelledAt) > now) && (!t.createdAt || new Date(t.createdAt) <= now);
  const overdue = (typeof tasks !== 'undefined' ? tasks : []).filter(t => t.clientId === c.id && openAt(t) && t.dueDate && dayStart(new Date(t.dueDate + 'T12:00:00')) < dayStart(now));
  const lo = lvl(overdue.length, T.overdueTasks);
  if(lo) sig.push({ l: lo, key: 'tasks', icon: 'list-checks', title: `${overdue.length} tasks overdue`, since: now, text: overdue.map(t => t.title).slice(0, 2).join(' · ') });
  const flag = riskFlag(c);
  if(flag){ const f = riskFlagBy(c); sig.push({ l: flag.l, key: 'flag', icon: 'flag', title: f.title, since: flag.at && flag.at <= now ? flag.at : now, text: f.text }); }
  const cons = openConcerns(c);
  if(cons.length) sig.push({ l: 'y', key: 'concern', icon: 'flag', title: cons.length === 1 ? `Concern from ${riskWho(cons[0].raisedBy) || 'the team'}` : `${cons.length} concerns from the team`,
    since: cons[0].createdAt, text: cons.map(x => `“${x.reason}”`).join(' ') });
  // No meeting lately (Nov 23): only for a client the team meets on Granola (it has a last meeting), and
  // only Watch: a gap in meetings alone never makes a client At risk
  const met = typeof clientLastMet === 'function' ? clientLastMet(c) : null;
  if(met && met <= now){
    const n = daysBetween(met, now);
    if(n >= 35) sig.push({ l: 'y', key: 'met', icon: 'users-three', title: 'No meeting lately', since: addDays(met, 35), text: `Last met ${n} days ago.` });
  }
  // How they come across on WhatsApp this week (Nov 24): frustrated is Watch, upset is At risk
  const mood = typeof waMoodSignal === 'function' ? waMoodSignal(c) : null;
  if(mood) sig.push(mood);
  const prio = ['hours', 'noupdate', 'late', 'mood', 'quiet', 'under', 'tasks', 'flag', 'concern', 'met'];
  sig.sort((a, b) => (a.l === 'r' ? 0 : 1) - (b.l === 'r' ? 0 : 1) || prio.indexOf(a.key) - prio.indexOf(b.key));
  const levelOf = list => { let l = list.some(s => s.l === 'r') ? 'r' : (list.length ? 'y' : 'g'); if(l === 'y' && T.importantBump && (c.importance || 0) >= 8) l = 'r'; return l; };
  // the work on its own: everything but the flag and concerns (people's reads, shown beside it). Health
  // is the worse of the work and the flag; a concern is Watch, never more (an important client's bump
  // to At risk is for the work: only an approver or admin puts a client At risk)
  const workSig = sig.filter(s => s.key !== 'flag' && s.key !== 'concern'), work = { level: levelOf(workSig), signals: workSig };
  const rank = { g: 0, y: 1, r: 2 }, worst = (...ls) => ls.reduce((a, b) => (rank[b] > rank[a] ? b : a), 'g');
  let level = worst(work.level, flag ? flag.l : 'g', cons.length ? 'y' : 'g');
  const h = healthHandled[c.id];
  const quiet = h && new Date(h.at) <= now && addDays(new Date(h.at), T.quietDays) > now && (h.level === level || (h.level === 'r' && level === 'y'));
  const since = sig.length ? sig.map(s => s.since).sort((a, b) => b - a)[0] : null;
  const short = sig.length ? (sig.find(s => s.l === 'r') || sig[0]) : null;
  return { level: quiet ? 'g' : level, rawLevel: level, quiet, signals: sig, since, short, hp, seq, work, flag, concerns: cons };
}
// ---- glanceable pieces: colored tags and signal chips instead of sentences ----------------------
function tagHtml(kind, text, ic){ return `<span class="tag ${kind}">${ic && typeof icon === 'function' ? icon(ic, { weight: 'bold' }) : ''}${escapeHtml(text)}</span>`; }
function shortDay(d){ const n = daysBetween(d, rNow()); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n < 7 ? DAY_NAMES[new Date(d).getDay()].slice(0, 3) : fmtShortDate(new Date(d)); }
// When it's due: red overdue, yellow today, grey later, green sent.
// How late, in words that stay readable for long gaps: "6d overdue", "3 weeks overdue",
// "Months overdue"; a client with no update on record says so instead of counting from its start date.
function overdueShort(w){
  if(!w.late) return '';
  if(!w.last) return 'No update yet';
  const d = -w.daysLeft;
  return d < 14 ? `${d}d overdue` : d < 60 ? `${Math.floor(d / 7)} weeks overdue` : 'Months overdue';
}
function dueTag(w){
  if(w.off) return tagHtml('gray', 'No weekly update');
  if(w.sent) return tagHtml('green', 'Sent ' + shortDay(w.last), 'check');
  if(w.late) return tagHtml('red', overdueShort(w));
  if(w.state === 'due') return tagHtml('yellow', 'Due today', 'clock');
  return tagHtml('gray', w.daysLeft === 1 ? 'Due tomorrow' : 'Due ' + (w.daysLeft < 7 ? DAY_NAMES[w.due.getDay()].slice(0, 3) : fmtShortDate(w.due)), 'clock');
}
// The next due date, even for a client sent this week (used where the last send isn't the point).
function nextDueTag(w){ return w.sent ? tagHtml('gray', w.daysLeft === 1 ? 'Due tomorrow' : 'Due ' + (w.daysLeft < 7 ? DAY_NAMES[w.due.getDay()].slice(0, 3) : fmtShortDate(w.due)), 'clock') : dueTag(w); }
// Where the update is: one word, colored by stage.
function stageTag(w){
  if(w.sent || w.off) return '';
  const d = w.draft;
  if(w.done >= 3) return tagHtml('purple', 'Approved');
  if(w.done === 2) return tagHtml('blue', 'In Review');
  if(d) return tagHtml('gray', 'Draft');
  if(w.done === 1) return tagHtml('gray', `${w.forEmail.length} logged`);
  if(w.logged.length) return tagHtml('gray', 'Only internal');   // logged, nothing for the email yet
  return tagHtml('gray', 'Nothing logged');
}
// Each health signal as an icon and a few words: "Over budget" · "2/4 late" · "8d quiet".
function signalChips(h, max){
  const lateM = h.signals.map(s => s.text.match(/(\d) of the last 4 were late or missed/)).find(Boolean);
  const word = s => ({
    hours: h.hp.used > h.hp.budget ? 'Over budget' : `${Math.round(h.hp.projected / h.hp.budget * 100)}% of hours`,
    under: 'Low hours',
    noupdate: (s.text.match(/No update in (\d+) days/) || [])[1] ? `${s.text.match(/No update in (\d+) days/)[1]}d no update` : 'No update',
    late: lateM ? `${lateM[1]}/4 late` : 'Late updates',
    quiet: (s.text.match(/(\d+) days/) || [])[1] ? `${s.text.match(/(\d+) days/)[1]}d quiet` : 'Quiet',
    tasks: s.title.replace(' tasks overdue', ' overdue tasks'),
    flag: `Risk ${h.flag ? h.flag.danger : ''}`.trim(),
    concern: 'Concern',
    met: (s.text.match(/(\d+) days/) || [])[1] ? `${s.text.match(/(\d+) days/)[1]}d since a meeting` : 'No meeting' }[s.key] || s.title);
  return h.signals.slice(0, max || 3).map(s => `<span class="chip c${s.l}" title="${escapeHtml(s.title + ' — ' + s.text)}">${typeof icon === 'function' ? icon(s.icon) : ''}${escapeHtml(word(s))}</span>`).join('');
}
function healthWord(l){ return { r: 'At risk', y: 'Watch', g: 'Healthy' }[l]; }
function healthTag(l){ return l === 'g' ? tagHtml('gray', 'Healthy') : tagHtml(l === 'r' ? 'red' : 'yellow', healthWord(l), 'heart-pulse'); }
function hstateHtml(l, text){
  const dot = l === 'g' ? '' : `<span class="dot ${l === 'r' ? 'red' : 'yellow'}"></span>`;
  return `<span class="hstate ${l}">${dot}${escapeHtml(text || healthWord(l))}</span>`;
}
function shortSignal(h, max){
  if(!h.signals.length) return '';
  const order = ['hours', 'late', 'noupdate', 'quiet', 'under', 'tasks', 'flag'];
  const lateM = h.signals.map(s => s.text.match(/(\d) of the last 4 were late or missed/)).find(Boolean);
  const bits = h.signals.slice().sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)).map(s => ({
    hours: `Hours on pace for ${Math.round(h.hp.projected)} of ${h.hp.budget}`,
    under: `${Math.round(h.hp.used)} of ${h.hp.budget} hours used with the month half gone`,
    quiet: s.text.replace(/\.$/, ''),
    noupdate: lateM ? `${lateM[1]} of the last 4 updates late` : s.text.split('.')[0],
    late: `${lateM ? lateM[1] : ''} of the last 4 updates late`.trim(),
    tasks: s.title, flag: s.title }[s.key]));
  return [...new Set(bits)].slice(0, max || 2).join(' · ');
}
// A client's next step: a task planned as its next step ("Next step for …", from Plan Next Step), or
// else (Nov 25) the next open step of a sprint for it in Plan, since a sprint's steps are tasks. Never
// one that's overdue: a plan that lapsed isn't a plan.
function nextStepTask(c){
  const all = typeof tasks !== 'undefined' ? tasks : [], today = dayStart(rNow());
  const live = t => t.clientId === c.id && t.status !== 'done' && !t.cancelledAt && (!t.dueDate || new Date(t.dueDate + 'T23:59:00') >= today);
  return all.find(t => live(t) && /next step/i.test(t.description || ''))
    || all.filter(t => live(t) && t.sprintId).sort((a, b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999')))[0]
    || null;
}
// The sprint a next step belongs to, by name, when it's one of yours (sprints are private to their owner)
function nextStepSprintName(t){
  const sp = t && t.sprintId && typeof planSprints !== 'undefined' ? planSprints.find(s => s.id === t.sprintId) : null;
  return sp ? sp.title : '';
}
async function markHealthHandled(clientId, note){
  await loadHealthHandled();
  const c = clients.find(x => x.id === clientId);
  healthHandled[clientId] = { at: rNow().toISOString(), by: myProfile?.name || '', note: note || '', level: c ? clientHealth(c).rawLevel : 'y' };
  await safeSet('health-handled', JSON.stringify(healthHandled));
  showToast('success', 'Marked as handled', `Quiet for ${healthThresholds().quietDays} days, unless it gets worse.`);
  renderAll();
}
function planNextStep(clientId){
  const c = clients.find(x => x.id === clientId);
  openNewTaskModal(null, 'todo', { clientId, title: '', description: 'Next step for ' + (c ? c.name : 'this client') });
}

// Pace chart: hours used so far (solid), pace to month end (dashed), budget line.
function paceChartHtml(c, w, h){
  const hp = hoursPace(c), now = rNow(), dim = hp.dim, budget = hp.budget || 1;
  const byDay = {}; (typeof timeEntries !== 'undefined' ? timeEntries : []).forEach(e => { if(e.clientId !== c.id) return; const d = new Date(e.date + 'T12:00:00'); if(d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear() && d <= now) byDay[d.getDate()] = (byDay[d.getDate()] || 0) + e.minutes / 60; });
  const pts = [[1, 0]]; let cum = 0;
  for(let d = 1; d <= hp.day; d++){ if(byDay[d]){ cum += byDay[d]; pts.push([d, cum]); } }
  if(pts[pts.length - 1][0] !== hp.day) pts.push([hp.day, cum]);
  const max = Math.max(budget * 2, hp.projected * 1.1, 10);
  const X = d => 34 + (d - 1) / (dim - 1) * (w - 90), Y = v => 18 + (1 - v / max) * (h - 46);
  const over = hp.projected > budget * 1.1, col = over ? 'var(--red)' : 'var(--label-2)';
  const end = new Date(now.getFullYear(), now.getMonth(), dim);
  return `<div class="pace"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Hours this month: ${Math.round(hp.used)} used of ${hp.budget}, on pace for ${Math.round(hp.projected)}">
<line x1="${X(1)}" x2="${X(dim)}" y1="${Y(budget)}" y2="${Y(budget)}" style="stroke:var(--label-3);stroke-width:1;stroke-dasharray:3 3"/>
<text x="${X(dim) + 6}" y="${Y(budget) + 4}">${hp.budget} h budget</text>
<line x1="${X(hp.day)}" x2="${X(hp.day)}" y1="12" y2="${Y(0)}" style="stroke:var(--sep-strong);stroke-width:1"/>
<polyline points="${X(hp.day)},${Y(hp.used)} ${X(dim)},${Y(hp.projected)}" style="fill:none;stroke:${col};stroke-width:2;stroke-dasharray:4 4;opacity:.75"/>
<polyline points="${pts.map(([d, v]) => `${X(d).toFixed(1)},${Y(v).toFixed(1)}`).join(' ')}" style="fill:none;stroke:var(--label);stroke-width:2;stroke-linejoin:round;stroke-linecap:round"/>
<circle cx="${X(hp.day)}" cy="${Y(hp.used)}" r="4" style="fill:${over ? 'var(--red)' : 'var(--label)'}"/>
<circle cx="${X(dim)}" cy="${Y(hp.projected)}" r="3" style="fill:none;stroke:${col};stroke-width:1.5"/>
<text x="${X(dim) + 6}" y="${Y(hp.projected) + 4}" style="fill:${col};font-weight:600">${Math.round(hp.projected)} h</text>
<text x="${X(hp.day) - 6}" y="${Y(hp.used) - 10}" text-anchor="end" style="fill:var(--label);font-weight:600">${Math.round(hp.used)} h today</text>
<line x1="${X(1)}" x2="${X(dim)}" y1="${Y(0)}" y2="${Y(0)}" style="stroke:var(--sep);stroke-width:1"/>
<text x="${X(1)}" y="${h - 8}">${fmtShortDate(new Date(now.getFullYear(), now.getMonth(), 1))}</text><text x="${X(hp.day)}" y="${h - 8}" text-anchor="middle">${fmtShortDate(now)}</text><text x="${X(dim)}" y="${h - 8}" text-anchor="end">${fmtShortDate(end)}</text>
</svg></div>`;
}
function signalRowsHtml(h, limit){
  const sigs = limit ? h.signals.slice(0, limit) : h.signals;
  return sigs.map(s => `<div class="row"><span class="sig ${s.l}">${icon(s.icon)}</span><div class="tx"><span class="t">${escapeHtml(s.title)}</span><span class="s" style="white-space:normal">${escapeHtml(s.text)}</span></div>
<div class="r"><span class="since">Since ${relDay(s.since).toLowerCase() === 'today' ? 'today' : relDay(s.since)}</span></div></div>`).join('');
}
function isApproverName(name){ const p = profileByName(name); return !!p && (p.role === 'admin' || p.role === 'approver'); }

// Compact wording for table cells and lists: "Over budget · 2 of 4 updates late".
function tableSignal(h, c){
  if(!h.signals.length) return '';
  const lateM = h.signals.map(s => s.text.match(/(\d) of the last 4 were late or missed/)).find(Boolean);
  const bits = h.signals.map(s => ({
    hours: h.hp.used > h.hp.budget ? 'Over budget' : `On pace for ${Math.round(h.hp.projected)} of ${h.hp.budget} h`,
    under: `${Math.round(h.hp.used)} of ${h.hp.budget} hours used, month half gone`,
    noupdate: lateM ? `${lateM[1]} of 4 updates late` : s.text.split('.')[0],
    late: lateM ? `${lateM[1]} of 4 updates late` : 'Updates late',
    quiet: s.text.replace(/\.$/, ''), tasks: s.title, flag: s.title }[s.key]));
  const out = [...new Set(bits)].slice(0, 2);
  if(out.length < 2 && h.level === 'r' && !h.signals.some(s => s.l === 'r') && c && (c.importance || 0) >= 8) out.push('importance ' + c.importance);
  return out.join(' · ');
}
// "Today" · weekday for this week · "Nov 12" before that.
function weekDay(d){
  const dd = new Date(d), monday = dayStart(addDays(rNow(), -((rNow().getDay() + 6) % 7)));
  if(daysBetween(dd, rNow()) <= 0) return 'Today';
  return dd >= monday ? dd.toLocaleDateString('en-US', { weekday: 'short' }) : fmtShortDate(dd);
}
