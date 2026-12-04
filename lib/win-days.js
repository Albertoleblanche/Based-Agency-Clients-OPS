// Win days that stay spread (Dec 4). Once the team has used Spread Win Days (the app's
// js/features/win-spread.js; settings.winDaysSpreadAt, or a client it moved), a client that starts getting weekly updates
// without a win day gets one by itself on the five-minute tick: the day its family is on (clients whose
// names start with the same word, like the three Together ones), else its owner's quietest day, else the
// team's quietest, Monday first. As a spread does, it starts the Monday after (winDayFrom), so it isn't
// due on a day that's already gone; until then it's every 7 days, as before.
const U = require('./update-automations');
const { selectAll } = require('./select-all');

const DAYS = [1, 2, 3, 4, 5];
const STOP = new Set(['the', 'and', 'of', 'llc', 'inc', 'co']);
// as the app's winNorm() and wsFamily()
const norm = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
function familyOf(name) { const w = norm(name).split(' ').filter(x => x && !STOP.has(x)); return w[0] && w[0].length >= 4 ? w[0] : ''; }
const winDayOf = c => { const v = Number((c.custom_field_values || {}).winDay); return v >= 1 && v <= 5 ? v : 0; };
const eligible = c => !c.deleted_at && !U.inHarvestSetup(c) && U.getsUpdates(c);

// Each client's owner, as the app's clientOwner(): set by hand, else who logged most of its work in 60 days.
function ownersOf(list, imps) {
  const tally = {};
  imps.forEach(i => { if (i.author) { const t = tally[i.client_id] || (tally[i.client_id] = {}); t[i.author] = (t[i.author] || 0) + 1; } });
  const out = {};
  list.forEach(c => {
    const set = (c.custom_field_values || {}).owner;
    out[c.id] = set || (Object.entries(tally[c.id] || {}).sort((a, b) => b[1] - a[1])[0] || [''])[0];
  });
  return out;
}
// The day for one client among the others: its family's day, else the quietest for its owner, then for everyone.
function pickDay(c, others, owners) {
  const fam = familyOf(c.name), kin = fam && others.find(o => winDayOf(o) && familyOf(o.name) === fam);
  if (kin) return winDayOf(kin);
  const load = d => others.filter(o => winDayOf(o) === d).length;
  const mine = d => others.filter(o => winDayOf(o) === d && owners[o.id] === owners[c.id]).length;
  return DAYS.slice().sort((a, b) => mine(a) - mine(b) || load(a) - load(b) || a - b)[0];
}

async function winDaysFill(admin, { now } = {}) {
  const settings = (await U.getJson(admin, 'settings', {})) || {};
  const { data: rows, error } = await admin.from('clients').select('id, name, status, custom_field_values, deleted_at');
  if (error) return { error: error.message };
  const list = (rows || []).filter(eligible).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  // spread once: the setting, or (an approver who can't change settings) a client a spread moved
  if (!settings.winDaysSpreadAt && !list.some(c => (c.custom_field_values || {}).winDayFrom)) return { skipped: 'not spread yet' };
  const need = list.filter(c => !winDayOf(c));
  if (!need.length) return { filled: 0 };

  const off = U.wallOffset(settings.timezone || process.env.TEAM_TIMEZONE || 'America/New_York');
  const nowW = U.toWall(now || new Date(), off);
  const monday = U.addDaysW(U.dayStartW(nowW), -((nowW.getUTCDay() + 6) % 7));
  const from = U.addDaysW(monday, 7).toISOString().slice(0, 10);
  const since = new Date((now || new Date()).getTime() - 60 * 864e5).toISOString().slice(0, 10);
  let imps = [];
  try { const r = await selectAll(() => admin.from('client_improvements').select('id, client_id, author, date, deleted_at').gte('date', since).order('id')); imps = r.data || []; } catch (e) { imps = []; }
  const owners = ownersOf(list, imps.filter(i => !i.deleted_at));

  const done = [];
  for (const c of need) {
    const d = pickDay(c, list.filter(o => o !== c), owners);
    const cfv = Object.assign({}, c.custom_field_values || {}, { winDay: d, winDayFrom: from, winDayAuto: true });
    delete cfv.winDayWas;
    const { error: e } = await admin.from('clients').update({ custom_field_values: cfv }).eq('id', c.id);
    if (e) { done.push({ id: c.id, error: e.message }); continue; }
    c.custom_field_values = cfv;   // the next one counts it
    done.push({ id: c.id, name: c.name, day: d, from });
  }
  return { filled: done.filter(x => !x.error).length, done };
}

module.exports = { winDaysFill, pickDay, familyOf, ownersOf };
