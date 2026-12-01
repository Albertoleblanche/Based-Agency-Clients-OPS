// Wins that send themselves (Dec 1). An admin or approver makes a rule in Settings → Updates for a
// Harvest service, like "Website Hosting and Maintenance": the clients whose only service is that one
// get their weekly win written and emailed by Radar on their win day, at the rule's time, unless
// someone holds it. Making the rule is the approval, given once. The rules are in settings.autoWins:
//   [{ id, service, at: 'HH:MM', on, trialUntil: 'YYYY-MM-DD', skip: [clientId], winNote, by, made }]
// A draft a rule wrote has auto_rule, auto_send_at and auto_held (client_drafts, addendum-auto-wins.sql).
//
//   autoWinsMorning  The daily cron, before the other automations (lib/update-automations.js). For each
//                    client a rule covers whose win is due today: writes it from the week's work with
//                    Email on, approved by the rule, to send at the rule's time. With nothing logged for
//                    the email, asks the owner (else the approvers) to log it by an hour before or skip
//                    the week. It waits for a person instead when the client is Focus or At risk, a part
//                    of its update is already going, or the AI couldn't write it. In a rule's first two
//                    weeks (trialUntil) it writes drafts only, for the owner to check and send.
//   autoWinsTick     Every 5 minutes (api/integrations.js calendar-tick). Sends the ones whose time has
//                    come, each claimed first so nothing goes twice; writes the asked-about ones whose
//                    work came in before the cutoff; and at their time skips the week for the ones still
//                    with nothing for the email.
// Never on a weekend or a US holiday. Who a rule covers is the same as the app's autoWinClients.

const U = require('./update-automations');
const { holidayOn } = require('./us-holidays');
const { plainTextToHtml, buildSignatureHtml } = require('./email-format');
const { callOpenAI, OPENAI_MODEL } = require('./ai-client');
const { selectAll } = require('./select-all');

const STATE_KEY = 'auto-wins-state';   // app_storage: { clients: { id: { key, rule, day, at, asked?, wrote?, closed? } } }
const HOUR = 3600e3;
const CUTOFF_MS = HOUR;                // work logged by an hour before its time goes in
const LATE_MS = 3 * HOUR;              // a send the tick missed by more than this waits for a person
const SQL_NOTE = 'Run addendum-auto-wins.sql in Supabase first.';
const ymd = d => d.toISOString().slice(0, 10);
const missingCols = e => !!e && /auto_rule|auto_send_at|auto_held/.test(String(e.message || e));

const rulesOf = settings => ((settings && settings.autoWins) || []).filter(r => r && r.id && r.service);
const inTrial = (r, today) => !!(r && r.trialUntil && String(r.trialUntil) >= today);
function ruleFor(settings, c) {
  const parts = U.serviceParts(c);
  if (parts.length !== 1) return null;
  return rulesOf(settings).find(r => r.on && r.service === parts[0]) || null;
}
// How a client gets its win, as the app's winChannel(): set per client, else WhatsApp when it has a
// group (linked to it, or with its name once the agency's own suffix is off, as waCleanName).
const groupNorm = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
function groupClean(n) {
  let s = String(n || '').trim();
  s = s.replace(/(?:\s*[|\-–—:&+×]\s*|\s+x\s+)based\s+agency\b.*$/i, '').trim();
  for (let i = 0; i < 3; i++) { const t = s.replace(/\s*[|\-–—:]\s*(based\s+agency(\s+marketing)?|marketing)\s*$/i, '').trim(); if (t === s) break; s = t; }
  return s || String(n || '');
}
function channelOf(c, groups) {
  const v = c && c.custom_field_values && c.custom_field_values.winChannel;
  if (v === 'whatsapp' || v === 'email' || v === 'both') return v;
  const gs = groups || [], n = groupNorm(c && c.name);
  if (gs.some(g => String(g.client_id || '') === String(c.id))) return 'whatsapp';
  return n && gs.some(g => !g.client_id && g.active !== false && groupNorm(groupClean(g.name)) === n) ? 'whatsapp' : 'email';
}
async function groupsOf(admin) {
  try { const { data, error } = await admin.from('wa_groups').select('jid, name, client_id, active'); return error ? [] : (data || []); } catch (e) { return []; }
}
// Why a client of the rule's service is left out of it ('' when it's covered). groups: the WhatsApp groups.
function leftOut(r, c, groups) {
  if (!c || c.deleted_at) return 'The client is gone';
  if ((r.skip || []).includes(c.id)) return 'It’s switched off in the rule';
  const ch = channelOf(c, groups);
  if (ch === 'whatsapp') return 'Its win goes by WhatsApp';
  if (ch === 'both') return 'Its win goes by WhatsApp too';
  if (!String(c.email || '').trim()) return 'It has no email on file';
  if (!U.getsUpdates(c) || U.inHarvestSetup(c)) return 'It doesn’t get weekly updates now';
  return '';
}
// "2 PM", "9:30 AM", from a wall time
function clockWords(w) { const h = w.getUTCHours(), m = w.getUTCMinutes(); return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; }
const fmtDay = ds => new Date(ds + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
// the rule's time today, as a real instant, from the team's wall clock
function sendTimeOf(r, nowW, off) {
  const [h, m] = String(r.at || '14:00').split(':').map(Number);
  return new Date(Date.UTC(nowW.getUTCFullYear(), nowW.getUTCMonth(), nowW.getUTCDate(), h || 0, m || 0) - off);
}
const active = (profiles, n) => (profiles || []).find(p => p.name === n && !p.access_revoked) || null;
const approversOf = profiles => (profiles || []).filter(p => (p.role === 'admin' || p.role === 'approver') && !p.access_revoked);
// Whose win it is: the client's owner, else whoever logged most of the work in it.
function ownerOf(w, items, profiles) {
  const o = active(profiles, w.owner);
  if (o) return o;
  const tally = {};
  items.forEach(i => { if (active(profiles, i.author)) tally[i.author] = (tally[i.author] || 0) + 1; });
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  return top ? active(profiles, top[0]) : null;
}
const openPart = d => !!(d && d.draft && !d.draft_sent_at && (d.draft_status === 'pending' || d.draft_status === 'approved'));
const emailWork = w => w.logged.filter(i => i.include_in_email !== false).sort((a, b) => new Date(a.date) - new Date(b.date));
const log = (admin, clientId, type, description) => admin.from('activity_log').insert({ client_id: clientId, user_id: null, action_type: type, description }).then(() => {}, () => {});

// Keep what this run decided, on top of whatever else changed it since it was read.
async function saveState(admin, changes, today) {
  if (!Object.keys(changes).length) return;
  const st = await U.getJson(admin, STATE_KEY, {});
  st.clients = Object.assign(st.clients || {}, changes);
  const cutoff = ymd(new Date(new Date(today + 'T12:00:00Z').getTime() - 21 * 24 * HOUR));
  Object.keys(st.clients).forEach(id => { if (!st.clients[id] || String(st.clients[id].day || '') < cutoff) delete st.clients[id]; });
  await U.putJson(admin, STATE_KEY, st);
}

// ---- writing one -------------------------------------------------------------------------------
// env: { settings, profiles, appName, off }. Returns { ok, auto, plain } or { error }.
async function writeWin(admin, env, { c, r, owner, items, sendAt, trial }) {
  let text = '', subject = '', plain = false;
  if (process.env.OPENAI_API_KEY) {
    try {
      const prompt = U.buildUpdatePrompt(c, items, env.appName, String(owner.email_instructions || '').trim(), r.winNote);
      const res = await callOpenAI([{ role: 'user', content: prompt }], null, { model: env.settings.openaiModel || OPENAI_MODEL, webSearch: false });
      if (res && res.ok) ({ subject, body: text } = U.winSplitSubject(String(res.reply || '').trim()));   // its own subject first
    } catch (e) {}
  }
  // Without the AI it's a plain list, and a plain list never goes out by itself: a draft for its owner.
  if (!text) { text = U.plainDraft(c, items); subject = ''; plain = true; }
  const auto = !trial && !plain, now = new Date().toISOString();
  const row = { client_id: c.id, author: owner.name, draft: text, draft_subject: subject || null, draft_status: auto ? 'approved' : 'pending', draft_pending_since: now,
    draft_improvement_ids: items.map(i => i.id), draft_sent_at: null, draft_sent_by: '', ready_to_notify: auto, updated_at: now,
    auto_rule: r.id, auto_send_at: auto ? sendAt.toISOString() : null, auto_held: false };
  // approved by the rule (Review: "Approved by Radar")
  if (auto) Object.assign(row, { approved_by: 'Radar', approved_at: now });
  const { error } = await U.upsertDraft(admin, row);
  if (error) return { error: missingCols(error) ? SQL_NOTE : String(error.message || error) };
  // Approved, so its work counts as sent, as when an approver approves (the app's approveDraft).
  if (auto && items.length) await admin.from('client_improvements').update({ include_in_email: false }).in('id', items.map(i => i.id)).then(() => {}, () => {});
  const n = `${items.length} logged improvement${items.length === 1 ? '' : 's'}`;
  await log(admin, c.id, 'draft_generated', auto
    ? `Radar wrote this week’s win by itself (the ${r.service} rule) from ${n}. It sends at ${clockWords(new Date(sendAt.getTime() + env.off))} unless someone holds it.`
    : `Radar wrote ${owner.name}’s draft by itself (the ${r.service} rule) from ${n}${trial ? ', drafts only for now' : ', without the AI'}. It doesn’t send by itself.`);
  return { ok: true, auto, plain };
}
// What the owner hears about the ones written for them, one note per person.
function writtenWords(list, env) {
  const one = x => x.auto ? `sends at ${x.at}` : x.trial ? 'drafts only' : 'to check';
  if (list.length > 1) return [`${list.length} wins are written for you`, `${list.map(x => `${x.c.name} (${one(x)})`).join(', ')}. They’re in the Queue: hold one to stop it or change it.`];
  const x = list[0];
  if (x.auto) return [`${x.c.name}: its win sends at ${x.at}`, `Radar wrote it from the work logged for the email. It’s in the Queue: hold it to stop it or change it.`];
  if (x.trial) return [`${x.c.name}: Radar wrote its win`, `The ${x.r.service} rule writes drafts only until ${fmtDay(x.r.trialUntil)}, so it won’t send by itself. Check it and send it for review.`];
  return [`${x.c.name}: your draft is written`, 'Radar couldn’t write it with the AI, so it won’t send by itself. Check it and send it for review.'];
}
async function tellWritten(admin, env, told) {
  for (const [, list] of told) await U.notify(admin, list[0].owner, 'draft_written', ...writtenWords(list, env), 'queue', list.length === 1 ? list[0].c.id : null);
}

// ---- the morning -------------------------------------------------------------------------------
async function autoWinsMorning(admin, ctx) {
  const { nowW, weeks, profiles, settings, off } = ctx;
  const today = ymd(nowW), dow = nowW.getUTCDay();
  if (dow === 0 || dow === 6) return { skipped: true, reason: 'Not on weekends.' };
  const hol = holidayOn(today);
  if (hol) return { skipped: true, reason: `${hol}: nothing sends by itself.` };
  if (!rulesOf(settings).some(r => r.on)) return { skipped: true, reason: 'No rule is on.' };
  const probe = await admin.from('client_drafts').select('auto_rule').limit(1);
  if (probe.error) return { error: missingCols(probe.error) ? SQL_NOTE : String(probe.error.message || probe.error) };
  const T = Object.assign({}, U.DEFAULT_SIGNALS, settings.healthSignals || {}), groups = await groupsOf(admin);
  const env = { settings, profiles, appName: settings.appName || 'Based Agency', off, groups };
  const st = await U.getJson(admin, STATE_KEY, {}), seen = st.clients || {}, changes = {};
  const now = new Date(), told = new Map(), out = { wrote: 0, draftsOnly: 0, asked: 0, forAPerson: [] };
  const taken = ctx.autoWinTaken || (ctx.autoWinTaken = new Set());
  for (const w of weeks) {
    const c = w.c, r = ruleFor(settings, c);
    if (!r || leftOut(r, c, groups) || w.sent || w.daysLeft > 0) continue;    // its win is due today (or it's late)
    // already written or asked about: still Radar's today while it's asked about or set to send (held, or
    // from another day, it's a person's, with the usual reminders)
    if (seen[c.id] && seen[c.id].key === w.key) {
      const e = seen[c.id];
      if (e.day === today && !e.closed && (e.asked || (w.drafts || []).some(d => d.auto_rule && openPart(d) && !d.auto_held))) taken.add(c.id);
      continue;
    }
    const trial = inTrial(r, today), sendAt = sendTimeOf(r, nowW, off), at = clockWords(U.toWall(sendAt, off));
    // it waits for a person
    const why = U.isFocus(c) ? 'it’s a Focus client'
      : U.clientHealthNow(w, ctx, T).level === 'r' ? 'it’s At risk'
      : (w.drafts || []).some(openPart) ? 'a part of its update is already going'
      : !trial && sendAt - now < 30 * 60000 ? `it’s too close to ${at}`
      : Date.now() - (ctx.started || Date.now()) > 36000 ? 'out of time this morning' : '';
    if (why) { out.forAPerson.push(`${c.name}: ${why}`); continue; }
    const items = emailWork(w), owner = ownerOf(w, items, profiles);
    if (!items.length) {
      if (trial) continue;   // drafts only: the usual drafts and reminders
      // Nothing to send: ask whoever owns it to log the work by the cutoff, or skip the week.
      const by = clockWords(U.toWall(new Date(sendAt.getTime() - CUTOFF_MS), off)), internal = w.logged.length > 0;
      const to = owner ? [owner] : approversOf(profiles);
      for (const p of to) {
        await U.notify(admin, p, 'auto_win_ask', `${c.name}: nothing to send at ${at}`, internal
          ? `Its win sends by itself today, but the work logged since the last one is all Internal. Put any in the email by ${by}, or skip this week.`
          : `Its win sends by itself today, and nothing’s logged for it yet. Log the work by ${by}, or skip this week.`, 'queue', c.id);
      }
      taken.add(c.id);
      changes[c.id] = { key: w.key, rule: r.id, day: today, at: sendAt.toISOString(), asked: true };
      out.asked++;
      continue;
    }
    if (!owner) { out.forAPerson.push(`${c.name}: nobody on the team owns it`); continue; }
    taken.add(c.id);
    const res = await writeWin(admin, env, { c, r, owner, items, sendAt, trial });
    if (res.error) { taken.delete(c.id); out.error = res.error; if (res.error === SQL_NOTE) break; continue; }
    changes[c.id] = { key: w.key, rule: r.id, day: today, at: sendAt.toISOString(), wrote: true, closed: !res.auto };
    if (res.auto) out.wrote++; else if (trial) out.draftsOnly++; else out.forAPerson.push(`${c.name}: written without the AI`);
    if (!told.has(owner.id)) told.set(owner.id, []);
    told.get(owner.id).push({ c, r, owner, at, auto: res.auto, trial });
  }
  await tellWritten(admin, env, told);
  await saveState(admin, changes, today);
  return out;
}

// ---- the tick ----------------------------------------------------------------------------------
async function weekOf(admin, env, c) {
  const [{ data: imps }, { data: drafts }] = await Promise.all([
    selectAll(() => admin.from('client_improvements').select('*').eq('client_id', c.id).order('id')),
    admin.from('client_drafts').select('*').eq('client_id', c.id),
  ]);
  const history = await U.getJson(admin, 'update-history', {}), skips = await U.getJson(admin, 'update-skips', {});
  return U.clientWeek(c, (imps || []).filter(i => !i.deleted_at), drafts || [], history, env.nowW, env.off, skips);
}
// Approvers, and the writer, hear when one doesn't go by itself.
async function tellHeld(admin, env, d, c, why) {
  const name = (c && c.name) || 'A client', writer = active(env.profiles, d.author);
  const to = approversOf(env.profiles); if (writer && !to.some(p => p.id === writer.id)) to.push(writer);
  for (const p of to) await U.notify(admin, p, 'auto_win_held', `${name}: its win didn’t send by itself`, `${why}. It’s waiting in Review for an approver to send it.`, 'approve', c ? c.id : null);
  if (c) await log(admin, c.id, 'draft_held', `This week’s win didn’t send by itself: ${why.charAt(0).toLowerCase() + why.slice(1)}. It waits for an approver.`);
}
async function hold(admin, env, d, c, why) {
  const { data: got } = await admin.from('client_drafts').update({ auto_held: true }).eq('client_id', d.client_id).eq('author', d.author).is('draft_sent_at', null).eq('auto_held', false).select('client_id');
  if (got && got.length) await tellHeld(admin, env, d, c, why);
}
// One whose time has come. Returns 'sent' | 'held' | 'failed' | 'taken' | 'notOurs'.
async function sendWin(admin, env, d) {
  const { settings, today, profiles } = env;
  // Written by Radar for this send (a person's draft in a row an old auto win used is never sent).
  const wrote = new Date(d.draft_pending_since || 0), due = new Date(d.auto_send_at);
  if (d.approved_by !== undefined && d.approved_by !== 'Radar') return 'notOurs';
  if (!(due >= wrote && due - wrote < 20 * HOUR)) return 'notOurs';
  const { data: c } = await admin.from('clients').select('*').eq('id', d.client_id).maybeSingle();
  const r = rulesOf(settings).find(x => x.id === d.auto_rule);
  let why = !c || c.deleted_at ? 'The client is gone'
    : !r || !r.on ? 'Its rule is off now'
    : inTrial(r, today) ? 'Its rule writes drafts only for now'
    : (ruleFor(settings, c) || {}).id !== r.id ? 'Its services changed'
    : leftOut(r, c, env.groups) || (U.isFocus(c) ? 'It’s a Focus client now' : '') || (!String(d.draft || '').trim() ? 'Its draft is empty' : '');
  if (!why) {
    const { data: rows } = await admin.from('client_drafts').select('*').eq('client_id', d.client_id);
    if ((rows || []).some(o => o.author !== d.author && openPart(o))) why = 'A teammate’s part is going too, so they go out together';
  }
  if (!why && (d.draft_improvement_ids || []).length) {
    const { data: imps } = await admin.from('client_improvements').select('id, deleted_at').in('id', d.draft_improvement_ids);
    if ((imps || []).length < d.draft_improvement_ids.length || (imps || []).some(i => i.deleted_at)) why = 'Work in it was deleted';
  }
  if (!why) {
    const history = await U.getJson(admin, 'update-history', {});
    if ((history[d.client_id] || []).some(t => new Date(t) > wrote)) why = 'An update already went out';
  }
  if (why) { await hold(admin, env, d, c, why); return 'held'; }
  // Claim it: only one tick sends it, and not once someone held it or sent it.
  const at = new Date().toISOString();
  const { data: got, error } = await admin.from('client_drafts').update({ draft_sent_at: at, draft_sent_by: 'Radar', updated_at: at })
    .eq('client_id', d.client_id).eq('author', d.author).is('draft_sent_at', null).eq('auto_held', false).eq('draft_status', 'approved').select('client_id');
  if (error || !got || !got.length) return 'taken';
  // its own subject, about the win (Dec 1), else the client's name and "this week's wins"
  const subject = String(d.draft_subject || '').trim() || U.winFallbackSubject(c.name);
  const sig = buildSignatureHtml(settings.emailSignature);
  const res = await U.sendEmail(c.email, subject, d.draft, sig ? plainTextToHtml(d.draft) + sig : undefined);
  if (!res.ok) {
    await admin.from('client_drafts').update({ draft_sent_at: null, draft_sent_by: '', auto_held: true }).eq('client_id', d.client_id).eq('author', d.author);
    await tellHeld(admin, env, d, c, `The email didn’t go (${res.error})`);
    return 'failed';
  }
  await admin.from('client_drafts').update({ sent_via: 'email' }).eq('client_id', d.client_id).eq('author', d.author).then(() => {}, () => {});
  if (!d.draft_subject) await admin.from('client_drafts').update({ draft_subject: subject }).eq('client_id', d.client_id).eq('author', d.author).then(() => {}, () => {});   // what it went out as
  // the on-time history, as the app's recordUpdateSent (one send counts once)
  const history = await U.getJson(admin, 'update-history', {}), list = history[d.client_id] || (history[d.client_id] = []);
  if (!list.some(x => Math.abs(new Date(x) - new Date(at)) < 10 * 60000)) { list.push(at); history[d.client_id] = list.slice(-40); await U.putJson(admin, 'update-history', history); }
  await log(admin, c.id, 'email_sent', `Radar sent this week’s win to ${c.email} by itself (the ${r.service} rule).`);
  // the writer hears it went out, and so does everyone whose work was in it (the app's tellContributorsSent)
  const clock = clockWords(U.toWall(new Date(at), env.off)), writer = active(profiles, d.author);
  if (writer) await U.notify(admin, writer, 'draft_sent', `${c.name}: your update was sent`, `Radar sent it to ${c.email} at ${clock}, by its rule.`, 'teamqueue', c.id);
  const ids = d.draft_improvement_ids || [];
  if (ids.length) {
    const { data: imps } = await admin.from('client_improvements').select('id, author').in('id', ids);
    const names = [...new Set((imps || []).map(i => i.author))].filter(n => n && n !== d.author);
    for (const n of names) { const p = active(profiles, n); if (p) await U.notify(admin, p, 'draft_sent', `${c.name}: your work went out`, `It was in ${String(d.author).split(' ')[0]}’s update.`, 'queue', c.id); }
  }
  return 'sent';
}
// One asked about this morning: written late if its work came in by the cutoff; at its time, the week
// skipped if there's still nothing for the email. Returns the state entry, changed, or null.
async function followUpAsk(admin, env, cid, e) {
  const { settings, profiles, now, today, off } = env;
  const at = new Date(e.at), close = Object.assign({}, e, { closed: true });
  const { data: c } = await admin.from('clients').select('*').eq('id', cid).maybeSingle();
  const r = c && rulesOf(settings).find(x => x.id === e.rule);
  if (!c || !r || !r.on || (ruleFor(settings, c) || {}).id !== r.id || leftOut(r, c, env.groups)) return close;
  const w = await weekOf(admin, env, c);
  if (w.sent || w.key !== e.key || (w.drafts || []).some(openPart)) return close;   // sent, skipped, or a person has it
  const items = emailWork(w), owner = ownerOf(w, items, profiles), atW = clockWords(U.toWall(at, off));
  if (now < at - CUTOFF_MS) {
    if (!items.length) return null;   // nothing yet: look again next tick
    if (!owner) return close;
    const res = await writeWin(admin, env, { c, r, owner, items, sendAt: at, trial: inTrial(r, today) });
    if (res.error) return null;
    await tellWritten(admin, env, new Map([[owner.id, [{ c, r, owner, at: atW, auto: res.auto, trial: inTrial(r, today) }]]]));
    return Object.assign({}, e, { asked: false, wrote: true, closed: !res.auto });
  }
  if (now < at) return null;   // past the cutoff: at its time, it's decided
  const to = owner ? [owner] : approversOf(profiles);
  if (items.length) {
    // logged after the cutoff: it goes the usual way, written and sent by a person
    for (const p of to) await U.notify(admin, p, 'auto_win_held', `${c.name}: this week’s win goes the usual way`, `Its work came in after ${clockWords(U.toWall(new Date(at - CUTOFF_MS), off))}, so it didn’t send by itself. Write it and send it for review.`, 'queue', c.id);
    return close;
  }
  // Still nothing for the email: the week is skipped (the app's skipUpdateWeek), as the ask said.
  const skips = await U.getJson(admin, 'update-skips', {});
  const entry = { at: now.toISOString(), by: 'Radar', keep: true, reason: `Nothing was logged for the email by ${atW} (wins that send themselves).`, authors: [] };
  skips[c.id] = [...(skips[c.id] || []), entry].slice(-40);
  await U.putJson(admin, 'update-skips', skips);
  for (const p of to) await U.notify(admin, p, 'auto_win_skipped', `${c.name}: this week’s win was skipped`, `Nothing was logged for the email by ${atW}, so nothing was sent and the week counts as skipped.`, 'queue', c.id);
  await log(admin, c.id, 'update_skipped', `Radar skipped this week’s win: nothing was logged for the email by ${atW}.`);
  return Object.assign(close, { skipped: true });
}

async function autoWinsTick(admin, opts) {
  const deadline = (opts && opts.deadline) || Date.now() + 40000;
  const settings = await U.getJson(admin, 'settings', {});
  if (!rulesOf(settings).some(r => r.on)) return { skipped: 'No rule is on.' };
  const off = U.wallOffset(settings.timezone || process.env.TEAM_TIMEZONE || 'America/New_York');
  const now = (opts && opts.now) || new Date(), nowW = U.toWall(now, off), today = ymd(nowW);
  if (nowW.getUTCDay() === 0 || nowW.getUTCDay() === 6 || holidayOn(today)) return { skipped: 'Not on weekends or holidays.' };
  const { data: profiles } = await admin.from('team_profiles').select('*');
  const env = { settings, profiles: profiles || [], appName: settings.appName || 'Based Agency', off, now, nowW, today, groups: await groupsOf(admin) };
  const out = { sent: 0, held: 0, failed: 0, wroteLate: 0, skippedWeeks: 0 };
  // 1. the ones whose time has come (a few hours late at most: later than that, a person sends it)
  const { data: due, error } = await admin.from('client_drafts').select('*').not('auto_rule', 'is', null).is('draft_sent_at', null).eq('auto_held', false)
    .eq('draft_status', 'approved').lte('auto_send_at', now.toISOString()).gte('auto_send_at', new Date(now.getTime() - LATE_MS).toISOString());
  if (error) return { error: missingCols(error) ? SQL_NOTE : String(error.message || error) };
  for (const d of due || []) {
    if (Date.now() > deadline) break;
    const r = await sendWin(admin, env, d).catch(e => { out.error = String(e); return 'failed'; });
    if (out[r] !== undefined) out[r]++;
  }
  // 2. the ones asked about this morning
  const st = await U.getJson(admin, STATE_KEY, {}), changes = {};
  for (const [cid, e] of Object.entries(st.clients || {})) {
    if (!e || !e.asked || e.closed || e.day !== today) continue;
    if (Date.now() > deadline) break;
    const next = await followUpAsk(admin, env, cid, e).catch(() => null);
    if (!next) continue;
    changes[cid] = next;
    if (next.wrote) out.wroteLate++;
    if (next.skipped) out.skippedWeeks++;
  }
  await saveState(admin, changes, today);
  return out;
}

module.exports = { autoWinsMorning, autoWinsTick, ruleFor, leftOut, channelOf, sendTimeOf, inTrial, STATE_KEY, SQL_NOTE };
