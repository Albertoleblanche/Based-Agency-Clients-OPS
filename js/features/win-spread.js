// Spread Win Days (Dec 4). A client without a win day falls due 7 days after its last update, and
// since Radar's first Friday (Nov 27) most of them have landed on Fridays together. This gives every
// client that gets a weekly update its own day, Monday to Friday: about the same number each day, each
// person's clients across the week, and related clients (names starting with the same word, like the
// three Together ones) on one day. You see it before anything is saved, and can move any client.
// New days start the Monday after (winDayFrom); until then the day it had (winDayWas, or every 7 days)
// still decides this week's, so nothing turns late (wins.js winDayNow, and the server's clientDue).
// Afterwards a client that starts getting updates without a day gets one by itself (lib/win-days.js).

const WS_DAYS = [1, 2, 3, 4, 5];
const WS_STOP = new Set(['the', 'and', 'of', 'llc', 'inc', 'co']);
let wsState = null;   // { all, moved: { id: day } } while the sheet is open

function wsFamily(c){ const w = winNorm(c && c.name).split(' ').filter(x => x && !WS_STOP.has(x)); return w[0] && w[0].length >= 4 ? w[0] : ''; }
function wsOwner(c){ return (typeof clientOwner === 'function' ? clientOwner(c) : '') || ''; }
function wsClients(){ return attentionEligibleClients().slice().sort((a, b) => String(a.name).localeCompare(String(b.name))); }
// The Monday the new days start: next week's.
function wsFrom(){ const now = rNow(), monday = dayStart(addDays(now, -((now.getDay() + 6) % 7))); return addDays(monday, 7); }

// Every client's day. Clients that have one keep it unless moveAll; the rest go, family by family and
// person by person (the person with the most clients first), to the day where their person has the
// fewest, then where the team has the fewest, Monday first. A family joins a member that kept its day.
// Then the team's days are evened out: while one day has 2 more than another, a client of its own moves
// from the busiest to the quietest, one whose person has no more there than on the busy day.
function wsPlan(list, moveAll){
  const plan = {}, load = [0, 0, 0, 0, 0, 0], own = {};
  const add = (c, d) => { plan[c.id] = d; load[d]++; const o = wsOwner(c); (own[o] = own[o] || [0, 0, 0, 0, 0, 0])[d]++; };
  const ol = (o, d) => (own[o] || [])[d] || 0;
  if(!moveAll) list.forEach(c => { const d = winDay(c); if(d) add(c, d); });
  const fam = {};
  list.forEach(c => { const k = wsFamily(c); if(k) (fam[k] = fam[k] || []).push(c); });
  const famOf = c => { const k = wsFamily(c); return k && fam[k].length > 1 ? k : ''; };
  const ownN = {}; list.forEach(c => { const o = wsOwner(c); ownN[o] = (ownN[o] || 0) + 1; });
  const units = [], seen = new Set(), freeIds = new Set();
  list.forEach(c => {
    if(plan[c.id] || seen.has(c.id)) return;
    const k = famOf(c), members = k ? fam[k].filter(x => !plan[x.id]) : [c];
    members.forEach(x => seen.add(x.id));
    units.push({ members, fixed: k ? (fam[k].map(x => plan[x.id]).find(Boolean) || 0) : 0 });
  });
  units.sort((a, b) => (b.fixed ? 1 : 0) - (a.fixed ? 1 : 0) || b.members.length - a.members.length
    || (ownN[wsOwner(b.members[0])] || 0) - (ownN[wsOwner(a.members[0])] || 0) || String(a.members[0].name).localeCompare(String(b.members[0].name)));
  units.forEach(u => {
    let d = u.fixed;
    if(!d){
      const cost = k => [u.members.reduce((s, c) => s + ol(wsOwner(c), k), 0), load[k], k];
      d = WS_DAYS.slice().sort((x, y) => { const a = cost(x), b = cost(y); return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]; })[0];
    }
    u.members.forEach(c => add(c, d));
    if(u.members.length === 1 && !u.fixed) freeIds.add(u.members[0].id);   // on its own: free to even out
  });
  const free = list.filter(c => freeIds.has(c.id));
  for(let i = 0; i < 60; i++){
    const hi = WS_DAYS.slice().sort((a, b) => load[b] - load[a] || a - b)[0], lo = WS_DAYS.slice().sort((a, b) => load[a] - load[b] || a - b)[0];
    if(load[hi] - load[lo] < 2) break;
    const pick = free.filter(c => plan[c.id] === hi && ol(wsOwner(c), lo) <= ol(wsOwner(c), hi))
      .sort((a, b) => ol(wsOwner(a), lo) - ol(wsOwner(b), lo) || ol(wsOwner(b), hi) - ol(wsOwner(a), hi) || String(b.name).localeCompare(String(a.name)))[0];
    if(!pick) break;
    const o = wsOwner(pick); plan[pick.id] = lo; load[hi]--; load[lo]++; own[o][hi]--; own[o][lo]++;
  }
  return plan;
}
function wsFinal(list){ return Object.assign(wsPlan(list, wsState && wsState.all), (wsState && wsState.moved) || {}); }
// How many are due on each weekday now (from when each is due), and after.
function wsNowCounts(list){
  const n = [0, 0, 0, 0, 0, 0];
  list.forEach(c => { const due = typeof clientDue === 'function' ? clientDue(c).due : null; const k = due ? due.getDay() : 0; if(k >= 1 && k <= 5) n[k]++; });
  return n;
}
function wsAfterCounts(list, plan){ const n = [0, 0, 0, 0, 0, 0]; list.forEach(c => { if(plan[c.id]) n[plan[c.id]]++; }); return n; }
// Worth spreading: a client without a day, or one day with 3 more than another.
function wsWorthIt(){
  const list = wsClients(); if(list.length < 5) return false;
  if(list.some(c => !winDay(c))) return true;
  const n = wsAfterCounts(list, Object.fromEntries(list.map(c => [c.id, winDay(c)]))).slice(1);
  return Math.max(...n) - Math.min(...n) >= 3;
}
function wsCountsHtml(label, n, cls){
  const max = Math.max(1, ...n.slice(1));
  return `<div class="ws-cmp-r ${cls}"><span class="ws-cmp-k">${label}</span>${WS_DAYS.map(d => `<span class="ws-cmp-c" title="${WIN_DAY_NAMES[d]}: ${n[d]}"><i style="--w:${(n[d] / max * 100).toFixed(1)}%"></i><em>${WIN_DAY_NAMES[d].slice(0, 3)}</em><b>${n[d]}</b></span>`).join('')}</div>`;
}

function openSpreadWinDays(){
  if(!canEditClients()){ showToast('error', 'Not allowed', 'Only admins and approvers change win days.'); return; }
  if(!wsState) wsState = { all: false, moved: {} };
  const list = wsClients(), plan = wsFinal(list), from = wsFrom();
  const changed = list.filter(c => plan[c.id] !== winDay(c)), withDay = list.filter(c => winDay(c)).length;
  const esc = escapeHtml, firstN = n => n ? firstName(n) : 'No owner';
  const row = c => {
    const was = winDay(c), d = plan[c.id], moved = d !== was;
    const meta = [firstN(wsOwner(c)), moved && was ? `was ${WIN_DAY_NAMES[was]}` : ''].filter(Boolean).join(' · ');
    const tip = moved ? `New day${was ? ` (was ${WIN_DAY_NAMES[was]})` : ' (was every 7 days)'}. Click to move it.` : 'Click to move it to another day.';
    return `<button type="button" class="ws-r${moved ? ' is-new' : ''}" onclick="wsMoveMenu(event,${jsArg(c.id)})" title="${esc(tip)}" aria-label="${esc(c.name)}, ${moved ? 'new day' : 'keeps its day'}. Move to another day" aria-haspopup="menu">
<span class="ws-nm">${esc(c.name)}</span><span class="ws-m">${moved ? '<i class="ws-dot" aria-hidden="true"></i>' : ''}${esc(meta)}</span></button>`;
  };
  const col = d => {
    const xs = list.filter(c => plan[c.id] === d), who = {};
    xs.forEach(c => { const o = firstN(wsOwner(c)); who[o] = (who[o] || 0) + 1; });
    const whoTxt = Object.entries(who).sort((a, b) => b[1] - a[1] || (a[0] === 'No owner') - (b[0] === 'No owner') || a[0].localeCompare(b[0])).map(([o, k]) => `${o} ${k}`).join(' · ');
    return `<section class="ws-col" aria-label="${WIN_DAY_NAMES[d]}"><header class="ws-h"><b>${WIN_DAY_NAMES[d]}</b><span class="ws-n">${xs.length}</span></header>
<p class="ws-who">${esc(whoTxt) || '&nbsp;'}</p><div class="ws-l">${xs.map(row).join('') || '<p class="ws-none">Nobody</p>'}</div></section>`;
  };
  const html = `<h3>Spread Win Days</h3>
<p class="t-2 oh-sub">Each client gets its own day, about the same number every day, and each person’s clients spread across the week. Related clients stay on one day. The new days start ${from.toLocaleDateString('en-US', { weekday: 'long' })}, ${fmtShortDate(from)}, so nothing turns late this week.</p>
<div class="ws-cmp" role="img" aria-label="Clients due each day, now and after">${wsCountsHtml('Now', wsNowCounts(list), 'is-now')}${wsCountsHtml('After', wsAfterCounts(list, plan), 'is-after')}</div>
<div class="form-grp ws-opt">${fr('Also move clients that already have a day', withDay ? `${withDay} of ${list.length} have one. Off: they keep it, and the rest fill in around them.` : 'None of them has one yet.', swHtml(wsState.all, 'Also move clients that already have a day', 'wsToggleAll()', !withDay))}</div>
<div class="ws-cols">${WS_DAYS.map(col).join('')}</div>
<p class="ws-tip"><i class="ws-dot" aria-hidden="true"></i>A new day. Click any client to move it to another day.</p>
<div class="sheet-a"><span class="t-2 ws-foot">${changed.length ? `${changed.length} client${changed.length === 1 ? ' gets' : 's get'} a new day` : 'Nothing changes'}</span><span class="rvn-sp"></span><button class="btn" onclick="wsState=null;closeAppModal()">Cancel</button><button class="btn btn-p" id="wsSave" onclick="wsSave()"${changed.length ? '' : ' disabled'}>Save Win Days</button></div>`;
  const card = document.querySelector('#appModalOverlay .modal-card');
  if(card && card.dataset.ws === '1'){ const y = card.scrollTop; card.innerHTML = html; card.scrollTop = y; }
  else { openAppModal(html, 1100); const c2 = document.querySelector('#appModalOverlay .modal-card'); if(c2){ c2.dataset.ws = '1'; c2.classList.add('ws-card'); } }
}
function wsToggleAll(){ wsState.all = !wsState.all; openSpreadWinDays(); }   // a client you moved by hand stays where you put it
function wsMoveMenu(e, id){
  const plan = wsFinal(wsClients()), d = plan[id];
  winMenu(e, WS_DAYS.map(k => ({ on: d === k, fn: `wsMove(${jsArg(id)},${k})`, html: WIN_DAY_NAMES[k] })), 'ws' + id);
}
function wsMove(id, d){ wsState.moved[id] = d; openSpreadWinDays(); }

async function wsSave(){
  if(!wsState || !canEditClients()) return;
  const list = wsClients(), plan = wsFinal(list), from = wsFrom(), fromStr = toDateStr(from), me = myName() || 'Someone';
  const changes = list.filter(c => plan[c.id] && plan[c.id] !== winDay(c));
  if(!changes.length){ wsState = null; closeAppModal(); return; }
  const btn = document.getElementById('wsSave'); if(btn){ btn.disabled = true; btn.textContent = 'Saving…'; }
  const failed = [];
  const one = async c => {
    const cfv = Object.assign({}, c.customFieldValues || {}), prev = c.customFieldValues, was = winDayNow(c);
    cfv.winDay = plan[c.id]; cfv.winDayFrom = fromStr;
    if(was) cfv.winDayWas = was; else delete cfv.winDayWas;
    delete cfv.winDayAuto;
    c.customFieldValues = cfv;
    if(!(await updateClientRow(c.id, { customFieldValues: cfv }))){ c.customFieldValues = prev; failed.push(c); return; }
    if(typeof logClientActivity === 'function') logClientActivity(c.id, 'client_updated', `${me} moved its win day to ${WIN_DAY_NAMES[plan[c.id]]}, from ${fmtShortDate(winDayStart(c) || from)} (Spread Win Days).`);
  };
  for(let i = 0; i < changes.length; i += 6) await Promise.all(changes.slice(i, i + 6).map(one));
  // From now on, a client that starts getting updates without a day gets one by itself (lib/win-days.js).
  if(typeof settings !== 'undefined' && settings && typeof persistSettings === 'function' && failed.length < changes.length){
    settings.winDaysSpreadAt = new Date().toISOString(); settings.winDaysSpreadBy = me;
    persistSettings().catch(() => {});
  }
  const ok = changes.length - failed.length, n = wsAfterCounts(list, Object.fromEntries(list.map(c => [c.id, winDay(c)])));
  wsState = null; closeAppModal(); winsRerender();
  if(currentViewName === 'approve' && typeof setToolbarActions === 'function') setToolbarActions('approve');
  if(currentViewName === 'settings' && typeof renderSettingsView === 'function') renderSettingsView();
  if(failed.length) showToast('error', `${failed.length} couldn’t be saved`, `${failed.map(c => c.name).slice(0, 3).join(', ')}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''} kept their day. Try again in a moment.`);
  if(ok) showToast('success', 'Win days spread', `${ok} client${ok === 1 ? '' : 's'} on a new day from ${fmtShortDate(from)}. ${WS_DAYS.map(d => `${WIN_DAY_NAMES[d].slice(0, 3)} ${n[d]}`).join(' · ')}`);
}
// Settings → Weekly updates: how the week looks, and the way to spread it.
function wsSettingsRow(){
  if(!canEditClients()) return '';
  // the days themselves (a spread waiting for next week counts), and how many have none
  const list = wsClients(), n = [0, 0, 0, 0, 0, 0]; let none = 0;
  list.forEach(c => { const d = winDay(c); if(d) n[d]++; else none++; });
  const days = WS_DAYS.map(d => `${WIN_DAY_NAMES[d].slice(0, 3)} ${n[d]}`).join(' · ');
  const now = !list.length ? '' : `${list.some(c => winDayPending(c)) ? 'From next week' : 'Now'}: ${days}${none ? `, and ${none} every 7 days` : ''}.`;
  return fr('Win days', `Each client is due on its own day. Spreading them gives every day about the same number, with each person’s clients across the week. ${now}`,
    `<button class="btn" onclick="openSpreadWinDays()">${icon('chart-column')}Spread Win Days</button>`);
}
