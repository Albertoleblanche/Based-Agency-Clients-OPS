// Wins that send themselves (Dec 1). The server does the writing and the sending (lib/auto-wins.js);
// this is the rule in Settings → Updates, the auto win in the Queue and Review, and the ask in the bell.
//   * A rule is a Harvest service, like "Website Hosting and Maintenance". Admins and approvers make
//     rules; making one is the approval, given once.
//   * It covers the clients whose only service is that one (one with other services gets a win a
//     person writes), whose win goes by email only (Radar never posts to WhatsApp) and that have an
//     email. Any of them can be switched off in the rule.
//   * On a client's win day Radar writes its win from the work with Email on, approved by the rule,
//     and it's in the Queue and Review as "Auto-sends today at 2 PM". Anyone can hold it; approvers
//     can send it now. If nobody holds it, it goes at that time. Never on a weekend or a holiday.
//   * Nothing logged for the email: no email. The owner (else the approvers) is asked that morning to
//     log the work by an hour before, or skip the week; still nothing at its time, the week is skipped.
//   * It waits for a person when the client is At risk or Focus, a part of its update is already
//     going, or the AI couldn't write it.
//   * A new rule writes drafts only for its first two weeks, so the team sees what it would send.
//   * Each rule says what a win is for its clients (winNote), used for every draft written for them.
// Kept in settings.autoWins: [{ id, service, at: 'HH:MM', on, trialUntil, skip: [clientId], winNote, by, made }];
// a draft it wrote has autoRule, autoSendAt and autoHeld (client_drafts, addendum-auto-wins.sql).

function autoWinRules(){ return (typeof settings !== 'undefined' && settings && Array.isArray(settings.autoWins)) ? settings.autoWins : []; }
// What a win is, by default, for website care: the routine work is the point (the drafts otherwise
// leave out backups and testing as behind-the-scenes).
const AUTO_WIN_MAINT_NOTE = 'They pay us to keep their website safe, fast and up to date, so that work is the win: updates to WordPress, plugins and the theme, backups, security scans and fixes, uptime and speed checks, and anything we fixed or changed on the site. Say what we kept running and why it matters to them (the site stays secure, online and quick), in plain words, not a log of tasks. A quiet week with everything healthy is good news.';
function autoWinDefaultNote(service){ return /maint|hosting|care|support/i.test(String(service || '')) ? AUTO_WIN_MAINT_NOTE : ''; }
// The rule that covers a client, and its note (the app's drafts use it too: drafting.js)
function autoWinRuleFor(c){ const p = serviceParts(c); return p.length === 1 ? autoWinRules().find(r => r && r.on && r.service === p[0]) || null : null; }
function winNoteFor(c){ const r = autoWinRuleFor(c); return (r && String(r.winNote || '').trim()) || ''; }
// "2 PM", "9:30 AM"
function autoWinClock(h, m){ return `${h % 12 || 12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`; }
function autoWinTimeWords(hhmm){ const [h, m] = String(hhmm || '14:00').split(':').map(Number); return autoWinClock(h || 0, m || 0); }
function autoWinAtWords(d){ return autoWinClock(d.getHours(), d.getMinutes()); }
function autoWinTrial(r){ return !!(r && r.trialUntil && r.trialUntil >= toDateStr(rNow())); }
// The clients a rule covers, and the ones it leaves out with why.
function autoWinClients(r){
  const pool = typeof attentionEligibleClients === 'function' ? attentionEligibleClients() : clients.filter(c => !c.deletedAt);
  return pool.filter(c => serviceParts(c).includes(r.service)).map(c => {
    const others = serviceParts(c).filter(p => p !== r.service), ch = typeof winChannel === 'function' ? winChannel(c) : 'email';
    const why = others.length ? `Also has ${others.join(' and ')}, so a person writes its win`
      : ch === 'whatsapp' ? 'Its win goes by WhatsApp, which someone sends'
      : ch === 'both' ? 'Its win goes by WhatsApp too, which someone sends'
      : !c.email ? 'No email on file' : '';
    return { c, why, off: (r.skip || []).includes(c.id) };
  }).sort((a, b) => a.c.name.localeCompare(b.c.name));
}
function autoWinDayWords(c){ const d = typeof winDay === 'function' ? winDay(c) : null; if(!d) return 'Every 7 days'; const s = typeof winDayStart === 'function' ? winDayStart(c) : null; return s ? `${WIN_DAY_NAMES[d]}s from ${fmtShortDate(s)}` : `${WIN_DAY_NAMES[d]}s`; }

// ---- Settings → Updates: the rules ----------------------------------------------------------------
function autoWinsSection(){
  // The whole row opens the rule (and Edit…); the switch turns it on and off (Dec 1, from your review:
  // only the small "3 clients" link opened it).
  const row = r => {
    const list = autoWinClients(r), n = list.filter(x => !x.why && !x.off).length;
    const sub = [`${n} client${n === 1 ? '' : 's'}`, 'by email', `${autoWinTimeWords(r.at)} on their win day`,
      !r.on ? 'off' : autoWinTrial(r) ? `drafts only until ${fmtShortDate(new Date(r.trialUntil + 'T12:00:00'))}` : ''].filter(Boolean).join(' · ');
    const open = `openAutoWinRule('${r.id}')`;
    return `<div class="fr aw-rule${r.on ? '' : ' is-off'}"><div class="l" role="button" tabindex="0" aria-label="Edit the ${esc(r.service)} rule" onclick="${open}" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();${open}}"><b>${esc(r.service)}</b><span>${esc(sub)}</span></div>`
      + `<button class="btn aw-edit" onclick="${open}">Edit…</button>${swHtml(r.on, r.service, `autoWinToggle('${r.id}')`)}</div>`;
  };
  return `<div class="set-h">Wins that send themselves</div>
<div class="form-grp">${autoWinRules().map(row).join('')}<div class="fr"><button class="link-row aw-add" onclick="openAutoWinRule('')">${icon('plus')}Add a Rule…</button></div></div>
<p class="set-note">For clients whose only service is the rule’s. On a client’s win day Radar writes its win from the week’s work with Email on and puts it in the Queue and Review as “Auto-sends at 2 PM”. Anyone can hold it, and if nobody does, it goes. With nothing logged there’s no email: the owner is asked to log the work an hour before, or skip the week. A client that’s At risk or Focus, or a part of its update already going: it waits for a person. Never on a weekend or a holiday.</p>`;
}
async function autoWinToggle(id){
  const r = autoWinRules().find(x => x.id === id); if(!r) return;
  await changeSettings(s => { s.autoWins = (s.autoWins || []).map(x => x.id === id ? Object.assign({}, x, { on: !x.on }) : x); },
    r.on ? `${r.service}: wins go back to people.` : `${r.service}: wins send by themselves again.`);
}

// The rule's sheet: its service, when it sends, the first two weeks, what a win is, and the clients in and out.
let awEdit = null;
function openAutoWinRule(id){
  if(typeof canApproveUpdates === 'function' && !canApproveUpdates()){ showToast('error', 'Not allowed', 'Admins and approvers make these rules.'); return; }
  const r = autoWinRules().find(x => x.id === id);
  const taken = new Set(autoWinRules().filter(x => x.id !== id).map(x => x.service));
  const first = autoWinServices().find(s => !taken.has(s) && /maint/i.test(s)) || autoWinServices().find(s => !taken.has(s)) || '';
  awEdit = r ? JSON.parse(JSON.stringify(r)) : { id: '', service: first, at: '14:00', on: true, trialUntil: toDateStr(addDays(rNow(), 14)), skip: [], winNote: autoWinDefaultNote(first) };
  if(awEdit.winNote == null) awEdit.winNote = autoWinDefaultNote(awEdit.service);
  autoWinSheetRender();
}
function autoWinServices(){ return [...new Set(clients.filter(c => !c.deletedAt).flatMap(serviceParts))].sort((a, b) => a.localeCompare(b)); }
function autoWinSheetRender(){
  const r = awEdit; if(!r) return;
  const taken = new Set(autoWinRules().filter(x => x.id !== r.id).map(x => x.service));
  const list = r.service ? autoWinClients(r) : [], inn = list.filter(x => !x.why), out = list.filter(x => x.why);
  const services = autoWinServices().filter(s => !taken.has(s) || s === r.service).map(s => [s, s]);
  const times = ['09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00'].map(t => [t, autoWinTimeWords(t)]);
  const crow = x => `<div class="oh-r aw-r${x.off ? ' is-off' : ''}"><div class="oh-n"><b>${esc(x.c.name)}</b><span>${esc([autoWinDayWords(x.c), x.c.email].filter(Boolean).join(' · '))}</span></div>${swHtml(!x.off, 'Send ' + x.c.name + '’s win by itself', `autoWinSkip('${x.c.id}')`)}</div>`;
  const orow = x => `<div class="oh-r aw-r is-out"><div class="oh-n"><b>${esc(x.c.name)}</b><span>${esc(x.why)}</span></div></div>`;
  const trial = autoWinTrial(r), n = inn.filter(x => !x.off).length;
  const html = `<h3>${r.id ? esc(r.service) : 'New Rule'}</h3><p class="t-2 oh-sub">Its clients’ wins send by themselves, by email, on each one’s win day.</p>
<div class="form-grp aw-f">
${fr('Service', 'From Harvest', services.length ? popSel('Service', services, r.service, 'autoWinSet(\'service\', this.value)', { width: 250, placeholder: 'Pick a service' }) : '<span class="t-2">No services yet</span>')}
${fr('Sends at', 'If nobody holds it. It’s in the Queue and Review from the morning.', popSel('Sends at', times, r.at, 'autoWinSet(\'at\', this.value)', { width: 112 }))}
${fr('First two weeks: drafts only', trial ? `Until ${fmtShortDate(new Date(r.trialUntil + 'T12:00:00'))}: Radar writes them for their owners and nobody’s emailed, so you see what it would send.` : 'Radar writes them for their owners and nobody’s emailed, so you see what it would send.', swHtml(trial, 'First two weeks: drafts only', 'autoWinSet(\'trial\')'))}
<div class="fr fr-stack"><div class="l"><b>What a win is for these clients</b><span>Radar writes their wins with this, and so does anyone writing one for them.</span></div>
<textarea id="awNote" class="tf aw-note" spellcheck="true" placeholder="The work that matters to them, and how to say it." oninput="awEdit && (awEdit.winNote = this.value)">${esc(r.winNote || '')}</textarea></div>
</div>
<div class="set-h aw-h">Sends to <span class="t-3">${n}</span></div><div class="oh-l aw-l">${inn.map(crow).join('') || '<p class="t-2 oh-empty">No clients with only this service.</p>'}</div>
${out.length ? `<div class="set-h aw-h">Left out <span class="t-3">${out.length}</span></div><div class="oh-l aw-l">${out.map(orow).join('')}</div>` : ''}
<div class="sheet-a">${r.id ? `<button class="btn btn-danger aw-del" onclick="autoWinDelete()">${icon('trash')}Delete Rule</button>` : ''}<span class="rvn-sp"></span><button class="btn" onclick="awEdit=null;closeAppModal()">Cancel</button><button class="btn btn-p" onclick="autoWinSave()"${r.service ? '' : ' disabled'}>${r.id ? 'Done' : 'Add Rule'}</button></div>`;
  const card = document.querySelector('#appModalOverlay .modal-card');
  if(card && card.dataset.aw === '1'){ const y = card.scrollTop; card.innerHTML = html; card.scrollTop = y; }
  else { openAppModal(html, 560); const c2 = document.querySelector('#appModalOverlay .modal-card'); if(c2) c2.dataset.aw = '1'; }
}
function autoWinSet(k, v){
  if(!awEdit) return;
  const note = document.getElementById('awNote'); if(note) awEdit.winNote = note.value;
  if(k === 'service'){
    // a new service brings its own default note, unless the note was written for this rule
    if(!String(awEdit.winNote || '').trim() || awEdit.winNote === autoWinDefaultNote(awEdit.service)) awEdit.winNote = autoWinDefaultNote(v);
    awEdit.service = v; awEdit.skip = [];
  }
  else if(k === 'at') awEdit.at = v;
  else if(k === 'trial') awEdit.trialUntil = autoWinTrial(awEdit) ? '' : toDateStr(addDays(rNow(), 14));
  autoWinSheetRender();
}
function autoWinSkip(cid){
  if(!awEdit) return;
  const note = document.getElementById('awNote'); if(note) awEdit.winNote = note.value;
  const s = awEdit.skip || [];
  awEdit.skip = s.includes(cid) ? s.filter(x => x !== cid) : s.concat(cid);
  autoWinSheetRender();
}
async function autoWinSave(){
  const r = awEdit; if(!r || !r.service) return;
  const note = document.getElementById('awNote'); if(note) r.winNote = note.value.trim();
  const isNew = !r.id;
  if(isNew) Object.assign(r, { id: 'aw' + Date.now().toString(36), by: myName() || '', made: new Date().toISOString() });
  const n = autoWinClients(r).filter(x => !x.why && !x.off).length;
  const ok = await changeSettings(s => {
    const list = Array.isArray(s.autoWins) ? s.autoWins.slice() : [];
    const i = list.findIndex(x => x.id === r.id);
    if(i >= 0) list[i] = r; else list.push(r);
    s.autoWins = list;
  }, isNew ? `${n} client${n === 1 ? '' : 's'}: ${autoWinTrial(r) ? `Radar writes their wins as drafts until ${fmtShortDate(new Date(r.trialUntil + 'T12:00:00'))}, then they send by themselves` : `their wins send by themselves at ${autoWinTimeWords(r.at)} on their win day`}.` : 'The rule is saved.');
  if(ok){ awEdit = null; closeAppModal(); }
}
async function autoWinDelete(){
  const r = awEdit; if(!r || !r.id) return;
  const yes = await confirmDialog(`Delete the ${r.service} rule? Its clients’ wins go back to being written and sent by people. One set to send today waits for an approver instead.`, { confirmLabel: 'Delete Rule', destructive: true });
  if(!yes){ autoWinSheetRender(); return; }
  const ok = await changeSettings(s => { s.autoWins = (s.autoWins || []).filter(x => x.id !== r.id); }, `${r.service}: wins go back to people.`);
  if(ok){ awEdit = null; closeAppModal(); }
}

// ---- a draft it wrote: in the Queue and Review -------------------------------------------------------
// Set to send by itself: written by Radar for today's send, approved by its rule, not held or sent.
function autoWinOf(d){
  if(!d || !d.autoRule || d.draftSentAt || d.autoHeld || d.draftStatus !== 'approved' || !d.autoSendAt) return null;
  if(d.approvedBy && d.approvedBy !== 'Radar') return null;
  const at = new Date(d.autoSendAt);
  if(isNaN(at) || rNow() - at > 3 * 3600000) return null;   // the server sends it up to 3 hours late, then a person does
  const r = autoWinRules().find(x => x.id === d.autoRule);
  return r && r.on ? { r, at } : null;
}
// Written by Radar as a draft only (a rule's first two weeks, or without the AI): the owner checks and sends it.
function autoWinDraftOnly(d){ return !!(d && d.autoRule && !d.autoSendAt && !d.draftSentAt && d.draftStatus === 'pending'); }
function autoWinWhen(a){ return a && a.at ? `${daysBetween(rNow(), a.at) <= 0 ? 'today' : relDayLower(a.at)} at ${autoWinAtWords(a.at)}` : 'on its win day'; }
// In the right corner of Your draft's heading: when it sends, and in the (i), how long that is and that Radar wrote it.
function autoWinBandHtml(a, d){
  const left = a.at ? Math.max(0, a.at - rNow()) : 0, h = Math.floor(left / 3600000), m = Math.round((left % 3600000) / 60000);
  const inWords = !a.at ? '' : left <= 0 ? 'any moment now' : `in ${h ? `${h} h ` : ''}${m} min`;
  const wrote = d && d.draftPendingSince ? `Radar wrote it at ${autoWinAtWords(new Date(d.draftPendingSince))} from your work` : 'Radar wrote it from your work';
  const more = `${inWords ? inWords[0].toUpperCase() + inWords.slice(1) + '. ' : ''}${wrote}. Hold it to stop it.`;
  return `<div class="aw-band" role="status"><b>Auto-sends ${escapeHtml(autoWinWhen(a))}</b><span class="qu-info" tabindex="0" role="button" aria-label="About this update">${icon('info')}<span class="qu-pop" role="tooltip">${escapeHtml(more)}</span></span></div>`;
}
function autoWinFootHtml(c, d, A){
  const a = autoWinOf(d), appr = typeof canApproveUpdates === 'function' && canApproveUpdates();
  return `<span class="rvn-ft-note">${icon('clock')}Auto-sends ${escapeHtml(autoWinWhen(a))} to ${escapeHtml(c.email || 'the client')}, unless someone holds it</span><span class="rvn-sp"></span>`
    + `<button class="btn" onclick="autoWinHold(${A})">${icon('pause')}Hold</button>`
    + (appr ? `<button class="btn btn-p rvn-main" onclick="sendApprovedDraft(${A})">${icon('paper-plane-tilt')}Send Now</button>` : '');
}
// Hold: it won't send by itself; it waits for an approver like any other approved update.
async function autoWinHold(clientId, author){
  const c = clients.find(x => x.id === clientId); if(!c) return;
  const d = getDraftFor(c, author), btn = typeof clickedBtn === 'function' ? clickedBtn() : null;
  if(btn) setBtnLoading(btn, 'Holding…');
  const { data, error } = await supabaseClient.from('client_drafts').update({ auto_held: true }).eq('client_id', clientId).eq('author', author).is('draft_sent_at', null).select('client_id');
  if(btn) restoreBtn(btn);
  if(error){ showToast('error', 'Couldn’t hold it', /auto_held/.test(error.message || '') ? 'Run addendum-auto-wins.sql in Supabase first.' : 'Try again in a moment.'); return; }
  if(!data || !data.length){
    await loadAll(); renderAll();
    const now = getDraftFor(clients.find(x => x.id === clientId) || c, author);
    if(now.draftSentAt) showToast('info', 'It already went out', `Radar sent it to ${c.email || 'the client'} at ${fmtTime(new Date(now.draftSentAt))}.`);
    else showToast('error', 'Couldn’t hold it', 'Ask an approver to hold it.');
    return;
  }
  d.autoHeld = true;
  if(typeof logClientActivity === 'function') logClientActivity(clientId, 'draft_held', `${myName() || 'Someone'} held this week’s win: it won’t send by itself.`);
  renderAll();
  showToast('success', 'Held', 'It won’t send by itself. It waits in Review for an approver, like any other update.');
}
// A person sending it (Send Now, sendApprovedDraft, sendClientParts): each part set to send by itself is
// claimed from Radar right before the email goes, so it can't go twice. False: Radar sent it first.
async function autoWinClaimAll(clientId, authors){
  const c = clients.find(x => x.id === clientId); if(!c) return true;
  for(const a of authors){
    const d = getDraftFor(c, a);
    if(!d.autoRule || d.autoHeld || d.draftSentAt) continue;
    const { data, error } = await supabaseClient.from('client_drafts').update({ auto_held: true }).eq('client_id', clientId).eq('author', a).is('draft_sent_at', null).select('client_id');
    if(error) continue;   // no auto columns: nothing sends by itself
    if(data && data.length){ d.autoHeld = true; continue; }
    closeAppModal();
    await loadAll(); renderAll();
    showToast('info', 'It already went out', `Radar sent ${c.name}’s win by itself a moment ago.`);
    return false;
  }
  return true;
}

// ---- the ask, when nothing's logged -------------------------------------------------------------------
// In the owner's bell (and on Slack) the morning of the win day: log the work by an hour before, or skip
// the week. Gone once the client has a win going or the week is done.
function autoWinAskLive(n){
  if(!n || n.type !== 'auto_win_ask') return false;
  const c = clients.find(x => x.id === n.target_id); if(!c) return false;
  if(daysBetween(new Date(n.created_at), rNow()) !== 0) return false;
  const w = typeof clientWeek === 'function' ? clientWeek(c) : null;
  return !(w && w.sent) && !(c.drafts || []).some(d => autoWinOf(d));
}
function autoWinAskButtons(n){
  if(!autoWinAskLive(n)) return '';
  const cid = n.target_id;
  return `<span class="nrow-btns"><button class="btn sm btn-p" onclick="event.stopPropagation();autoWinAskLog('${n.id}','${cid}')">${icon('plus')}Log Work</button><button class="btn sm" onclick="event.stopPropagation();autoWinAskSkip('${n.id}','${cid}')">Skip This Week</button></span>`;
}
async function autoWinAskRead(nid){
  const n = (typeof notifications !== 'undefined' ? notifications : []).find(x => x.id === nid);
  if(n && !n.read){ n.read = true; await supabaseClient.from('notifications').update({ read: true }).eq('id', nid); if(typeof updateNotifBadge === 'function') updateNotifBadge(); }
}
async function autoWinAskLog(nid, cid){
  await autoWinAskRead(nid);
  const p = document.getElementById('notifPanel'); if(p && typeof hidePop === 'function') hidePop(p);
  openQueueLogImprovementModal(cid);
}
async function autoWinAskSkip(nid, cid){
  const c = clients.find(x => x.id === cid); if(!c) return;
  const r = await skipUpdateWeek(c, { keep: true, reason: 'Nothing to send this week (wins that send themselves)' });
  if(r.error){ showToast('error', 'Couldn’t skip it', r.error); return; }
  await autoWinAskRead(nid);
  if(typeof logClientActivity === 'function') logClientActivity(cid, 'update_skipped', `${myName() || 'Someone'} skipped this week’s win: nothing to send.`);
  renderAll(); if(typeof renderNotifPanel === 'function') renderNotifPanel();
  showToast('success', 'Skipped', `Nothing goes to ${c.name} this week. The work logged since stays for the next one.`);
}
