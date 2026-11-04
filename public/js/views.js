// Saved views: name the current view type + filters + sort of a project and get it
// back later. Each person has their own per project; one can be the default, which
// opens whenever the project opens. The "Views" button in the filter bar has the menu.
// Loaded after filters.js and app.js. Uses filters, sortMode, setFilters, currentFilters,
// clearFilters (filters.js), setView, VIEWS and showProject (app.js).

let savedViews = [];           // this person's saved views of the open project
let savedViewsProject = null;  // the project they belong to
let activeViewId = null;       // the saved view in use, if any
const SAVED_VIEW_TYPES_UI = ['list', 'board', 'calendar', 'timeline'];
const MAX_VIEW_NAME_UI = 60;

function activeSavedView() {
  return savedViews.find((v) => v.id === activeViewId) || null;
}

// True when the screen no longer matches the active saved view
function savedViewEdited(v = activeSavedView()) {
  if (!v) return false;
  const same = JSON.stringify(Object.entries(v.filters || {}).sort()) === JSON.stringify(Object.entries(currentFilters()).sort());
  return !same || v.sort !== sortMode || v.view !== state.view;
}

// Called from renderFilterBar(): the button shows the active view's name
function updateViewsButton() {
  const btn = document.getElementById('views-btn');
  if (!btn) return;
  const v = activeSavedView();
  document.getElementById('views-btn-label').textContent = v ? (savedViewEdited(v) ? `${v.name} (edited)` : v.name) : 'Views';
  btn.classList.toggle('on', !!v);
}

// Show a saved view: its view type, filters and sort
function applySavedView(v) {
  activeViewId = v.id;
  setFilters(v.filters || {});
  sortMode = knownSort(v.sort) ? v.sort : 'manual'; // built-in or a custom field sort (filters.js)
  const view = SAVED_VIEW_TYPES_UI.includes(v.view) ? v.view : 'list';
  if (view !== state.view && VIEWS.includes(view)) {
    // A project's saved view should not change the "last view" other projects open with
    let stored = null;
    try { stored = localStorage.getItem('view'); } catch {}
    setView(view);
    try { if (stored) localStorage.setItem('view', stored); } catch {}
  } else {
    render();
  }
}

// Back to the plain project: no filters, manual order
function resetView() {
  activeViewId = null;
  sortMode = 'manual';
  clearFilters();
}

async function loadSavedViews(projectId) {
  const list = await api(`/api/projects/${projectId}/views`);
  if (state.projectId === projectId) {
    savedViews = list;
    savedViewsProject = projectId;
    if (activeViewId && !list.some((v) => v.id === activeViewId)) activeViewId = null;
  }
  return list;
}

// Opening another project starts clean (filters like section and assignee belong to
// one project), then puts that project's default saved view in place
const showProjectBeforeViews = showProject;
showProject = async function showProjectWithViews(id, taskId) {
  const changed = id !== savedViewsProject;
  if (changed) {
    savedViewsProject = id;
    savedViews = [];
    activeViewId = null;
    sortMode = 'manual';
    clearFilters({ draw: false });
  }
  const viewsReady = changed ? api(`/api/projects/${id}/views`).catch(() => null) : null;
  const result = await showProjectBeforeViews(id, taskId);
  if (viewsReady) {
    const list = await viewsReady;
    if (list && state.projectId === id && state.page === 'project') {
      savedViews = list;
      const def = list.find((v) => v.is_default);
      if (def) applySavedView(def);
    }
  }
  updateViewsButton();
  return result;
};

// The project page was already showing before this file loaded: just fetch the list
if (state.page === 'project' && state.projectId && savedViewsProject !== state.projectId) {
  savedViewsProject = state.projectId;
  loadSavedViews(state.projectId).then(updateViewsButton).catch(() => {});
}

// ---------- Dialogs ----------

// One dialog for "Save as" and "Rename": a name field (and a default checkbox when saving)
function savedViewDialog({ title, name = '', withDefault = false, confirmText }) {
  return new Promise((resolve) => {
    const { body, close } = openModal({ title, className: 'saved-view-modal' });
    let done = false;
    const finish = (value) => { if (done) return; done = true; close(); resolve(value); };
    const form = make('form', 'saved-view-form');
    const label = make('label', 'field-label', 'Name');
    const input = make('input');
    input.type = 'text';
    input.maxLength = MAX_VIEW_NAME_UI;
    input.required = true;
    input.value = name;
    input.placeholder = 'For example: My open tasks';
    input.id = `saved-view-name-${Date.now()}`;
    label.htmlFor = input.id;
    form.append(label, input);
    let check = null;
    if (withDefault) {
      const row = make('label', 'saved-view-default');
      check = make('input');
      check.type = 'checkbox';
      row.append(check, make('span', '', 'Open this view when the project opens'));
      form.append(row);
    }
    const actions = make('div', 'modal-actions');
    const cancel = make('button', 'btn btn-ghost', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => finish(null));
    const ok = make('button', 'btn btn-primary', confirmText);
    ok.type = 'submit';
    actions.append(cancel, ok);
    form.append(actions);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const value = input.value.trim();
      if (!value) return;
      finish({ name: value, isDefault: !!check?.checked });
    });
    body.append(form);
    // A click outside or Esc closes the dialog without saving
    const observer = new MutationObserver(() => { if (!form.isConnected) { observer.disconnect(); finish(null); } });
    observer.observe(document.body, { childList: true });
    input.focus();
    input.select();
  });
}

async function saveCurrentView() {
  const projectId = state.projectId;
  const answer = await savedViewDialog({ title: 'Save view', withDefault: true, confirmText: 'Save view' });
  if (!answer || state.projectId !== projectId) return;
  const view = SAVED_VIEW_TYPES_UI.includes(state.view) ? state.view : 'list';
  const saved = await api(`/api/projects/${projectId}/views`, {
    method: 'POST',
    body: { name: answer.name, view, filters: currentFilters(), sort: sortMode, is_default: answer.isDefault },
  });
  if (saved.is_default) for (const v of savedViews) v.is_default = 0;
  savedViews.push(saved);
  savedViews.sort((a, b) => a.name.localeCompare(b.name));
  activeViewId = saved.id;
  updateViewsButton();
  toast(`Saved view "${saved.name}"`);
}

async function patchSavedView(v, changes) {
  const updated = await api(`/api/views/${v.id}`, { method: 'PATCH', body: changes });
  if (updated.is_default) for (const other of savedViews) other.is_default = other.id === updated.id ? 1 : 0;
  Object.assign(v, updated);
  updateViewsButton();
  return updated;
}

async function renameSavedView(v) {
  const answer = await savedViewDialog({ title: 'Rename view', name: v.name, confirmText: 'Rename' });
  if (!answer || answer.name === v.name) return;
  await patchSavedView(v, { name: answer.name });
  savedViews.sort((a, b) => a.name.localeCompare(b.name));
  toast(`Renamed to "${v.name}"`);
}

async function deleteSavedView(v) {
  const sure = await confirmDialog({ title: `Delete "${v.name}"?`, message: 'Only this saved view is deleted. No tasks are changed.', confirmText: 'Delete view' });
  if (!sure) return;
  await api(`/api/views/${v.id}`, { method: 'DELETE' });
  savedViews = savedViews.filter((x) => x.id !== v.id);
  if (activeViewId === v.id) activeViewId = null;
  updateViewsButton();
  toast(`Deleted view "${v.name}"`);
}

// ---------- Menu ----------

async function openViewsMenu(btn) {
  const projectId = state.projectId;
  if (savedViewsProject !== projectId || !savedViews.length) {
    try { await loadSavedViews(projectId); } catch { return; }
    if (state.projectId !== projectId) return;
  }
  const active = activeSavedView();
  const items = savedViews.map((v) => ({
    label: v.name + (v.id === activeViewId ? ' ✓' : ''),
    hint: v.is_default ? 'Default' : '',
    onClick: () => applySavedView(v),
  }));
  if (!items.length) {
    const empty = make('p', 'menu-empty', 'No saved views yet. Set filters and a sort, then save them here.');
    items.push({ element: empty });
  }
  items.push('separator', { label: 'Save current view as...', onClick: saveCurrentView });
  if (active) {
    if (savedViewEdited(active)) {
      items.push({
        label: `Update "${active.name}"`,
        hint: 'with what you see now',
        onClick: () => patchSavedView(active, {
          view: SAVED_VIEW_TYPES_UI.includes(state.view) ? state.view : 'list', filters: currentFilters(), sort: sortMode,
        }).then(() => toast(`Updated "${active.name}"`)).catch(() => {}),
      });
    }
    items.push(
      { label: `Rename "${active.name}"...`, onClick: () => renameSavedView(active).catch(() => {}) },
      active.is_default
        ? { label: 'Stop opening it by default', onClick: () => patchSavedView(active, { is_default: false }).then(() => toast('No default view for this project')).catch(() => {}) }
        : { label: 'Make it the default', onClick: () => patchSavedView(active, { is_default: true }).then(() => toast(`"${active.name}" opens by default`)).catch(() => {}) },
      { label: `Delete "${active.name}"`, danger: true, onClick: () => deleteSavedView(active).catch(() => {}) },
    );
  }
  if (active || filtersActive() || sortMode !== 'manual') {
    items.push('separator', { label: 'Reset to all tasks', hint: 'no filters, manual order', onClick: resetView });
  }
  openMenu(btn, items, { align: 'right', className: 'views-menu' });
}

document.getElementById('views-btn').addEventListener('click', (e) => openViewsMenu(e.currentTarget));
