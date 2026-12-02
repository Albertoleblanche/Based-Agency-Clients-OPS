// Queue: your work for client emails, client by client, laid out like Review. The list is every
// client with work for its email since its last update (or whose draft of yours isn't sent yet);
// the right side is that work, where you switch each item between the email and internal, edit
// or delete it, log more, and write, edit or send the draft. Only work marked for the email goes
// in a draft, so Write Draft is there only once something is.

// The tab's icon: Lucide's inbox (the "inbox" name already draws Review's eye).
if(typeof ICON_PATHS !== 'undefined' && !ICON_PATHS.queue) ICON_PATHS.queue = '<path d="M22 12h-6l-2 3h-4l-2-3H2" /> <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />';

// For a member, Review only ever held their own drafts, so it lives here instead: the Queue gets
// a Sent tab, approved WhatsApp wins are copied and marked sent here, and anything that opened a
// draft in Review opens it in the Queue. Approvers (and anyone who sees everyone's drafts) keep both.
function queueHasReview(){ return typeof currentUser !== 'undefined' && !!currentUser && typeof hasPermission === 'function' && !hasPermission('view_team_queue'); }
function queueTabs(){ return queueHasReview() ? ['todo', 'review', 'sent'] : ['todo', 'review']; }

let queueTab = 'todo';
function setQueueTab(t){ if(t === queueTab || window._quRun) return; queueTab = t; window._queueSel = null; window._quPick = null; quResetEdits(); quSwap(renderMyQueue, { tab: true }); }
function quResetEdits(){ window._quEditImp = null; window._quDraftEdit = null; window._quKeep = null; window._quJustOut = new Set(); }

// One client in your queue: what you logged, what of it goes in the email, your part and its step.
// Each person writes their own part of a client's update from their own work (Nov 22); the parts go
// to the client as one email (update-parts.js). Once your part is sent for review (or approved) it's
// locked, in the In review tab with exactly the work it was written from; anything you log for the
// client after that is a second line, the Next update, in To do, where it can be edited and added to.
// It becomes the update after this one is sent (or joins this one again if it comes back to you).
// The Queue is for what goes in client emails (Nov 22): a client is here only when there's work of
// yours for the email (or a part, a review or a send). Internal-only work stays in the client's log.
function quEntriesBase(c, me){
  const w = clientWeek(c), d = getDraftFor(c, me);
  const all = w.logged.filter(i => i.author === me).sort((a, b) => new Date(b.date) - new Date(a.date));
  const emailOf = list => list.filter(i => i.includeInEmail !== false);
  const isLocked = x => !!x && !!x.draft && !x.draftSentAt && (x.draftStatus === 'approved' || (x.draftStatus === 'pending' && x.readyToNotify));
  const inDraft = x => { const ids = x.draftImprovementIds || [], since = x.draftPendingSince ? new Date(x.draftPendingSince) : null;
    return i => ids.length ? ids.includes(i.id) : !since || new Date(i.date) <= since; };
  // a part written only from work since deleted isn't shown: write a new one from what's logged now.
  // One whose work you switched to Internal stays, so you can switch it back or discard it (Nov 30).
  const open = !!d.draft && !d.draftSentAt && (d.draftStatus === 'pending' || d.draftStatus === 'approved');
  const outNow = open ? draftOutNow(c, d) : [];
  const live = open && (!draftHasNoWork(c, d) || outNow.length > 0);
  // An approver's own written draft waits in Review, where they approve it with everyone else's: it
  // isn't also on their To do asking to be sent for review (Dec 2). One that needs a rewrite stays here.
  const ownInReview = live && !queueHasReview() && typeof canApproveUpdates === 'function' && canApproveUpdates() && d.draftStatus === 'pending' && !outNow.length && !draftHasNoWork(c, d);
  if(live && (isLocked(d) || ownInReview)){
    // Work logged after it goes in the next update. Dec 2: it's listed with the update in review, not
    // as a second line for the client on To do (that line offered the same update again, A Plus Auto).
    const inIt = inDraft(d), sent = all.filter(inIt), after = all.filter(i => !inIt(i));
    return [{ c, w, d, mine: sent, email: emailOf(sent), next: after, st: d.draftStatus === 'approved' ? 'approved' : 'review', tab: 'review' }];
  }
  // the work your draft was written from is always listed, even work from before the last update
  // that drops out of the week once it's Internal, so it can be switched back (Nov 30)
  if(live) (c.improvements || []).forEach(i => { if(i.author === me && (d.draftImprovementIds || []).includes(i.id) && !all.includes(i)) all.push(i); });
  all.sort((a, b) => new Date(b.date) - new Date(a.date));
  const email = emailOf(all);
  if(!live && !email.length){
    // nothing for the email: internal work isn't sent, so the client isn't here. One you just switched
    // to internal stays while it's open (to switch it back), and goes when you move on.
    return window._quKeep === c.id && all.length ? [{ c, w, d: null, mine: all, email, st: 'internal', tab: 'todo' }] : [];
  }
  // Internal now: all of it with nothing else for the email (discard it, or switch it back), or some
  // of it (rewrite it without that first)
  const st = !live ? 'write' : draftHasNoWork(c, d) ? (outNow.length && !email.length ? 'allout' : 'empty') : outNow.length ? 'stale' : 'written';
  return [{ c, w, d: live ? d : null, mine: all, email, out: outNow, st, tab: 'todo' }];
}
// ...plus your work that never went out (w.missed, week-health.js): on your To do line for the
// client, or a line of its own, to add to the next update or leave out.
function quEntries(c, me){
  const out = quEntriesBase(c, me), w = out[0] ? out[0].w : clientWeek(c);
  const missed = (w.missed || []).filter(i => i.author === me).sort((a, b) => new Date(b.date) - new Date(a.date));
  if(!missed.length) return out;
  const todo = out.find(x => x.tab === 'todo');
  if(todo) todo.missed = missed;
  else out.push({ c, w, d: null, mine: [], team: [], email: [], missed, st: 'missed', tab: 'todo' });
  return out;
}
function quEntry(c, me){ return quEntries(c, me)[0] || null; }
function queueItems(){
  const me = myName(), out = { todo: [], review: [], sent: [] };
  if(typeof clients === 'undefined' || !me) return out;
  attentionEligibleClients().forEach(c => quEntries(c, me).forEach(x => out[x.tab].push(x)));
  // Sent this week (members, where Review's Sent tab used to be): newest first
  if(queueHasReview()){
    const from = updateCycle().weekStart;
    attentionEligibleClients().forEach(c => { const d = getDraftFor(c, me);
      if(d.draftSentAt && new Date(d.draftSentAt) >= from) out.sent.push({ c, w: clientWeek(c), d, mine: [], email: [], st: 'sent', tab: 'sent' }); });
    out.sent.sort((a, b) => new Date(b.d.draftSentAt) - new Date(a.d.draftSentAt));
  }
  // Next updates wait behind everything you can act on now
  const rank = { empty: 0, stale: 0, allout: 0, written: 1, write: 2, missed: 3, internal: 4, next: 5, review: 6, approved: 7 };
  const order = (a, b) => quLater(a) - quLater(b) || focusFirst(a.c, b.c) || a.w.daysLeft - b.w.daysLeft || rank[a.st] - rank[b.st] || (b.c.importance || 0) - (a.c.importance || 0) || a.c.name.localeCompare(b.c.name);
  out.todo.sort(order); out.review.sort(order);
  return out;
}
// What's on you: a draft to write, send or rewrite, and an approved WhatsApp win of yours to send.
function quWaToSend(x){
  if(x.st !== 'approved' || typeof winViaWhatsapp !== 'function' || !winViaWhatsapp(x.c)) return false;
  const st = winSendState(x.d); return st.k !== 'copied' || st.by === myName();
}
function quLater(x){ return x.st === 'next'; }
function queueBadgeCount(items){ items = items || queueItems(); return items.todo.filter(x => !['internal', 'next'].includes(x.st)).length + items.review.filter(quWaToSend).length; }
// Each step: its words in the rail, and the short tag on its row in the list.
const QU_STATE = {
  write: ['Ready to write', 'is-go', 'Write'], written: ['Draft written', '', 'Draft'], empty: ['Work deleted', 'is-red', 'Rewrite'],
  stale: ['Needs a rewrite', 'is-red', 'Rewrite'], allout: ['Everything Internal now', 'is-out', 'Internal'],
  internal: ['Only internal', 'is-out', 'Internal'], review: ['In review', '', 'In review'], approved: ['Approved', '', 'Approved'],
  next: ['Next update', 'is-out', 'Next'], missed: ['Never went out', 'is-red', 'Old work'],   // old work, not the update: "Missed" read as if the update was
  send: ['Approved, yours to send', 'is-go', 'Send'], sent: ['Sent', 'is-out', 'Sent'],
  auto: ['Auto-sends', 'is-go', 'Auto'],   // a win a rule sends (auto-wins.js)
};
// An approved WhatsApp win you still have to send reads as Send.
function quStateOf(x){ return quWaToSend(x) ? 'send' : x.st !== 'sent' && typeof autoWinOf === 'function' && autoWinOf(x.d) ? 'auto' : x.st; }
// "4d overdue", "Due today", "Sent · next Fri": short enough for a row.
function quDueShort(w){
  if(w.sent) return `${w.skipped ? 'Skipped' : 'Sent'} · next ${w.due ? DAY_NAMES[w.due.getDay()].slice(0, 3) : 'week'}`;
  return w.late ? overdueShort(w) : w.dueText;
}

function renderMyQueue(){
  const items = queueItems();
  const badge = document.getElementById('navQueueBadge');
  if(badge){ const n = queueBadgeCount(items); badge.textContent = n; badge.style.display = n ? '' : 'none'; }
  const root = document.getElementById('queueRoot');
  if(!root) return;
  const tabsOn = queueTabs();
  if(!tabsOn.includes(queueTab)) queueTab = 'todo';
  let list = items[queueTab];
  const want = window._queueSel;
  let sel = list.find(x => x.c.id === want);
  if(!sel && want && !window._quPick){ const other = tabsOn.find(t => t !== queueTab && items[t].some(x => x.c.id === want)); if(other){ queueTab = other; list = items[other]; sel = list.find(x => x.c.id === want); } }
  sel = sel || list[0] || null;
  if(!sel) quResetEdits();
  else if(window._queueSel !== sel.c.id){ quResetEdits(); window._queueSel = sel.c.id; }
  // picking several at once (bulk-updates.js): the rows tick, the reading side lists the picks
  const pk = typeof quPickPrune === 'function' && quPickPrune(list);
  const TAB_WORDS = { todo: 'To do', review: 'In review', sent: 'Sent' };
  const tabs = tabsOn.map(k => [k, TAB_WORDS[k]]).map(([k, t]) =>
    `<button class="${queueTab === k ? 'on' : ''}" role="tab" aria-selected="${queueTab === k}" onclick="setQueueTab('${k}')">${t} <span class="c">${k === 'todo' ? items.todo.filter(x => !quLater(x)).length : items[k].length}</span></button>`).join('');
  // Next updates and work in someone else's update wait under "Later", out of the To do count
  const firstLater = queueTab === 'todo' ? list.findIndex(quLater) : -1;
  const rows = list.map((x, ix) => {
    const on = x === sel, [, cls, word0] = QU_STATE[quStateOf(x)];
    const word = word0;
    const sentAt = x.st === 'sent' ? new Date(x.d.draftSentAt) : null;
    const aw = !sentAt && typeof autoWinOf === 'function' ? autoWinOf(x.d) : null;
    const due = sentAt ? `Sent ${relDayLower(sentAt)}` : aw ? `Auto-sends at ${aw.at ? autoWinAtWords(aw.at) : 'its time'}` : x.st === 'missed' ? `${todayPlural(x.missed.length, 'item')} never went out` : x.st === 'next' ? 'After the one in review' : quDueShort(x.w);
    const kind = sentAt || x.w.sent || x.st === 'next' ? '' : x.w.late ? 'is-late' : x.w.daysLeft === 0 ? 'is-soon' : '';
    const k = x.mine.length;
    const nx = (x.next || []).filter(i => i.includeInEmail !== false).length;
    const n = sentAt ? fmtTime(sentAt) : x.st === 'missed' ? 'nothing new' : x.st === 'next' ? `${x.email.length} for next` : nx ? `${nx} for next` : k ? todayPlural(k, 'logged', 'logged') : 'Draft only';   // (in review with newer work: what waits for the next one)
    const html = `${ix === firstLater && ix > 0 ? '<p class="rvn-sort qu-sgh">Later</p>' : ''}<a class="rvn-r qu-r${on ? ' is-sel' : ''}" href="#queue" onclick="selectQueueClient('${x.c.id}');return false;"${on ? ' aria-current="true"' : ''}>
<div class="tx"><b>${escapeHtml(x.c.name)}${focusMark(x.c)}</b><span class="s"><span class="rvn-due ${kind}">${escapeHtml(due)}</span> · ${n}</span></div>
<div class="rvn-rr"><span class="qu-tag ${cls}">${word}</span></div></a>`;
    return pk ? bkPickRow(html, window._quPick.has(x.c.id), !quBulkOf(x), `quPickToggle(${jsArg(x.c.id)})`) : html;
  }).join('') || `<div class="rvn-empty"><b>${{ todo: 'Nothing to do', review: 'Nothing in review', sent: 'Nothing sent this week' }[queueTab]}</b>${{ todo: 'Clients show up here once you log work for their email.', review: 'Drafts you send for review wait here until they go out.', sent: 'Your updates show here once they’re sent.' }[queueTab]}</div>`;
  // No Worth logging for list under To do (removed Nov 30, from your review). The first suggestion
  // (logSuggestions in week-health.js) still leads an empty Queue: Log for <client>.
  window._quSugg = queueTab === 'todo' && typeof logSuggestions === 'function' ? logSuggestions(1) : [];
  const lateN = list.filter(x => x.w.late).length, toSend = list.filter(quWaToSend).length;
  const sortNote = firstLater === 0 ? 'Later: in another update' : queueTab === 'todo' ? `Due first${lateN ? ` · ${lateN} late` : ''}` : queueTab === 'sent' ? 'Sent this week · newest first'
    : toSend ? `${toSend} yours to send on WhatsApp` : 'Waiting on an approver';
  const scroller = () => root.querySelector('.qu-col') || root.querySelector('.rvn-mail');
  const prevScroll = scroller()?.scrollTop || 0, prevKey = root.dataset.sel || '', prevStep = root.dataset.step || '';
  const oldRows = root.querySelector('.rvn-rows'), oldSel = oldRows && oldRows.querySelector('.rvn-r.is-sel');
  const was = { tab: root.dataset.tab || '', id: prevKey, top: oldSel ? oldSel.offsetTop : null, h: oldSel ? oldSel.offsetHeight : 0, scroll: oldRows ? oldRows.scrollTop : 0 };
  const keep = quKeepComposer(root);
  const uw = typeof uiStyleOn === 'function' && uiStyleOn(), parts = sel && !pk ? queueReadHtml(sel, list, uw) : null;
  const read = pk ? `<section class="rvn-read rvn-bk" aria-label="Selected clients">${quBulkPane(list)}</section>` : uw && parts ? `${parts.work ? `<div class="qu-col"><section class="rvn-read qu-dcard" aria-label="Your draft">${parts.main}</section><section class="qu-workc" aria-label="Your work">${parts.work}</section></div>` : `<section class="rvn-read" aria-label="Selected client">${parts.main}</section>`}<section class="rvn-railc">${parts.rail}</section>`
    : `<section class="rvn-read" aria-label="Selected client">${sel ? parts : `<div class="rvn-none">${queueEmptyHtml(items)}</div>`}</section>`;
  root.innerHTML = `<div class="rvn qu${pk ? ' is-picking' : ''}">
<section class="rvn-list" aria-label="Your clients">
<div class="rvn-lh"><div class="seg" role="tablist" aria-label="Queue">${tabs}</div></div>
${pk ? bkHeadHtml(window._quPick.size, list.filter(quBulkOf).length, 'qu') : typeof bkSortHtml === 'function' ? bkSortHtml(sortNote, quPickCan(list), 'qu') : `<p class="rvn-sort">${sortNote}</p>`}
<div class="rvn-rows">${rows}</div>
${pk ? '<p class="rvn-keys"><span><kbd>esc</kbd> stop selecting</span></p>' : list.length > 1 ? '<p class="rvn-keys"><span><kbd>J</kbd><kbd>K</kbd> next and previous</span></p>' : ''}
</section>
${read}
</div>`;
  root.dataset.sel = sel && !pk ? sel.c.id : '';
  root.dataset.step = sel && !pk ? quStateOf(sel) : '';
  // the list stays where you had it scrolled (it used to jump to the top on every click)
  const newRows = root.querySelector('.rvn-rows'); if(newRows && was.tab === queueTab) newRows.scrollTop = was.scroll;
  root.dataset.tab = queueTab;
  quSelMark(root, was);
  quClampMark(root);
  if(sel && prevKey === sel.c.id){ const m = scroller(); if(m) m.scrollTop = prevScroll;
    // the same client, a new step (a switch flipped, say): the button and the draft cross-fade (Nov 30)
    if(prevStep && prevStep !== root.dataset.step) root.querySelectorAll('.rvn-ft, .qu-draft, .qu-dn').forEach(el => el.classList.add('is-swap')); }
  quRestoreComposer(root, keep);
  if(currentViewName === 'queue'){
    const todo = items.todo.filter(x => !quLater(x)).length, rev = items.review.length;   // next updates and work in someone else's aren't to do yet
    setToolbar(null, todo || rev ? [todo ? `${todo} to do` : '', rev ? `${rev} in review` : ''].filter(Boolean).join(' · ') : 'Work for client emails, client by client');
  }
}
// What you were typing in Log More (and where the cursor was) survives a redraw.
function quKeepComposer(root){
  const ta = root.querySelector('#quNew');
  if(!ta) return null;
  window._quForm = { id: root.dataset.sel, date: root.querySelector('#quDate')?.value || '', time: root.querySelector('#quTime')?.value || '' };
  return { id: root.dataset.sel, v: ta.value, focus: document.activeElement === ta, s: ta.selectionStart };
}
function quRestoreComposer(root, k){
  if(root.querySelector('#quTime')?.value) quTimeChanged(root.dataset.sel);
  const ta = root.querySelector('#quNew');
  if(!ta || !k || k.id !== root.dataset.sel || !k.v) return;
  ta.value = k.v; quGrow(ta);
  if(k.focus){ ta.focus(); try{ ta.setSelectionRange(k.s, k.s); }catch(e){} }
}
function quGrow(ta){ ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'; }
// Several lines (Nov 25): each its own improvement, with one time for all of them (data.js, workSplitItems)
function quItems(){ const t = document.getElementById('quNew')?.value || ''; const items = workSplitItems(t); return window._quAsOne || items.length < 2 ? null : items; }
function quNewSync(){
  const el = document.getElementById('quMany'), btn = document.querySelector('#quLogBtn span'), items = quItems(), all = workSplitItems(document.getElementById('quNew')?.value || '');
  if(!all.length || all.length < 2) window._quAsOne = false;
  if(btn) btn.textContent = items ? `Log ${items.length}` : 'Log';
  if(!el) return;
  el.hidden = all.length < 2;
  el.innerHTML = items ? `<b>${items.length} improvements</b>, one per line. Time spent is for all of them, as one entry. <button class="lnk-b" onclick="window._quAsOne=true;quNewSync()">Log as One</button>`
    : all.length > 1 ? `Logged as one improvement. <button class="lnk-b" onclick="window._quAsOne=false;quNewSync()">Split Into ${all.length}</button>` : '';
}

function queueEmptyHtml(items){
  if(!activeClients().length) return emptyNoClients('Work you log for clients collects here, client by client, until it goes out in an update.');
  if(queueTab === 'sent') return emptyState({ icon: 'queue', tone: 'ok', title: 'Nothing sent this week',
    text: 'Your updates show here once they’re sent, with the letter as the client got it.',
    link: items.review.length ? `${items.review.length} in review` : '', onLink: "setQueueTab('review')" });
  if(queueTab === 'review') return emptyState({ icon: 'queue', tone: 'ok', title: 'Nothing in review',
    text: 'When you send a draft for review it waits here until an approver sends it.',
    link: items.todo.length ? `${items.todo.length} to do` : '', onLink: "setQueueTab('todo')" });
  const top = (window._quSugg || [])[0];
  return emptyState({ icon: 'queue', tone: 'ok', title: 'Nothing for client emails yet',
    text: top ? `Log what you did for a client, with Email on, and it shows up here. ${top.c.name} is first: ${top.why.toLowerCase()}.` : 'Log what you did for a client, with Email on, and it shows up here, ready to become its next update. Internal work stays in the client’s log.',
    action: top ? `Log for ${shortClientName(top.c.name)}` : 'Log Improvement', onAction: top ? `openQueueLogImprovementModal('${top.c.id}')` : 'openQueueLogImprovementModal()',
    link: items.review.length ? `${items.review.length} in review` : '', onLink: "setQueueTab('review')" });
}

function queueReadHtml(x, list, split){
  const c = x.c, w = x.w, d = x.d, me = myName(), A = `'${c.id}',${jsArg(me)}`, i = list.indexOf(x);
  const h = clientHealth(c), editingDraft = d && window._quDraftEdit === c.id;
  // Sent for review (or approved): it's out of your hands, so nothing here changes it any more, the
  // draft or the work in it, and Log More is gone. An approver can still edit it in Review.
  const locked = x.st === 'review' || x.st === 'approved';
  const rework = d && !locked ? canReworkDraft(c, d) : false;
  const retouch = rework && x.st !== 'allout';   // nothing to write it from: Edit and Rewrite step aside
  const dl = d ? draftDelta(c, d) : null, inDraft = new Set(dl ? dl.inc.map(it => it.id) : []);
  // Top: move through the list; the draft's Edit and Rewrite while you can still change it.
  const nav = `<div class="rvn-nav"><button class="ib" aria-label="Previous client" title="Previous (K)" onclick="queueStep(-1)"${i <= 0 ? ' disabled' : ''}>${icon('chevron-up')}</button><button class="ib" aria-label="Next client" title="Next (J)" onclick="queueStep(1)"${i >= list.length - 1 ? ' disabled' : ''}>${icon('chevron-down')}</button><span>${i + 1} of ${list.length}</span></div>`;
  const top = editingDraft
    ? `${nav}<span class="rvn-editing">${icon('pencil-simple')}Editing your draft</span><span class="rvn-sp"></span><button class="btn" onclick="quCancelDraftEdit()">Cancel</button><button class="btn btn-p" onclick="quSaveDraftEdit('${c.id}')">Save Changes</button>`
    : `${nav}<span class="rvn-sp"></span>${d && retouch ? `<button class="btn rvn-q" onclick="quStartDraftEdit('${c.id}')">${icon('pencil-simple')}Edit</button><button class="btn rvn-q" onclick="generateDraft(${A})">${icon('sparkle')}Rewrite</button>` : ''}<button class="btn rvn-q" onclick="openClientDetail('${c.id}')">${icon('external-link')}Open Client</button>`;
  // The client, and where its update stands.
  const sentAt = x.st === 'sent' ? new Date(d.draftSentAt) : null;
  const auw = !sentAt && typeof autoWinOf === 'function' ? autoWinOf(d) : null;
  const due = sentAt ? `Sent ${relDayLower(sentAt)} at ${fmtTime(sentAt)}` : auw ? `Auto-sends ${autoWinWhen(auw)}` : x.st === 'next' ? `Next update · after the one ${x.held && x.held.draftStatus === 'approved' ? 'approved' : 'in review'} is sent`
    : w.sent ? `${w.skipped ? `This week’s update skipped ${relDayLower(w.last)}` : `Last update sent ${relDayLower(w.last)}`} · next ${w.dueText.replace(/^Due /, 'due ')}` : w.dueText;
  const head = `<div class="rvn-hd"><div class="tx"><b>${escapeHtml(c.name)}${focusMark(c)}</b><span class="s"><span class="${!sentAt && !w.sent && w.late && x.st !== 'next' ? 't-red' : ''}">${escapeHtml(due)}</span></span><span class="s">${escapeHtml([c.service, w.owner ? (w.owner === me ? 'Yours' : 'Owner ' + firstName(w.owner)) : ''].filter(Boolean).join(' · '))}</span></div></div>`;
  // Your work: each item with its email switch, Edit and Delete. No Log More box (Nov 30): Log
  // Improvement at the top starts on this client.
  const myEmail = x.mine.filter(i => i.includeInEmail !== false).length, out = x.mine.length - myEmail;
  // The next update (Nov 30): when your update went for review, to tell what's new since.
  // when your update went for review (review_sent_at, addendum-review-sent.sql; before that, when it was written)
  const held = x.st === 'next' ? x.held || null : null, heldAt = held && (held.reviewSentAt || held.draftPendingSince) ? new Date(held.reviewSentAt || held.draftPendingSince) : null;
  // an update in review with work logged after it (Dec 2): that work is listed under it, as the next update
  const nextOf = !held && locked && (x.next || []).length ? x.next : [], nAt = nextOf.length && (d.reviewSentAt || d.draftPendingSince) ? new Date(d.reviewSentAt || d.draftPendingSince) : null;
  const quIsNew = it => { const at = heldAt || nAt; return !!(at && it.createdAt && new Date(it.createdAt) > at); };
  const meta = (it, free) => {
    const bits = [fmtShortDate(new Date(it.date))], mins = typeof workMinutes === 'function' ? workMinutes([it.id]) : 0;
    // logged on another day than the one it's dated: say when, so "Nov 27" logged today isn't read as old (Nov 30)
    const made = it.createdAt ? new Date(it.createdAt) : null;
    if(made && toDateStr(made) !== toDateStr(new Date(it.date))) bits.push(`logged ${relDayLower(made)}${daysBetween(made, rNow()) <= 0 ? ' at ' + fmtTime(made) : ''}`);
    if(mins) bits.push(hmm(mins));   // the time logged with it (deleting the work deletes that too)
    if(locked && !free) bits.push(inDraft.has(it.id) ? 'In this update' : it.includeInEmail === false ? 'Internal' : 'Next update');
    else if(it.includeInEmail === false) bits.push(!free && (x.out || []).includes(it) ? 'Internal · still in your draft' : 'Internal');
    else if((held || free) && !quIsNew(it)) bits.push('Left out of your update');
    else if(free){}   // in the next update's list (Dec 2): logged after the update, New says so
    else if(d && !d.draftSentAt) bits.push(inDraft.has(it.id) ? (dl.edited.includes(it) ? 'Edited since your draft' : 'In your draft') : 'Not in your draft yet');
    if(it.source && it.source !== 'manual') bits.push({ note: 'From a note', time: 'From your timesheet', whatsapp: 'From WhatsApp' }[it.source] || '');
    return bits.filter(Boolean).join(' · ');
  };
  const itemRow = (it, free) => {
    const on = it.includeInEmail !== false, I = `'${c.id}','${it.id}'`;
    // A calmer row (Nov 30): the words, then one quiet line (Show more at its end), and one Actions button
    // (⋯), always there; its menu holds the Email switch, Edit and Delete.
    // A row switched off but still in the list says Internal on its line.
    if(locked && !free) return `<div class="qu-i is-lock${quFullOpen(it.id) ? ' is-full' : ''}" data-id="${it.id}"><div class="qu-t"><span class="qu-tx">${escapeHtml(it.text)}</span><span class="qu-m"><span>${escapeHtml(meta(it))}</span><button class="qu-more" onclick="quMore(this)">${quFullOpen(it.id) ? 'Show less' : 'Show more'}</button></span></div></div>`;
    if(window._quEditImp === it.id) return `<div class="qu-i is-edit"><textarea spellcheck="true" class="qu-edt" id="quEdit" aria-label="Edit what you did" onkeydown="quEditKey(event,${I})">${escapeHtml(it.text)}</textarea><div class="qu-ea"><button class="btn" onclick="quCancelEdit()">Cancel</button><button class="btn btn-p" onclick="quSaveEdit(${I})">Save</button></div></div>`;
    return `<div class="qu-i${on ? '' : ' is-out'}${quFullOpen(it.id) ? ' is-full' : ''}" data-id="${it.id}"><div class="qu-t"><span class="qu-tx">${escapeHtml(it.text)}</span><span class="qu-m">${(held || free) && on && quIsNew(it) ? '<span class="qu-newt">New</span>' : ''}${on ? '' : '<span class="qu-outt">Internal</span>'}<span>${escapeHtml(meta(it, free))}</span><button class="qu-more" onclick="quMore(this)">${quFullOpen(it.id) ? 'Show less' : 'Show more'}</button></span></div>
<div class="qu-acts"><button class="ib act qu-act" title="Actions" aria-label="Actions: ${escapeHtml(it.text.slice(0, 60))}" aria-haspopup="menu" aria-expanded="false" onclick="quActions(event,${I})">${icon('dots-three', { weight: 'bold' })}</button></div></div>`;
  };
  // Internal work folds away (Nov 30): the list is the work for the email. What you just switched off
  // stays where it is until you move on, work still in your draft stays (it needs seeing to), and a
  // client with only Internal work shows it, to switch something back on.
  const keepIn = new Set([...(x.out || []).map(i => i.id), ...(window._quJustOut || [])]);
  const isIn = i => i.includeInEmail !== false || keepIn.has(i.id);
  const splitWork = list => { const on = list.filter(isIn), off = list.filter(i => !isIn(i)); return on.length ? [on, off] : [list, []]; };
  const [nextOn, nextOff] = held ? splitWork(x.mine) : [[], []];
  if(held) nextOn.sort((a, b) => quIsNew(b) - quIsNew(a) || new Date(b.date) - new Date(a.date));
  const [workOn, workOff] = held || locked ? [x.mine, []] : splitWork(x.mine);
  const intOpen = !!(window._quIntOpen && window._quIntOpen.has(c.id));
  const intFold = (list, row) => list.length ? `<div class="qu-fold${intOpen ? ' is-open' : ''}"><button class="qu-fh" aria-expanded="${intOpen}" onclick="quIntToggle('${c.id}', this)"><b>Internal</b>${icon('chevron-down')}<span class="qu-shs">not in any email</span></button><div class="qu-fb"><div>${list.map(row || (it => itemRow(it))).join('')}</div></div></div>` : '';
  const nextWork = !held ? '' : `<section class="qu-sec qu-mine" aria-label="Next update"><div class="qu-sh"><b>Next update</b><span class="qu-info" tabindex="0" role="button" aria-label="About the next update">${icon('info')}<span class="qu-pop" role="tooltip">Not in your update that’s ${held && held.draftStatus === 'approved' ? 'approved' : 'in review'}. It goes in the next one, which you can write once that one’s sent. <a class="fix-lnk" href="#" onclick="openQueueClient('${c.id}','review');return false;">See that update</a></span></span><span class="c is-next">${nextOn.length}</span></div>
${nextOn.map(it => itemRow(it)).join('') || '<p class="qu-none">Nothing for the email yet.</p>'}
${intFold(nextOff)}</section>`;
  const [laterOn, laterOff] = nextOf.length ? splitWork(nextOf) : [[], []];
  if(nextOf.length) laterOn.sort((a, b) => quIsNew(b) - quIsNew(a) || new Date(b.date) - new Date(a.date));
  const freeRow = it => itemRow(it, true);
  const laterWork = !nextOf.length ? '' : `<section class="qu-sec qu-mine" aria-label="Next update"><div class="qu-sh"><b>Next update</b><span class="qu-info" tabindex="0" role="button" aria-label="About the next update">${icon('info')}<span class="qu-pop" role="tooltip">Logged after this update was written, so it isn’t in it. It goes in the next one, which you can write once this one’s sent.</span></span><span class="c is-next">${laterOn.length}</span></div>
${laterOn.map(freeRow).join('') || '<p class="qu-none">Nothing for the email yet.</p>'}
${intFold(laterOff, freeRow)}</section>`;
  const work = held ? nextWork : `<section class="qu-sec qu-mine" aria-label="Your work"><div class="qu-sh"><b>Your work</b>${locked && x.mine.length ? `<span class="qu-shs">${myEmail} for the email${out ? ` · ${out} internal` : ''}</span>` : ''}<span class="c">${workOn.length}</span></div>
${workOn.map(it => itemRow(it)).join('') || `<p class="qu-none">${nextOf.length ? 'None of your work since the last update is in this one.' : 'Nothing of yours logged since the last update.'}</p>`}
${intFold(workOff)}
${locked ? (auw ? `<p class="qu-lockn">${icon('lock')}<span>Radar wrote this update from the work above. Hold it to change it. Work you log for ${escapeHtml(shortClientName(c.name))} from here on goes in the next one.</span></p>` : quLockedNote(c, x.st)) : ''}</section>
${(x.missed || []).length ? `<section class="qu-sec qu-missed" aria-label="Never went out"><div class="qu-sh"><b>Never went out</b><span class="qu-shs">logged for the email, never sent</span><span class="c">${x.missed.length}</span></div>
<p class="qu-nextn">Logged more than two weeks before ${escapeHtml(shortClientName(c.name))}’s last update and never in one. Add it to the next update, or leave it out.</p>
${x.missed.map(it => `<div class="qu-i"><div class="qu-t"><span class="qu-tx">${escapeHtml(it.text)}</span><span class="qu-m">${escapeHtml(fmtShortDate(new Date(it.date)))}</span></div><button class="btn sm" onclick="quCarry('${c.id}','${it.id}')">Add to Next Update</button><button class="btn sm" onclick="quLeaveOut('${c.id}','${it.id}')">Leave Out</button></div>`).join('')}${x.missed.length > 1 ? `<div class="qu-alla"><button class="btn sm" onclick="quLeaveAllOut('${c.id}')">Leave All ${x.missed.length} Out</button></div>` : ''}</section>` : ''}` + laterWork;
  // Your draft, once there is one: as the client will read it.
  let draft = '';
  if(d){
    const stWords = { written: typeof autoWinDraftOnly === 'function' && autoWinDraftOnly(d) ? 'Written by Radar, not sent for review yet' : 'Written, not sent for review yet', stale: 'Needs a rewrite', allout: 'Not going out', empty: 'Nothing left in it', review: typeof autoWinDraftOnly === 'function' && autoWinDraftOnly(d) && !d.readyToNotify ? 'Written by Radar, waiting in Review' : `In review since ${whenShort(d.draftPendingSince || rNow())}`, approved: typeof autoWinOf === 'function' && autoWinOf(d) ? `Written by Radar ${whenShort(d.draftPendingSince || rNow())} · auto-sends at ${autoWinAtWords(autoWinOf(d).at || rNow())}` : 'Approved', sent: `Sent ${relDayLower(sentAt || rNow())}` }[x.st] || '';
    const out = x.out || [], allOut = out.length > 0 && dl.inc.every(i => out.includes(i)), cName = escapeHtml(shortClientName(c.name));
    const cut = t => escapeHtml(t.length > 64 ? t.slice(0, 64).replace(/\s+\S*$/, '') + '…' : t);
    const backLnk = `<a class="fix-lnk" href="#" onclick="quBackOn('${c.id}');return false;">Put ${out.length === 1 ? 'it' : 'them'} back in the email</a>`;
    const note = sentAt ? '' : out.length ? `<p class="qu-dn is-red">${allOut
        ? `Everything this draft talks about is Internal now, so it can’t go to ${cName}. ${backLnk}${x.email.length ? `, or <a class="fix-lnk" href="#" onclick="generateDraft(${A});return false;">rewrite it from what’s for the email now</a>` : ', or discard the draft'}.`
        : `${out.length === 1 ? `“${cut(out[0].text)}” is` : `${out.length} things in it are`} Internal now, and your draft still talks about ${out.length === 1 ? 'it' : 'them'}. <a class="fix-lnk" href="#" onclick="generateDraft(${A});return false;">Rewrite without ${out.length === 1 ? 'it' : 'them'}</a>, or ${backLnk.replace('>Put', '>put')}.`}</p>`
      : dl.gone ? `<p class="qu-dn is-red">${dl.allGone ? 'Everything this draft was written from was deleted.' : `${todayPlural(dl.gone, 'item')} in it ${dl.gone === 1 ? 'was' : 'were'} deleted.`}${rework ? ` <a class="fix-lnk" href="#" onclick="generateDraft(${A});return false;">Rewrite it from what’s logged now</a>` : ''}</p>`
      : dl.edited.length ? `<p class="qu-dn">${dl.edited.length === 1 ? '1 item in it was' : `${dl.edited.length} items in it were`} edited after it was written.${rework ? ` <a class="fix-lnk" href="#" onclick="generateDraft(${A});return false;">Rewrite it to match</a>` : ''}</p>`
      : dl.added.length ? `<p class="qu-dn">${dl.added.length === 1 ? '1 item was' : `${dl.added.length} items were`} logged after it.${rework ? ` <a class="fix-lnk" href="#" onclick="generateDraft(${A});return false;">Rewrite to include ${dl.added.length === 1 ? 'it' : 'them'}</a>` : ' They go in the next update.'}</p>` : '';
    const body = editingDraft ? `<textarea spellcheck="true" class="rvn-edit" id="qu-draft-${c.id}" aria-label="Draft">${escapeHtml(d.draft || '')}</textarea>` : `<div class="rvn-body">${draftBodyHtml(d.draft)}</div>`;
    draft = `<section class="qu-sec qu-draft${x.st === 'allout' ? ' is-out' : ''}" aria-label="Your draft"><div class="qu-sh"><b>${sentAt ? 'Your update' : 'Your draft'}</b>${auw ? autoWinBandHtml(auw, d) : `<span class="qu-shs">${escapeHtml(stWords)}</span>`}</div>${note}
${typeof winViaWhatsapp === 'function' && winViaWhatsapp(c) ? `<h3 class="qu-subj">Your weekly update${sentAt ? '' : ' — ' + escapeHtml(updateRangeLabel(c))}</h3>` /* a WhatsApp message has no subject: the week, as before Dec 1 */ : editingDraft ? `<h3 class="qu-subj"><input class="rvn-subj-in" id="qu-subj-${c.id}" maxlength="120" aria-label="Subject" placeholder="${escapeHtml(winFallbackSubject(c.name))}" value="${escapeHtml(d.draftSubject || '')}"></h3>`
  : `<h3 class="qu-subj">${escapeHtml(updateSubjectShown(c, [d], !!sentAt))}</h3>`}${sentAt && !d.draft ? '<p class="qu-none">The letter isn’t kept once it’s archived.</p>' : body}</section>`;
  }
  // The rail: where this update stands, and the other parts of it (Nov 22): who else is writing one,
  // and where theirs stands. By email they all go to the client together, as one email.
  const others = w.logged.filter(it => it.author !== me && it.includeInEmail !== false);
  const byOther = {}; others.forEach(it => { byOther[it.author] = (byOther[it.author] || 0) + 1; });
  const oParts = typeof clientParts === 'function' ? clientParts(c).filter(p => p.author !== me) : [];
  const oNames = [...new Set([...oParts.map(p => p.author), ...Object.keys(byOther)])];
  const PART_WORDS = { writing: 'Writing their part', review: 'In review', approved: 'Approved' };
  const oWords = n => { const p = oParts.find(x => x.author === n); return p ? PART_WORDS[p.state] : `${todayPlural(byOther[n], 'item')}, no part yet`; };
  const ch = typeof winChannel === 'function' ? winChannel(c) : 'email';
  const rail = `<aside class="rvn-rail" aria-label="This update">
${!sentAt && ['write', 'written', 'stale', 'review', 'approved', 'send', 'auto'].includes(x.st) && typeof weekSendWarnHtml === 'function' ? weekSendWarnHtml(c) : ''}<div class="rvn-rs"><b>This update</b></div>
${x.st === 'next' ? `<div class="rvn-kv"><span>Due</span><span>A week after the one in review is sent</span></div>`
  : `<div class="rvn-kv"><span>${w.sent ? 'Next due' : 'Due'}</span><span${!w.sent && w.late ? ' class="t-red"' : ''}>${escapeHtml(w.late && !w.sent ? w.dueText : w.due ? w.due.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }) : '—')}</span></div>`}
<div class="rvn-kv"><span>Your step</span><span>${escapeHtml(QU_STATE[quStateOf(x)][0])}</span></div>
<div class="rvn-kv"><span>Last update</span><span>${w.last ? escapeHtml(fmtShortDate(w.last)) : 'None yet'}</span></div>
${sentAt ? '' : (n => `<div class="rvn-kv"><span>Your time</span><span>${n ? escapeHtml(hmLong(n)) : 'None'} since ${escapeHtml(fmtShortDate(w.since))}</span></div>`)(quMyMinutes(c, w))}
<div class="rvn-kv"><span>Sends by</span><span>${{ whatsapp: 'WhatsApp', both: 'Email and WhatsApp' }[ch] || 'Email'}</span></div>
<div class="rvn-kv"><span>Health</span><span><span class="rvn-hl ${h.level}"><i></i>${escapeHtml(healthWord(h.level))}</span></span></div>
${oNames.length ? `<div class="rvn-rs rvn-s2"><b>Other parts</b><span>${oNames.length}</span></div>${oNames.map(n => `<div class="rvn-kv"><span>${escapeHtml(n)}</span><span>${escapeHtml(oWords(n))}</span></div>`).join('')}<p class="rvn-rnote">${ch === 'whatsapp' ? 'Each person writes their own part and sends it in the group.' : 'Each person writes their own part. The parts go to the client together, as one email.'}</p>` : ''}
</aside>`;
  // The main step, under it all.
  const env = icon('envelope-simple');
  let foot;
  if(editingDraft) foot = `<span class="rvn-ft-note">Save first, then send</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" disabled>${icon('paper-plane-tilt')}Send for Review</button>`;
  else if(x.st === 'write') foot = `<span class="rvn-ft-note">${icon('sparkle')}Written from the ${todayPlural(x.email.length, 'item')} with Email on</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" onclick="generateDraft(${A})">${icon('sparkle')}Write Draft</button>`;
  else if(x.st === 'next' && !held) foot = `<span class="rvn-ft-note">${icon('clock')}You can write it once the update ${x.held && x.held.draftStatus === 'approved' ? 'that’s approved' : 'in review'} is sent.</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" disabled title="Once the update in review is sent">${icon('sparkle')}Write Draft</button>`;
  else if(x.st === 'missed') foot = `<span class="rvn-ft-note">Add the work that never went out to the next update, or leave it out.</span><span class="rvn-sp"></span>`;
  else if(x.st === 'internal') foot = `<span class="rvn-ft-note">${INTERNAL_ONLY_NOTE}.</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" disabled title="Switch Email on for something first">${icon('sparkle')}Write Draft</button>`;
  else if(x.st === 'empty') foot = x.email.length
    ? `<span class="rvn-ft-note">${(x.out || []).length ? 'Rewrite it from what’s for the email now to send it.' : 'Rewrite it from what’s logged now to send it.'}</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" onclick="generateDraft(${A})">${icon('sparkle')}Rewrite Draft</button>`
    : `<span class="rvn-ft-note">Log this week’s work, then rewrite it to send it.</span><span class="rvn-sp"></span>`;
  else if(x.st === 'stale') foot = `<span class="rvn-ft-note">It still talks about work that’s Internal now</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" onclick="generateDraft(${A})">${icon('sparkle')}Rewrite Draft</button>`;
  else if(x.st === 'allout') foot = `<span class="rvn-ft-note">Nothing in it goes to the client now</span><span class="rvn-sp"></span><button class="btn btn-danger rvn-main" onclick="quDiscardDraft('${c.id}')">${icon('trash')}Discard Draft</button>`;
  else if(x.st === 'written') foot = `<span class="rvn-ft-note">${env}An approver reads it before it goes out</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" onclick="sendDraftForReview(${A})">${icon('paper-plane-tilt')}Send for Review</button>`;
  // an approved update that's been waiting more than a week says when it was written, so an old one shows
  else if(held && held.draftStatus === 'approved' && ch !== 'whatsapp') foot = !queueHasReview()
    ? `<span class="rvn-ft-note">${icon('check-circle')}Your update is approved${quHeldAge(held)}. Send it from Review, then write this one.</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" onclick="openReviewDraft(${A})">Open in Review</button>`
    : `<span class="rvn-ft-note">${icon('check-circle')}Your update is approved${quHeldAge(held)}. Once an approver sends it, you can write this one.</span><span class="rvn-sp"></span>${quNudgeBtnHtml(c, held, 'approved')}`;
  else if(held && ch !== 'whatsapp') foot = !queueHasReview()
    ? `<span class="rvn-ft-note">${icon('clock')}Your update is in Review. Once it’s sent, you can write this one.</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" onclick="openReviewDraft(${A})">Open in Review</button>`
    : `<span class="rvn-ft-note">${icon('clock')}Your update is waiting for an approver. Once it’s sent, you can write this one.</span><span class="rvn-sp"></span>${quNudgeBtnHtml(c, held, 'review')}`;
  else if(!held && typeof autoWinOf === 'function' && autoWinOf(d)) foot = autoWinFootHtml(c, d, A);
  else if((held ? (held.draftStatus === 'approved' ? 'approved' : 'review') : x.st) === 'review') foot = !queueHasReview()
    ? `<span class="rvn-ft-note">${icon('clock')}In Review, where it’s approved and sent</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" onclick="openReviewDraft(${A})">Open in Review</button>`
    : ch === 'whatsapp' && typeof reviewWaFootHtml === 'function' ? reviewWaFootHtml(c, held || d, 'waiting', A)
    : `<span class="rvn-ft-note">${icon('clock')}Waiting for an approver${quHeldAge(held || d)}. You’ll get a notification when it’s sent.</span><span class="rvn-sp"></span>${quNudgeBtnHtml(c, held || d, 'review')}`;
  else if(x.st === 'sent') foot = ch === 'whatsapp' && typeof reviewWaFootHtml === 'function' ? reviewWaFootHtml(c, d, 'sent', A)
    : `<span class="rvn-ft-note">${icon('check-circle')}Sent ${escapeHtml(relDayLower(sentAt))} at ${escapeHtml(fmtTime(sentAt))}${c.email ? ' to ' + escapeHtml(c.email) : ''}${d.draftSentBy ? ' by ' + (d.draftSentBy === me ? 'you' : escapeHtml(d.draftSentBy)) : ''}</span><span class="rvn-sp"></span>${ch === 'both' ? `<button class="btn" onclick="copyWinText(${A})">${icon('copy')}Copy for WhatsApp</button>` : ''}`;
  else foot = ch === 'whatsapp' && typeof reviewWaFootHtml === 'function' ? reviewWaFootHtml(c, held || d, 'approved', A)
    : !queueHasReview() ? `<span class="rvn-ft-note">${icon('check-circle')}Approved. Send it from Review.</span><span class="rvn-sp"></span><button class="btn btn-p rvn-main" onclick="openReviewDraft(${A})">Open in Review</button>`   // an approver sends it themselves
    : `<span class="rvn-ft-note">${icon('check-circle')}Approved${quHeldAge(held || d)}. An approver sends it, and you’ll get a notification.</span><span class="rvn-sp"></span>${quNudgeBtnHtml(c, held || d, 'approved')}`;
  // Once there's a draft (Nov 30): the draft first, as the client will read it, with its button under
  // it; your work in a card of its own below. Before that, the work is the page.
  const draftFirst = !!d && !sentAt;
  const doc = draftFirst ? `<div class="rvn-doc">${head}${draft}</div>` : `<div class="rvn-doc">${head}${sentAt ? '' : work}${draft}</div>`;
  if(split) return { main: `<div class="rvn-top">${top}</div>
<div class="rvn-mail"><div class="rvn-cols is-one">${doc}</div></div>
<div class="rvn-ft">${foot}</div>`, work: draftFirst ? work : '', rail };
  return `<div class="rvn-top">${top}</div>
<div class="rvn-mail"><div class="rvn-cols">${draftFirst ? `<div class="rvn-doc">${head}${draft}<div class="qu-wsep">${work}</div></div>` : doc}${rail}</div></div>
<div class="rvn-ft">${foot}</div>`;
}

// Your work, in someone else's update that's in review: locked, and where new work goes.
// Sent for review or approved: why nothing in the panel can change, and where new work goes.
function quLockedNote(c, st){
  if(st === 'review' && !queueHasReview()) return `<p class="qu-lockn">${icon('lock')}<span>It waits in Review, where you approve it and can still edit it. Work you log for ${escapeHtml(shortClientName(c.name))} from here on goes in the next one. <a class="fix-lnk" href="#" onclick="openQueueLogImprovementModal('${c.id}');return false;">Log work for the next one</a></span></p>`;
  return `<p class="qu-lockn">${icon('lock')}<span>${st === 'approved' ? 'Approved' : 'Sent for review'}, so this update can’t change now${st === 'review' ? ' (an approver can still edit it in Review)' : ''}. Work you log for ${escapeHtml(shortClientName(c.name))} from here on goes in the next one. <a class="fix-lnk" href="#" onclick="openQueueLogImprovementModal('${c.id}');return false;">Log work for the next one</a></span></p>`;
}
// Your time on a client since its last update, from the timesheet.
function quMyMinutes(c, w){
  const from = toDateStr(w.since), me = typeof currentUser !== 'undefined' && currentUser ? currentUser.id : null;
  return (typeof timeEntries !== 'undefined' ? timeEntries : []).filter(e => e.clientId === c.id && e.userId === me && !e.deletedAt && e.date >= from).reduce((n, e) => n + (e.minutes || 0), 0);
}
// Moving to another client (Nov 30): the highlight slides to its row and the right side fades across,
// the new one rising a little from the way you moved (down the list: from below). With J and K it's
// shorter, so going quickly through the list never lags. Returns once the page shows the new client.
function selectQueueClient(id, o){
  const from = window._queueSel;
  if(from === id) return Promise.resolve(renderMyQueue());
  quResetEdits(); window._queueSel = id;
  const list = queueItems()[queueTab].map(x => x.c.id), a = list.indexOf(from), b = list.indexOf(id);
  return quSwap(renderMyQueue, { up: a >= 0 && b >= 0 && b < a, key: !!(o && o.key) });
}
// One change to the Queue, faded with the browser's view transition: only the reading side (and the
// list, for a new tab) takes part; the sidebar, the toolbar and the list's highlight stay live. Without
// view transitions, or with reduced motion, it just changes.
function quSwap(update, o){
  o = o || {};
  const de = document.documentElement, root = document.getElementById('queueRoot');
  const reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  if(!document.startViewTransition || reduce || document.hidden || !root || !root.querySelector('.rvn-read') || (typeof currentViewName !== 'undefined' && currentViewName !== 'queue')){ update(); return Promise.resolve(); }
  const my = quSwap._n = (quSwap._n || 0) + 1;
  de.classList.add('vt-qu'); de.classList.toggle('vt-qu-up', !!o.up); de.classList.toggle('vt-qu-key', !!o.key); de.classList.toggle('vt-qu-tab', !!o.tab);
  const vt = document.startViewTransition(update);
  vt.ready.catch(() => {});   // a quicker switch skips this one: fine, not an error
  vt.finished.catch(() => {}).finally(() => { if(quSwap._n === my) de.classList.remove('vt-qu', 'vt-qu-up', 'vt-qu-key', 'vt-qu-tab'); });
  return vt.updateCallbackDone.catch(() => {});
}
// The highlight is one shape that moves: drawn behind the selected row, it slides from where the
// last one was (same tab) instead of jumping.
function quSelMark(root, was){
  const rows = root.querySelector('.rvn-rows'), row = rows && rows.querySelector('.rvn-r.is-sel');
  if(!rows || !row) return;
  const mark = document.createElement('span'); mark.className = 'qu-selbg'; mark.setAttribute('aria-hidden', 'true');
  mark.style.cssText = `top:${row.offsetTop}px;left:${row.offsetLeft}px;width:${row.offsetWidth}px;height:${row.offsetHeight}px`;
  rows.prepend(mark); rows.classList.add('has-sel');
  const reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  if(!was || reduce || was.tab !== queueTab || was.top == null || was.id === root.dataset.sel || !mark.animate) return;
  const dy = was.top - row.offsetTop, sy = was.h && row.offsetHeight ? was.h / row.offsetHeight : 1;
  if(Math.abs(dy) < 1) return;
  const key = document.documentElement.classList.contains('vt-qu-key');
  mark.animate([{ transform: `translateY(${dy}px) scaleY(${sy})` }, { transform: 'none' }],
    { duration: key ? 200 : 300, easing: 'cubic-bezier(.32,.72,0,1)' });
}
function queueStep(dir){
  const list = queueItems()[queueTab];
  const i = list.findIndex(x => x.c.id === window._queueSel);
  const next = list[Math.min(list.length - 1, Math.max(0, (i < 0 ? 0 : i) + dir))];
  if(next && next.c.id !== window._queueSel){
    selectQueueClient(next.c.id, { key: true }).then(() => document.querySelector('#queueRoot .rvn-r.is-sel')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  }
}
// Open a client in the queue (from elsewhere in the app).
// tab: which of the client's lines to open, when it has one in each (In review and its Next update)
// Only internal work of yours logged for a client (Nov 22): open it in the Queue with that work
// showing, to switch an item to Email. It stays there until you move on, like one you just switched.
function openQueueInternal(id){
  quResetEdits(); window._quKeep = id; window._queueSel = id; queueTab = 'todo';
  if(currentViewName !== 'queue') switchView('queue'); else renderMyQueue();
}
function openQueueClient(id, tab){
  window._queueSel = id; quResetEdits();
  if(tab && queueTabs().includes(tab) && queueItems()[tab].some(x => x.c.id === id)) queueTab = tab;
  if(currentViewName !== 'queue') switchView('queue'); else renderMyQueue();
}

// Everything that shows logged work is drawn again after a change here.
function quRefreshAll(clientId, o){
  if(typeof renderClientsTable === 'function') renderClientsTable();
  if(typeof renderKpis === 'function') renderKpis();
  if(o && o.keepQueue){ if(typeof renderThisWeek === 'function') renderThisWeek(); } else renderQueue();
  if(typeof renderTeamQueue === 'function') renderTeamQueue();
  if(typeof renderImprovementsHistory === 'function') renderImprovementsHistory();
  if(clientId && typeof refreshClientDetailActivityIfOpen === 'function') refreshClientDetailActivityIfOpen(clientId);
}
function quFind(clientId, impId){
  const c = clients.find(x => x.id === clientId);
  return { c, imp: c && (c.improvements || []).find(i => i.id === impId) };
}

// Email on or off for one item. Same write as Past Improvements, checked for a row actually changed.
// What In the email means (Nov 30): in an (i) beside it in the Actions menu, no longer under This update.
const QU_EMAIL_NOTE = 'Only work with Email on goes in the draft. Internal work stays in the log and in Past Improvements.';
// Actions (Nov 30): the ⋯ on a row opens a menu with the Email switch, Edit and Delete. It opens under
// the button (above it when there's no room), and closes on a choice, a click elsewhere or Escape.
function quActMenuClose(focusBtn){
  const m = document.getElementById('quActMenu'); if(!m) return;
  const b = m._btn; m._off && m._off();
  if(typeof ITIP !== 'undefined' && ITIP.btn && m.contains(ITIP.btn) && typeof itipHide === 'function') itipHide();
  m.remove();
  if(b){ b.setAttribute('aria-expanded', 'false'); b.closest('.qu-i')?.classList.remove('is-menu'); if(focusBtn && b.isConnected) b.focus(); }
}
function quActions(e, clientId, impId){
  e.stopPropagation();
  const btn = e.currentTarget, open = document.getElementById('quActMenu');
  if(open && open._btn === btn){ quActMenuClose(); return; }
  quActMenuClose();
  const { imp } = quFind(clientId, impId);
  if(!imp) return;
  const on = imp.includeInEmail !== false, I = `'${clientId}','${impId}'`;
  const m = document.createElement('div');
  m.className = 'menu qu-actm'; m.id = 'quActMenu'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', 'Actions');
  m.innerHTML = `<button class="mi" role="menuitemcheckbox" aria-checked="${on}" aria-describedby="quActEmailNote" onclick="quActEmail(event,${I})">${icon('envelope-simple')}In the email<span class="qu-mi-i" data-hovertip="${escapeHtml(QU_EMAIL_NOTE)}" data-tipside="left" data-tipanchor=".mi" onclick="event.stopPropagation()">${icon('info')}</span><span class="sw${on ? ' on' : ''}" aria-hidden="true"></span></button><span id="quActEmailNote" hidden>${escapeHtml(QU_EMAIL_NOTE)}</span>
<button class="mi" role="menuitem" onclick="quActMenuClose(); quStartEdit('${impId}')">${icon('pencil-simple')}Edit</button>
<div class="msep" role="separator"></div>
<button class="mi danger" role="menuitem" onclick="quActMenuClose(); quDeleteImp(${I})">${icon('trash')}Delete…</button>`;
  Object.assign(m.style, { position: 'fixed', zIndex: '1200', visibility: 'hidden' });
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect(), h = m.offsetHeight, below = r.bottom + 6 + h <= innerHeight - 8;
  m.style.right = Math.max(8, innerWidth - r.right) + 'px';
  m.style.top = (below ? r.bottom + 6 : Math.max(8, r.top - 6 - h)) + 'px';
  m.dataset.side = below ? 'below' : 'above'; m.style.visibility = '';
  m._btn = btn; btn.setAttribute('aria-expanded', 'true'); btn.closest('.qu-i')?.classList.add('is-menu');
  const items = () => [...m.querySelectorAll('.mi')];
  const away = ev => { if(!m.contains(ev.target) && !btn.contains(ev.target)) quActMenuClose(); };   // the ⋯ itself closes it on its click
  const keys = ev => {
    if(ev.key === 'Escape'){ ev.preventDefault(); quActMenuClose(true); return; }
    if(ev.key === 'ArrowDown' || ev.key === 'ArrowUp'){
      ev.preventDefault(); const l = items(), i = l.indexOf(document.activeElement);
      l[(i + (ev.key === 'ArrowDown' ? 1 : l.length - 1)) % l.length]?.focus();
    }
    if(ev.key === 'Tab') quActMenuClose();
  };
  const gone = () => quActMenuClose();
  setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
  document.addEventListener('keydown', keys, true);
  window.addEventListener('resize', gone); document.addEventListener('scroll', gone, true);
  m._off = () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', keys, true); window.removeEventListener('resize', gone); document.removeEventListener('scroll', gone, true); };
  if(e.detail === 0) items()[0]?.focus();   // opened from the keyboard: the first item takes focus
}
// The switch in the menu moves first, then the menu closes and the row changes under it.
function quActEmail(e, clientId, impId){
  e.stopPropagation();
  const sw = e.currentTarget.querySelector('.sw'), now = !sw.classList.contains('on');
  sw.classList.toggle('on', now); e.currentTarget.setAttribute('aria-checked', String(now));
  setTimeout(() => { quActMenuClose(); quToggleEmail(clientId, impId); }, 200);
}

async function quToggleEmail(clientId, impId){
  const { c, imp } = quFind(clientId, impId);
  if(!c || !imp) return;
  const next = imp.includeInEmail === false;
  window._quKeep = clientId;   // stays in view even if nothing's left for the email
  const just = window._quJustOut = window._quJustOut || new Set(); next ? just.delete(impId) : just.add(impId);   // stays in the list, not in the fold, until you move on
  imp.includeInEmail = next; renderMyQueue();   // the switch moves at once; it moves back if the save fails
  const { data, error } = await supabaseClient.from('client_improvements').update({ include_in_email: next }).eq('id', impId).select();
  const ok = !error && !!(data && data.length);
  if(!ok){
    console.error('quToggleEmail failed', impId, error || 'no row changed');
    imp.includeInEmail = !next; renderMyQueue();
    showToast('error', 'Couldn’t save that', 'Try again in a moment.');
    return;
  }
  const ci = (typeof clientImprovements !== 'undefined' ? clientImprovements : []).find(i => i.id === impId); if(ci) ci.includeInEmail = next;
  quRefreshAll(null, { keepQueue: true });   // the Queue already shows it; drawing it again would cut the slide short
}

function quStartEdit(impId){
  window._quEditImp = impId; renderMyQueue();
  const ta = document.getElementById('quEdit'); if(ta){ quGrow(ta); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
function quCancelEdit(){ window._quEditImp = null; renderMyQueue(); }
function quEditKey(e, clientId, impId){
  if(e.key === 'Escape'){ e.preventDefault(); quCancelEdit(); }
  else if(e.key === 'Enter' && !e.shiftKey){ e.preventDefault(); quSaveEdit(clientId, impId); }
}
async function quSaveEdit(clientId, impId){
  const ta = document.getElementById('quEdit'), text = ta ? ta.value.trim() : '';
  const { c, imp } = quFind(clientId, impId);
  if(!c || !imp){ quCancelEdit(); return; }
  if(!text){ showToast('error', 'Nothing to save', 'Write what you did, or delete the item instead.'); return; }
  if(text === imp.text){ quCancelEdit(); return; }
  const old = imp.text;
  const { data, error } = await saveWorkText(impId, { text });   // with when (data.js)
  if(error || !(data && data.length)){ console.error('quSaveEdit failed', impId, error || 'no row changed'); showToast('error', 'Couldn’t save that', 'Try again in a moment.'); return; }
  imp.text = text;
  const ci = (typeof clientImprovements !== 'undefined' ? clientImprovements : []).find(i => i.id === impId); if(ci) ci.text = text;
  window._quEditImp = null;
  const cut = s => s.length > 60 ? s.slice(0, 60) + '…' : s;
  if(typeof logClientActivity === 'function') logClientActivity(clientId, 'improvement_edited', `${myName() || 'Someone'} changed an improvement — "${cut(old)}" → "${cut(text)}"`);
  quRefreshAll(clientId);
  // the draft (not sent for review yet) was written from the old words: say so
  const d = getDraftFor(c, myName()), inIt = d && d.draft && !d.draftSentAt && (d.draftImprovementIds || []).includes(impId);
  showToast('success', 'Saved', inIt ? 'Your draft still has the old wording: it says so until you rewrite it.' : '');
}

// Work that never went out: add it to the next update (carry_over, addendum-flow-gaps.sql), or leave
// it out (out of the email, as internal work).
async function quCarry(clientId, impId){
  const { imp } = quFind(clientId, impId); if(!imp) return;
  const { data, error } = await supabaseClient.from('client_improvements').update({ carry_over: true }).eq('id', impId).select('id');
  if(error && workColumnMissing(error, 'carry_over')){ showToast('error', 'Needs a database update', 'Run addendum-flow-gaps.sql in Supabase, then try again.'); return; }
  if(error || !(data && data.length)){ showToast('error', 'Couldn’t add it', 'Try again in a moment.'); return; }
  imp.carryOver = true; const ci = clientImprovements.find(i => i.id === impId); if(ci) ci.carryOver = true;
  quRefreshAll(clientId); showToast('success', 'Added to the next update', '');
}
// Every item of it at once (Dec 1): old work that went out some other way, or never will.
async function quLeaveAllOut(clientId){
  const c = clients.find(x => x.id === clientId); if(!c) return;
  const ids = (clientWeek(c).missed || []).filter(i => i.author === myName()).map(i => i.id);
  if(!ids.length) return;
  const { data, error } = await supabaseClient.from('client_improvements').update({ include_in_email: false }).in('id', ids).select('id');
  if(error || !(data && data.length === ids.length)){ showToast('error', 'Couldn’t save that', 'Try again in a moment.'); if(data && data.length) await loadAll(); quRefreshAll(clientId); return; }
  ids.forEach(id => { const a = (c.improvements || []).find(i => i.id === id), b = clientImprovements.find(i => i.id === id); if(a) a.includeInEmail = false; if(b) b.includeInEmail = false; });
  quRefreshAll(clientId); showToast('success', `${ids.length} left out`, 'They stay in the log, out of the email.');
}
async function quLeaveOut(clientId, impId){
  const { imp } = quFind(clientId, impId); if(!imp) return;
  const { data, error } = await supabaseClient.from('client_improvements').update({ include_in_email: false }).eq('id', impId).select('id');
  if(error || !(data && data.length)){ showToast('error', 'Couldn’t save that', 'Try again in a moment.'); return; }
  imp.includeInEmail = false; const ci = clientImprovements.find(i => i.id === impId); if(ci) ci.includeInEmail = false;
  quRefreshAll(clientId); showToast('success', 'Left out', 'It stays in the log, out of the email.');
}

// Delete: the work and the time logged with it go to Recently Deleted (see trashWork in data.js).
async function quDeleteImp(clientId, impId){
  const { c, imp } = quFind(clientId, impId);
  if(!c || !imp) return;
  const r = await deleteWorkAsk([impId]);
  if(!r || !r.ok) return;
  if(window._quEditImp === impId) window._quEditImp = null;
  quRefreshAll(clientId);
  if(typeof renderTimesheet === 'function') renderTimesheet();
}

// Log More: right here, for this client. A draft you already wrote stays; the work shows as
// logged after it, with a way to rewrite it to include it.
function quNewKey(e, clientId){
  if(e.key === 'Enter' && !e.shiftKey && !e.isComposing){ e.preventDefault(); quLog(clientId); }
}
// Time spent goes to Harvest by project and task: those rows show once there's time to log.
function quTimeChanged(clientId){
  const wrap = document.getElementById('quPick'); if(!wrap) return;
  const has = !!(document.getElementById('quTime')?.value || '').trim();
  if(!has || typeof hvTimeOn !== 'function' || !hvTimeOn()){ if(wrap.innerHTML) wrap.innerHTML = ''; return; }
  if(wrap.innerHTML) return;
  const d = hvDefaultPick(clientId);
  wrap.innerHTML = hvPickRowsHtml('qu', clientId, d.projectId, d.taskId);
}
async function quLog(clientId){
  const g = id => document.getElementById(id);
  const ta = g('quNew'), text = ta ? ta.value.trim() : '';
  if(!text){ if(ta) ta.focus(); return; }
  if(typeof isClientPaused === 'function' && isClientPaused(clientId)){ showPausedClientWarning(clientId); return; }
  const c = clients.find(x => x.id === clientId);
  if(!c) return;
  const items = quItems();
  if(items) return quLogBatch(c, items);   // several lines, one time (Nov 25)
  // the time spent is required: every item logged here goes on the timesheet
  const timeRaw = (g('quTime')?.value || '').trim(), minutes = timeRaw ? parseSpent(timeRaw) : 0;
  if(!timeRaw){ showToast('error', 'Add the time spent', 'How long did it take? Try 0:30, 45m or 1h 30m.'); g('quTime')?.focus(); g('quTime')?.classList.add('is-need'); return; }
  if(!minutes){ showToast('error', 'Check the time', 'Try 0:30, 45m or 1h 30m.'); g('quTime')?.focus(); g('quTime')?.classList.add('is-need'); return; }
  const pick = minutes && g('quPick')?.innerHTML && typeof hvPickValue === 'function' ? hvPickValue('qu', clientId) : { ok: true, projectId: null, taskId: null };
  if(!pick.ok){ showToast('error', 'Almost there', pick.msg); return; }
  if(!(await okToLogDuplicate(clientId, text))) return;   // logged already? (data.js)
  if(minutes > 960 && !(await confirmDialog(`That’s ${hmLong(minutes)} for one improvement. Log it anyway?`, { confirmLabel: 'Log It', cancelLabel: 'Fix It' }))) return;
  const today = toDateStr(new Date()), dateStr = g('quDate')?.value || today;
  const when = dateStr === today ? new Date() : new Date(dateStr + 'T12:00:00');
  const service = typeof serviceFromHarvest === 'function' && serviceFromHarvest(c) ? (pick.projectId ? pick.service : improvementServiceFor(c)) : c.service || '';
  // its time already logged (here or in Harvest)? Use that, add it too, or log without (Nov 25)
  const tc = typeof workTimeCheck === 'function' ? await workTimeCheck({ clientId, dateStr, minutes, projectId: pick.projectId, taskId: pick.taskId, service: pick.projectId ? pick.service : service, text }) : { pick: 'add' };
  if(!tc) return;
  const author = myName() || 'Team member';
  if(ta) ta.disabled = true;
  const imp = typeof insertImprovementFull === 'function'
    ? await insertImprovementFull(clientId, { author, text, includeInEmail: true, source: 'manual', date: when.toISOString(), service })
    : await insertImprovementRow(clientId, { author, text, includeInEmail: true, source: 'manual', date: when.toISOString() });
  if(!imp){ if(ta) ta.disabled = false; showToast('error', 'Couldn’t log that', 'Try again in a moment.'); return; }
  // the time, on your timesheet for that day (and to Harvest for a Harvest client)
  let timeOk = true;
  if(minutes && tc.pick === 'use'){
    timeOk = await workTimeLink(tc.id, imp.id);
    if(typeof loadTimeEntries === 'function') await loadTimeEntries();
    if(typeof renderTimesheet === 'function') renderTimesheet();
  } else if(minutes && tc.pick === 'add'){
    const r = await mergeOrInsertTimeEntry({ clientId, service: pick.projectId ? pick.service : service, dateStr, minutes, description: text, projectId: pick.projectId, taskId: pick.taskId, improvementId: imp.id });
    if(r.error) timeOk = false;
    else {
      if(!r.merged && r.entryId) await supabaseClient.from('time_entries').update({ logged: true }).eq('id', r.entryId);
      syncEntryToHarvestBackground(r.entryId);
    }
    if(typeof loadTimeEntries === 'function') await loadTimeEntries();
    if(typeof renderTimesheet === 'function') renderTimesheet();
  }
  if(ta){ ta.value = ''; ta.disabled = false; }
  const tm = g('quTime'); if(tm) tm.value = '';
  window._quForm = { id: clientId, date: dateStr, time: '' };
  if(typeof logClientActivity === 'function') logClientActivity(clientId, 'improvement_logged', `${author} logged an improvement: "${text.length > 80 ? text.slice(0, 80) + '…' : text}"`);
  quRefreshAll(clientId);
  const tmin = tc.pick === 'use' ? tc.minutes : tc.pick === 'add' ? minutes : 0;
  if(tmin && !timeOk) showToast('info', 'Logged, without the time', `The work is saved for ${c.name}, but the time didn’t ${tc.pick === 'use' ? 'link' : 'save'}. Add it on the Timesheet.`);
  else if(tc.pick === 'use') showToast('success', 'Logged, with the time already there', `${hmLong(tmin)}${dateStr === today ? '' : ' on ' + fmtShortDate(when)} is its time. Nothing new went to Harvest.`);
  else if(tc.pick === 'none') showToast('success', 'Logged', 'Without time: that time is already other work’s.');
  else if(minutes) showToast('success', 'Logged', `${hmLong(minutes)} on your timesheet${dateStr === today ? '' : ' for ' + fmtShortDate(when)}.`);
  const again = g('quNew'); if(again) again.focus();
}

// Several improvements with one time: the time is asked about and saved once, as one entry for all of
// them (notes: a few lines of what was done); lines already logged are named once.
async function quLogBatch(c, items){
  const g = id => document.getElementById(id), clientId = c.id, ta = g('quNew');
  const timeRaw = (g('quTime')?.value || '').trim(), minutes = timeRaw ? parseSpent(timeRaw) : 0;
  if(!timeRaw){ showToast('error', 'Add the time spent', `How long did these ${items.length} take, all together? Try 0:30, 45m or 1h 30m.`); g('quTime')?.focus(); g('quTime')?.classList.add('is-need'); return; }
  if(!minutes){ showToast('error', 'Check the time', 'Try 0:30, 45m or 1h 30m.'); g('quTime')?.focus(); g('quTime')?.classList.add('is-need'); return; }
  const pick = g('quPick')?.innerHTML && typeof hvPickValue === 'function' ? hvPickValue('qu', clientId) : { ok: true, projectId: null, taskId: null };
  if(!pick.ok){ showToast('error', 'Almost there', pick.msg); return; }
  if(minutes > 960 && !(await confirmDialog(`That’s ${hmLong(minutes)} for these ${items.length} improvements. Log it anyway?`, { confirmLabel: 'Log It', cancelLabel: 'Fix It' }))) return;
  const list = await workDupsAsk(clientId, items);
  if(!list) return;
  if(!list.length){ showToast('info', 'Nothing logged', 'Those were all logged already.'); return; }
  const today = toDateStr(new Date()), dateStr = g('quDate')?.value || today;
  const when = dateStr === today ? new Date() : new Date(dateStr + 'T12:00:00');
  const service = typeof serviceFromHarvest === 'function' && serviceFromHarvest(c) ? (pick.projectId ? pick.service : improvementServiceFor(c)) : c.service || '';
  const notes = workTimeNotes(list);
  const tc = await workTimeCheck({ clientId, dateStr, minutes, projectId: pick.projectId, taskId: pick.taskId, service: pick.projectId ? pick.service : service, text: notes });
  if(!tc) return;
  const author = myName() || 'Team member';
  if(ta) ta.disabled = true;
  const imps = [];
  for(const text of list){ const i = await insertImprovementFull(clientId, { author, text, includeInEmail: true, source: 'manual', date: when.toISOString(), service }); if(i) imps.push(i); }
  if(!imps.length){ if(ta) ta.disabled = false; showToast('error', 'Couldn’t log those', 'Try again in a moment.'); return; }
  let timeOk = true, entryId = null;
  if(tc.pick === 'use'){ timeOk = await workTimeLink(tc.id, imps[0].id); entryId = timeOk ? tc.id : null; }
  else if(tc.pick === 'add'){
    const r = await mergeOrInsertTimeEntry({ clientId, service: pick.projectId ? pick.service : service, dateStr, minutes, description: notes, projectId: pick.projectId, taskId: pick.taskId, improvementId: imps[0].id });
    if(r.error) timeOk = false;
    else { entryId = r.entryId; if(!r.merged && r.entryId) await supabaseClient.from('time_entries').update({ logged: true }).eq('id', r.entryId); syncEntryToHarvestBackground(r.entryId); }
  }
  if(entryId) await workLinkBatch(imps, entryId);
  if(typeof loadTimeEntries === 'function') await loadTimeEntries();
  if(typeof renderTimesheet === 'function') renderTimesheet();
  if(ta){ ta.value = ''; ta.disabled = false; ta.style.height = ''; }
  const tm = g('quTime'); if(tm) tm.value = '';
  window._quForm = { id: clientId, date: dateStr, time: '' }; window._quAsOne = false;
  if(typeof logClientActivity === 'function') logClientActivity(clientId, 'improvement_logged', `${author} logged ${imps.length} improvements: ${imps.slice(0, 3).map(i => `"${i.text.length > 50 ? i.text.slice(0, 50) + '…' : i.text}"`).join(', ')}${imps.length > 3 ? ` and ${imps.length - 3} more` : ''}`);
  quRefreshAll(clientId);
  const tmin = tc.pick === 'use' ? tc.minutes : tc.pick === 'add' ? minutes : 0, lost = list.length - imps.length;
  if(lost) showToast('info', `${imps.length} of ${list.length} logged`, `${lost} didn’t save; log ${lost === 1 ? 'it' : 'them'} again.`);
  else if(tmin && !timeOk) showToast('info', `${imps.length} logged, without the time`, `The work is saved for ${c.name}, but the time didn’t ${tc.pick === 'use' ? 'link' : 'save'}. Add it on the Timesheet.`);
  else if(tc.pick === 'use') showToast('success', `${imps.length} improvements logged`, `With the ${hmLong(tmin)} already there as their time. Nothing new went to Harvest.`);
  else if(tc.pick === 'none') showToast('success', `${imps.length} improvements logged`, 'Without time: that time is already other work’s.');
  else showToast('success', `${imps.length} improvements logged`, `${hmLong(minutes)} on your timesheet${dateStr === today ? '' : ' for ' + fmtShortDate(when)}, one entry for all of them.`);
  const again = g('quNew'); if(again) again.focus();
}

// Editing your draft by hand, until you send it for review.
function quStartDraftEdit(clientId){
  window._quDraftEdit = clientId; renderMyQueue();
  const ta = document.getElementById('qu-draft-' + clientId); if(ta){ ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
function quCancelDraftEdit(){ window._quDraftEdit = null; renderMyQueue(); }
async function quSaveDraftEdit(clientId){
  const ta = document.getElementById('qu-draft-' + clientId); if(!ta) return;
  // edited by hand after switching work to Internal: you took it out, so it's no longer in the draft
  const c = clients.find(x => x.id === clientId), d0 = c ? getDraftFor(c, myName()) : null, out = d0 ? draftOutNow(c, d0) : [];
  const sj = document.getElementById('qu-subj-' + clientId);
  const fields = { draft: ta.value, ...(sj ? { draftSubject: sj.value.trim() } : {}) };
  if(out.length) fields.draftImprovementIds = (d0.draftImprovementIds || []).filter(id => !out.some(i => i.id === id));
  const ok = await saveDraftFor(clientId, myName(), fields);
  if(!ok){ showToast('error', 'Couldn’t save the draft', 'Try again in a moment.'); return; }
  window._quDraftEdit = null; quRefreshAll(clientId); showToast('success', 'Draft saved', '');
}

// Discard your draft (Nov 30): nothing in it is for the email any more. The work stays logged as it
// is; the client leaves the Queue once you move on. Undo puts the draft back as it was.
async function quDiscardDraft(clientId){
  const c = clients.find(x => x.id === clientId), me = myName(); if(!c) return;
  const d = getDraftFor(c, me); if(!d || !d.draft || d.draftSentAt || d.readyToNotify) return;
  const was = { draft: d.draft, draftStatus: d.draftStatus, draftPendingSince: d.draftPendingSince, draftImprovementIds: (d.draftImprovementIds || []).slice() };
  const ok = await saveDraftFor(clientId, me, { draft: '', draftStatus: 'none', draftPendingSince: null, draftImprovementIds: [] });
  if(!ok){ showToast('error', 'Couldn’t discard it', 'Try again in a moment.'); return; }
  window._quKeep = clientId; window._quDraftEdit = null;
  logClientActivity(clientId, 'draft_discarded', `${me || 'Someone'} discarded their draft: everything in it was Internal.`);
  quRefreshAll(clientId);
  showToast('info', 'Draft discarded', 'Your work stays logged, Internal.', { action: 'Undo', onAction: async () => {
    if(!await saveDraftFor(clientId, me, was)){ showToast('error', 'Couldn’t undo', 'Try again in a moment.'); return; }
    window._queueSel = clientId; quRefreshAll(clientId);
  } });
}
// ", written Sep 17": for an update that's waited more than a week since it was written (Nov 30).
function quHeldAge(d){
  const at = d && d.draftPendingSince ? new Date(d.draftPendingSince) : null;
  return at && daysBetween(at, rNow()) > 7 ? `, written ${fmtShortDate(at)}` : '';
}
// Long work (a sprint step with all its notes, say) shows two lines (Nov 30): More opens the rest in
// place, the height easing, and it stays open while you move around.
function quFullOpen(id){ return !!(window._quFull && window._quFull.has(id)); }
function quClampMark(root){
  root.querySelectorAll('.qu-i[data-id]').forEach(i => { const t = i.querySelector('.qu-tx');
    if(t) i.classList.toggle('is-clamped', i.classList.contains('is-full') || t.scrollHeight > t.clientHeight + 1); });
}
function quMore(btn){
  const i = btn.closest('.qu-i'); if(!i) return;
  const set = window._quFull = window._quFull || new Set(), open = !i.classList.contains('is-full'), h0 = i.offsetHeight;
  open ? set.add(i.dataset.id) : set.delete(i.dataset.id);
  i.classList.toggle('is-full', open); btn.textContent = open ? 'Show less' : 'Show more';
  const h1 = i.offsetHeight, reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  if(!reduce && i.animate && h0 !== h1) i.animate([{ height: h0 + 'px', overflow: 'hidden' }, { height: h1 + 'px', overflow: 'hidden' }], { duration: 240, easing: 'cubic-bezier(.23,1,.32,1)' });
}

// Folds in the Queue (Nov 30): the email of your update, and the next update's internal work. They open
// in place (the height eases), and stay as you left them while you move around.
function quFoldToggle(key, id, btn){
  const set = window[key] = window[key] || new Set(), open = !set.has(id);
  open ? set.add(id) : set.delete(id);
  const f = btn && btn.closest('.qu-fold'); if(f){ f.classList.toggle('is-open', open); btn.setAttribute('aria-expanded', open); }
}
function quIntToggle(id, btn){ quFoldToggle('_quIntOpen', id, btn); }

// The work your draft talks about, back in the email in one go.
async function quBackOn(clientId){
  const c = clients.find(x => x.id === clientId); if(!c) return;
  const out = draftOutNow(c, getDraftFor(c, myName())), ids = out.map(i => i.id); if(!ids.length) return;
  out.forEach(i => { i.includeInEmail = true; }); renderMyQueue();
  const { data, error } = await supabaseClient.from('client_improvements').update({ include_in_email: true }).in('id', ids).select('id');
  if(error || !(data && data.length === ids.length)){
    console.error('quBackOn failed', ids, error || 'not every row changed');
    out.forEach(i => { i.includeInEmail = false; }); renderMyQueue();
    showToast('error', 'Couldn’t save that', 'Try again in a moment.'); return;
  }
  ids.forEach(id => { const ci = (typeof clientImprovements !== 'undefined' ? clientImprovements : []).find(i => i.id === id); if(ci) ci.includeInEmail = true; });
  quRefreshAll(null, { keepQueue: true });
}

// J / K move through the list (not while typing); Escape leaves editing.
document.addEventListener('keydown', e => {
  if(currentViewName !== 'queue') return;
  if(document.querySelector('#appModalOverlay[style*="flex"], .cmdk-overlay[style*="block"]')) return;
  const typing = e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]');
  if(e.key === 'Escape' && window._quDraftEdit && !document.getElementById('quEdit')){ e.preventDefault(); quCancelDraftEdit(); return; }
  if(typing || e.metaKey || e.ctrlKey || e.altKey || window._quPick) return;
  if(e.key === 'j' || e.key === 'J'){ e.preventDefault(); queueStep(1); }
  else if(e.key === 'k' || e.key === 'K'){ e.preventDefault(); queueStep(-1); }
});

// For a member, a draft that would open in Review opens in the Queue (notifications, Today, This Week).
openReviewDraft = (function(orig){
  return function(clientId, author){
    if(queueHasReview() && (!author || author === myName())) return openQueueClient(clientId, 'review');
    return orig(clientId, author);
  };
})(openReviewDraft);


// ---- Remind the approvers (Nov 24) ------------------------------------------------------------------
// An update of yours waiting in Review (or approved, waiting to be sent): a message to the approvers
// from your own Slack, as you, and in their bell (js/features/nudge-sheet.js).
function quNudgeKey(c, d){ return `review:${c.id}:${d ? String(d.draftPendingSince || d.draftApprovedAt || d.author || '') : ''}`; }
function quNudgeApprovers(){
  return teamWithAccess('approve_updates');
}
function quNudgeBtnHtml(c, d, st){
  if(!d || !quNudgeApprovers().length || typeof nudgeSheet !== 'function') return '';
  (window._quNudgeD = window._quNudgeD || {})[c.id] = d;   // the update this is about, for the sheet
  const when = nudgeWhenWords(quNudgeKey(c, d), 'Reminded');
  return `${when ? `<span class="qu-nudged">${escapeHtml(when)}</span>` : ''}<button class="btn" onclick="quNudgeOpen('${c.id}','${st}')">${icon('paper-plane-tilt')}${when ? 'Remind Again…' : 'Remind Approvers…'}</button>`;
}
function quNudgeText(c, d, st){
  const name = shortClientName(c.name);
  if(st === 'approved') return `${name}’s weekly update is approved and waiting to be sent. Could you send it when you get a chance?`;
  const since = d && d.draftPendingSince ? new Date(d.draftPendingSince) : null;
  const days = since ? Math.floor((Date.now() - since) / 864e5) : 0;
  const when = since ? (toDateStr(since) === toDateStr(new Date()) ? fmtTime(since) : fmtDay(since)) : '';
  return `${name}’s weekly update has been waiting in Review${since ? ` since ${when}${days >= 2 ? ` (${days} days)` : ''}` : ''}. Could you take a look when you get a chance?`;
}
function quNudgeOpen(clientId, st){
  const c = clients.find(x => x.id === clientId); if(!c) return;
  const d = (window._quNudgeD || {})[c.id] || c, me = firstName(myName() || 'A teammate');
  nudgeSheet({ title: 'Remind Approvers', sub: `${c.name} · ${st === 'approved' ? 'approved, not sent yet' : 'your update in Review'}`,
    to: quNudgeApprovers(), pick: true, nobody: 'Nobody else on the team can approve updates.',
    text: quNudgeText(c, d, st), link: { view: 'teamqueue', id: c.id, label: 'Open it in Review' },
    notif: { type: 'review_nudge', title: `${me} asks you to check ${shortClientName(c.name)}’s update` },
    key: quNudgeKey(c, d), sentWord: 'Reminded', onSent: () => { if(typeof renderMyQueue === 'function') renderMyQueue(); } });
}
