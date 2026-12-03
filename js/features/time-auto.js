// ---- Time that takes care of itself (Dec 3) ----------------------------------------------------------
// Two switches in Settings → Profile: Radar sends your daily summary to Slack once you've logged 8 hours,
// and submits your week for approval in Harvest once it's full, each with a heads-up 30 minutes before.
// The server does the sending (lib/time-auto.js); here are the switches, and a card at the top of
// Time's side column with what's coming and what happened: Send Now / Don't Send Today, Send Anyway /
// Skip Today, Submit Now / Don't Submit, Try Again. A notification about it opens Time on that card.
// Times are shown in your own time; Radar keeps the team's day (Settings → the team's time zone).

const TA_TIMES = { day: '18:30', dayLate: '21:00', dayCheck: '20:30', week: '19:00', weekCheck: '09:30' };
let taRuns = null, taRunsAt = 0, taBusy = new Set(), taTimer = null;

// "6:30 PM" in your own time, for a time of day in the team's time zone (today's date)
function taTeamClock(hhmm){
  const tz = (typeof settings !== 'undefined' && settings && settings.timezone) || 'America/New_York';
  const [h, m] = hhmm.split(':').map(Number), now = new Date();
  try{
    // the team's wall clock now, and how far it is from this browser's
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, x.value]));
    const teamNow = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute), off = teamNow - Math.floor(now.getTime() / 60000) * 60000;
    const at = new Date(Date.UTC(+p.year, +p.month - 1, +p.day, h, m) - off);
    return at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }catch(e){ return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
}
const taClock = iso => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
function taHm(min){ min = Math.max(0, Math.round(min || 0)); const h = Math.floor(min / 60), m = min % 60; return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`; }
const taDs = ds => new Date(ds + 'T12:00:00');
// "Nov 30 – Dec 4": the week's workdays
function taWeekWords(mon){
  const days = [0, 1, 2, 3, 4].map(i => addDays(taDs(mon), i)).filter(d => !(typeof usHolidayOn === 'function' && usHolidayOn(toDateStr(d))));
  const f = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return days.length ? `${f(days[0])} – ${f(days[days.length - 1])}` : f(taDs(mon));
}
// "24 min", "1h 5m", "less than a minute": how long until it goes
function taLeft(iso){ const m = Math.round((new Date(iso) - Date.now()) / 60000); return m <= 0 ? 'less than a minute' : m < 60 ? `${m} min` : taHm(m); }
// who gets your summary, in words
function taTo(){
  const r = typeof dsRecipient === 'function' ? dsRecipient() : { id: '', name: '' };
  return r.id ? (r.name || 'the Slack ID you chose') : 'you';
}

// your runs: today's day, and this week's or last week's week (the ones still worth showing)
async function taLoad(force){
  if(!currentUser) return [];
  if(!force && taRuns && Date.now() - taRunsAt < 60000) return taRuns;
  const since = toDateStr(addDays(tsMonday(rNow()), -7));
  const { data, error } = await supabaseClient.from('time_auto_runs').select('*').eq('user_id', currentUser.id).gte('period_start', since).order('updated_at', { ascending: false });
  taRuns = error ? [] : (data || []); taRunsAt = Date.now();
  taKeepZone();
  return taRuns;
}
// Someone who has it on and is somewhere else now (or turned it on before Radar kept zones): their
// messages follow this browser's clock. Once a session.
let taZoneChecked = false;
function taKeepZone(){
  if(taZoneChecked || typeof myProfile === 'undefined' || !myProfile || !currentUser) return;
  taZoneChecked = true;
  const zone = taZone();
  if(!zone || myProfile.time_zone === zone || !(myProfile.auto_daily_summary || myProfile.auto_week_submit)) return;
  supabaseClient.from('team_profiles').update({ time_zone: zone }).eq('id', currentUser.id).then(({ error }) => { if(!error) myProfile.time_zone = zone; }, () => {});
}
function taShown(){
  const today = toDateStr(rNow()), mon = toDateStr(tsMonday(rNow()));
  const day = (taRuns || []).find(r => r.kind === 'day' && r.period_start === today);
  // this week's, else last week's while it still needs you (or went out today)
  const week = (taRuns || []).find(r => r.kind === 'week' && r.period_start === mon)
    || (taRuns || []).find(r => r.kind === 'week' && r.period_start < mon && (['waiting', 'short', 'failed'].includes(r.status) || (r.done_at && toDateStr(new Date(r.done_at)) === today)));
  return [day, week].filter(Boolean);
}

// ---- the card -------------------------------------------------------------------------------------------
function taCardHtml(r){
  const A = jsArg, day = r.kind === 'day', busy = taBusy.has(r.id);
  const btn = (label, what, primary) => `<button type="button" class="btn sm${primary ? ' btn-p' : ''}" onclick="taAct(${A(r.id)}, '${what}')"${busy ? ' disabled' : ''}>${label}</button>`;
  const to = taTo(), toWords = to === 'you' ? 'you' : to;
  let title, body, acts = '', tone = r.status;
  const later = r.round >= 2 || (day && r.period_start < toDateStr(rNow()));
  if(day){
    if(r.status === 'waiting'){ title = `Your summary goes to ${toWords} at ${taClock(r.go_at)}`; body = `${taHm(r.minutes)} logged today. You have <span class="ta-left" data-go="${r.go_at}">${taLeft(r.go_at)}</span> to add something or skip today.`; acts = btn('Send Now', 'now', true) + btn('Don’t Send Today', 'stop'); }
    else if(r.status === 'short' || r.status === 'sending'){ title = `${taHm(r.minutes)} logged today`; body = later ? 'Your summary goes out by itself once you reach 8 hours.' : `Your summary goes out by itself once you reach 8 hours. Radar checks again at ${taTeamClock(TA_TIMES.dayCheck)}.`; acts = btn('Send Anyway', 'now', true) + btn('Skip Today', 'stop'); }
    else if(r.status === 'done'){ title = r.note === 'You sent it' ? 'You sent today’s summary' : `${r.note || 'Sent'} at ${taClock(r.done_at)}`; body = r.done_by === 'radar' ? 'Radar sent it for you.' : ''; }
    else if(r.status === 'stopped'){ title = 'Not sending today'; body = r.note === 'Turned off in Settings' ? 'You turned this off in Settings.' : 'You skipped today’s summary. You can still send it.'; acts = btn('Send Now', 'now'); }
    else { title = 'Your summary didn’t go out'; body = escapeHtml(r.note || 'Something went wrong.'); acts = btn('Try Again', 'now', true); }
  } else {
    const wk = taWeekWords(r.period_start);
    if(r.status === 'waiting'){ title = `Your week goes to Harvest at ${taClock(r.go_at)}`; body = `${taHm(r.minutes)} logged for ${wk}. Radar will submit it for approval, just like Submit week in Harvest. You have <span class="ta-left" data-go="${r.go_at}">${taLeft(r.go_at)}</span> to change something first.`; acts = btn('Submit Now', 'now', true) + btn('Don’t Submit', 'stop'); }
    else if(r.status === 'short' || r.status === 'sending'){ title = `${taHm(r.minutes)} of ${taHm(r.target_minutes)} logged this week`; body = later ? `Radar submits ${wk} by itself once it’s full.` : `Radar submits your week by itself once it’s full. It checks again Monday at ${taTeamClock(TA_TIMES.weekCheck)}.`; acts = btn('Submit Anyway', 'now', true) + btn('Not This Week', 'stop'); }
    else if(r.status === 'done'){ title = r.note === 'Already submitted in Harvest' ? 'Your week is submitted' : `Week submitted at ${taClock(r.done_at)}`; body = `${wk} is waiting for approval in Harvest.`; }
    else if(r.status === 'stopped'){ title = 'Holding this week'; body = r.note === 'Turned off in Settings' ? 'You turned this off in Settings.' : `Radar won’t submit ${wk}. Submit it here or in Harvest when you’re ready.`; acts = btn('Submit Now', 'now'); }
    else { title = 'Your week wasn’t submitted'; body = escapeHtml(r.note || 'Something went wrong.'); acts = btn('Try Again', 'now', true); }
  }
  const logo = typeof appLogo === 'function' ? appLogo(day ? 'slack' : 'harvest', 'xs') : '';
  return `<div class="ta-card is-${tone}" data-ta="${r.id}" role="status"><p class="ta-h">${logo}<span class="ta-k">${day ? 'Daily summary' : 'Your week'}</span></p><b class="ta-t">${title}</b>${body ? `<p class="ta-b">${body}</p>` : ''}${acts ? `<div class="ta-a">${acts}</div>` : ''}</div>`;
}
// the side column's top: one card, or two (the day and the week); '' when there's nothing
function taSideHtml(){
  if(!myProfile || (!myProfile.auto_daily_summary && !myProfile.auto_week_submit && !(taRuns || []).length)) return '';
  const list = taShown();
  if(!list.length) return '';
  const uw = typeof uiStyleOn === 'function' && uiStyleOn();
  return `<div class="${uw ? 'tmi-card ' : ''}ta-wrap" id="taWrap">${list.map(taCardHtml).join('')}</div>`;
}
// after Timesheet draws: load if it's stale, and keep "in 24 min" counting down
function taMount(){
  if(!myProfile || (!myProfile.auto_daily_summary && !myProfile.auto_week_submit && taRuns && !taRuns.length)) return;
  if(!taRuns || Date.now() - taRunsAt > 60000) taLoad(true).then(() => { if(currentViewName === 'time' && typeof renderTimesheet === 'function') renderTimesheet(); });
  if(taTimer) clearInterval(taTimer);
  taTimer = setInterval(() => {
    const els = document.querySelectorAll('#timeRoot-timesheet .ta-left');
    if(!els.length){ clearInterval(taTimer); taTimer = null; return; }
    els.forEach(el => { el.textContent = taLeft(el.dataset.go); });
    // its time has come: see what happened
    if([...els].some(el => new Date(el.dataset.go) < Date.now() - 60000)) taLoad(true).then(() => { if(currentViewName === 'time') renderTimesheet(); });
  }, 30000);
}
// Send Now / Don't Send Today / Send Anyway / Skip Today / Submit Now / Don't Submit / Try Again
async function taAct(id, what){
  if(taBusy.has(id)) return;
  const r0 = (taRuns || []).find(r => r.id === id); if(!r0) return;
  taBusy.add(id); renderTimesheet();
  let res = null;
  try{
    const { data: { session } } = await supabaseClient.auth.getSession();
    const resp = await fetch('/api/integrations?route=time-auto', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ id, do: what }) });
    res = await resp.json().catch(() => ({}));
    if(!resp.ok && !res.run) res.error = res.error || 'Try again in a moment.';
  }catch(e){ res = { error: 'Couldn’t reach Radar. Try again in a moment.' }; }
  taBusy.delete(id);
  if(res && res.run) taRuns = (taRuns || []).map(r => r.id === id ? res.run : r);
  renderTimesheet();
  const r = res && res.run, day = r0.kind === 'day';
  if(res && res.error && !(r && r.status === 'done')) showToast('error', day ? 'Your summary didn’t go out' : 'Your week wasn’t submitted', res.error);
  else if(r && r.status === 'done') showToast('success', day ? (r.note || 'Sent') : 'Your week is submitted', day ? 'Your daily summary is in Slack.' : `${taWeekWords(r.period_start)} is waiting for approval in Harvest.`);
  else if(r && r.status === 'failed') showToast('error', day ? 'Your summary didn’t go out' : 'Your week wasn’t submitted', r.note || '');
  else if(r && r.status === 'stopped') showToast('info', day ? 'Not sending today' : 'Holding this week', day ? 'Radar won’t send today’s summary.' : `Radar won’t submit ${taWeekWords(r.period_start)}.`);
}

// ---- the switches (Settings → Profile) -------------------------------------------------------------
function taDaySub(){
  const to = taTo();
  return `On workdays at ${taTeamClock(TA_TIMES.day)}, once you’ve logged 8 hours, Radar sends it to ${to === 'you' ? 'you' : to} in Slack. You get a heads-up 30 minutes before, to send it right away or skip the day. Under 8 hours, Radar asks you first.`;
}
function taWeekSub(){
  return `On Fridays at ${taTeamClock(TA_TIMES.week)}, once your week is full (40 hours, less in a holiday week), Radar submits it for approval in Harvest. You get a heads-up 30 minutes before. Short of that, Radar asks you first.`;
}
// This browser's time zone ("America/Sao_Paulo"), so Radar's messages give times in the person's clock
function taZone(){ try{ return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; }catch(e){ return ''; } }
async function taSwitch(field, on){
  const zone = taZone(), row = { [field]: on, ...(on && zone ? { time_zone: zone } : {}) };
  const { error } = await supabaseClient.from('team_profiles').update(row).eq('id', currentUser.id);
  if(error){ showToast('error', 'Couldn’t save', /auto_daily_summary|auto_week_submit|time_zone/.test(error.message || '') ? 'Run addendum-time-auto.sql in Supabase first.' : error.message); if(typeof renderProfilePage === 'function') renderProfilePage(); return; }
  Object.assign(myProfile, row);
  const day = field === 'auto_daily_summary';
  showToast('success', on ? (day ? 'Radar will send your daily summary' : 'Radar will submit your week') : (day ? 'You’ll send your summary yourself' : 'You’ll submit your week yourself'),
    on ? (day ? `On workdays at ${taTeamClock(TA_TIMES.day)}, once you’ve logged 8 hours, with a heads-up first.` : `On Fridays at ${taTeamClock(TA_TIMES.week)}, once your week is full, with a heads-up first.`) : '');
  if(typeof renderProfilePage === 'function') renderProfilePage();
}
