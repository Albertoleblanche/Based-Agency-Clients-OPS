// ---- Several at once (Dec 1): Queue's To do, and Review ----------------------------------------------
// Select, at the end of the list's sort line, starts picking, the way Bulk Edit does in Clients: tick
// clients in the list, and the reading side lists them with what happens to each, and the buttons.
//   Queue (anyone, their own work): Write Drafts, and Send for Review.
//   Review (approvers): Approve & Send, Approve Only and Skip This Week in Waiting; Send Now and Skip
//   This Week in Approved.
// They run one client after another, each ticked off as it goes; a client that can't go says why.
// Nothing goes to a client without one question first that says how many go, and which of them already
// got an update this week (weekSendNotice). Escape, Cancel or a new tab stops picking.

// ---- shared ----------------------------------------------------------------------------------------
function bkCk(on){ return `<span class="ck rvn-ck${on ? ' on' : ''}" aria-hidden="true">${on ? icon('check', { weight: 'bold' }) : ''}</span>`; }
// A list row as picking draws it: it ticks instead of opening. off: nothing to do for it here.
function bkPickRow(html, on, off, toggle){
  return html.replace(/^(\s*(?:<p[^>]*>[\s\S]*?<\/p>)?)<a class="rvn-r([^"]*)"([^>]*)>/, (m, pre, cls, attrs) => {
    cls = cls.replace(/\s*\bis-sel\b/g, '') + (on ? ' is-picked' : '') + (off ? ' is-off' : '');
    attrs = attrs.replace(/\s*onclick="[^"]*"/, '').replace(/\s*aria-current="true"/, '');
    return `${pre}<a class="rvn-r${cls}"${attrs} role="checkbox" aria-checked="${!!on}"${off ? ' aria-disabled="true" tabindex="-1"' : ''} onclick="${off ? '' : toggle + ';'}return false;" onkeydown="if(event.key===' '){event.preventDefault();this.click()}">${bkCk(on)}`;
  }).replace(/<span class="rvn-dot"[^>]*><\/span>/, '');
}
// The list's sort line while picking: how many, Select All (or Deselect All), Cancel.
function bkHeadHtml(n, total, ns){
  const all = total > 0 && n >= total;
  return `<p class="rvn-sort rvn-bk-h"><span>${n ? `${n} selected` : 'Tick clients'}</span><button class="lnk-b" onclick="${ns}PickAll(${all ? 'false' : 'true'})"${total ? '' : ' disabled'}>${all ? 'Deselect All' : 'Select All'}</button><button class="lnk-b" onclick="${ns}PickEnd()">Cancel</button></p>`;
}
// The sort line with Select at its end
function bkSortHtml(note, can, ns){
  return `<p class="rvn-sort${can ? ' has-pick' : ''}"><span>${escapeHtml(note)}</span>${can ? `<button class="lnk-b rvn-pick-b" onclick="${ns}PickStart()" title="Pick several clients, then act on them at once">Select</button>` : ''}</p>`;
}
// One picked client on the reading side: where it stands, or how it went.
function bkRowHtml(r, run){
  const st = run ? run.st[r.key] || (run.cur === r.key ? 'run' : 'wait') : '';
  const lead = st === 'run' ? '<span class="rvn-bk-spin" aria-hidden="true"></span>' : st === 'ok' ? icon('check-circle') : st === 'fail' ? icon('warning') : st === 'held' ? icon('minus-circle') : monoHtml(r.c, 'sm');
  const line = st === 'fail' || st === 'held' ? run.msg[r.key] || r.line : st === 'ok' ? run.okLine(r) : r.line;
  const tag = st === 'run' ? `<span class="rvn-bk-tag">${escapeHtml(run.doing)}</span>` : st === 'ok' || st === 'fail' || st === 'held' ? ''
    : `${r.week ? `<span class="rvn-bk-tag is-week" title="${escapeHtml(r.week.title)}">${escapeHtml(nthWord(r.week.n + 1).replace(/^./, x => x.toUpperCase()))} this week</span>` : ''}${r.tag ? `<span class="rvn-bk-tag${r.off ? ' is-off' : ''}">${escapeHtml(r.tag)}</span>` : ''}`;
  return `<div class="rvn-bk-r${st ? ' is-' + st : ''}${r.off && !st ? ' is-off' : ''}" role="listitem"><span class="rvn-bk-ld">${lead}</span><div class="tx"><b>${escapeHtml(r.c.name)}</b><span>${escapeHtml(line)}</span></div>${tag}</div>`;
}
// The reading side while picking: the count (and anything secondary) on top, the clients, the buttons.
function bkPaneHtml(o){
  const n = o.rows.length;
  const body = n ? `<h2 class="rvn-subj">${escapeHtml(o.title)}</h2><p class="rvn-bk-sub">${escapeHtml(o.sub)}</p><div class="rvn-bk-l" role="list">${o.rows.map(r => bkRowHtml(r, o.run)).join('')}</div>`
    : `<div class="rvn-bk-none"><span class="rvn-bk-ic" aria-hidden="true">${icon('list-checks')}</span><b>Tick the clients in the list</b><span>${escapeHtml(o.empty)}</span>${o.canAll ? `<button class="btn" onclick="${o.ns}PickAll(true)">Select All</button>` : ''}</div>`;
  return `<div class="rvn-top"><span class="rvn-bk-n">${o.run ? escapeHtml(o.run.label) : n ? `${n} of ${o.total} selected` : 'None selected'}</span><span class="rvn-sp"></span>${o.top || ''}</div>
<div class="rvn-mail"><div class="rvn-cols is-one"><div class="rvn-doc rvn-bk-doc">${body}</div></div></div>
<div class="rvn-ft">${o.foot}</div>`;
}
// A run: one client after another, ticked off on the reading side as it goes.
function bkRunStart(ns, rows, o){
  const run = Object.assign({ rows, st: {}, msg: {}, cur: null, i: 0, n: rows.length, label: '', doing: '', okLine: r => r.line }, o);
  window['_' + ns + 'Run'] = run;
  try{ document.activeElement && document.activeElement.blur && document.activeElement.blur(); }catch(e){}
  return run;
}
function bkStep(run, r, render){ run.cur = r.key; run.i++; run.label = run.progress(run.i, run.n); render(); }
function bkNames(rows, max){ const ns = rows.map(r => r.c.name); max = max || 3; return ns.length > max ? `${ns.slice(0, max).join(', ')} and ${ns.length - max} more` : joinNames(ns); }
// One email for a client, no sheet: what Send Email sends (one part, or the parts as one email), then
// recorded the same way. { ok } or { ok: false, msg }
async function bkSendEmail(c, authors){
  const ds = authors.map(a => getDraftFor(c, a)).filter(d => d && d.draft && !d.draftSentAt);
  if(!ds.length) return { ok: false, msg: 'Nothing approved to send' };
  if(!c.email) return { ok: false, msg: 'No client email yet' };
  if(typeof autoWinClaimAll === 'function' && !(await autoWinClaimAll(c.id, ds.map(d => d.author)))) return { ok: false, msg: 'It already went out by itself' };
  const subject = updateSubjectFor(c, ds), body = ds.length > 1 ? combineParts(ds) : (ds[0].draft || '');
  try{
    const r = await fetch('/api/send-email', { method: 'POST', headers: await apiAuthHeaders(), body: JSON.stringify({ to: c.email, subject, body, includeSignature: true }) });
    const data = await r.json().catch(() => ({}));
    if(!r.ok) return { ok: false, msg: `Didn’t go out: ${data.error || 'the mail service said no'}` };
  }catch(e){ return { ok: false, msg: 'Didn’t go out: no connection' }; }
  if(ds.length > 1) await recordPartsSent(c.id, ds.map(d => d.author), subject);
  else {
    await recordDraftSent(c.id, ds[0].author, subject);
    if(typeof logClientActivity === 'function') logClientActivity(c.id, 'email_sent', `${myName() || 'Someone'} sent the weekly update to ${c.email}.`);
  }
  return { ok: true, subject };
}
// The approvers hear once that several went (one notification, not one per client)
async function bkTellSent(sent){
  if(!sent.length || typeof sendNotification !== 'function') return;
  const me = myName() || 'Someone', names = joinNames(sent.map(c => c.name));
  for(const p of teamWithAccess('approve_updates')){
    if(currentUser && p.id === currentUser.id) continue;
    await sendNotification(p.id, 'email_sent', sent.length === 1 ? 'Client email sent' : `${sent.length} client updates sent`, `${me} sent ${sent.length === 1 ? 'the weekly update to ' + names : 'the weekly updates to ' + names}.`, 'approve');
  }
}
// The one question before anything goes: how many, and who already got one this week. rows: the ones
// going by email. Resolves with the keys to send, or null (nothing happens).
async function bkSendAsk(rows){
  const n = rows.length, warn = rows.filter(r => r.week), rest = n - warn.length;
  const title = n === 1 ? `Send ${rows[0].c.name}’s update now?` : `Send ${n} updates now?`;
  const body = `${n === 1 ? 'It goes' : 'Each goes to its client'} by email now, with your signature.${warn.length ? ` ${bkNames(warn, 4)} already got ${warn.length === 1 ? 'an update' : 'one'} this week.` : ''}`;
  const choices = warn.length && rest ? [{ label: `Send the Other ${rest}`, value: 'some' }, { label: `Send All ${n}`, value: 'all', primary: true }]
    : [{ label: n === 1 ? 'Send' : `Send ${n}`, value: 'all', primary: true }];
  const v = await choiceDialog({ title, body, choices, row: true });
  if(!v) return null;
  return (v === 'all' ? rows : rows.filter(r => !r.week)).map(r => r.key);
}

// ---- Queue: Write Drafts, Send for Review ----------------------------------------------------------
window._quPick = null; window._quRun = null;
// What picking can do with a To do row: write (or rewrite) its draft, or send the draft for review.
function quBulkOf(x){
  if(!x) return '';
  if(x.st === 'write' || x.st === 'stale' || (x.st === 'empty' && x.email.length)) return 'write';
  if(x.st === 'written') return 'review';
  return '';
}
function quPickCan(list){ return queueTab === 'todo' && list.filter(quBulkOf).length >= 2; }
function quPickStart(){ window._quPick = new Set(); window._quRun = null; quResetEdits(); document.querySelector('.qu-actm')?.remove(); renderMyQueue(); }
function quPickEnd(){ if(window._quRun) return; window._quPick = null; renderMyQueue(); }
function quPickToggle(id){ const s = window._quPick; if(!s || window._quRun) return; s.has(id) ? s.delete(id) : s.add(id); renderMyQueue(); }
function quPickAll(on){
  const s = window._quPick; if(!s || window._quRun) return;
  if(on === false) s.clear(); else queueItems().todo.filter(quBulkOf).forEach(x => s.add(x.c.id));
  renderMyQueue();
}
// In renderMyQueue: drop picks that can't be picked any more (sent for review, say); off the To do tab, stop.
function quPickPrune(list){
  if(!window._quPick) return false;
  if(queueTab !== 'todo'){ window._quPick = null; window._quRun = null; return false; }
  if(!window._quRun){ const ok = new Set(list.filter(quBulkOf).map(x => x.c.id)); [...window._quPick].forEach(id => { if(!ok.has(id)) window._quPick.delete(id); }); }
  return true;
}
function quBulkRow(x){
  const k = quBulkOf(x), n = x.email.length;
  return { key: x.c.id, c: x.c, x, kind: k, off: !k,
    line: k === 'write' ? `${x.st === 'write' ? 'Writes' : 'Rewrites'} its draft from ${todayPlural(n, 'item')} with Email on`
      : k === 'review' ? 'Its draft goes to an approver' : `${QU_STATE[quStateOf(x)][0]}: nothing to do here`,
    tag: k === 'write' ? (x.st === 'write' ? 'Write' : 'Rewrite') : k === 'review' ? 'Draft' : QU_STATE[quStateOf(x)][2] };
}
function quBulkPane(list){
  const s = window._quPick, run = window._quRun, total = list.filter(quBulkOf).length;
  const rows = run ? run.rows : list.filter(x => s.has(x.c.id)).map(quBulkRow);
  const w = rows.filter(r => r.kind === 'write').length, rv = rows.filter(r => r.kind === 'review').length;
  const busy = !!run, primaryWrite = w > 0 || !rv;
  const bWrite = `<button class="btn${primaryWrite ? ' btn-p rvn-main' : ''}" onclick="quBulkWrite()"${w && !busy ? '' : ' disabled'}>${icon('sparkle')}${busy && run.act === 'write' ? escapeHtml(run.label) : `Write ${w > 1 ? w + ' Drafts' : 'Draft'}`}</button>`;
  const bReview = `<button class="btn${primaryWrite ? '' : ' btn-p rvn-main'}" onclick="quBulkReview()"${rv && !busy ? '' : ' disabled'}>${icon('paper-plane-tilt')}${busy && run.act === 'review' ? escapeHtml(run.label) : `Send ${rv > 1 ? rv + ' ' : ''}for Review`}</button>`;
  const note = busy ? 'You can keep working: it carries on in the background.' : !rows.length ? 'Pick the clients first' : [w ? `${w} to write` : '', rv ? `${rv} ready for review` : ''].filter(Boolean).join(' · ') || 'Nothing to do for these';
  return bkPaneHtml({ ns: 'qu', rows, run, total, canAll: total > 0,
    title: rows.length === 1 ? rows[0].c.name : `${rows.length} clients`,
    sub: 'Write Drafts writes each one from its work with Email on, as Write Draft does. Send for Review sends each written draft to an approver.',
    empty: 'Clients you can write a draft for, or send one for review, can be ticked. Then write or send them all at once.',
    foot: `<span class="rvn-ft-note">${escapeHtml(note)}</span><span class="rvn-sp"></span>${primaryWrite ? bReview + bWrite : bWrite + bReview}` });
}
// After a run: the picks that can still be picked stay ticked (written drafts, ready to send for
// review); with none left, picking stops.
// The one you had open, if it moved to another tab, isn't followed there: you stay on this tab.
function quRunDone(){
  window._quRun = null; const list = queueItems()[queueTab];
  quPickPrune(list); if(window._quPick && !window._quPick.size) window._quPick = null;
  if(!list.some(x => x.c.id === window._queueSel)) window._queueSel = null;
}
function rvRunEnd(){
  window._rvRun = null; const list = reviewRows(reviewItems(), reviewTab);
  rvPickPrune(list); if(window._rvPick && !window._rvPick.size) window._rvPick = null;
  if(!list.some(x => reviewRowIs(x, window._reviewSel))) window._reviewSel = null;
}
async function quBulkWrite(){
  const s = window._quPick; if(!s || window._quRun) return;
  const me = myName(), rows = queueItems().todo.filter(x => s.has(x.c.id) && quBulkOf(x) === 'write').map(quBulkRow);
  if(!rows.length) return;
  const run = bkRunStart('qu', rows, { act: 'write', doing: 'Writing…', progress: (i, n) => n === 1 ? 'Writing…' : `Writing ${i} of ${n}…`, okLine: () => 'Draft written' });
  for(const r of rows){
    bkStep(run, r, renderMyQueue);
    const res = await writeDraftFrom(r.c.id, me, r.x.email.map(i => i.id));
    run.st[r.key] = res.ok ? 'ok' : 'fail';
    if(!res.ok) run.msg[r.key] = res.unsaved ? 'Written, but it didn’t save. Try it again.' : 'The AI didn’t answer. Try it again.';
  }
  const ok = rows.filter(r => run.st[r.key] === 'ok'), bad = rows.filter(r => run.st[r.key] !== 'ok');
  quRunDone();
  quRefreshAll();
  const own = !queueHasReview() && canApproveUpdates();   // an approver's own drafts wait in Review
  if(!bad.length) showToast('success', ok.length === 1 ? 'Draft written' : `${ok.length} drafts written`, own ? `${ok.length === 1 ? 'It waits' : 'They wait'} in Review, where you approve ${ok.length === 1 ? 'it' : 'them'}.` : `Read ${ok.length === 1 ? 'it' : 'them'}, then send ${ok.length === 1 ? 'it' : 'them'} for review. ${ok.length === 1 ? 'It’s' : 'They’re'} still ticked.`, own ? { action: 'Open Review', onAction: () => { switchView('teamqueue'); setReviewTab('waiting'); } } : undefined);
  else showToast(ok.length ? 'info' : 'error', ok.length ? `${ok.length} written, ${bad.length} didn’t` : 'No drafts written', `${bkNames(bad)}: try ${bad.length === 1 ? 'it' : 'them'} again.`);
}
async function quBulkReview(){
  const s = window._quPick; if(!s || window._quRun) return;
  const me = myName(), rows = queueItems().todo.filter(x => s.has(x.c.id) && quBulkOf(x) === 'review').map(quBulkRow);
  if(!rows.length) return;
  const run = bkRunStart('qu', rows, { act: 'review', doing: 'Sending…', progress: (i, n) => n === 1 ? 'Sending…' : `Sending ${i} of ${n}…`, okLine: () => 'Sent for review' });
  for(const r of rows){
    bkStep(run, r, renderMyQueue);
    const res = await sendForReviewQuiet(r.c.id, me);
    run.st[r.key] = res.ok ? 'ok' : 'fail';
    if(!res.ok) run.msg[r.key] = res.why === 'internal' ? 'It still talks about work that’s Internal now: rewrite it first' : res.why === 'empty' ? 'Everything it was written from was deleted' : 'It didn’t save. Try it again.';
  }
  const ok = rows.filter(r => run.st[r.key] === 'ok'), bad = rows.filter(r => run.st[r.key] !== 'ok');
  quRunDone();
  renderAll();
  if(!bad.length) showToast('success', ok.length === 1 ? 'Sent for review' : `${ok.length} sent for review`, 'Approvers get a notification. You’ll get one when each is sent.');
  else showToast(ok.length ? 'info' : 'error', ok.length ? `${ok.length} sent for review, ${bad.length} not` : 'None sent for review', `${bkNames(bad)}: ${run.msg[bad[0].key]}.`);
}

// ---- Review: Approve & Send, Approve Only, Send Now, Skip This Week -----------------------------------
window._rvPick = null; window._rvRun = null;
function rvPickOk(){ return typeof canApproveUpdates === 'function' && canApproveUpdates() && (reviewTab === 'waiting' || reviewTab === 'approved'); }
function rvPickCan(list){ return rvPickOk() && list.filter(x => !x.skip).length >= 2; }
function rvPickStart(){ window._rvPick = new Set(); window._rvRun = null; window._reviewEditing = null; document.getElementById('rvnMenu')?.remove(); renderTeamQueue(); }
function rvPickEnd(){ if(window._rvRun) return; window._rvPick = null; renderTeamQueue(); }
function rvPickToggle(key){ const s = window._rvPick; if(!s || window._rvRun) return; s.has(key) ? s.delete(key) : s.add(key); renderTeamQueue(); }
function rvPickAll(on){
  const s = window._rvPick; if(!s || window._rvRun) return;
  if(on === false) s.clear(); else reviewRows(reviewItems(), reviewTab).filter(x => !x.skip).forEach(x => s.add(reviewRowKey(x)));
  renderTeamQueue();
}
function rvPickPrune(list){
  if(!window._rvPick) return false;
  if(!rvPickOk()){ window._rvPick = null; window._rvRun = null; return false; }
  if(!window._rvRun){ const ok = new Set(list.filter(x => !x.skip).map(reviewRowKey)); [...window._rvPick].forEach(k => { if(!ok.has(k)) window._rvPick.delete(k); }); }
  return true;
}
// What can happen to one row of Review, in this tab:
//   approve  the authors whose parts get approved (Waiting)
//   send     the authors whose parts go in the email (once approved)
//   via      'email' | 'wa' (approved, then copied into the group by whoever writes there) | 'none'
function rvBulkRow(x){
  const c = x.c, me = myName(), tab = reviewTab, wa = typeof winViaWhatsapp === 'function' && winViaWhatsapp(c);
  const r = { key: reviewRowKey(x), c, x, approve: [], send: [], via: 'none', line: '', tag: '', off: false, skip: weekOpenParts(c).length > 0 };
  if(x.group){
    const parts = clientParts(c);
    const toOk = tab === 'waiting' ? parts.filter(p => p.state === 'review' || (p.state === 'writing' && p.author === me)) : [];
    const goes = parts.filter(p => p.state === 'approved').concat(toOk), left = parts.filter(p => !goes.includes(p));
    r.approve = toOk.map(p => p.author); r.send = goes.map(p => p.author);
    const later = left.length ? ` ${joinNames(left.map(p => p.author === me ? 'Your' : firstName(p.author) + '’s'))} part${left.length === 1 ? '' : 's'} go${left.length === 1 ? 'es' : ''} next time.` : '';
    if(!goes.length){ r.off = true; r.line = 'No part is ready yet'; r.tag = 'Parts'; }
    else if(!c.email){ r.line = tab === 'waiting' ? 'No client email yet: it can be approved, not sent' : 'No client email yet: add it on its own page'; r.tag = 'No email'; r.off = tab !== 'waiting'; }
    else { r.via = 'email'; r.line = `${partNames(r.send, me).replace(/^./, s => s.toUpperCase())} ${goes.length === 1 ? 'goes' : 'go'} to ${c.email}${goes.length === 1 ? '' : ' as one email'}.${later}`; r.tag = goes.length === 1 ? 'Email' : `${goes.length} parts`; }
  } else {
    const d = x.d, mine = d.author === me, empty = draftHasNoWork(c, d) || draftDelta(c, d).allGone;
    if(empty){ r.off = true; r.line = 'Everything it was written from was deleted: rewrite it first'; r.tag = 'Deleted'; }
    else if(wa){
      if(tab === 'waiting'){ r.approve = [d.author]; r.via = 'wa'; r.line = `WhatsApp: approved, then ${mine ? 'you copy' : firstName(d.author) + ' copies'} it into the group`; }
      else { r.off = true; r.line = `WhatsApp: ${mine ? 'copy it' : firstName(d.author) + ' copies it'} into the group from its own page`; }
      r.tag = 'WhatsApp';
    } else {
      if(tab === 'waiting') r.approve = [d.author];
      if(!c.email){ r.line = tab === 'waiting' ? 'No client email yet: it can be approved, not sent' : 'No client email yet: add it on its own page'; r.tag = 'No email'; r.off = tab !== 'waiting'; }
      else { r.via = 'email'; r.send = [d.author]; r.line = `To ${c.email}${mine ? '' : ` · ${firstName(d.author)}’s`}`; r.tag = 'Email'; }
    }
  }
  if(r.via === 'email' && typeof weekSendNoticeWords === 'function'){ const n = weekSendNotice(c); if(n) r.week = Object.assign({ n: n.n }, weekSendNoticeWords(c)); }
  return r;
}
function rvBulkPane(list){
  const s = window._rvPick, run = window._rvRun, tab = reviewTab, total = list.filter(x => !x.skip).length;
  const rows = run ? run.rows : list.filter(x => !x.skip && s.has(reviewRowKey(x))).map(rvBulkRow);
  const busy = !!run, lbl = a => busy && run.act === a ? escapeHtml(run.label) : '';
  const canSkip = rows.filter(r => r.skip).length;
  const skipBtn = `<button class="btn rvn-q" onclick="rvBulkSkipSheet()"${canSkip && !busy ? '' : ' disabled'}>${icon('minus-circle')}${lbl('skip') || 'Skip This Week…'}</button>`;
  let foot, note, sub;
  if(tab === 'waiting'){
    const ap = rows.filter(r => r.approve.length), em = ap.filter(r => r.via === 'email').length, wa = ap.filter(r => r.via === 'wa').length;
    const onlyWa = ap.length > 0 && !em && ap.every(r => r.via === 'wa');
    const bSend = `<button class="btn btn-p rvn-main" onclick="rvBulkApprove(true)"${ap.length && !busy ? '' : ' disabled'} title="${onlyWa ? 'Approve them: each goes back to whoever writes in the group' : 'Approve them, and send the emails now'}">${icon(onlyWa ? 'check' : 'paper-plane-tilt')}${lbl('send') || (onlyWa ? `Approve ${ap.length > 1 ? ap.length : ''}`.trim() : `Approve &amp; Send${ap.length > 1 ? ' ' + ap.length : ''}`)}</button>`;
    const bOnly = onlyWa ? '' : `<button class="btn" onclick="rvBulkApprove(false)"${ap.length && !busy ? '' : ' disabled'} title="Approve them; someone sends them from Approved later">${icon('check')}${lbl('approve') || 'Approve Only'}</button>`;
    foot = bOnly + bSend;
    note = [em ? `${em} by email` : '', wa ? `${wa} on WhatsApp` : '', rows.length - ap.length ? `${rows.length - ap.length} can’t be approved` : ''].filter(Boolean).join(' · ');
    sub = 'Approve & Send sends each email now, without opening it first. A WhatsApp win is approved and goes back to whoever writes in the group.';
  } else {
    const sn = rows.filter(r => r.via === 'email' && r.send.length).length;
    foot = `<button class="btn btn-p rvn-main" onclick="rvBulkSendNow()"${sn && !busy ? '' : ' disabled'}>${icon('paper-plane-tilt')}${lbl('send') || `Send ${sn > 1 ? sn + ' ' : ''}Now`}</button>`;
    note = [sn ? `${sn} by email` : '', rows.length - sn ? `${rows.length - sn} can’t be sent from here` : ''].filter(Boolean).join(' · ');
    sub = 'Send Now sends each approved email now, without opening it first. A WhatsApp win is copied into its group from its own page.';
  }
  if(busy) note = 'One after another. Stay on this page until it’s done.';
  return bkPaneHtml({ ns: 'rv', rows, run, total, canAll: total > 0, top: skipBtn,
    title: rows.length === 1 ? rows[0].c.name : `${rows.length} updates`, sub,
    empty: tab === 'waiting' ? 'Tick the drafts to approve, or to skip this week.' : 'Tick the approved updates to send, or to skip this week.',
    foot: `<span class="rvn-ft-note">${escapeHtml(note || (rows.length ? 'Nothing to do for these' : 'Pick the updates first'))}</span><span class="rvn-sp"></span>${foot}` });
}
function rvPicked(){ const s = window._rvPick; return s ? reviewRows(reviewItems(), reviewTab).filter(x => !x.skip && s.has(reviewRowKey(x))).map(rvBulkRow) : []; }
// Approve & Send (send) or Approve Only. Email rows that are going ask first; a row held back from the
// email at that question isn't approved either (as one Approve & Send leaves it when you cancel).
async function rvBulkApprove(send){
  if(!window._rvPick || window._rvRun || !canApproveUpdates()) return;
  let rows = rvPicked().filter(r => r.approve.length);
  if(!rows.length) return;
  const mailing = send ? rows.filter(r => r.via === 'email') : [];
  let go = [];
  if(mailing.length){
    go = await bkSendAsk(mailing); if(!go) return;
    rows = rows.filter(r => r.via !== 'email' || go.includes(r.key));
  }
  if(!rows.length) return;
  const me = myName(), sending = new Set(go);
  const run = bkRunStart('rv', rows, { act: send ? 'send' : 'approve', doing: send ? 'Sending…' : 'Approving…',
    progress: (i, n) => `${send && sending.size ? 'Approving and sending' : 'Approving'} ${n === 1 ? '' : i + ' of ' + n}…`.replace(' …', '…'),
    okLine: r => sending.has(r.key) ? `Sent to ${r.c.email}` : r.via === 'wa' ? `Approved: ${r.x.d && r.x.d.author !== me ? firstName(r.x.d.author) + ' copies it into the group' : 'copy it into the group from Approved'}` : 'Approved, waiting in Approved' });
  await loadAll();
  const sent = [];
  for(const r of rows){
    bkStep(run, r, renderTeamQueue);
    const c = clients.find(x => x.id === r.c.id) || r.c;
    let ok = true;
    for(const a of r.approve){ if((await approveDraft(c.id, a, { quietToast: true, quietWriter: sending.has(r.key), noLoad: true })) === false){ ok = false; break; } }
    if(!ok){ run.st[r.key] = 'fail'; run.msg[r.key] = 'It wasn’t approved. Open it and try again.'; continue; }
    // a WhatsApp win goes back to whoever writes in the group, as Approve does for one (approveWin)
    if(r.via === 'wa' && r.x.d && r.x.d.author !== me){ const p = profileByName(r.x.d.author); if(p && typeof sendNotification === 'function') await sendNotification(p.id, 'win_approved', `${c.name}: your update is approved`, 'It’s yours to send: copy it from your Queue and paste it in the WhatsApp group.', 'teamqueue', c.id); }
    if(sending.has(r.key)){
      const res = await bkSendEmail(c, r.send);
      if(!res.ok){ run.st[r.key] = 'fail'; run.msg[r.key] = `Approved, but ${res.msg.charAt(0).toLowerCase() + res.msg.slice(1)}. Send it from Approved.`; continue; }
      sent.push(c);
    }
    run.st[r.key] = 'ok';
  }
  await bkTellSent(sent);
  rvRunDone(run, sent);
}
async function rvBulkSendNow(){
  if(!window._rvPick || window._rvRun || !canApproveUpdates()) return;
  let rows = rvPicked().filter(r => r.via === 'email' && r.send.length);
  if(!rows.length) return;
  const go = await bkSendAsk(rows); if(!go) return;
  rows = rows.filter(r => go.includes(r.key)); if(!rows.length) return;
  const run = bkRunStart('rv', rows, { act: 'send', doing: 'Sending…', progress: (i, n) => n === 1 ? 'Sending…' : `Sending ${i} of ${n}…`, okLine: r => `Sent to ${r.c.email}` });
  await loadAll();
  const sent = [];
  for(const r of rows){
    bkStep(run, r, renderTeamQueue);
    const c = clients.find(x => x.id === r.c.id) || r.c;
    const res = await bkSendEmail(c, r.send);
    run.st[r.key] = res.ok ? 'ok' : 'fail';
    if(res.ok) sent.push(c); else run.msg[r.key] = `${res.msg}. Open it and try again.`;
  }
  await bkTellSent(sent);
  rvRunDone(run, sent);
}
function rvRunDone(run, sent){
  const ok = run.rows.filter(r => run.st[r.key] === 'ok'), bad = run.rows.filter(r => run.st[r.key] === 'fail');
  rvRunEnd();
  renderAll();
  const what = run.act === 'approve' ? 'approved' : sent.length === ok.length ? 'sent' : 'done';
  if(!bad.length){
    const waN = ok.length - sent.length;
    const title = run.act === 'approve' ? (ok.length === 1 ? 'Approved' : `${ok.length} approved`) : sent.length && !waN ? (sent.length === 1 ? 'Sent' : `${sent.length} updates sent`) : sent.length ? `${sent.length} sent, ${waN} approved` : (ok.length === 1 ? 'Approved' : `${ok.length} approved`);
    const body = run.act === 'approve' ? (ok.length === 1 ? 'It waits in Approved until someone sends it.' : 'They wait in Approved until someone sends them.') : waN ? `${waN === 1 ? 'The WhatsApp win goes' : 'The WhatsApp wins go'} back to whoever writes in the group.` : `${sent.length === 1 ? 'It’s' : 'They’re'} on ${sent.length === 1 ? 'its' : 'their'} way.`;
    showToast('success', title, body);
  } else showToast(ok.length ? 'info' : 'error', ok.length ? `${ok.length} ${what}, ${bad.length} not` : 'Nothing went through', `${bkNames(bad)}: ${run.msg[bad[0].key]}`);
}
// Skip This Week for several: one sheet, the same choice and reason for all of them.
function rvBulkSkipSheet(){
  if(!window._rvPick || window._rvRun || !canApproveUpdates()) return;
  const rows = rvPicked().filter(r => r.skip); if(!rows.length) return;
  const n = rows.length;
  openAppModal(`<h3 class="skw-h">${n === 1 ? `Skip ${escapeHtml(rows[0].c.name)}’s update this week?` : `Skip ${n} updates this week?`}</h3>
<p class="skw-sub">Nothing goes to ${escapeHtml(bkNames(rows, 4))}. ${n === 1 ? 'The week counts' : 'Each week counts'} as skipped, not missed.</p>
<div class="skw-os" role="radiogroup" aria-label="The work in them">
<label class="skw-o"><input type="radio" name="skwKeep" value="1" checked><span class="skw-r" aria-hidden="true"></span><span class="tx"><b>Keep the work for next week’s update</b><span>It goes in the next draft, with whatever’s logged by then.</span></span></label>
<label class="skw-o"><input type="radio" name="skwKeep" value="0"><span class="skw-r" aria-hidden="true"></span><span class="tx"><b>Leave the work out for good</b><span>It stays logged, but never goes in an update.</span></span></label>
</div>
<label class="skw-why"><span>Tell whoever wrote them why <i>(optional)</i></span><textarea id="skwReason" class="tf" rows="2" maxlength="300" placeholder="It’s a holiday week, say"></textarea></label>
<div class="sheet-a"><button class="btn" onclick="closeAppModal()">Cancel</button><button class="btn btn-p" id="skwGo" onclick="rvBulkSkipGo()">${n === 1 ? 'Skip This Week' : `Skip ${n}`}</button></div>`, 520);
  setTimeout(() => document.querySelector('#appModalOverlay input[name="skwKeep"]')?.focus({ preventScroll: true }), 30);
}
async function rvBulkSkipGo(){
  const rows = rvPicked().filter(r => r.skip); if(!rows.length){ closeAppModal(); return; }
  const keep = (document.querySelector('#appModalOverlay input[name="skwKeep"]:checked') || {}).value !== '0';
  const reason = (document.getElementById('skwReason')?.value || '').trim();
  closeAppModal();
  const me = myName() || 'Someone';
  const run = bkRunStart('rv', rows, { act: 'skip', doing: 'Skipping…', progress: (i, n) => n === 1 ? 'Skipping…' : `Skipping ${i} of ${n}…`, okLine: () => keep ? 'Skipped: the work goes in next week’s' : 'Skipped: the work was left out' });
  const undos = [];
  for(const r of rows){
    bkStep(run, r, renderTeamQueue);
    const c = clients.find(x => x.id === r.c.id) || r.c;
    const res = await skipUpdateWeek(c, { keep, reason });
    if(res.error){ run.st[r.key] = 'fail'; run.msg[r.key] = res.error; continue; }
    run.st[r.key] = 'ok'; undos.push({ c, res });
    const names = joinNames(res.entry.authors.map(a => a === me ? 'your' : `${a}’s`));
    log.unshift({ t: nowTime(), tag: 'you', userId: currentUser?.id, text: `Skipped this week’s update for <b>${escapeHtml(c.name)}</b> — no email sent${keep ? '; the work goes in next week’s' : '; the work was left out'}.` });
    logClientActivity(c.id, 'draft_skipped', `${me} skipped this week’s update (${names} ${res.entry.authors.length === 1 ? 'part' : 'parts'})${reason ? `: “${reason}”` : ''}. ${keep ? 'The work goes in next week’s.' : 'The work was left out.'}`);
    const words = skipWeekWords(c, res);
    skipWeekPeople(c, res.parts, res.ids).forEach(p => sendNotification(p.id, 'draft_skipped', words.title, words.body, 'teamqueue', c.id));
  }
  persistLog();
  const bad = rows.filter(r => run.st[r.key] === 'fail');
  rvRunEnd(); window._reviewSel = null;
  renderQueue(); renderTeamQueue(); renderLog(); renderKpis(); if(typeof renderThisWeek === 'function') renderThisWeek();
  if(!undos.length){ showToast('error', 'Not skipped', `${bkNames(bad)}: ${run.msg[bad[0].key]}`); return; }
  const n = undos.length;
  showToast('info', n === 1 ? 'Skipped' : `${n} updates skipped`, `Nothing was sent. ${keep ? 'The work goes in next week’s updates.' : 'The work was left out.'}${bad.length ? ` ${bkNames(bad)} weren’t skipped.` : ''}`, { action: 'Undo', onAction: async () => {
    let failed = 0;
    for(const u of undos){
      if(!(await u.res.undo())){ failed++; continue; }
      logClientActivity(u.c.id, 'draft_skipped', `${me} took back skipping this week’s update.`);
      skipWeekPeople(u.c, u.res.parts, u.res.ids).forEach(p => sendNotification(p.id, 'draft_skipped', `${u.c.name}: the update wasn’t skipped after all`, `${me} undid skipping it. It’s back in Review.`, 'teamqueue', u.c.id));
    }
    renderQueue(); renderTeamQueue(); renderKpis(); if(typeof renderThisWeek === 'function') renderThisWeek();
    if(failed) showToast('error', 'Couldn’t undo all of them', `${failed} still skipped. Try again in a moment.`);
  } });
}

// Escape stops picking (Queue and Review), unless a sheet is open or something's running.
document.addEventListener('keydown', e => {
  if(e.key !== 'Escape' || document.querySelector('#appModalOverlay[style*="flex"], .modal-overlay, .cmdk-overlay[style*="block"]')) return;
  const v = typeof currentViewName !== 'undefined' ? currentViewName : '';
  if(v === 'queue' && window._quPick && !window._quRun){ e.preventDefault(); quPickEnd(); }
  else if(v === 'teamqueue' && window._rvPick && !window._rvRun){ e.preventDefault(); rvPickEnd(); }
});
