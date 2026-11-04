// Custom fields: a project's own extra task fields (text, number, single select, date,
// person, checkbox). This file draws them as list columns (with inline edit), as a
// Fields section in the task panel, as filter dropdowns and sorts, as a bulk action,
// and has the "Customize fields" dialog. Values arrive on each task as
// task.fields = { [fieldId]: value }. Every name and value is shown with textContent.
// Loaded after app.js, keys.js, bulk.js and views.js, before live.js.

const FIELD_TYPE_LABELS = {
  text: 'Text', number: 'Number', single_select: 'Single select', date: 'Date', person: 'Person', checkbox: 'Checkbox',
};
const FIELD_FILTERABLE = ['single_select', 'person', 'checkbox'];
const FIELD_SORTABLE = ['number', 'date', 'text'];
const FIELD_BULK = ['single_select', 'person', 'checkbox', 'date'];
const FIELD_WIDTHS = { text: '140px', number: '88px', single_select: '120px', date: '92px', person: '120px', checkbox: '64px' };
const MAX_FIELD_NAME_UI = 60;
const MAX_FIELD_TEXT_UI = 1000;
const fieldsCache = new Map(); // project id -> fields (for tasks opened on Home and My Tasks)

// ---------- State ----------

function setProjectFields(projectId, fields) {
  state.fields = fields || [];
  state.fieldsProject = projectId;
  fieldsCache.set(projectId, state.fields);
}

// Fields of the open project (empty while another project's fields are still loading)
function currentFields() {
  return state.page === 'project' && state.fieldsProject === state.projectId ? state.fields : [];
}

function fieldById(id) {
  return currentFields().find((f) => f.id === Number(id)) || null;
}

const fieldKeyOf = (key) => Number(String(key).slice(3)); // 'cf_12' -> 12
const sameFieldValue = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function fieldMembers(projectId = state.projectId) {
  return membersCache.get(projectId)?.members || [];
}

function personName(id, projectId = state.projectId) {
  if (id === state.user?.id) return state.user.name;
  return fieldMembers(projectId).find((m) => m.id === id)?.name || 'Someone';
}

function optionOf(field, id) {
  return (field.options || []).find((o) => o.id === id) || null;
}

// A value as short text ("Doing", "12,500", "Nov 5", "Yes")
function fieldValueText(field, value, projectId) {
  if (value === null || value === undefined) return '';
  switch (field.type) {
    case 'number': return Number(value).toLocaleString(undefined, { maximumFractionDigits: 6 });
    case 'date': return formatDue(value);
    case 'single_select': return optionOf(field, value)?.name || '';
    case 'person': return personName(value, projectId);
    case 'checkbox': return value ? 'Yes' : '';
    default: return String(value);
  }
}

// ---------- Saving a value (with Undo) ----------

async function setFieldValue(task, field, value, { undo = true } = {}) {
  if (value === false || value === '' || value === undefined) value = null; // empty = no value
  const before = task.fields?.[field.id] ?? null;
  if (sameFieldValue(before, value)) return;
  const fresh = await api(`/api/tasks/${task.id}/fields/${field.id}`, { method: 'PUT', body: { value } });
  const live = state.tasks.find((t) => t.id === task.id) || task;
  Object.assign(live, fresh);
  render();
  if (state.openTaskId === live.id) fillDetail(live);
  if (!undo) return;
  const shown = fieldValueText(field, value, live.project_id);
  undoToast(value === null ? `${field.name} cleared` : `${field.name} set to ${shown || 'Yes'}`, {
    onUndo: () => {
      const now = state.tasks.find((t) => t.id === task.id) || live;
      setFieldValue(now, field, before, { undo: false }).catch(() => {});
    },
  });
}

// ---------- List columns ----------

function hiddenColumns(projectId = state.projectId) {
  try { return new Set(JSON.parse(localStorage.getItem(`cf-hidden:${projectId}`) || '[]')); } catch { return new Set(); }
}

function setColumnHidden(fieldId, hidden) {
  const set = hiddenColumns();
  if (hidden) set.add(fieldId); else set.delete(fieldId);
  try { localStorage.setItem(`cf-hidden:${state.projectId}`, JSON.stringify([...set])); } catch {}
  render();
}

function visibleFieldColumns() {
  const hidden = hiddenColumns();
  return currentFields().filter((f) => !hidden.has(f.id));
}

let fieldHeadKey = null;
let membersAsked = null;

// Called by renderTasks() (list.js): header cells and the grid tracks for the columns
function syncFieldColumns() {
  const cols = visibleFieldColumns();
  const view = $('list-view');
  view.classList.toggle('has-cf', cols.length > 0);
  view.style.setProperty('--cf-cols', cols.map((f) => FIELD_WIDTHS[f.type] || '110px').join(' ') || '0px');
  view.style.setProperty('--cf-min', `${560 + cols.reduce((n, f) => n + parseInt(FIELD_WIDTHS[f.type] || '110', 10) + 8, 0)}px`);
  const key = cols.map((f) => `${f.id}:${f.name}:${f.type}`).join('|');
  if (key !== fieldHeadKey) {
    fieldHeadKey = key;
    const head = view.querySelector('.task-table-head');
    for (const el of head.querySelectorAll('.cf-col-head')) el.remove();
    const btn = $('cf-cols-btn');
    for (const f of cols) {
      const cell = make('span', `cf-col-head cf-type-${f.type}`, f.name);
      cell.title = `${f.name} (${FIELD_TYPE_LABELS[f.type]})`;
      head.insertBefore(cell, btn);
    }
  }
  // Person columns need member names
  if (cols.some((f) => f.type === 'person') && !membersCache.has(state.projectId) && membersAsked !== state.projectId) {
    const pid = membersAsked = state.projectId;
    loadMembers(pid).then(() => { if (state.projectId === pid) render(); }).catch(() => {});
  }
}

// The cells after "Due date" in one list row
function fieldCells(task) {
  if (state.page !== 'project') return [];
  return visibleFieldColumns().map((field) => {
    const value = task.fields?.[field.id] ?? null;
    const cell = make('button', `cf-cell cf-edit cf-type-${field.type}` + (value === null ? ' empty' : ''));
    cell.type = 'button';
    cell.tabIndex = -1; // rows are reached with J / K, not Tab
    cell.dataset.fieldId = field.id;
    cell.setAttribute('aria-label', `${field.name}: ${fieldValueText(field, value) || 'empty'}`);
    drawFieldValue(cell, field, value);
    cell.addEventListener('click', (e) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey) return; // multi-select (bulk.js)
      e.stopPropagation(); // don't open the task
      editCell(cell, task, field);
    });
    return cell;
  });
}

function drawFieldValue(el, field, value) {
  el.replaceChildren();
  if (field.type === 'checkbox') {
    const box = make('span', 'cf-check' + (value ? ' on' : ''));
    box.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7"/></svg>';
    el.append(box);
    return;
  }
  if (value === null) { el.append(make('span', 'cf-empty', '')); return; }
  if (field.type === 'single_select') {
    const option = optionOf(field, value);
    if (!option) return;
    const pill = make('span', 'cf-pill', option.name);
    pill.style.setProperty('--c', option.color);
    el.append(pill);
    return;
  }
  if (field.type === 'person') {
    const name = personName(value);
    el.append(avatar({ id: value, name }), make('span', 'cf-text', name.split(/\s+/)[0]));
    el.title = name;
    return;
  }
  const text = fieldValueText(field, value);
  el.append(make('span', 'cf-text', text));
  if (field.type === 'text') el.title = text;
}

// Inline edit from a list cell
function editCell(cell, task, field) {
  const value = task.fields?.[field.id] ?? null;
  const save = (v) => setFieldValue(task, field, v).catch(() => {});
  if (field.type === 'checkbox') return save(!value);
  if (field.type === 'single_select') return openMenu(cell, selectMenuItems(field, save), { className: 'cf-menu' });
  if (field.type === 'person') {
    loadMembers(task.project_id).then(() => openMenu(cell, personMenuItems(task.project_id, save), { className: 'cf-menu' })).catch(() => {});
    return;
  }
  // text, number, date: a small input in place of the cell
  const input = make('input', 'cf-inline');
  input.type = field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text';
  if (field.type === 'number') input.step = 'any';
  if (field.type === 'text') input.maxLength = MAX_FIELD_TEXT_UI;
  input.value = value ?? '';
  input.setAttribute('aria-label', field.name);
  let done = false;
  const finish = (keep) => {
    if (done) return;
    done = true;
    const raw = input.value;
    input.remove();
    drawFieldValue(cell, field, value);
    if (!keep) return;
    const next = raw === '' ? null : field.type === 'number' ? Number(raw) : raw;
    if (field.type === 'number' && next !== null && !Number.isFinite(next)) return;
    save(next);
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('pointerdown', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  if (field.type === 'date') input.addEventListener('change', () => finish(true));
  cell.replaceChildren(input);
  input.focus();
  if (field.type === 'date') { try { input.showPicker?.(); } catch {} }
}

function selectMenuItems(field, pick) {
  const items = (field.options || []).map((o) => {
    const dot = `<span class="cf-dot" style="--c:${/^#[0-9a-f]{6}$/i.test(o.color) ? o.color : '#60a5fa'}"></span>`;
    return { label: o.name, icon: dot, onClick: () => pick(o.id) };
  });
  if (!items.length) items.push({ element: make('p', 'menu-empty', 'No options yet. Add some in Customize fields.') });
  items.push('separator', { label: 'Clear', onClick: () => pick(null) });
  return items;
}

function personMenuItems(projectId, pick) {
  const members = fieldMembers(projectId);
  const me = members.find((m) => m.id === state.user.id);
  return [
    ...(me ? [{ label: `${me.name} (you)`, onClick: () => pick(me.id) }] : []),
    ...members.filter((m) => m.id !== state.user.id).map((m) => ({ label: m.name, onClick: () => pick(m.id) })),
    'separator',
    { label: 'Nobody', onClick: () => pick(null) },
  ];
}

// The "+" at the end of the list header: show or hide columns, open Customize
$('cf-cols-btn').addEventListener('click', (e) => {
  const hidden = hiddenColumns();
  const items = currentFields().map((f) => ({
    label: `${hidden.has(f.id) ? '   ' : '✓ '}${f.name}`,
    hint: FIELD_TYPE_LABELS[f.type],
    onClick: () => setColumnHidden(f.id, !hidden.has(f.id)),
  }));
  if (!items.length) items.push({ element: make('p', 'menu-empty', 'No custom fields yet.') });
  items.push('separator', { label: 'Customize fields...', onClick: () => openFieldsManager() });
  openMenu(e.currentTarget, items, { align: 'right', className: 'cf-menu' });
});

// ---------- Task panel ----------

let detailFieldsFor = null; // task id the panel's fields were last drawn for

function fieldsOfProject(projectId) {
  if (state.fieldsProject === projectId) return state.fields;
  return fieldsCache.get(projectId) || null;
}

function fillDetailFields(task) {
  const wrap = $('detail-fields-wrap');
  const list = $('detail-fields');
  if (!task) { wrap.hidden = true; return; }
  // Don't rebuild under someone typing in one of the fields
  if (detailFieldsFor === task.id && list.contains(document.activeElement)) return;
  detailFieldsFor = task.id;
  const fields = fieldsOfProject(task.project_id);
  if (!fields || task.fields === undefined) {
    // Opened from Home or My Tasks: fetch the fields and this task's values once
    wrap.hidden = true;
    const id = task.id;
    Promise.all([
      fields ? fields : api(`/api/projects/${task.project_id}/fields`).then((f) => { fieldsCache.set(task.project_id, f); return f; }),
      task.fields === undefined ? api(`/api/tasks/${id}`).then((t) => { task.fields = t.fields || {}; }) : null,
    ]).then(() => { if (state.openTaskId === id) fillDetailFields(task); }).catch(() => {});
    return;
  }
  wrap.hidden = !fields.length;
  if (!fields.length) { list.replaceChildren(); return; }
  if (fields.some((f) => f.type === 'person') && !membersCache.has(task.project_id)) {
    loadMembers(task.project_id).then(() => { if (state.openTaskId === task.id) { detailFieldsFor = null; fillDetailFields(task); } }).catch(() => {});
  }
  list.replaceChildren(...fields.map((f) => detailFieldRow(task, f)));
}

function detailFieldRow(task, field) {
  const value = task.fields?.[field.id] ?? null;
  const row = make('label', `cf-row cf-type-${field.type}`);
  const name = make('span', 'cf-row-name', field.name);
  name.title = `${field.name} (${FIELD_TYPE_LABELS[field.type]})`;
  const save = (v) => setFieldValue(task, field, v).catch(() => fillDetailFields(task));
  let control;
  if (field.type === 'checkbox') {
    control = make('input');
    control.type = 'checkbox';
    control.checked = !!value;
    control.addEventListener('change', () => save(control.checked));
  } else if (field.type === 'single_select') {
    control = make('select');
    control.append(new Option('None', ''), ...(field.options || []).map((o) => new Option(o.name, o.id)));
    control.value = value ?? '';
    const option = optionOf(field, value);
    if (option) { control.style.setProperty('--c', option.color); control.classList.add('has-color'); }
    control.addEventListener('change', () => save(control.value || null));
  } else if (field.type === 'person') {
    control = make('select');
    const members = fieldMembers(task.project_id);
    control.append(new Option('Nobody', ''), ...members.map((m) => new Option(m.id === state.user.id ? `${m.name} (you)` : m.name, m.id)));
    if (value !== null && !members.some((m) => m.id === value)) control.append(new Option(personName(value, task.project_id), value));
    control.value = value === null ? '' : String(value);
    control.addEventListener('change', () => save(control.value ? Number(control.value) : null));
  } else {
    control = make('input');
    control.type = field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text';
    if (field.type === 'number') control.step = 'any';
    if (field.type === 'text') { control.maxLength = MAX_FIELD_TEXT_UI; control.placeholder = 'Empty'; }
    control.value = value ?? '';
    control.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); control.blur(); } });
    control.addEventListener('change', () => {
      const raw = control.value;
      if (field.type === 'number' && raw !== '' && !Number.isFinite(Number(raw))) return;
      save(raw === '' ? null : field.type === 'number' ? Number(raw) : raw);
    });
  }
  control.classList.add('cf-control');
  row.append(name, control);
  return row;
}

$('detail-fields-edit').addEventListener('click', () => openFieldsManager());

// ---------- Filters and sorting ----------

const FILTER_VALUE_LABELS = { none: 'No value', me: 'Me', yes: 'Checked', no: 'Unchecked' };

function fieldFilterOptions(field) {
  if (field.type === 'single_select') return [...(field.options || []).map((o) => [o.id, o.name]), ['none', 'No value']];
  if (field.type === 'person') {
    const others = fieldMembers().filter((m) => m.id !== state.user?.id).map((m) => [String(m.id), m.name]);
    return [['me', 'Me'], ...others, ['none', 'Nobody']];
  }
  return [['yes', 'Checked'], ['no', 'Unchecked']];
}

function matchesFieldFilters(task) {
  for (const key of fieldFilterKeys()) {
    const field = fieldById(fieldKeyOf(key));
    if (!field) continue;
    const want = filters[key];
    const v = task.fields?.[field.id] ?? null;
    if (field.type === 'single_select' && (want === 'none' ? v !== null : v !== want)) return false;
    if (field.type === 'person') {
      if (want === 'me' && v !== state.user?.id) return false;
      if (want === 'none' && v !== null) return false;
      if (want !== 'me' && want !== 'none' && v !== Number(want)) return false;
    }
    if (field.type === 'checkbox' && (want === 'yes' ? v !== true : !!v)) return false;
  }
  return true;
}

function fieldFilterLabel(key) {
  const field = fieldById(fieldKeyOf(key));
  if (!field) return key;
  const value = filters[key];
  const label = fieldFilterOptions(field).find(([v]) => v === value)?.[1] || FILTER_VALUE_LABELS[value] || value;
  return `${field.name}: ${label}`;
}

function fieldSortable(mode) {
  if (!/^cf_\d+$/.test(String(mode))) return false;
  const field = fieldById(fieldKeyOf(mode));
  return !!field && FIELD_SORTABLE.includes(field.type);
}

// Comparator for a custom field sort; empty values go last
function fieldCompare(mode) {
  if (!fieldSortable(mode)) return null;
  const id = fieldKeyOf(mode);
  const field = fieldById(id);
  return (a, b) => {
    const x = a.fields?.[id] ?? null;
    const y = b.fields?.[id] ?? null;
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    if (field.type === 'number') return x - y;
    return String(x).localeCompare(String(y), undefined, { sensitivity: 'base', numeric: true });
  };
}

let fieldFiltersKey = null;
const fieldFilterBox = make('span', 'cf-filters');
$('filter-bar').insertBefore(fieldFilterBox, $('list-sort'));

// Called by renderFilterBar() (filters.js): one dropdown per filterable field, sort options
function renderFieldFilters() {
  const fields = currentFields();
  const ready = state.page === 'project' && state.fieldsProject === state.projectId;
  if (ready) {
    // Filters and a sort for fields this project no longer has are dropped
    for (const key of fieldFilterKeys()) if (!fieldById(fieldKeyOf(key))) delete filters[key];
    if (/^cf_/.test(sortMode) && !fieldSortable(sortMode)) sortMode = 'manual';
  }
  const filterable = fields.filter((f) => FIELD_FILTERABLE.includes(f.type));
  const sortable = fields.filter((f) => FIELD_SORTABLE.includes(f.type));
  const key = JSON.stringify([state.projectId, filterable.map((f) => [f.id, f.name, fieldFilterOptions(f)]), sortable.map((f) => [f.id, f.name])]);
  if (key !== fieldFiltersKey) {
    fieldFiltersKey = key;
    fieldFilterBox.replaceChildren(...filterable.map((f) => {
      const select = make('select', 'cf-filter');
      select.dataset.fieldId = f.id;
      select.title = `Filter by ${f.name}`;
      select.setAttribute('aria-label', `Filter by ${f.name}`);
      select.append(new Option(f.name, ''), ...fieldFilterOptions(f).map(([v, label]) => new Option(label, v)));
      select.addEventListener('change', () => {
        if (select.value) filters[`cf_${f.id}`] = select.value; else delete filters[`cf_${f.id}`];
        render();
      });
      return select;
    }));
    const sort = $('list-sort');
    for (const opt of [...sort.options]) if (opt.value.startsWith('cf_')) opt.remove();
    for (const f of sortable) sort.append(new Option(`Sort: ${f.name}`, `cf_${f.id}`));
  }
  for (const select of fieldFilterBox.querySelectorAll('select')) {
    const value = filters[`cf_${select.dataset.fieldId}`] || '';
    if (select.value !== value) select.value = value;
    select.classList.toggle('on', value !== '');
  }
}

// ---------- Bulk edit ----------

function bulkFieldMenu(btn) {
  const fields = currentFields().filter((f) => FIELD_BULK.includes(f.type));
  if (!fields.length) { toast('No select, person, checkbox or date fields yet. Add one in Customize fields.'); return; }
  openMenu(btn, fields.map((f) => ({
    label: f.name,
    hint: FIELD_TYPE_LABELS[f.type],
    onClick: () => bulkFieldValueMenu(btn, f),
  })), { className: 'bulk-menu' });
}

async function bulkFieldValueMenu(btn, field) {
  const set = (value, label) => bulkSetField(field, value, label);
  let items;
  if (field.type === 'single_select') {
    items = selectMenuItems(field, (id) => set(id, optionOf(field, id)?.name));
  } else if (field.type === 'person') {
    try { await loadMembers(state.projectId); } catch { return; }
    items = personMenuItems(state.projectId, (id) => set(id, id ? personName(id) : null));
  } else if (field.type === 'checkbox') {
    items = [{ label: 'Checked', onClick: () => set(true, 'checked') }, { label: 'Unchecked', onClick: () => set(null, null) }];
  } else {
    const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return dateKey(d); };
    items = [
      { label: 'Today', onClick: () => set(inDays(0), 'Today') },
      { label: 'Tomorrow', onClick: () => set(inDays(1), 'Tomorrow') },
      { label: 'In a week', onClick: () => set(inDays(7), formatDue(inDays(7))) },
      { label: 'Pick a date...', onClick: () => bulkFieldDate(field) },
      'separator',
      { label: 'Clear', onClick: () => set(null, null) },
    ];
  }
  openMenu(btn, items, { className: 'bulk-menu' });
}

function bulkFieldDate(field) {
  const { body, close } = openModal({ title: `${field.name} for ${bulkPlural(bulkSel.size)}`, className: 'bulk-date-modal' });
  const form = make('form', 'bulk-date-form');
  const input = make('input');
  input.type = 'date';
  input.required = true;
  input.setAttribute('aria-label', field.name);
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
    const value = input.value;
    close();
    bulkSetField(field, value, formatDue(value));
  });
  body.append(form);
  input.focus();
}

function bulkSetField(field, value, label) {
  const before = bulkTasksSelected().map((t) => ({ id: t.id, value: t.fields?.[field.id] ?? null }));
  const n = bulkSel.size;
  const message = value === null ? `${field.name} cleared on ${bulkPlural(n)}` : `${field.name} set to ${label || 'a value'} for ${bulkPlural(n)}`;
  bulkRun('field', { field_id: field.id, value }, message, () => {
    const rows = before.filter((r) => !sameFieldValue(r.value, value));
    return rows.length ? { action: 'field', value: { field_id: field.id, rows }, ids: rows.map((r) => r.id) } : null;
  });
}

{
  const btn = bulkButton('Field', bulkFieldMenu, { menu: true, title: 'Set a custom field' });
  const del = [...bulkBar.querySelectorAll('.bulk-btn.danger')].pop();
  bulkBar.insertBefore(btn, del || bulkClearBtn);
}

// ---------- Customize fields dialog ----------

async function openFieldsManager() {
  const projectId = state.projectId;
  if (!projectId || state.page !== 'project') return;
  const { body, close } = openModal({ title: 'Customize fields', className: 'cf-modal' });
  const intro = make('p', 'field-hint', 'Fields show as columns in the list and in every task of this project. Everyone in the project can change them.');
  const list = make('ul', 'cf-manage-list');
  const err = make('p', 'cf-error');
  err.setAttribute('role', 'alert');

  const form = make('form', 'cf-add');
  const name = make('input');
  name.type = 'text';
  name.maxLength = MAX_FIELD_NAME_UI;
  name.placeholder = 'New field name, for example Budget';
  name.required = true;
  name.setAttribute('aria-label', 'New field name');
  const type = make('select');
  type.setAttribute('aria-label', 'Field type');
  for (const [v, label] of Object.entries(FIELD_TYPE_LABELS)) type.append(new Option(label, v));
  const add = make('button', 'btn btn-primary', 'Add field');
  add.type = 'submit';
  form.append(name, type, add);

  const done = make('div', 'modal-actions');
  const doneBtn = make('button', 'btn btn-ghost', 'Done');
  doneBtn.type = 'button';
  doneBtn.addEventListener('click', close);
  done.append(doneBtn);
  body.append(intro, list, form, err, done);

  const fields = () => (state.fieldsProject === projectId ? state.fields : []);
  const store = (list2) => { setProjectFields(projectId, list2); render(); if (openTask()) fillDetail(openTask()); };
  const fail = (e) => { err.textContent = e?.message || 'Something went wrong'; };
  let openOptions = null; // field id whose options editor is open

  function draw() {
    err.textContent = '';
    const all = fields();
    if (!all.length) { list.replaceChildren(make('li', 'cf-manage-empty', 'No fields yet. Add the first one below.')); return; }
    list.replaceChildren(...all.map((f, i) => {
      const li = make('li', 'cf-manage-row');
      const top = make('div', 'cf-manage-top');
      const up = make('button', 'icon-btn cf-move', '↑');
      up.type = 'button'; up.disabled = i === 0; up.setAttribute('aria-label', `Move ${f.name} up`);
      const down = make('button', 'icon-btn cf-move', '↓');
      down.type = 'button'; down.disabled = i === all.length - 1; down.setAttribute('aria-label', `Move ${f.name} down`);
      up.addEventListener('click', () => move(f, i - 1));
      down.addEventListener('click', () => move(f, i + 1));
      const input = make('input', 'cf-manage-name');
      input.type = 'text';
      input.maxLength = MAX_FIELD_NAME_UI;
      input.value = f.name;
      input.setAttribute('aria-label', 'Field name');
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
      input.addEventListener('change', () => rename(f, input));
      const badge = make('span', 'cf-type-badge', FIELD_TYPE_LABELS[f.type]);
      top.append(up, down, input, badge);
      if (f.type === 'single_select') {
        const opts = make('button', 'btn btn-ghost cf-opts-btn', `Options (${(f.options || []).length})`);
        opts.type = 'button';
        opts.setAttribute('aria-expanded', String(openOptions === f.id));
        opts.addEventListener('click', () => { openOptions = openOptions === f.id ? null : f.id; draw(); });
        top.append(opts);
      }
      const del = make('button', 'icon-btn cf-del', '×');
      del.type = 'button';
      del.title = `Delete ${f.name}`;
      del.setAttribute('aria-label', `Delete field ${f.name}`);
      del.addEventListener('click', () => remove(f));
      top.append(del);
      li.append(top);
      if (f.type === 'single_select' && openOptions === f.id) li.append(optionsEditor(f));
      return li;
    }));
  }

  async function move(f, index) {
    try {
      await api(`/api/fields/${f.id}`, { method: 'PATCH', body: { position: index } });
      store(await api(`/api/projects/${projectId}/fields`));
      draw();
    } catch (e) { fail(e); }
  }

  async function rename(f, input) {
    const value = input.value.trim();
    if (!value || value === f.name) { input.value = f.name; return; }
    try {
      const updated = await api(`/api/fields/${f.id}`, { method: 'PATCH', body: { name: value } });
      store(fields().map((x) => (x.id === f.id ? updated : x)));
      toast(`Renamed to "${updated.name}"`);
    } catch (e) { input.value = f.name; fail(e); }
  }

  async function remove(f) {
    const used = state.tasks.filter((t) => t.fields?.[f.id] !== undefined).length;
    const sure = await confirmDialog({
      title: `Delete "${f.name}"?`,
      message: used ? `Its values on ${used} task${used === 1 ? '' : 's'} are deleted too. This can't be undone.` : 'No task has a value in it yet.',
      confirmText: 'Delete field',
    });
    if (!sure) return;
    try {
      await api(`/api/fields/${f.id}`, { method: 'DELETE' });
      for (const t of state.tasks) if (t.fields) delete t.fields[f.id];
      store(fields().filter((x) => x.id !== f.id));
      draw();
      toast(`Deleted field "${f.name}"`);
    } catch (e) { fail(e); }
  }

  // Options of a single select: name, color (from the accent palette), remove, add
  function optionsEditor(f) {
    const box = make('div', 'cf-options');
    const rows = (f.options || []).map((o) => ({ ...o }));
    const ul = make('ul', 'cf-option-list');
    const drawRows = () => {
      ul.replaceChildren(...rows.map((o, i) => {
        const li = make('li', 'cf-option');
        const swatch = make('button', 'cf-swatch');
        swatch.type = 'button';
        swatch.style.setProperty('--c', o.color);
        swatch.title = 'Change color';
        swatch.setAttribute('aria-label', `Color of ${o.name || 'option'}`);
        swatch.addEventListener('click', () => {
          openMenu(swatch, ACCENTS.map((c) => ({
            label: c === o.color ? 'Current' : ' ',
            icon: `<span class="cf-dot" style="--c:${c}"></span>`,
            onClick: () => { o.color = c; drawRows(); },
          })), { className: 'cf-menu cf-color-menu' });
        });
        const input = make('input');
        input.type = 'text';
        input.maxLength = MAX_FIELD_NAME_UI;
        input.value = o.name;
        input.placeholder = 'Option name';
        input.setAttribute('aria-label', 'Option name');
        input.addEventListener('input', () => { o.name = input.value; });
        const x = make('button', 'icon-btn', '×');
        x.type = 'button';
        x.setAttribute('aria-label', `Remove option ${o.name}`);
        x.addEventListener('click', () => { rows.splice(i, 1); drawRows(); });
        li.append(swatch, input, x);
        return li;
      }));
    };
    drawRows();
    const actions = make('div', 'cf-option-actions');
    const more = make('button', 'btn-link', '+ Add option');
    more.type = 'button';
    more.addEventListener('click', () => {
      if (rows.length >= 50) { err.textContent = 'At most 50 options'; return; }
      rows.push({ name: '', color: ACCENTS[rows.length % ACCENTS.length] });
      drawRows();
      ul.querySelector('li:last-child input')?.focus();
    });
    const saveBtn = make('button', 'btn btn-primary', 'Save options');
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', async () => {
      const clean = rows.map((o) => ({ ...o, name: o.name.trim() })).filter((o) => o.name);
      const kept = new Set(clean.map((o) => o.id).filter(Boolean));
      const lost = (f.options || []).filter((o) => !kept.has(o.id));
      const used = state.tasks.filter((t) => lost.some((o) => t.fields?.[f.id] === o.id)).length;
      if (used && !(await confirmDialog({ title: 'Remove options in use?', message: `${used} task${used === 1 ? '' : 's'} will lose their value.`, confirmText: 'Remove' }))) return;
      try {
        const updated = await api(`/api/fields/${f.id}`, { method: 'PATCH', body: { options: clean } });
        if (lost.length) await loadProjectData();
        store(fields().map((x) => (x.id === f.id ? updated : x)));
        openOptions = null;
        draw();
        toast(`Saved options of "${updated.name}"`);
      } catch (e) { fail(e); }
    });
    actions.append(more, saveBtn);
    box.append(ul, actions);
    return box;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = name.value.trim();
    if (!value) return;
    const body2 = { name: value, type: type.value };
    if (type.value === 'single_select') {
      body2.options = [['To do', ACCENTS[0]], ['In progress', ACCENTS[3]], ['Done', ACCENTS[1]]].map(([n, c]) => ({ name: n, color: c }));
    }
    try {
      const field = await api(`/api/projects/${projectId}/fields`, { method: 'POST', body: body2 });
      store([...fields(), field]);
      name.value = '';
      if (field.type === 'single_select') openOptions = field.id;
      draw();
      name.focus();
      toast(`Added field "${field.name}"`);
    } catch (e2) { fail(e2); }
  });

  draw();
  name.focus();
}
