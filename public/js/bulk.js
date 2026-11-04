// Multi-select and bulk edit in a project's list and board views.
// Ctrl+click (Cmd on a Mac) adds or removes a task, Shift+click selects a range,
// Shift+J / Shift+K (or Shift+arrows) grow the selection from the keyboard, Esc clears.
// The round box that shows on hover does the same as Ctrl+click.
// With 2 or more tasks selected, a bar at the bottom offers the bulk actions. Every
// action is one request (POST /api/tasks/bulk) and gets one Undo toast.
// Loaded after keys.js. Uses navItems, itemFor, selectTask, isTyping (keys.js) and
// the state, api, undo and delete helpers from app.js.

const bulkSel = new Set(); // ids of the selected tasks
let bulkAnchor = null;     // where a Shift range starts
let bulkBusy = false;      // a bulk request is on its way

function bulkView() {
  return state.page === 'project' && (state.view === 'list' || state.view === 'board');
}

function bulkTasksSelected() {
  return [...bulkSel].map((id) => state.tasks.find((t) => t.id === id)).filter(Boolean);
}

function clearBulk({ focus = false } = {}) {
  if (!bulkSel.size && bulkAnchor === null) return;
  bulkSel.clear();
  bulkAnchor = null;
  paintBulk();
  if (focus && kbTaskId && itemFor(kbTaskId)) selectTask(kbTaskId);
}

// The ids between two tasks, in screen order (both included)
function bulkRange(fromId, toId) {
  const ids = navItems().map((el) => Number(el.dataset.taskId));
  let a = ids.indexOf(fromId);
  const b = ids.indexOf(toId);
  if (b === -1) return [];
  if (a === -1) a = b;
  return ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

// Ctrl+click or the hover box: add or remove one task
function bulkToggle(id) {
  // Starting a selection: the task you were on (open or keyboard-selected) counts too
  if (!bulkSel.size && kbTaskId && kbTaskId !== id && itemFor(kbTaskId)) bulkSel.add(kbTaskId);
  if (bulkSel.has(id)) bulkSel.delete(id);
  else bulkSel.add(id);
  bulkAnchor = id;
  selectTask(id);
  paintBulk();
}

// Shift+click or Shift+J / K: select from the anchor to `id`
function bulkSelectRange(id, { add = false } = {}) {
  const from = bulkAnchor ?? kbTaskId ?? id;
  if (!add) bulkSel.clear();
  for (const each of bulkRange(from, id)) bulkSel.add(each);
  bulkAnchor = from;
  selectTask(id);
  paintBulk();
}

// ---------- Clicks ----------

// Capture phase, so a Ctrl / Shift click never also opens the task
document.addEventListener('click', (e) => {
  if (!bulkView()) return;
  const item = e.target.closest?.('#task-list .task-row[data-task-id], #board-view .card[data-task-id]');
  if (!item || e.target.closest('.check')) return;
  const pick = !!e.target.closest('.bulk-pick');
  const mod = e.ctrlKey || e.metaKey;
  if (!pick && !mod && !e.shiftKey) {
    // A plain click opens the task, as before, and ends a multi-selection
    if (bulkSel.size) { bulkSel.clear(); bulkAnchor = null; }
    return;
  }
  e.preventDefault();
  e.stopPropagation();
  const id = Number(item.dataset.taskId);
  if (e.shiftKey) bulkSelectRange(id, { add: mod });
  else bulkToggle(id);
}, true);

// Shift+click would otherwise select the text between the two rows
document.addEventListener('mousedown', (e) => {
  if (e.shiftKey && bulkView() && e.target.closest?.('#task-list .task-row[data-task-id], #board-view .card[data-task-id]')) e.preventDefault();
}, true);

// ---------- Keys ----------

document.addEventListener('keydown', (e) => {
  if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  if (!bulkView() || isTyping(e.target) || document.querySelector('.modal-backdrop, .menu, #palette:not([hidden])')) return;
  const key = e.key;
  const step = (key === 'J' || key === 'j' || key === 'ArrowDown') ? 1 : (key === 'K' || key === 'k' || key === 'ArrowUp') ? -1 : 0;
  if (!step) return;
  const arrowsOk = e.target === document.body || e.target === document.documentElement
    || !!e.target.closest?.('#task-list, #board-view, #detail');
  if (key.startsWith('Arrow') && !arrowsOk) return;
  const items = navItems();
  if (!items.length) return;
  e.preventDefault();
  const ids = items.map((el) => Number(el.dataset.taskId));
  const index = ids.indexOf(kbTaskId);
  if (index === -1) { selectTask(ids[step > 0 ? 0 : ids.length - 1]); bulkAnchor = kbTaskId; return; }
  if (!bulkSel.size) bulkAnchor = kbTaskId;
  const next = ids[Math.min(Math.max(index + step, 0), ids.length - 1)];
  bulkSelectRange(next);
});

// Esc clears the selection first (before it closes the task panel). Window capture
// runs before the document listeners, and menus and dialogs keep their own Esc.
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !bulkSel.size) return;
  if (document.querySelector('.modal-backdrop, .menu, #palette:not([hidden])')) return;
  if (isTyping(e.target)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  clearBulk({ focus: true });
}, true);

// ---------- Drawing ----------

const bulkBar = make('div', 'bulk-bar');
bulkBar.hidden = true;
bulkBar.setAttribute('role', 'toolbar');
bulkBar.setAttribute('aria-label', 'Bulk actions for the selected tasks');
const bulkCount = make('span', 'bulk-count');
bulkCount.setAttribute('aria-live', 'polite');

function bulkButton(label, onClick, { menu = false, danger = false, title = '' } = {}) {
  const btn = make('button', 'bulk-btn' + (danger ? ' danger' : ''), label);
  btn.type = 'button';
  if (title) btn.title = title;
  if (menu) {
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
  }
  btn.addEventListener('click', () => onClick(btn));
  return btn;
}

const bulkCompleteBtn = bulkButton('Complete', () => bulkComplete());
const bulkClearBtn = bulkButton('×', () => clearBulk({ focus: true }), { title: 'Clear selection (Esc)' });
bulkClearBtn.classList.add('bulk-clear');
bulkClearBtn.setAttribute('aria-label', 'Clear selection');
bulkBar.append(
  bulkCount,
  bulkCompleteBtn,
  bulkButton('Section', bulkSectionMenu, { menu: true, title: 'Move to section' }),
  bulkButton('Assign', bulkAssignMenu, { menu: true }),
  bulkButton('Due date', bulkDueMenu, { menu: true }),
  bulkButton('Priority', bulkPriorityMenu, { menu: true }),
  bulkButton('Add tag', bulkTagMenu, { menu: true }),
  bulkButton('Delete', () => bulkDelete(), { danger: true }),
  bulkClearBtn,
);
document.body.append(bulkBar);

// Left / Right move between the bar's buttons (toolbar pattern); Tab works too
bulkBar.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const buttons = [...bulkBar.querySelectorAll('button')];
  const i = buttons.indexOf(document.activeElement);
  if (i === -1) return;
  e.preventDefault();
  buttons[(i + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length].focus();
});

// After every render: drop ids that are gone or filtered out, mark the selected rows,
// and show or hide the bar
function paintBulk() {
  if (!bulkView()) {
    bulkSel.clear();
    bulkAnchor = null;
  } else {
    const shown = new Set(visibleTasks().map((t) => t.id));
    for (const id of bulkSel) if (!shown.has(id)) bulkSel.delete(id);
  }
  const root = state.view === 'board' ? $('board-view') : $('task-list');
  if (bulkView()) {
    for (const el of root.querySelectorAll('.task-row[data-task-id], .card[data-task-id]')) {
      const on = bulkSel.has(Number(el.dataset.taskId));
      el.classList.toggle('multi-selected', on);
      let pick = el.querySelector(':scope > .bulk-pick, :scope > .card-top > .bulk-pick');
      if (!pick) {
        pick = make('button', 'bulk-pick');
        pick.type = 'button';
        pick.tabIndex = -1; // the keyboard uses Shift+J / K instead
        pick.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
        if (el.classList.contains('card')) el.append(pick);
        else el.prepend(pick);
      }
      pick.title = on ? 'Remove from selection' : `Select (or ${MOD_KEY}+click)`;
      pick.setAttribute('aria-label', pick.title);
      pick.setAttribute('aria-pressed', String(on));
    }
  }
  document.body.classList.toggle('bulk-selecting', bulkSel.size > 0);

  const show = bulkView() && bulkSel.size >= 2;
  const wasHidden = bulkBar.hidden;
  bulkBar.hidden = !show;
  document.body.classList.toggle('bulk-bar-on', show);
  if (!show) {
    if (!wasHidden && openMenuState && bulkBar.contains(openMenuState.anchor)) closeMenu();
    return;
  }
  const tasks = bulkTasksSelected();
  bulkCount.textContent = `${tasks.length} selected`;
  const allDone = tasks.length > 0 && tasks.every((t) => t.completed);
  bulkCompleteBtn.textContent = allDone ? 'Mark incomplete' : 'Complete';
  for (const btn of bulkBar.querySelectorAll('button')) btn.disabled = bulkBusy && btn !== bulkClearBtn;
  document.body.style.setProperty('--bulk-bar-h', `${bulkBar.offsetHeight}px`);
}

// render() redraws rows and cards; paint the selection on the new ones
const renderBeforeBulk = render;
render = function renderWithSelection(...args) {
  const result = renderBeforeBulk.apply(this, args);
  paintBulk();
  return result;
};
window.addEventListener('resize', () => { if (!bulkBar.hidden) document.body.style.setProperty('--bulk-bar-h', `${bulkBar.offsetHeight}px`); });

// ---------- Actions ----------

const bulkPlural = (n) => `${n} task${n === 1 ? '' : 's'}`;

// Put the server's copies of the tasks into state.tasks
function bulkMerge(list) {
  for (const fresh of list || []) {
    const task = state.tasks.find((t) => t.id === fresh.id);
    if (task) Object.assign(task, fresh);
  }
}

// Send one bulk request and redraw. `reload` fetches the whole project again
// (completing can run rules and create the next copy of repeating tasks).
async function bulkSend(ids, action, value, { reload = false } = {}) {
  const projectId = state.projectId;
  const result = await api('/api/tasks/bulk', { method: 'POST', body: { taskIds: ids, action, value } });
  if (state.projectId === projectId && state.page === 'project') {
    if (reload) await loadProjectData();
    else { bulkMerge(result?.tasks); render(); }
    if (state.openTaskId && ids.includes(state.openTaskId) && openTask()) fillDetail(openTask());
  }
  refreshCounts();
  return result;
}

// Runs one bulk action and offers one Undo for all of it.
// undoRows(snapshot) returns { action, value, ids } that puts things back, or null.
async function bulkRun(action, value, message, undoRows, { reload = false } = {}) {
  const tasks = bulkTasksSelected();
  if (!tasks.length || bulkBusy) return;
  const snapshot = tasks.map((t) => ({
    id: t.id, completed: t.completed, section_id: t.section_id, position: t.position, assignee_id: t.assignee_id ?? null,
    due_date: t.due_date ?? null, start_date: t.start_date ?? null, priority: t.priority ?? null, repeat: t.repeat ?? null,
    tag_ids: [...(t.tag_ids || [])],
  }));
  const ids = tasks.map((t) => t.id);
  bulkBusy = true;
  paintBulk();
  try {
    await bulkSend(ids, action, value, { reload });
  } catch {
    return; // api() already showed the error
  } finally {
    bulkBusy = false;
    paintBulk();
  }
  const undo = undoRows(snapshot);
  if (!undo || !undo.ids.length) { toast(message); return; }
  undoToast(message, {
    onUndo: () => bulkSend(undo.ids, undo.action, undo.value, { reload: undo.reload }).catch(() => {}),
  });
}

// Undo by putting one field back on the tasks where it changed
function restoreOf(field, rows, reload = false) {
  return rows.length ? { action: 'restore', value: { field, rows }, ids: rows.map((r) => r.id), reload } : null;
}

function bulkComplete() {
  const tasks = bulkTasksSelected();
  const done = !tasks.every((t) => t.completed); // all done already: reopen them
  const n = tasks.length;
  bulkRun('complete', done, done ? `Completed ${bulkPlural(n)}` : `Reopened ${bulkPlural(n)}`, (snap) => restoreOf('completed',
    // A repeating task already made its next copy, so it stays done (same as one task)
    snap.filter((s) => (done ? !s.completed && !s.repeat : s.completed)).map((s) => ({ id: s.id, completed: s.completed ? 1 : 0 })),
    true), { reload: true });
}

function bulkSectionMenu(btn) {
  openMenu(btn, state.sections.map((section) => ({
    label: section.name,
    onClick: () => bulkRun('section', section.id, `Moved ${bulkPlural(bulkSel.size)} to ${section.name}`, (snap) => restoreOf('section',
      snap.map((s) => ({ id: s.id, section_id: s.section_id, position: s.position })))),
  })), { className: 'bulk-menu' });
}

async function bulkAssignMenu(btn) {
  let members = [];
  try { members = (await loadMembers(state.projectId)).members; } catch { return; }
  const assign = (id, name) => bulkRun('assign', id, id ? `Assigned ${bulkPlural(bulkSel.size)} to ${name}` : `Unassigned ${bulkPlural(bulkSel.size)}`,
    (snap) => restoreOf('assignee', snap.filter((s) => s.assignee_id !== id).map((s) => ({ id: s.id, assignee_id: s.assignee_id }))));
  const me = members.find((m) => m.id === state.user.id);
  const others = members.filter((m) => m.id !== state.user.id);
  openMenu(btn, [
    ...(me ? [{ label: `${me.name} (you)`, onClick: () => assign(me.id, 'you') }] : []),
    ...others.map((m) => ({ label: m.name, onClick: () => assign(m.id, m.name) })),
    'separator',
    { label: 'Unassigned', onClick: () => assign(null) },
  ], { className: 'bulk-menu' });
}

function bulkSetDue(due) {
  bulkRun('due', due, due ? `Due date set to ${formatDue(due)} for ${bulkPlural(bulkSel.size)}` : `Due date removed from ${bulkPlural(bulkSel.size)}`,
    (snap) => restoreOf('due', snap.filter((s) => s.due_date !== due || s.start_date)
      .map((s) => ({ id: s.id, due_date: s.due_date, start_date: s.start_date }))));
}

function bulkDueMenu(btn) {
  const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dateKey(d); };
  openMenu(btn, [
    { label: 'Today', onClick: () => bulkSetDue(inDays(0)) },
    { label: 'Tomorrow', onClick: () => bulkSetDue(inDays(1)) },
    { label: 'In a week', onClick: () => bulkSetDue(inDays(7)) },
    { label: 'Pick a date...', onClick: () => bulkPickDate() },
    'separator',
    { label: 'No due date', onClick: () => bulkSetDue(null) },
  ], { className: 'bulk-menu' });
}

// A small dialog with a date field (keeps the date input usable with the keyboard)
function bulkPickDate() {
  const { body, close } = openModal({ title: `Due date for ${bulkPlural(bulkSel.size)}`, className: 'bulk-date-modal' });
  const form = make('form', 'bulk-date-form');
  const input = make('input');
  input.type = 'date';
  input.required = true;
  input.setAttribute('aria-label', 'Due date');
  const actions = make('div', 'modal-actions');
  const cancel = make('button', 'btn btn-ghost', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', close);
  const ok = make('button', 'btn btn-primary', 'Set date');
  ok.type = 'submit';
  actions.append(cancel, ok);
  form.append(input, actions);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!input.value) return;
    const due = input.value;
    close();
    bulkSetDue(due);
  });
  body.append(form);
  input.focus();
}

function bulkPriorityMenu(btn) {
  const set = (priority, label) => bulkRun('priority', priority,
    priority ? `Priority set to ${label} for ${bulkPlural(bulkSel.size)}` : `Priority removed from ${bulkPlural(bulkSel.size)}`,
    (snap) => restoreOf('priority', snap.filter((s) => s.priority !== priority).map((s) => ({ id: s.id, priority: s.priority }))));
  openMenu(btn, [
    { label: 'High', onClick: () => set('high', 'High') },
    { label: 'Medium', onClick: () => set('medium', 'Medium') },
    { label: 'Low', onClick: () => set('low', 'Low') },
    'separator',
    { label: 'No priority', onClick: () => set(null) },
  ], { className: 'bulk-menu' });
}

function bulkTagMenu(btn) {
  if (!state.tags.length) {
    toast('No tags yet. Add one from a task first.');
    return;
  }
  openMenu(btn, state.tags.map((tag) => ({
    label: tag.name,
    onClick: () => bulkRun('tag', tag.id, `Tag "${tag.name}" added to ${bulkPlural(bulkSel.size)}`, (snap) => {
      const ids = snap.filter((s) => !s.tag_ids.includes(tag.id)).map((s) => s.id);
      return ids.length ? { action: 'untag', value: tag.id, ids } : null;
    }),
  })), { className: 'bulk-menu' });
}

// Same as deleting one task: the tasks leave the screen now, and the request is only
// sent when the Undo toast expires (or the page changes). pendingDeletes (app.js)
// keeps them hidden from live refreshes until then.
function bulkDelete() {
  const tasks = bulkTasksSelected();
  if (!tasks.length) return;
  const ids = new Set(tasks.map((t) => t.id));
  state.tasks = state.tasks.filter((t) => !ids.has(t.id));
  bulkSel.clear();
  bulkAnchor = null;
  if (state.openTaskId && ids.has(state.openTaskId)) closeDetail(); else render();
  const entry = undoToast(`Deleted ${bulkPlural(tasks.length)}`, {
    onUndo: () => { for (const t of tasks) restoreDeleted(t); },
    onCommit: () => {
      const still = tasks.filter((t) => pendingDeletes.get(t.id)?.entry === entry);
      for (const t of still) pendingDeletes.delete(t.id);
      if (!still.length) return;
      api('/api/tasks/bulk', { method: 'POST', body: { taskIds: still.map((t) => t.id), action: 'delete' } })
        .then(refreshCounts)
        .catch(() => { for (const t of still) restoreDeleted(t); });
    },
  });
  for (const t of tasks) pendingDeletes.set(t.id, { task: t, entry });
}

// Help dialog (extras.js)
SHORTCUTS.push(
  [MOD_KEY + ' click', 'Add or remove a task from the selection'], ['Shift click', 'Select a range of tasks'],
  ['Shift J or Shift K', 'Grow the selection down or up (Shift ↓ / ↑ too)'], ['Esc', 'Clear the selection'],
);
