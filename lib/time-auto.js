// Time that takes care of itself (Dec 3): someone's daily summary goes to Slack, and their week goes to
// Harvest for approval, by themselves once the day or the week is logged, always with a heads-up first
// so they can send it right away or stop it. Each is a switch in Settings → Profile, off until they turn
// it on (team_profiles.auto_daily_summary and auto_week_submit, addendum-time-auto.sql).
//
//   The day   Workdays only (no weekends or US holidays), in the team's time. At 6:00 PM, with 8 hours or
//             more logged: a heads-up ("Your daily summary goes to Dan at 6:30 PM"), and at 6:30 PM it
//             goes, the same summary as Time's Send to Slack (lib/day-summary.js). Under 8 hours it asks
//             instead, and nothing goes. At 8:30 PM it looks again: with 8 hours by then, the heads-up,
//             and it goes at 9:00 PM.
//   The week  On the week's last workday (Friday, unless it's a holiday). At 6:30 PM, with the week logged
//             (8 hours a workday: 40, less in a holiday week): a heads-up, and at 7:00 PM it's submitted
//             for approval in Harvest (POST /v2/approvals/submit, a beta endpoint), as if they'd pressed
//             Submit week for approval. Short of it, it asks. On the next week's first workday at 9:30 AM
//             it looks at that week again: if it's full by then, the heads-up, and it goes at 10:00 AM.
//   Always    A heads-up gives at least 30 minutes, even when the tick runs late. A week already
//             submitted in Harvest, or a summary they sent by hand (recordSent), isn't sent again. One row
//             per person, kind and day or week in time_auto_runs:
//               waiting  the heads-up is out; it goes at go_at
//               short    under the hours; they were asked; nothing goes by itself
//               done     sent or submitted (by Radar, or by them: Send Now, Send Anyway, by hand)
//               stopped  they said not this time
//               failed   it couldn't (note says why, in words)
//             Send Now / Don't Send (Send Anyway, Submit Anyway) are timeAutoAct, through
//             api/integrations.js (route time-auto). The heads-up and the asks are Radar notifications
//             (in Radar, on their phone, and from Radar in Slack); done ones are a quiet note in Radar.
//
// timeAutoTick runs every 5 minutes with the others (api/integrations.js calendar-tick).

const U = require('./update-automations');
const { holidayOn } = require('./us-holidays');
const { harvestFetch, readHarvestDay } = require('./harvest-sync');
const { sendSlackDM } = require('./slack-notify');
const { sendPushToUser, pushUrlFor } = require('./push-notify');
const D = require('./day-summary');

const TYPE = 'time_auto';
const MIN = 60e3, HOUR = 60 * MIN, DAY_MS = 24 * HOUR;
const HEADS_UP_MS = 30 * MIN;          // the least a heads-up gives
const LATE_MS = 2 * HOUR;              // a send the tick missed by more than this asks instead
const DAY_TARGET = 8 * 60;             // minutes
const DAY_ROUNDS = [{ notice: '18:00', go: '18:30' }, { notice: '20:30', go: '21:00' }];
const WEEK_ROUNDS = { last: { notice: '18:30', go: '19:00' }, next: { notice: '09:30', go: '10:00' } };
const SQL_NOTE = 'Run addendum-time-auto.sql in Supabase first.';
const ymd = d => d.toISOString().slice(0, 10);
const missingSql = e => !!e && /auto_daily_summary|auto_week_submit|time_auto_runs/.test(String(e.message || e));

// ---- time, in the team's wall clock (lib/update-automations.js) -------------------------------------
const isWorkday = ds => { const w = new Date(ds + 'T12:00:00Z').getUTCDay(); return w !== 0 && w !== 6 && !holidayOn(ds); };
const addDs = (ds, n) => ymd(new Date(new Date(ds + 'T12:00:00Z').getTime() + n * DAY_MS));
const mondayOf = ds => addDs(ds, -((new Date(ds + 'T12:00:00Z').getUTCDay() + 6) % 7));
const workdaysOf = mon => [0, 1, 2, 3, 4].map(i => addDs(mon, i)).filter(isWorkday);
// a wall time on a wall day, as a real instant
function instantOf(ds, hhmm, off) {
  const [y, m, d] = ds.split('-').map(Number), [h, mi] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, h, mi) - off);
}
const wallMin = nowW => nowW.getUTCHours() * 60 + nowW.getUTCMinutes();
const minOf = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

// ---- words ------------------------------------------------------------------------------------------
// "8h 30m", "8h", "45m"
function hm(min) { min = Math.max(0, Math.round(min || 0)); const h = Math.floor(min / 60), m = min % 60; return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`; }
// "6:30 PM", from a real instant, in the team's time
function clock(at, off) { const w = U.toWall(at, off), h = w.getUTCHours(), m = w.getUTCMinutes(); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }
// The person's own time zone (team_profiles.time_zone, saved from their browser when they turn a switch
// on), so what Radar tells them reads in their clock, as Time shows it; the team's time without one.
function zoneOf(p) {
  const z = p && typeof p.time_zone === 'string' ? p.time_zone.trim() : '';
  if (!z) return '';
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z; } catch (e) { return ''; }
}
function partsIn(at, zone) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(at)).map(x => [x.type, x.value]));
}
// "6:30 PM" in their time
function at(when, env, p) {
  const z = zoneOf(p); if (!z) return clock(when, env.off);
  const t = partsIn(when, z), h = Number(t.hour) % 24;
  return `${h % 12 || 12}:${t.minute} ${h < 12 ? 'AM' : 'PM'}`;
}
// "Monday at 9:30 AM" in their time
function dayAt(when, env, p) {
  const z = zoneOf(p); if (!z) return `${weekday(ymd(U.toWall(when, env.off)))} at ${clock(when, env.off)}`;
  return `${partsIn(when, z).weekday} at ${at(when, env, p)}`;
}
const shortDay = ds => new Date(ds + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const weekday = ds => new Date(ds + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
// "Nov 30 – Dec 4": the week's workdays
function weekWords(mon) { const w = workdaysOf(mon); return w.length ? `${shortDay(w[0])} – ${shortDay(w[w.length - 1])}` : shortDay(mon); }

// ---- telling them -----------------------------------------------------------------------------------
function muted(p, ch) { const m = (p && p.muted_notification_types) || []; return m.includes(TYPE) || m.includes(ch + ':' + TYPE); }
// loud: in Radar, on their phone and in Slack from Radar (with a link to Time); quiet: in Radar only
async function tell(admin, env, p, title, body, run, loud) {
  if (!muted(p, 'app')) await admin.from('notifications').insert({ user_id: p.id, type: TYPE, title, body, target_view: 'time', target_id: run ? String(run.id) : null, read: !loud }).then(() => {}, () => {});
  if (!loud) return;
  if (!muted(p, 'push')) { try { await sendPushToUser(admin, p.id, title, body, pushUrlFor('time', null)); } catch (e) {} }
  const link = env.appUrl ? `\n<${env.appUrl}/#time|Open Time in Radar>` : '';
  try { await sendSlackDM(admin, p.id, TYPE, `*${title}*\n${body}${link}`, null, { anyDay: true }); } catch (e) {}
}

// ---- the rows ---------------------------------------------------------------------------------------
async function runOf(admin, userId, kind, start) {
  const { data, error } = await admin.from('time_auto_runs').select('*').eq('user_id', userId).eq('kind', kind).eq('period_start', start).maybeSingle();
  if (error) throw error;
  return data || null;
}
async function saveRun(admin, row) {
  const v = { ...row, updated_at: new Date().toISOString() };
  const { data, error } = await admin.from('time_auto_runs').upsert(v, { onConflict: 'user_id,kind,period_start' }).select().maybeSingle();
  if (error) throw error;
  return data || v;
}
// Claims a waiting row for sending, so two ticks (or a tick and Send Now) can't both send it
async function claim(admin, run, from) {
  const { data } = await admin.from('time_auto_runs').update({ status: 'sending', updated_at: new Date().toISOString() })
    .eq('id', run.id).in('status', from).select().maybeSingle();
  return data || null;
}

// ---- the day ----------------------------------------------------------------------------------------
// what they've logged today, fresh from Harvest when it's connected
async function dayMinutes(admin, env, p, date) {
  if (env.harvest) { try { await readHarvestDay(admin, env.harvest, { profileId: p.id, date }); } catch (e) {} }
  return D.dayOf(admin, p.id, date);
}
async function dayHeadsUp(admin, env, p, run, round) {
  const to = await D.recipientName(admin, p.id);
  const goAt = new Date(Math.max(instantOf(env.today, round.go, env.off).getTime(), env.now.getTime() + HEADS_UP_MS));
  const r = await saveRun(admin, { ...run, status: 'waiting', go_at: goAt.toISOString(), note: null });
  const where = to.self ? 'to you in Slack' : `to ${to.name} in Slack`;
  await tell(admin, env, p, `Your daily summary goes out at ${at(goAt, env, p)}`,
    `You’ve logged ${hm(r.minutes)} today, so Radar will send your summary ${where} at ${at(goAt, env, p)}. Want to add something first, or skip today? Open Time.`, r, true);
  return r;
}
async function dayCheck(admin, env, p, out) {
  if (!isWorkday(env.today)) return;
  const t = wallMin(env.nowW), r1 = DAY_ROUNDS[0], r2 = DAY_ROUNDS[1];
  if (t < minOf(r1.notice)) return;
  const round = t >= minOf(r2.notice) ? 2 : 1;
  let run = await runOf(admin, p.id, 'day', env.today);
  if (run && (run.status !== 'short' || run.round >= round)) return;   // decided, or this round already looked
  const day = await dayMinutes(admin, env, p, env.today);
  const base = { ...(run || {}), user_id: p.id, kind: 'day', period_start: env.today, period_end: env.today, minutes: day.minutes, target_minutes: DAY_TARGET, round };
  if (day.minutes >= DAY_TARGET) { await dayHeadsUp(admin, env, p, base, round === 2 ? r2 : r1); out.headsUp++; return; }
  // short: asked once (the first time Radar looks); a second look that's still short stays quiet
  run = await saveRun(admin, { ...base, status: 'short', go_at: null });
  if (round === 1 || !base.id) {
    await tell(admin, env, p, `${hm(day.minutes)} logged today`,
      round === 1 ? `Your summary goes out by itself once you’ve logged 8 hours. Log the rest and Radar will check again at ${at(instantOf(env.today, r2.notice, env.off), env, p)}, or open Time to send it anyway.`
        : 'Your summary goes out by itself once you’ve logged 8 hours. Open Time to send it anyway.', run, true);
    out.asked++;
  }
}
async function daySend(admin, env, p, run, by) {
  const day = await dayMinutes(admin, env, p, run.period_start);
  if (!day.entries.length) return finish(admin, env, p, run, 'failed', 'There was no time logged that day to send.', by);
  // time taken off since the heads-up: under the hours, it asks again instead
  if (by === 'radar' && day.minutes < run.target_minutes) return backToShort(admin, env, p, { ...run, minutes: day.minutes });
  const r = await D.deliverSummary(admin, day, run.period_start);
  if (!r.sent) {
    const why = r.reason === 'no_slack_id' ? 'Radar doesn’t have a Slack ID for you yet. Add it in Settings → Profile.'
      : r.reason === 'muted' ? 'Daily summaries are turned off in your notification settings.'
      : r.reason === 'not_configured' ? 'Radar isn’t connected to Slack yet.' : 'Slack didn’t accept it. Try again in a moment.';
    return finish(admin, env, p, { ...run, minutes: day.minutes }, 'failed', why, by);
  }
  const to = await D.recipientName(admin, p.id);
  return finish(admin, env, p, { ...run, minutes: day.minutes }, 'done', to.self ? 'Sent to you in Slack' : `Sent to ${to.name}${r.via === 'them' ? ', from your Slack' : ''}`, by);
}

// ---- the week ---------------------------------------------------------------------------------------
// their week from Harvest: { hid, minutes, submitted (nothing left to submit), running, entries }
async function weekOf(admin, env, p, mon) {
  const { data: hu } = await admin.from('harvest_users').select('harvest_id').eq('team_profile_id', p.id).limit(1);
  const hid = hu && hu[0] && hu[0].harvest_id ? Number(hu[0].harvest_id) : null;
  if (!hid) return { error: 'Radar can’t find you in Harvest. Ask an admin to check your email there matches Radar’s.' };
  const list = ((await harvestFetch(env.harvest, `/time_entries?user_id=${hid}&from=${mon}&to=${addDs(mon, 6)}&per_page=2000`)).time_entries || [])
    .filter(e => !e.user || Number(e.user.id) === hid);
  const minutes = Math.round(list.reduce((s, e) => s + Number(e.hours || 0), 0) * 60);
  const open = list.filter(e => (e.approval_status || (e.is_closed ? 'approved' : 'unsubmitted')) === 'unsubmitted');
  return { hid, minutes, entries: list.length, submitted: list.length > 0 && !open.length, running: list.some(e => e.is_running) };
}
function canSubmit(env) {
  if (!env.harvest) return 'Radar isn’t connected to Harvest.';
  if (!(Array.isArray(env.harvest.token_user_roles) && env.harvest.token_user_roles.includes('administrator'))) return 'Radar’s Harvest connection can’t submit weeks for the team. An admin can reconnect Harvest with an administrator’s token.';
  return '';
}
async function weekHeadsUp(admin, env, p, run, round, day) {
  const goAt = new Date(Math.max(instantOf(day, round.go, env.off).getTime(), env.now.getTime() + HEADS_UP_MS));
  const r = await saveRun(admin, { ...run, status: 'waiting', go_at: goAt.toISOString(), note: null });
  await tell(admin, env, p, `Your week goes to Harvest at ${at(goAt, env, p)}`,
    `You’ve logged ${hm(r.minutes)} for ${weekWords(r.period_start)}, so Radar will submit your week for approval in Harvest at ${at(goAt, env, p)}. Want to change something first, or hold it? Open Time.`, r, true);
  return r;
}
async function weekCheck(admin, env, p, out) {
  if (!isWorkday(env.today)) return;
  const thisMon = mondayOf(env.today), days = workdaysOf(thisMon), t = wallMin(env.nowW);
  let mon, round, which;
  if (env.today === days[days.length - 1] && t >= minOf(WEEK_ROUNDS.last.notice)) { mon = thisMon; round = WEEK_ROUNDS.last; which = 1; }
  else if (env.today === days[0] && t >= minOf(WEEK_ROUNDS.next.notice)) { mon = addDs(thisMon, -7); round = WEEK_ROUNDS.next; which = 2; }
  else return;
  let run = await runOf(admin, p.id, 'week', mon);
  if (run && ((run.status !== 'short' && run.status !== 'failed') || run.round >= which)) return;
  const target = DAY_TARGET * workdaysOf(mon).length;
  const base = { ...(run || {}), user_id: p.id, kind: 'week', period_start: mon, period_end: addDs(mon, 6), target_minutes: target, round: which };
  const cant = canSubmit(env);
  if (cant) { if (!run) { await finish(admin, env, p, { ...base, minutes: 0 }, 'failed', cant, 'radar'); out.failed++; } return; }
  let wk;
  try { wk = await weekOf(admin, env, p, mon); } catch (e) { wk = { error: harvestWords(e) }; }
  if (wk.error) { await finish(admin, env, p, { ...base, minutes: (run && run.minutes) || 0 }, 'failed', wk.error, 'radar'); out.failed++; return; }
  base.minutes = wk.minutes;
  if (wk.submitted) { await saveRun(admin, { ...base, status: 'done', done_at: new Date().toISOString(), done_by: 'you', note: 'Already submitted in Harvest', go_at: null }); return; }
  if (wk.minutes >= target) { await weekHeadsUp(admin, env, p, base, round, env.today); out.headsUp++; return; }
  run = await saveRun(admin, { ...base, status: 'short', go_at: null });
  if (which === 1 || !base.id || base.status === 'failed') {
    const next = workdaysOf(addDs(mon, 7))[0];
    await tell(admin, env, p, `${hm(wk.minutes)} of ${hm(target)} logged this week`,
      which === 1 ? `Radar submits your week by itself once it’s full. Add the rest and Radar will check again ${next ? dayAt(instantOf(next, WEEK_ROUNDS.next.notice, env.off), env, p) : 'next week'}, or open Time to submit it anyway.`
        : 'Radar submits your week by itself once it’s full. Open Time to submit it anyway, or submit it in Harvest.', run, true);
    out.asked++;
  }
}
// what Harvest said, in words
function harvestWords(e) {
  const s = Number(e && e.status), m = String((e && (e.body || e.message)) || '');
  if (/timer/i.test(m)) return 'Your timer was running. Stop it, then submit from Time.';
  if (s === 403 && /not enabled/i.test(m)) return 'Timesheet approval isn’t turned on in Harvest.';
  if (s === 403 || s === 404) return 'Harvest didn’t let Radar submit this week for you.';
  if (s === 401) return 'Harvest stopped accepting Radar’s connection. An admin can reconnect it in Settings.';
  return 'Harvest didn’t answer. Try again in a moment.';
}
async function weekSubmit(admin, env, p, run, by) {
  const cant = canSubmit(env);
  if (cant) return finish(admin, env, p, run, 'failed', cant, by);
  let wk;
  try { wk = await weekOf(admin, env, p, run.period_start); } catch (e) { return finish(admin, env, p, run, 'failed', harvestWords(e), by); }
  if (wk.error) return finish(admin, env, p, run, 'failed', wk.error, by);
  if (wk.submitted) return finish(admin, env, p, { ...run, minutes: wk.minutes }, 'done', 'Already submitted in Harvest', 'you', true);
  if (!wk.entries) return finish(admin, env, p, { ...run, minutes: 0 }, 'failed', 'There’s no time in Harvest for that week to submit.', by);
  if (wk.running) return finish(admin, env, p, { ...run, minutes: wk.minutes }, 'failed', 'Your timer was running. Stop it, then submit from Time.', by);
  if (by === 'radar' && wk.minutes < run.target_minutes) return backToShort(admin, env, p, { ...run, minutes: wk.minutes });
  try {
    await harvestFetch(env.harvest, '/approvals/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ period_start: run.period_start, period_end: run.period_end, user_id: wk.hid }) });
  } catch (e) { return finish(admin, env, p, { ...run, minutes: wk.minutes }, 'failed', harvestWords(e), by); }
  return finish(admin, env, p, { ...run, minutes: wk.minutes }, 'done', 'Submitted for approval in Harvest', by);
}

// ---- how it ended -----------------------------------------------------------------------------------
async function backToShort(admin, env, p, run) {
  const r = await saveRun(admin, { ...run, status: 'short', go_at: null, note: null });
  const day = r.kind === 'day';
  await tell(admin, env, p, day ? `${hm(r.minutes)} logged today` : `${hm(r.minutes)} of ${hm(r.target_minutes)} logged this week`,
    `Some time came off since the heads-up, so Radar didn’t ${day ? 'send your summary' : 'submit your week'}. Open Time to ${day ? 'send it' : 'submit it'} anyway.`, r, true);
  return r;
}
async function finish(admin, env, p, run, status, note, by, quiet) {
  const r = await saveRun(admin, { ...run, status, note, done_by: by || 'radar', done_at: status === 'done' ? new Date().toISOString() : run.done_at || null, go_at: status === 'done' ? run.go_at || null : null });
  const day = r.kind === 'day', when = at(env.now, env, p);
  if (status === 'done' && !quiet) await tell(admin, env, p, day ? `${note} at ${when}` : `Your week went to Harvest at ${when}`, day ? `Your daily summary for ${weekday(r.period_start)}, ${shortDay(r.period_start)}.` : `${weekWords(r.period_start)}, ${hm(r.minutes)}. It’s waiting for approval in Harvest.`, r, false);
  if (status === 'failed') await tell(admin, env, p, day ? 'Radar couldn’t send your daily summary' : 'Radar couldn’t submit your week', `${note} You can try again from Time.`, r, true);
  return r;
}

// ---- the tick ---------------------------------------------------------------------------------------
async function envOf(admin, opts) {
  const settings = await U.getJson(admin, 'settings', {});
  const off = U.wallOffset(settings.timezone || process.env.TEAM_TIMEZONE || 'America/New_York');
  const now = (opts && opts.now) || new Date(), nowW = U.toWall(now, off);
  const { data: harvest } = await admin.from('harvest_connection').select('*').eq('id', 1).maybeSingle();
  return { settings, off, now, nowW, today: ymd(nowW), harvest: harvest && harvest.personal_access_token ? harvest : null,
    appUrl: String(process.env.APP_URL || '').replace(/\/+$/, '') };
}
async function timeAutoTick(admin, opts) {
  const deadline = (opts && opts.deadline) || Date.now() + 40000;
  const { data: people, error } = await admin.from('team_profiles').select('*').or('auto_daily_summary.eq.true,auto_week_submit.eq.true');
  if (error) return missingSql(error) ? { skipped: SQL_NOTE } : { error: String(error.message || error) };
  const list = (people || []).filter(p => !p.access_revoked);
  if (!list.length) return { skipped: 'Nobody has it on.' };
  const env = await envOf(admin, opts);
  const out = { headsUp: 0, asked: 0, sent: 0, submitted: 0, failed: 0, late: 0 };
  // 1. the ones whose time has come (later than LATE_MS: missed, so it asks instead)
  const { data: due, error: dueErr } = await admin.from('time_auto_runs').select('*').eq('status', 'waiting').lte('go_at', env.now.toISOString());
  if (dueErr) return missingSql(dueErr) ? { skipped: SQL_NOTE } : { error: String(dueErr.message || dueErr) };
  for (const run of due || []) {
    if (Date.now() > deadline) break;
    const p = list.find(x => x.id === run.user_id);
    if (!p || !(run.kind === 'day' ? p.auto_daily_summary : p.auto_week_submit)) { await saveRun(admin, { ...run, status: 'stopped', note: 'Turned off in Settings', go_at: null }); continue; }
    if (env.now - new Date(run.go_at) > LATE_MS) { await finish(admin, env, p, run, 'failed', 'Radar missed its time.', 'radar'); out.late++; continue; }
    const c = await claim(admin, run, ['waiting']); if (!c) continue;
    const r = run.kind === 'day' ? await daySend(admin, env, p, c, 'radar') : await weekSubmit(admin, env, p, c, 'radar');
    if (r.status === 'done') out[run.kind === 'day' ? 'sent' : 'submitted']++; else if (r.status === 'failed') out.failed++;
  }
  // 2. heads-ups and asks for the rounds that have begun
  for (const p of list) {
    if (Date.now() > deadline) break;
    try {
      if (p.auto_daily_summary) await dayCheck(admin, env, p, out);
      if (p.auto_week_submit) await weekCheck(admin, env, p, out);
    } catch (e) { out.error = String(e.message || e); }
  }
  return out;
}

// ---- them, from Time ---------------------------------------------------------------------------------
// what: 'now' (Send Now, Send Anyway, Submit Now, Try Again) or 'stop' (Don't Send Today, Don't Submit)
async function timeAutoAct(admin, userId, id, what) {
  const { data: run, error } = await admin.from('time_auto_runs').select('*').eq('id', id).eq('user_id', userId).maybeSingle();
  if (error) return { status: missingSql(error) ? 400 : 500, error: missingSql(error) ? SQL_NOTE : String(error.message || error) };
  if (!run) return { status: 404, error: 'That’s no longer waiting.' };
  const { data: p } = await admin.from('team_profiles').select('*').eq('id', userId).maybeSingle();
  const env = await envOf(admin, {});
  if (what === 'stop') {
    if (!['waiting', 'short', 'failed'].includes(run.status)) return { status: 409, error: run.status === 'done' ? 'It already went out.' : 'That’s no longer waiting.', run };
    return { run: await saveRun(admin, { ...run, status: 'stopped', go_at: null, done_by: 'you', note: run.kind === 'day' ? 'You skipped this day' : 'You held this week' }) };
  }
  if (what !== 'now') return { status: 400, error: 'Unknown action.' };
  const c = await claim(admin, run, ['waiting', 'short', 'failed', 'stopped']);
  if (!c) return { status: 409, error: run.status === 'done' ? 'It already went out.' : 'It’s on its way already.', run };
  const r = run.kind === 'day' ? await daySend(admin, env, p, c, 'you') : await weekSubmit(admin, env, p, c, 'you');
  return { run: r };
}

// A summary sent by hand (Time → Send to Slack, the Daily Summary tab): that day is done
async function recordSent(admin, userIds, date) {
  for (const uid of [...new Set(userIds || [])]) {
    const run = await runOf(admin, uid, 'day', date).catch(() => null);
    if (run && run.status === 'done') continue;
    await saveRun(admin, { ...(run || {}), user_id: uid, kind: 'day', period_start: date, period_end: date, minutes: (run && run.minutes) || 0,
      target_minutes: DAY_TARGET, round: (run && run.round) || 0, status: 'done', go_at: null, done_at: new Date().toISOString(), done_by: 'you', note: 'You sent it' }).catch(() => {});
  }
}

module.exports = { timeAutoTick, timeAutoAct, recordSent, hm, at, dayAt, zoneOf, isWorkday, workdaysOf, mondayOf, DAY_TARGET };
