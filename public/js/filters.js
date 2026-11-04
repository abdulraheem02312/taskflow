// Search, filters and sorting: narrow down and order the tasks shown in List, Board,
// Calendar and Timeline. All filters combine with AND. Active filters also show as
// chips under the bar, each with its own remove button, plus "Clear all".
// Loaded before app.js. Uses state, $, make, render and dateKey from app.js
// (only inside functions, so the load order is safe).

// q: text, tag: tag id, priority: high/medium/low/none, due: overdue/today/week/none,
// assignee: 'me', 'none' or a user id, status: incomplete/completed ('' = all),
// section: a section id
const FILTER_FIELDS = ['q', 'tag', 'priority', 'due', 'assignee', 'status', 'section'];
const filters = { q: '', tag: '', priority: '', due: '', assignee: '', status: '', section: '' };
let filterTagsKey = null;     // the tags the tag dropdown was last built from
let filterSectionsKey = null; // the sections the section dropdown was last built from
let filterPeopleKey = null;   // the people the assignee dropdown was last built from

// List view order: 'manual' (drag order) or one of SORTS
let sortMode = 'manual';
const SORTS = {
  manual: 'Manual',
  due: 'Due date',
  priority: 'Priority',
  assignee: 'Assignee',
  created: 'Created',
  title: 'Title',
};

// The select element for each dropdown filter
const FILTER_SELECTS = {
  tag: 'filter-tag', priority: 'filter-priority', due: 'filter-due',
  assignee: 'filter-assignee', status: 'filter-status', section: 'filter-section',
};

// Custom field filters live in `filters` too, as cf_<field id> (see fields.js)
const isFieldKey = (key) => /^cf_\d+$/.test(key);
function fieldFilterKeys() {
  return Object.keys(filters).filter((key) => isFieldKey(key) && filters[key]);
}

function filtersActive() {
  return FILTER_FIELDS.some((key) => filters[key]) || fieldFilterKeys().length > 0;
}

// A sort the list knows: a built-in one, or cf_<id> of a sortable custom field
function knownSort(mode) {
  return !!SORTS[mode] || (typeof fieldSortable === 'function' && fieldSortable(mode));
}

// True while the list is in an order other than the manual one (dragging is off then)
function isSorted() {
  return state.view === 'list' && sortMode !== 'manual';
}

// The tasks the current filters let through (all tasks when no filter is set)
function visibleTasks() {
  return filtersActive() ? state.tasks.filter(matchesFilters) : state.tasks;
}

function matchesFilters(task) {
  if (filters.q) {
    // Search looks in the task name and its description
    const q = filters.q.toLowerCase();
    if (!task.title.toLowerCase().includes(q) && !(task.notes || '').toLowerCase().includes(q)) return false;
  }
  if (filters.tag && !task.tag_ids.includes(Number(filters.tag))) return false;
  if (filters.priority === 'none' && task.priority) return false;
  if (filters.priority && filters.priority !== 'none' && task.priority !== filters.priority) return false;
  if (filters.due && !matchesDue(task)) return false;
  if (filters.assignee === 'me' && task.assignee_id !== state.user?.id) return false;
  if (filters.assignee === 'none' && task.assignee_id) return false;
  if (filters.assignee && !['me', 'none'].includes(filters.assignee) && task.assignee_id !== Number(filters.assignee)) return false;
  if (filters.status === 'incomplete' && task.completed) return false;
  if (filters.status === 'completed' && !task.completed) return false;
  if (filters.section && task.section_id !== Number(filters.section)) return false;
  if (typeof matchesFieldFilters === 'function' && !matchesFieldFilters(task)) return false; // fields.js
  return true;
}

function matchesDue(task) {
  const due = task.due_date;
  if (filters.due === 'none') return !due;
  if (!due) return false;

  const today = dateKey(new Date());
  if (filters.due === 'overdue') return due < today && !task.completed;
  if (filters.due === 'today') return due === today;
  if (filters.due === 'week') {
    const end = new Date();
    end.setDate(end.getDate() + 6);
    return due >= today && due <= dateKey(end);
  }
  return true;
}

// ---------- Sorting ----------

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

// Tasks of one section in the chosen order (manual keeps the drag order)
function sortTasks(tasks) {
  if (state.view !== 'list' || sortMode === 'manual') return tasks;
  const manual = (a, b) => a.position - b.position || a.id - b.id;
  const last = (a, b) => (a === b ? 0 : a ? -1 : 1); // tasks without the value go last
  const by = {
    due: (a, b) => last(!!a.due_date, !!b.due_date) || (a.due_date || '').localeCompare(b.due_date || ''),
    priority: (a, b) => (PRIORITY_RANK[a.priority] ?? 3) - (PRIORITY_RANK[b.priority] ?? 3),
    assignee: (a, b) => last(!!a.assignee_name, !!b.assignee_name) || (a.assignee_name || '').localeCompare(b.assignee_name || ''),
    created: (a, b) => (b.created_at || '').localeCompare(a.created_at || '') || b.id - a.id, // newest first
    title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }),
  }[sortMode] || (typeof fieldCompare === 'function' ? fieldCompare(sortMode) : null); // custom field sort (fields.js)
  return by ? [...tasks].sort((a, b) => by(a, b) || manual(a, b)) : tasks;
}

function setSort(mode) {
  sortMode = knownSort(mode) ? mode : 'manual';
  $('list-sort').value = sortMode;
  render();
}

// ---------- Highlight ----------

// The task name with the searched text marked, built from text nodes (never innerHTML)
function highlight(text, query = filters.q) {
  const frag = document.createDocumentFragment();
  const q = query.toLowerCase();
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i === -1) {
    frag.append(text);
  } else {
    frag.append(text.slice(0, i), make('mark', '', text.slice(i, i + q.length)), text.slice(i + q.length));
  }
  return frag;
}

// ---------- Filter bar ----------

// Fill a dropdown again, keeping the chosen value if it still exists
function fillSelect(select, placeholder, options, field) {
  select.replaceChildren(new Option(placeholder, ''), ...options.map(([value, label]) => new Option(label, value)));
  if (filters[field] && !options.some(([value]) => String(value) === filters[field])) filters[field] = '';
  select.value = filters[field];
}

// The people tasks can be assigned to: project members (when loaded) plus anyone already assigned
function filterPeople() {
  const people = new Map();
  const cached = typeof membersCache !== 'undefined' ? membersCache.get(state.projectId) : null;
  for (const m of cached?.members || []) people.set(m.id, m.name);
  for (const t of state.tasks) if (t.assignee_id && !people.has(t.assignee_id)) people.set(t.assignee_id, t.assignee_name || 'Someone');
  if (state.user) people.delete(state.user.id); // "Me" has its own option
  return [...people].sort((a, b) => a[1].localeCompare(b[1]));
}

// Called by render(): keeps the dropdowns, chips, sort and result count up to date
function renderFilterBar() {
  // Rebuild a dropdown only when its options change, so an open dropdown isn't reset
  const tagKey = state.tags.map((t) => `${t.id}:${t.name}`).join(',');
  if (tagKey !== filterTagsKey) {
    filterTagsKey = tagKey;
    fillSelect($('filter-tag'), 'Tag', state.tags.map((t) => [String(t.id), t.name]), 'tag');
  }
  const sectionKey = `${state.projectId}|` + state.sections.map((s) => `${s.id}:${s.name}`).join(',');
  if (sectionKey !== filterSectionsKey && state.sections.length) {
    filterSectionsKey = sectionKey;
    fillSelect($('filter-section'), 'Section', state.sections.map((s) => [String(s.id), s.name]), 'section');
  }
  const people = filterPeople();
  const peopleKey = `${state.projectId}|` + people.map(([id, name]) => `${id}:${name}`).join(',');
  if (peopleKey !== filterPeopleKey) {
    filterPeopleKey = peopleKey;
    fillSelect($('filter-assignee'), 'Assignee',
      [['me', 'Me'], ['none', 'Unassigned'], ...people.map(([id, name]) => [String(id), name])], 'assignee');
  }
  // Members load in the background; draw again once they are here
  if (state.page === 'project' && state.projectId && typeof membersCache !== 'undefined' && !membersCache.has(state.projectId)) {
    const pid = state.projectId;
    loadMembers(pid).then(() => { if (state.projectId === pid && state.page === 'project') renderFilterBar(); }).catch(() => {});
  }

  for (const [field, id] of Object.entries(FILTER_SELECTS)) {
    if ($(id).value !== filters[field]) $(id).value = filters[field];
    $(id).classList.toggle('on', filters[field] !== '');
  }
  if ($('filter-search').value.trim() !== filters.q) $('filter-search').value = filters.q;
  if (typeof renderFieldFilters === 'function') renderFieldFilters(); // custom field dropdowns and sorts (fields.js)

  // Sorting is for the list view; while sorted, dragging and Ctrl+Up/Down are off
  $('list-sort').hidden = state.view !== 'list';
  $('list-sort').value = sortMode;
  $('list-sort').classList.toggle('on', sortMode !== 'manual');
  $('sort-hint').hidden = !isSorted();
  document.body.classList.toggle('list-sorted', isSorted());

  const active = filtersActive();
  $('filter-count').textContent = active ? `${visibleTasks().length} of ${state.tasks.length} tasks` : '';
  renderFilterChips();
  if (typeof updateViewsButton === 'function') updateViewsButton(); // views.js
}

// One chip per active filter, with a button that removes just that filter
function renderFilterChips() {
  const box = $('filter-chips');
  const chips = [];
  const label = (field) => {
    const select = $(FILTER_SELECTS[field]);
    return select?.selectedOptions[0]?.textContent || filters[field];
  };
  const names = { tag: 'Tag', priority: 'Priority', due: 'Due', assignee: 'Assignee', status: 'Status', section: 'Section' };
  for (const field of FILTER_FIELDS) {
    if (!filters[field]) continue;
    const text = field === 'q' ? `Search: "${filters.q}"` : `${names[field]}: ${label(field)}`;
    const chip = make('span', 'filter-chip');
    const remove = make('button', 'filter-chip-x', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove filter ${text}`);
    remove.addEventListener('click', () => {
      filters[field] = '';
      render();
      // Keep keyboard focus in the chip row
      (box.querySelector('.filter-chip-x') || $('filter-search')).focus();
    });
    chip.append(make('span', 'filter-chip-text', text), remove);
    chips.push(chip);
  }
  // Custom field filters: "Stage: Doing"
  for (const key of fieldFilterKeys()) {
    const text = typeof fieldFilterLabel === 'function' ? fieldFilterLabel(key) : key;
    const chip = make('span', 'filter-chip');
    const remove = make('button', 'filter-chip-x', '×');
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove filter ${text}`);
    remove.addEventListener('click', () => {
      delete filters[key];
      render();
      (box.querySelector('.filter-chip-x') || $('filter-search')).focus();
    });
    chip.append(make('span', 'filter-chip-text', text), remove);
    chips.push(chip);
  }
  const clear = $('filter-clear');
  box.replaceChildren(...chips, clear);
  clear.hidden = !chips.length;
  box.hidden = !chips.length || $('filter-bar').hidden;
}

// Reset every filter (render: false when the caller draws right after)
function clearFilters({ draw = true } = {}) {
  for (const key of FILTER_FIELDS) filters[key] = '';
  for (const key of Object.keys(filters)) if (isFieldKey(key)) delete filters[key];
  document.getElementById('filter-search').value = '';
  for (const id of Object.values(FILTER_SELECTS)) document.getElementById(id).value = '';
  if (draw) render();
}

// Put a saved set of filters in place (unknown keys are ignored)
function setFilters(values = {}) {
  for (const key of FILTER_FIELDS) filters[key] = values[key] ? String(values[key]) : '';
  for (const key of Object.keys(filters)) if (isFieldKey(key)) delete filters[key];
  for (const [key, value] of Object.entries(values || {})) if (isFieldKey(key) && value) filters[key] = String(value);
}

// A copy of the current filters with only the set ones
function currentFilters() {
  const out = {};
  for (const key of FILTER_FIELDS) if (filters[key]) out[key] = filters[key];
  for (const key of fieldFilterKeys()) out[key] = filters[key];
  return out;
}

// ---------- Events ----------

const searchInput = document.getElementById('filter-search');

searchInput.addEventListener('input', () => {
  filters.q = searchInput.value.trim();
  render();
});

searchInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  e.stopPropagation(); // don't also close the task panel
  if (searchInput.value) {
    searchInput.value = '';
    filters.q = '';
    render();
  } else {
    searchInput.blur();
  }
});

for (const [field, id] of Object.entries(FILTER_SELECTS)) {
  document.getElementById(id).addEventListener('change', (e) => {
    filters[field] = e.target.value;
    render();
  });
}

document.getElementById('list-sort').addEventListener('change', (e) => setSort(e.target.value));
document.getElementById('filter-clear').addEventListener('click', () => clearFilters());

// Press "/" anywhere (while not typing): in a project it searches that project,
// on Home and My Tasks it opens the search palette for everything
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
  e.preventDefault();
  if (state.page === 'project') searchInput.focus();
  else openPalette();
});
