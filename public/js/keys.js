// Keyboard-first task navigation in a project's list and board views.
// J / K or the arrow keys move the selection, Enter opens the task, Space or
// Ctrl+Enter completes it, Ctrl+Up / Ctrl+Down (Cmd on a Mac) moves it.
// Loaded after app.js. The selected task id lives in kbTaskId (app.js), so the
// selection survives the row rebuilds that render() does.

// The task rows (or board cards) that are on screen right now, in order
function navItems() {
  if (state.page !== 'project') return [];
  const root = state.view === 'list' ? $('task-list') : state.view === 'board' ? $('board-view') : null;
  if (!root || root.hidden) return [];
  const selector = state.view === 'list' ? '.task-row[data-task-id]' : '.card[data-task-id]';
  return [...root.querySelectorAll(selector)].filter((el) => el.offsetParent !== null);
}

function itemFor(id) {
  return navItems().find((el) => Number(el.dataset.taskId) === id) || null;
}

// Mark `id` as selected and move focus to its row
function selectTask(id, { open = false } = {}) {
  kbTaskId = id;
  for (const el of document.querySelectorAll('.kb-selected')) {
    el.classList.remove('kb-selected');
    el.tabIndex = -1;
  }
  if (open && state.openTaskId !== id) openDetail(id); // re-renders the rows
  const el = itemFor(id);
  if (!el) return;
  el.classList.add('kb-selected');
  el.tabIndex = 0;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// After an action that re-rendered the rows: focus the selection again, or the
// row that took its place if it went away (for example hidden after completing)
function reselect(fallbackIndex) {
  if (itemFor(kbTaskId)) return selectTask(kbTaskId);
  const items = navItems();
  if (!items.length) { kbTaskId = null; return; }
  const el = items[Math.min(Math.max(fallbackIndex, 0), items.length - 1)];
  selectTask(Number(el.dataset.taskId));
}

function isTyping(target) {
  return !!target.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');
}

// Move the selected task one step up or down, across section borders too
function moveSelected(dir) {
  const task = state.tasks.find((t) => t.id === kbTaskId);
  const el = itemFor(kbTaskId);
  if (!task || !el) return;
  const group = el.closest('[data-drop-section]');
  const rows = [...group.querySelectorAll('[data-task-id]')].filter((r) => r.offsetParent !== null);
  const i = rows.indexOf(el);
  const idOf = (r) => (r ? Number(r.dataset.taskId) : null);

  if (dir < 0 && i > 0) return moveTask(task, task.section_id, idOf(rows[i - 1]), { undo: false });
  if (dir > 0 && i < rows.length - 1) return moveTask(task, task.section_id, idOf(rows[i + 2]), { undo: false });

  // At the top or bottom of its section: go to the end of the section above,
  // or the start of the section below
  const groups = [...group.parentElement.querySelectorAll(':scope > [data-drop-section]')].filter((g) => !g.hidden);
  const other = groups[groups.indexOf(group) + dir];
  if (!other) return;
  const sectionId = Number(other.dataset.dropSection);
  const first = other.querySelector('[data-task-id]');
  return moveTask(task, sectionId, dir < 0 ? null : idOf(first));
}

document.addEventListener('keydown', async (e) => {
  if (e.defaultPrevented || e.altKey || isTyping(e.target)) return;
  if (document.querySelector('.modal-backdrop, .menu, #palette:not([hidden])')) return;
  const items = navItems();
  if (!items.length) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key;
  const onButton = !!e.target.closest?.('button, a[href], [role="button"]') && !e.target.matches?.('[data-task-id]');
  const selected = kbTaskId && itemFor(kbTaskId);
  const index = selected ? items.indexOf(selected) : -1;

  // J / K and Down / Up: move the selection (keeps the open task in step)
  // Arrow keys only act when focus is not somewhere else that uses them (sidebar, top bar)
  const arrowsOk = e.target === document.body || e.target === document.documentElement
    || !!e.target.closest?.('#task-list, #board-view, #detail');
  if ((key === 'ArrowUp' || key === 'ArrowDown') && !arrowsOk) return;
  const step = !mod && !e.shiftKey && ((key === 'j' || key === 'J' || key === 'ArrowDown') ? 1 : (key === 'k' || key === 'K' || key === 'ArrowUp') ? -1 : 0);
  if (step) {
    e.preventDefault();
    const next = index === -1 ? (step > 0 ? 0 : items.length - 1) : Math.min(Math.max(index + step, 0), items.length - 1);
    selectTask(Number(items[next].dataset.taskId), { open: !!state.openTaskId });
    return;
  }
  if (!selected) return;
  const task = state.tasks.find((t) => t.id === kbTaskId);
  if (!task) return;

  // Ctrl+Up / Ctrl+Down (Cmd on a Mac): move the task
  if (mod && !e.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')) {
    e.preventDefault();
    if (isSorted()) { toast('The list is sorted. Pick "Sort: Manual" to reorder tasks.'); return; }
    await moveSelected(key === 'ArrowUp' ? -1 : 1);
    reselect(index);
    return;
  }
  // Space or Ctrl+Enter: complete / reopen (with Undo)
  if ((key === ' ' && !mod && !onButton) || (key === 'Enter' && mod)) {
    e.preventDefault();
    try { await toggleComplete(task); } catch {}
    reselect(index);
    return;
  }
  // Enter: open the task
  if (key === 'Enter' && !mod && !e.shiftKey && !onButton) {
    e.preventDefault();
    openDetail(task.id);
    selectTask(task.id); // focus stays on the row, so J / K keep working; Esc closes
  }
});

// render() rebuilds the rows, which drops focus. If the selected row had focus
// (or focus was lost to the page), put it back on the new row.
const renderWithoutFocus = render;
render = function renderKeepingFocus(...args) {
  const active = document.activeElement;
  const hadRowFocus = !!active?.matches?.('[data-task-id]') && Number(active.dataset.taskId) === kbTaskId;
  const result = renderWithoutFocus.apply(this, args);
  if (hadRowFocus && !document.activeElement?.matches?.('[data-task-id]')) {
    const el = itemFor(kbTaskId);
    if (el) el.focus({ preventScroll: true });
  }
  return result;
};

// Esc closes the task panel (app.js); then focus goes back to the task's row
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !state.openTaskId) return;
  if (document.querySelector('.modal-backdrop, .menu, #palette:not([hidden])')) return;
  const id = state.openTaskId;
  setTimeout(() => {
    // Not when something opened in the meantime (Ctrl+K right after Esc): it keeps the focus
    if (document.querySelector('.modal-backdrop, .menu, #palette:not([hidden])')) return;
    if (!state.openTaskId && itemFor(id)) selectTask(id);
  }, 0);
}, true);
