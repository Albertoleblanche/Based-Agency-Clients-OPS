// Tasks → Select (Dec 4), as Notes has: Select in the header, tick the tasks, and the bar at the foot
// changes them all at once. Status (To Do, In Progress, Review, Completed), Priority, Due date, Who
// (the assignee), Client, and Cancel Tasks; each change has Undo, except Cancel, which asks first, as
// cancelling one task does. The ticks stay after a change, so you can make another; Done or Escape
// stops picking. The same rules as one task: either of you moves its stage, only the person it's for
// completes it, and only the person who gave it changes the rest or cancels it. Ticked tasks you can't
// change are left as they were, and the note says so. Loaded after tasks-canvas.js.

let tkSel = null;   // the ticked task ids while picking, otherwise null

function tkSelStart(){
  window._taskSel = null; window._tkSgOpen = false;
  tkSel = new Set(); renderTasks();
  if(window._lastInput === 'key' || typeof motionOK !== 'function' || !motionOK()) return;
  document.querySelector('#tasksRoot .tk-bulk')?.animate?.([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.23,1,.32,1)' });
  document.querySelectorAll('#tasksRoot .tk-pk').forEach(ck => ck.animate?.([{ opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.23,1,.32,1)' }));
}
function tkSelEnd(){ tkSel = null; document.getElementById('tkBkDate')?.blur(); renderTasks(); }
function tkSelToggle(id){
  if(!tkSel) return;
  if(tkSel.has(id)) tkSel.delete(id); else tkSel.add(id);
  renderTasks();
  document.querySelector(`#tasksRoot [data-tk="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}
// A card or row: opens the task, or ticks it while picking
function tkOpen(id){ if(tkSel) tkSelToggle(id); else selectTask(id); }
// Select All ticks every task showing (Whose and Client decide which); Clear unticks them all
function tkSelAll(on){
  if(!tkSel) return;
  if(on) document.querySelectorAll('#tasksRoot [data-tk].is-pick').forEach(el => tkSel.add(el.dataset.tk)); else tkSel.clear();
  renderTasks();
}
// the ticked ones that are still open
function tkPicked(){ return tkSel ? tasks.filter(t => tkSel.has(t.id) && !t.cancelledAt && t.status !== 'done') : []; }
document.addEventListener('keydown', e => {
  if(e.key !== 'Escape' || !tkSel || document.querySelector('#appModalOverlay[style*="flex"]') || !document.getElementById('view-tasks')?.classList.contains('active')) return;
  if(document.getElementById('tkBkMenu')) return;
  tkSelEnd();
});

// the tick on a card or row while picking, where Mark Done usually is
function tkPickMark(t){
  const on = !!tkSel && tkSel.has(t.id);
  return `<span class="ck tk-pk${on ? ' on' : ''}" aria-hidden="true">${on ? icon('check', { weight: 'bold' }) : ''}</span>`;
}
// what a card or row says about itself while picking
function tkPickAttrs(t){
  const on = !!tkSel && tkSel.has(t.id);
  return { cls: ` is-pick${on ? ' is-picked' : ''}`, role: `role="checkbox" aria-checked="${on}"` };
}

const TK_ST = { todo: 'To Do', in_progress: 'In Progress', in_review: 'Review', done: 'Completed' };
const TK_PRI = { high: 'High', medium: 'Medium', low: 'Low' };
const tkMine = t => t.assignerId === currentUser.id;                                   // you gave it: everything
const tkEither = t => t.assignerId === currentUser.id || t.assigneeId === currentUser.id;
const tkTeam = () => (teamProfiles || []).filter(p => !p.access_revoked).sort((a, b) => (b.id === currentUser.id) - (a.id === currentUser.id) || String(a.name || '').localeCompare(String(b.name || '')));
const tkName = id => id === currentUser.id ? 'you' : firstName((teamProfiles.find(p => p.id === id) || {}).name || 'them');
const tkDayWords = ds => (typeof sheetDayLabel === 'function' ? sheetDayLabel(new Date(ds + 'T12:00:00')) : fmtShortDate(new Date(ds + 'T12:00:00'))).replace(/^(Today|Tomorrow|Yesterday)/, m => m.toLowerCase());

// showing: how many tasks the board shows now (Whose and Client decide)
function tkBulkBarHtml(showing){
  if(!tkSel) return '';
  const ps = tkPicked(), n = ps.length, giver = ps.filter(tkMine).length;
  const offNote = 'Only the person who gave a task changes this';
  const pop = (k, label, opts, on) => `<label class="pop pop-sel nt-bk-pop${on ? '' : ' is-dis'}"${on ? '' : ` title="${n ? offNote : ''}"`}><span class="pl">${label}</span>${icon('caret-down')}<select aria-label="${label} of the ticked tasks" onchange="tkBulkSet('${k}', this.value, this)"${on ? '' : ' disabled'}><option value="__" selected disabled hidden>${label}</option>${opts}</select></label>`;
  const o = (v, t) => `<option value="${escapeHtml(v)}">${escapeHtml(t)}</option>`;
  const st = Object.entries(TK_ST).map(([k, t]) => o(k, t)).join('');
  const pri = Object.entries(TK_PRI).map(([k, t]) => o(k, t)).join('') + o('', 'No Priority');
  const due = [...(typeof sheetDayOptions === 'function' ? sheetDayOptions(0, 14) : []), ['', 'No Due Date'], ['__other', 'Other Date…']].map(([v, t]) => o(v, t)).join('');
  const who = tkTeam().map(p => o(p.id, p.id === currentUser.id ? `${p.name} (you)` : p.name)).join('');
  const cl = o('', 'No Client') + (typeof workClients === 'function' ? workClients() : clients).slice().sort((a, b) => a.name.localeCompare(b.name)).map(c => o(c.id, c.name)).join('');
  return `<div class="cl-bulk tk-bulk" role="toolbar" aria-label="Change several tasks at once"><span class="cl-bk-n">${n ? `<b>${n}</b> selected` : 'Tick the tasks to change'}</span>
${n ? `<button class="lnk-b" onclick="tkSelAll(false)">Clear</button>` : ''}${n < showing || !n ? `<button class="lnk-b" onclick="tkSelAll(true)">Select All Showing</button>` : ''}
<span class="cl-sp"></span>${pop('status', 'Status', st, n)}${pop('priority', 'Priority', pri, giver)}${pop('due', 'Due', due, giver)}<input type="date" class="tf nt-bk-date" id="tkBkDate" aria-label="Due date" hidden min="${toDateStr(new Date())}" onchange="tkBulkSet('due', this.value)">${pop('assignee', 'Who', who, giver)}${pop('client', 'Client', cl, giver)}
<button class="btn danger" onclick="tkBulkCancel()"${giver ? '' : ' disabled'}${giver || !n ? '' : ` title="${offNote}"`}>${icon('x-circle')}Cancel Tasks</button><button class="btn btn-p" onclick="tkSelEnd()">Done</button></div>`;
}

const tkClientName = v => (clients.find(c => c.id === v) || { name: 'that client' }).name;
// word: what was done ("3 tasks due Friday"); is: how they already are ("already in Review")
const TK_BULK = {
  status: { col: 'status', key: 'status', can: tkEither, word: v => `moved to ${TK_ST[v] || v}`, is: v => `in ${TK_ST[v] || v}` },
  priority: { col: 'priority', key: 'priority', can: tkMine, word: v => v ? `set to ${TK_PRI[v]} priority` : 'without a priority', is: v => v ? `${TK_PRI[v]} priority` : 'without a priority' },
  due: { col: 'due_date', key: 'dueDate', can: tkMine, word: v => v ? `due ${tkDayWords(v)}` : 'without a due date', is: v => v ? `due ${tkDayWords(v)}` : 'without a due date' },
  assignee: { col: 'assignee_id', key: 'assigneeId', can: tkMine, word: v => `given to ${tkName(v)}`, is: v => `for ${tkName(v)}` },
  client: { col: 'client_id', key: 'clientId', can: tkMine, word: v => v ? `moved to ${tkClientName(v)}` : 'without a client', is: v => v ? `for ${tkClientName(v)}` : 'without a client' },
};
const tkN = k => `${k} task${k === 1 ? '' : 's'}`;
// "1 left as it was: only Eric, who gave it to you, can change that."
function tkLeftWords(left, done){
  if(!left.length) return '';
  const givers = [...new Set(left.map(t => t.assignerId))].map(tkName);
  const who = givers.length === 1 ? givers[0].replace(/^./, c => c.toUpperCase()) : 'the person who gave each one';
  if(done) return ` ${tkN(left.length)} left open: only the person it’s for completes it.`;
  return ` ${left.length} left as ${left.length === 1 ? 'it was' : 'they were'}: only ${who}${givers.length === 1 ? `, who gave ${left.length === 1 ? 'it' : 'them'} to you,` : ''} can change that.`;
}
// tell the people the tasks are for (not you), one note each
function tkTellOthers(changed, title, words){
  const by = new Map();
  changed.forEach(t => { if(t.assigneeId && t.assigneeId !== currentUser.id) by.set(t.assigneeId, (by.get(t.assigneeId) || []).concat(t)); });
  by.forEach((ts, uid) => sendNotification(uid, 'task_edited', title, ts.length === 1 ? `${myName() || 'Someone'} ${words} “${ts[0].title}”.` : `${myName() || 'Someone'} ${words} ${ts.length} of your tasks: ${ts.slice(0, 3).map(t => `“${t.title}”`).join(', ')}${ts.length > 3 ? '…' : ''}.`, 'tasks', ts.length === 1 ? ts[0].id : null));
}
async function tkBulkAfter(){
  await loadMyTasks();
  renderTasks(); updateTasksNavBadge();
  if(typeof renderCalendar === 'function') renderCalendar();
  if(typeof currentViewName !== 'undefined' && currentViewName === 'overview' && typeof renderDashboard === 'function') renderDashboard();
}

async function tkBulkSet(kind, v, sel){
  const f = TK_BULK[kind], ps = tkPicked();
  if(sel) sel.value = '__';
  if(!f || !ps.length || v === '__') return;
  if(kind === 'due' && v === '__other'){ const d = document.getElementById('tkBkDate'); if(d){ d.hidden = false; try{ d.showPicker(); }catch(e){ d.focus(); } } return; }
  const val = v === '' ? null : v;
  if(kind === 'status' && !TK_ST[val]) return;
  if(kind === 'due' && val && val < toDateStr(new Date())){ showToast('error', 'Date is in the past', 'Pick today or a later date.'); return; }
  if(kind === 'status' && val === 'done') return tkBulkComplete(ps);
  const ok = ps.filter(f.can), left = ps.filter(t => !f.can(t));
  const changed = ok.filter(t => (t[f.key] ?? null) !== val);
  if(!changed.length){
    showToast('info', 'Nothing to change', ok.length ? `${ok.length === 1 ? 'That task is' : 'Those tasks are'} already ${f.is(val)}.${tkLeftWords(left)}` : tkLeftWords(left).trim());
    return;
  }
  const row = { [f.col]: val };
  if(kind === 'assignee') row.assignee_notified = false;   // as a reassigned task: they haven't been told
  const prev = changed.map(t => [t.id, t[f.key] ?? null, t.assigneeNotified]);
  let { error } = await supabaseClient.from('tasks').update(row).in('id', changed.map(t => t.id));
  // a database where a task needs a priority: Low, as one task's edit does
  if(error && kind === 'priority' && val === null) ({ error } = await supabaseClient.from('tasks').update({ priority: 'low' }).in('id', changed.map(t => t.id)));
  if(error){ showToast('error', 'Nothing changed', error.message); return; }
  await tkBulkAfter();
  showToast('success', `${tkN(changed.length)} ${f.word(val)}`, tkLeftWords(left).trim(), { action: 'Undo', onAction: () => tkBulkUndo(kind, prev) });
  if(kind === 'assignee'){
    const to = val && val !== currentUser.id ? changed.filter(t => t.assigneeId !== val) : [];
    if(to.length) sendNotification(val, 'task_assigned', to.length === 1 ? 'New task assigned to you' : `${to.length} tasks assigned to you`, to.length === 1 ? `${myName() || 'Someone'}: “${to[0].title}”` : `${myName() || 'Someone'}: ${to.slice(0, 3).map(t => `“${t.title}”`).join(', ')}${to.length > 3 ? '…' : ''}`, 'tasks', to.length === 1 ? to[0].id : null);
  } else if(kind !== 'status') {
    const what = { priority: 'changed the priority of', due: 'changed the due date of', client: 'changed the client of' }[kind];
    tkTellOthers(changed, changed.length === 1 ? 'Task updated' : 'Tasks updated', what);
  }
}
// Undo puts each task back the way it was (they may not all have had the same value)
async function tkBulkUndo(kind, prev){
  const f = TK_BULK[kind], by = new Map();
  prev.forEach(([id, was, notified]) => { const k = (was === null ? '\u0000' : was) + (kind === 'assignee' ? '|' + !!notified : ''); by.set(k, (by.get(k) || []).concat([[id, was, notified]])); });
  let bad = null;
  for(const list of by.values()){
    const [, was, notified] = list[0], row = { [f.col]: was };
    if(kind === 'assignee') row.assignee_notified = !!notified;
    const { error } = await supabaseClient.from('tasks').update(row).in('id', list.map(x => x[0]));
    if(error) bad = error;
  }
  await tkBulkAfter();
  bad ? showToast('error', 'Couldn’t undo it all', bad.message) : showToast('success', 'Undone', `${prev.length === 1 ? 'The task is' : `${prev.length} tasks are`} back as they were.`);
}
// Completed: each as Mark Done does it (the work is logged for its client, whoever gave it is told),
// without asking for the time it took. Only the person a task is for completes it.
async function tkBulkComplete(ps){
  const ok = ps.filter(t => t.assigneeId === currentUser.id), left = ps.filter(t => t.assigneeId !== currentUser.id);
  if(!ok.length){ showToast('info', 'Nothing completed', tkLeftWords(left, true).trim()); return; }
  const prev = [];
  for(const t of ok){ const was = t.status; if(await finishTask(t.id, '', null, { quiet: true })) prev.push([t.id, was]); }
  prev.forEach(([id]) => tkSel && tkSel.delete(id));
  renderTasks();
  if(!prev.length) return;
  const logged = ok.some(t => t.clientId && prev.some(([id]) => id === t.id));
  showToast('success', `${tkN(prev.length)} completed`, `${logged ? 'Logged to Past Improvements.' : ''}${tkLeftWords(left, true)}`.trim(), { action: 'Undo', onAction: async () => {
    const by = new Map(); prev.forEach(([id, was]) => by.set(was, (by.get(was) || []).concat(id)));
    let bad = null;
    for(const [was, ids] of by){ const { error } = await supabaseClient.from('tasks').update({ status: was, completed_at: null }).in('id', ids); if(error) bad = error; }
    if(!bad && typeof syncWaItemsForTask === 'function') for(const [id] of prev) await syncWaItemsForTask(id, 'open');
    await tkBulkAfter();
    bad ? showToast('error', 'Couldn’t undo it all', bad.message) : showToast('success', 'Undone', `${prev.length === 1 ? 'The task is' : `${prev.length} tasks are`} open again.`);
  } });
}
// Cancel Tasks: removed for both of you, as cancelling one is. It asks first.
async function tkBulkCancel(){
  const ps = tkPicked(), ok = ps.filter(tkMine), left = ps.filter(t => !tkMine(t));
  if(!ok.length) return;
  const k = ok.length;
  if(!(await confirmDialog(`Cancel ${k === 1 ? `“${ok[0].title}”` : `${k} tasks`}? This removes ${k === 1 ? 'it' : 'them'} for both of you.${left.length ? ` ${left.length} you didn’t give stay as they are.` : ''}`, { confirmLabel: k === 1 ? 'Cancel Task' : `Cancel ${k} Tasks`, cancelLabel: 'Never Mind', destructive: true }))) return;
  const ids = ok.map(t => t.id);
  const { error } = await supabaseClient.from('tasks').update({ cancelled_at: new Date().toISOString() }).in('id', ids);
  if(error){ showToast('error', 'Nothing cancelled', error.message); return; }
  if(typeof syncWaItemsForTask === 'function') for(const id of ids) await syncWaItemsForTask(id, 'unlink');
  // cancelled for both of you, so off the calendar too
  await supabaseClient.from('calendar_events').delete().in('related_task_id', ids);
  if(typeof loadCalendarEvents === 'function') await loadCalendarEvents();
  ids.forEach(id => tkSel && tkSel.delete(id));
  await tkBulkAfter();
  showToast('success', `${tkN(k)} cancelled`, `Removed for both of you.${left.length ? ` ${left.length} you didn’t give ${left.length === 1 ? 'is' : 'are'} still there.` : ''}`);
  const by = new Map();
  ok.forEach(t => { if(t.assigneeId !== currentUser.id) by.set(t.assigneeId, (by.get(t.assigneeId) || []).concat(t)); });
  by.forEach((ts, uid) => sendNotification(uid, 'task_cancelled', ts.length === 1 ? 'Task cancelled' : `${ts.length} tasks cancelled`, ts.length === 1 ? `${myName() || 'Someone'} cancelled “${ts[0].title}”.` : `${myName() || 'Someone'} cancelled ${ts.slice(0, 3).map(t => `“${t.title}”`).join(', ')}${ts.length > 3 ? '…' : ''}.`, 'tasks', ts.length === 1 ? ts[0].id : null));
}
