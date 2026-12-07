// Home dashboard and My Tasks: views over the tasks of every project.
// Home is made of widgets you can hide, resize and reorder (saved with your account).
// Loaded before app.js. Uses state, $, make, api, render, openDetail, createCheck,
// openMenu, openModal, openNewTaskDialog, openNewProjectDialog, openInviteDialog,
// avatar and the task helpers from the other files (only inside functions, so the
// load order is safe).



function addDays(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

// Earliest due date first, tasks without a date last
function byDue(a, b) {
  return (a.due_date || '9999').localeCompare(b.due_date || '9999') || a.id - b.id;
}

function byCompleted(a, b) {
  return (b.completed_at || '').localeCompare(a.completed_at || '') || b.id - a.id;
}

function projectOf(task) {
  return state.projects.find((p) => p.id === task.project_id);
}

// "Mine" = assigned to me, or unassigned in a project where I'm the only member
function isMine(task) {
  if (task.assignee_id) return task.assignee_id === state.user?.id;
  return (projectOf(task)?.member_count || 1) <= 1;
}

// Small link to a task's project, used in Home and My Tasks rows
function projectChip(task) {
  const project = projectOf(task);
  const name = project?.name || task.project_name || '';
  const chip = make('a', 'project-chip');
  chip.href = `/app/projects/${task.project_id}`;
  chip.title = `Open ${name}`;
  const dot = make('span', 'project-dot');
  dot.style.background = project?.color || task.project_color || '#fff';
  chip.append(dot, make('span', 'project-chip-name', name));
  return chip;
}


// ---------- Home: widgets ----------
// Every number here is worked out from real data: state.tasks (/api/my-tasks),
// state.projects (/api/projects), /api/goals, /api/people and /api/activity.

const HOME_WIDGETS = {
  overview: { title: "Today's overview", about: 'Due today, overdue, completed this week and open tasks', fill: fillOverview },
  'my-tasks': { title: 'My tasks', about: 'Your upcoming, overdue and completed tasks', fill: fillMyTasksWidget },
  deadlines: { title: 'Upcoming deadlines', about: 'Your tasks, projects and goals due in the next 14 days', fill: fillDeadlinesWidget },
  projects: { title: 'Active projects', about: 'Progress, status and task counts for your projects', fill: fillProjectsWidget },
  weekly: { title: 'Weekly activity', about: 'Your tasks completed and added each day, last 7 days', fill: fillWeeklyWidget },
  recent: { title: 'Recent activity', about: 'The latest changes to tasks across your projects', fill: fillRecentWidget },
  people: { title: 'People', about: 'Who has overdue, finished and upcoming work', fill: fillPeopleWidget },
  assigned: { title: "Tasks I've assigned", about: 'Tasks you gave to teammates, and how they are going', fill: fillAssignedWidget },
  notepad: { title: 'Private notepad', about: 'Notes, links and reminders only you can see', fill: fillNotepadWidget },
};

const DEFAULT_LAYOUT = [
  { id: 'overview', size: 'full' },
  { id: 'my-tasks', size: 'half' },
  { id: 'deadlines', size: 'half' },
  { id: 'projects', size: 'half' },
  { id: 'weekly', size: 'half' },
  { id: 'recent', size: 'half' },
  { id: 'people', size: 'half' },
  { id: 'assigned', size: 'half' },
  { id: 'notepad', size: 'half' },
];

const homeState = {
  loaded: false,      // layout and notepad have arrived from the server
  layout: [],         // [{ id, size: 'half' | 'full', hidden }]
  notepad: '',
  people: [],         // everyone you share a project with
  goals: [],          // your goals (for Upcoming deadlines)
  activity: null,     // latest task history across your projects (null = not loaded yet)
  activityTimer: null,
  built: null,        // the layout the widgets on screen were built from
  tabs: { 'my-tasks': 'upcoming', assigned: 'upcoming' },
  layoutTimer: null,
  noteTimer: null,
};

// Saved layout, plus any widget added to Taskflow after it was saved. A new widget
// goes right after the one it follows in the default order, not at the very end.
function normalizeLayout(saved) {
  const list = (Array.isArray(saved) ? saved : DEFAULT_LAYOUT)
    .filter((w) => HOME_WIDGETS[w.id])
    .map((w) => ({ id: w.id, size: w.size === 'full' ? 'full' : 'half', hidden: !!w.hidden }));
  DEFAULT_LAYOUT.forEach((w, i) => {
    if (list.some((x) => x.id === w.id)) return;
    const before = DEFAULT_LAYOUT.slice(0, i).map((d) => d.id);
    let at = -1;
    list.forEach((x, j) => { if (before.includes(x.id)) at = j; });
    list.splice(at + 1, 0, { ...w, hidden: false });
  });
  return list;
}

async function loadHomeExtras() {
  const [prefs, people, goals] = await Promise.all([
    homeState.loaded ? null : api('/api/me/home').catch(() => null),
    api('/api/people').catch(() => null),
    api('/api/goals').catch(() => null),
  ]);
  if (prefs) {
    homeState.layout = normalizeLayout(prefs.layout);
    homeState.notepad = prefs.notepad || '';
    homeState.loaded = true;
    homeState.built = null;
  }
  if (people) homeState.people = people;
  if (goals) homeState.goals = goals;
  if (state.page === 'home') renderHome();
  refreshActivity();
}

// Recent activity has its own request; it is fetched again shortly after tasks change
async function refreshActivity() {
  try {
    homeState.activity = await api('/api/activity?limit=8');
  } catch {
    homeState.activity = homeState.activity || [];
  }
  fillWidget('recent');
}

function fillWidget(id) {
  if (state.page !== 'home') return;
  const card = $('home-widgets').querySelector(`.home-widget[data-widget="${id}"]`);
  if (card) HOME_WIDGETS[id].fill(card.querySelector('.widget-body'), card.querySelector('.widget-tools'), card);
}

// The numbers the greeting and the overview cards share
function homeStats() {
  const today = dateKey(new Date());
  const weekEnd = addDays(7);
  const mine = state.tasks.filter(isMine);
  const open = mine.filter((t) => !t.completed);
  const day = 86400000;
  const now = Date.now();
  const doneAt = (t) => (t.completed && t.completed_at ? parseServerDate(t.completed_at).getTime() : 0);
  return {
    today,
    mine,
    open,
    dueToday: open.filter((t) => t.due_date === today),
    overdue: open.filter((t) => t.due_date && t.due_date < today),
    dueSoon: open.filter((t) => t.due_date && t.due_date > today && t.due_date <= weekEnd),
    doneWeek: mine.filter((t) => doneAt(t) >= now - 7 * day).length,
    donePrev: mine.filter((t) => doneAt(t) >= now - 14 * day && doneAt(t) < now - 7 * day).length,
    projectCount: new Set(open.map((t) => t.project_id)).size,
  };
}

// plural(n, word) comes from charts.js: "1 task", "3 tasks"

// One plain sentence under the greeting: what needs you today
function todayBrief(s) {
  const strong = (text) => make('strong', '', text);
  if (!state.projects.length) return ['Create your first project to start planning your work.'];
  if (s.dueToday.length && s.overdue.length) {
    return ['You have ', strong(plural(s.dueToday.length, 'task') + ' due today'), ' and ', strong(`${s.overdue.length} overdue`), '.'];
  }
  if (s.dueToday.length) return ['You have ', strong(plural(s.dueToday.length, 'task') + ' due today'), '.'];
  if (s.overdue.length) return ['Nothing is due today, but ', strong(plural(s.overdue.length, 'task') + ' overdue'), ' need attention.'];
  if (s.dueSoon.length) return ['Nothing is due today. ', strong(`${s.dueSoon.length} due`), ' in the next 7 days.'];
  return ['Nothing is due today. Enjoy the calm.'];
}

function renderHome() {
  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const firstName = (state.user?.name || '').split(/\s+/)[0];
  $('home-greeting').textContent = firstName ? `${greeting}, ${firstName}` : greeting;
  $('home-date').textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  $('home-summary').replaceChildren(...todayBrief(homeStats()));
  if (!homeState.loaded) return;

  const key = JSON.stringify(homeState.layout);
  if (homeState.built !== key) buildHomeWidgets(key);
  for (const card of $('home-widgets').querySelectorAll('.home-widget')) {
    const widget = HOME_WIDGETS[card.dataset.widget];
    widget.fill(card.querySelector('.widget-body'), card.querySelector('.widget-tools'), card);
  }
  // Something may have changed (a task completed, a live update), so refresh the feed
  // once the redraws stop (after the save has reached the server). The fetch only
  // refills the Recent activity card, so it can never cause another renderHome().
  clearTimeout(homeState.activityTimer);
  homeState.activityTimer = setTimeout(refreshActivity, 1200);
}

// The cards themselves; rebuilt only when the layout changes, so typing in the
// notepad is never interrupted by a redraw
function buildHomeWidgets(key) {
  homeState.built = key;
  const box = $('home-widgets');
  box.replaceChildren();
  const visible = homeState.layout.filter((w) => !w.hidden);

  for (const w of visible) {
    const widget = HOME_WIDGETS[w.id];
    const card = make('section', `widget home-widget home-widget-${w.id} size-${w.size}` + (w.id === 'overview' ? ' widget-bare' : ''));
    card.dataset.widget = w.id;
    card.setAttribute('aria-label', widget.title);
    const head = make('div', 'widget-head');
    const more = make('button', 'icon-btn widget-more');
    more.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="5" cy="10" r="1.3"/><circle cx="10" cy="10" r="1.3"/><circle cx="15" cy="10" r="1.3"/></svg>';
    more.type = 'button';
    more.title = 'Widget options';
    more.setAttribute('aria-label', `${widget.title} options`);
    more.setAttribute('aria-haspopup', 'menu');
    more.addEventListener('click', () => openWidgetMenu(more, w.id));
    head.append(make('h2', '', widget.title), make('div', 'widget-tools'), more);
    card.append(head, make('div', 'widget-body'));
    box.append(card);
  }

  if (!visible.length) {
    const empty = make('div', 'page-empty home-empty-all');
    const btn = make('button', 'btn btn-primary', 'Add widgets');
    btn.type = 'button';
    btn.addEventListener('click', openCustomizeHome);
    empty.append(make('div', 'page-empty-icon', '▦'), make('h2', '', 'Your Home is empty'),
      make('p', '', 'Add the widgets you want to see when you open Taskflow.'), btn);
    box.append(empty);
  } else if (visible.length < homeState.layout.length) {
    const add = make('button', 'widget-add');
    add.type = 'button';
    add.innerHTML = '<span class="browse-plus" aria-hidden="true">+</span><span>Add widgets</span>';
    add.addEventListener('click', openCustomizeHome);
    box.append(add);
  }
}

function changeLayout(fn) {
  fn(homeState.layout);
  homeState.built = null;
  renderHome();
  clearTimeout(homeState.layoutTimer);
  homeState.layoutTimer = setTimeout(() => {
    api('/api/me/home', { method: 'PUT', body: { layout: homeState.layout } }).catch(() => {});
  }, 400);
}

// Move a widget among the visible ones (hidden ones keep their place)
function moveWidget(id, step) {
  changeLayout((layout) => {
    const visible = layout.filter((w) => !w.hidden);
    const i = visible.findIndex((w) => w.id === id);
    const other = visible[i + step];
    if (!other) return;
    const a = layout.indexOf(visible[i]);
    const b = layout.indexOf(other);
    [layout[a], layout[b]] = [layout[b], layout[a]];
  });
}

function openWidgetMenu(button, id) {
  const w = homeState.layout.find((x) => x.id === id);
  const visible = homeState.layout.filter((x) => !x.hidden);
  const i = visible.indexOf(w);
  const items = [
    {
      label: w.size === 'full' ? 'Make it half width' : 'Make it full width',
      icon: MENU_ICONS.wide,
      onClick: () => changeLayout(() => { w.size = w.size === 'full' ? 'half' : 'full'; }),
    },
  ];
  if (i > 0) items.push({ label: 'Move up', icon: MENU_ICONS.up, onClick: () => moveWidget(id, -1) });
  if (i < visible.length - 1) items.push({ label: 'Move down', icon: MENU_ICONS.down, onClick: () => moveWidget(id, 1) });
  items.push('separator', {
    label: 'Hide widget',
    icon: MENU_ICONS.hide,
    onClick: () => {
      changeLayout(() => { w.hidden = true; });
      toast(`"${HOME_WIDGETS[id].title}" hidden. Bring it back with Customize.`);
    },
  });
  openMenu(button, items, { align: 'right' });
}

// Customize: show or hide each widget, pick its width and its order
function openCustomizeHome() {
  const { body } = openModal({ title: 'Home widgets', className: 'customize-modal' });
  const intro = make('p', '', 'Turn a box on to show it on Home, off to hide it. To make a box wider or move it, use the ⋯ button on the box itself.');
  const list = make('ul', 'customize-list');
  const reset = make('button', 'btn-link', 'Reset to default');
  reset.type = 'button';
  reset.addEventListener('click', () => {
    changeLayout((layout) => { layout.splice(0, layout.length, ...normalizeLayout(null)); });
    draw();
  });
  body.append(intro, list, reset);

  function draw() {
    list.replaceChildren();
    homeState.layout.forEach((w) => {
      const widget = HOME_WIDGETS[w.id];
      const li = make('li', 'customize-row' + (w.hidden ? ' off' : ''));

      const toggle = make('label', 'switch');
      const box = make('input');
      box.type = 'checkbox';
      box.checked = !w.hidden;
      box.setAttribute('aria-label', `Show ${widget.title}`);
      box.addEventListener('change', () => {
        changeLayout(() => { w.hidden = !box.checked; });
        draw();
      });
      toggle.append(box, make('span', 'switch-track'));

      const info = make('div', 'customize-info');
      info.append(make('span', 'customize-name', widget.title), make('span', 'customize-about', widget.about));

      li.append(toggle, info, make('span', 'customize-state', w.hidden ? 'Hidden' : 'Shown'));
      list.append(li);
    });
  }
  draw();
}

document.getElementById('home-customize').addEventListener('click', openCustomizeHome);
document.getElementById('home-new-task').addEventListener('click', () => openNewTaskDialog());
document.getElementById('home-new-project').addEventListener('click', () => openNewProjectDialog());
document.getElementById('home-invite').addEventListener('click', () => openInviteDialog());

// ---------- Widget contents ----------

// Upcoming / Overdue / Completed tabs used by two widgets
function widgetTabs(tools, id) {
  const seg = make('div', 'seg');
  seg.setAttribute('role', 'tablist');
  for (const [value, label] of [['upcoming', 'Upcoming'], ['overdue', 'Overdue'], ['completed', 'Completed']]) {
    const on = homeState.tabs[id] === value;
    const btn = make('button', 'seg-btn' + (on ? ' active' : ''), label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(on));
    btn.addEventListener('click', () => {
      homeState.tabs[id] = value;
      renderHome();
    });
    seg.append(btn);
  }
  tools.replaceChildren(seg);
}

function pickTab(tasks, tab) {
  const today = dateKey(new Date());
  if (tab === 'overdue') return tasks.filter((t) => !t.completed && t.due_date && t.due_date < today).sort(byDue);
  if (tab === 'completed') return tasks.filter((t) => t.completed).sort(byCompleted);
  return tasks.filter((t) => !t.completed && (!t.due_date || t.due_date >= today)).sort(byDue);
}

function widgetFooter(...parts) {
  const foot = make('div', 'widget-foot');
  foot.append(...parts);
  return foot;
}

function footerLink(text, href) {
  const link = make('a', 'widget-link', text);
  link.href = href;
  return link;
}

function footerButton(text, onClick) {
  const btn = make('button', 'btn-link widget-action', text);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

function homeEmpty(text) {
  return make('li', 'home-empty', text);
}

const DASH_ICONS = {
  today: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="4.5" width="14" height="12" rx="2"/><path d="M3 8.5h14M7 3v3M13 3v3"/><circle cx="10" cy="12.5" r="1.2"/></svg>',
  overdue: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M10 6.5v4M10 13.5h.01"/></svg>',
  done: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M7 10.2l2 2 4-4.4"/></svg>',
  open: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7.5 5.5H16M7.5 10H16M7.5 14.5H16"/><circle cx="4" cy="5.5" r=".9"/><circle cx="4" cy="10" r=".9"/><circle cx="4" cy="14.5" r=".9"/></svg>',
  rule: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M11 3L5 11h4.5L9 17l6-8h-4.5z"/></svg>',
};

// Today's overview: four metric cards, each opening My tasks
function fillOverview(body) {
  const s = homeStats();
  const oldest = s.overdue.reduce((min, t) => (t.due_date < min ? t.due_date : min), s.today);
  const late = Math.round((new Date(`${s.today}T00:00:00`) - new Date(`${oldest}T00:00:00`)) / 86400000);
  const diff = s.doneWeek - s.donePrev;
  const cards = [
    { kind: 'today', label: 'Due today', value: s.dueToday.length,
      note: s.dueSoon.length ? `${s.dueSoon.length} more in the next 7 days` : 'Nothing else due this week' },
    { kind: 'overdue', label: 'Overdue', value: s.overdue.length,
      note: s.overdue.length ? `Oldest is ${plural(late, 'day')} late` : 'All caught up' },
    { kind: 'done', label: 'Completed this week', value: s.doneWeek,
      note: diff === 0 ? 'Same as the 7 days before' : `${diff > 0 ? '+' : ''}${diff} vs the 7 days before` },
    { kind: 'open', label: 'Open tasks', value: s.open.length,
      note: s.open.length ? `Across ${plural(s.projectCount, 'project')}` : 'Nothing open right now' },
  ];
  const grid = make('div', 'metric-grid');
  for (const c of cards) {
    const card = make('a', `metric metric-${c.kind}` + (c.value ? '' : ' is-zero'));
    card.href = '/app/my-tasks';
    card.setAttribute('aria-label', `${c.label}: ${c.value}. ${c.note}. Open My tasks`);
    const top = make('span', 'metric-top');
    const icon = make('span', 'metric-icon');
    icon.innerHTML = DASH_ICONS[c.kind];
    top.append(make('span', 'metric-label', c.label), icon);
    card.append(top, make('span', 'metric-value', String(c.value)), make('span', 'metric-note', c.note));
    grid.append(card);
  }
  body.replaceChildren(grid);
}

function fillMyTasksWidget(body, tools) {
  widgetTabs(tools, 'my-tasks');
  const tab = homeState.tabs['my-tasks'];
  const list = pickTab(state.tasks.filter(isMine), tab);
  const ul = make('ul', 'home-list');
  for (const task of list.slice(0, 6)) ul.append(buildHomeRow(task));
  if (!list.length) {
    ul.append(homeEmpty({
      upcoming: state.projects.length ? 'Nothing coming up. Enjoy the calm.' : 'Create a project to start adding tasks.',
      overdue: 'No overdue tasks. Nice work.',
      completed: 'Tasks you complete will show up here.',
    }[tab]));
  }
  body.replaceChildren(ul, widgetFooter(
    footerButton('+ Create task', () => openNewTaskDialog()),
    footerLink(list.length > 6 ? `View all ${list.length}` : 'View all tasks', '/app/my-tasks'),
  ));
}

// Next 14 days: your tasks, plus project and goal due dates
function fillDeadlinesWidget(body) {
  const today = dateKey(new Date());
  const end = addDays(14);
  const soon = (d) => d && d >= today && d <= end;
  const items = [
    ...state.tasks.filter((t) => isMine(t) && !t.completed && soon(t.due_date)).map((t) => {
      const project = projectOf(t);
      return { date: t.due_date, kind: 'Task', order: 2, name: t.title, meta: project?.name || t.project_name,
        color: project?.color || t.project_color, open: () => openDetail(t.id), selected: t.id === state.openTaskId };
    }),
    ...state.projects.filter((p) => !p.archived && p.status !== 'complete' && soon(p.due_date)).map((p) => ({
      date: p.due_date, kind: 'Project', order: 0, name: p.name, meta: `${plural(p.open_tasks || 0, 'open task')}`,
      color: p.color, href: `/app/projects/${p.id}`,
    })),
    ...homeState.goals.filter((g) => g.status !== 'complete' && (g.progress ?? 0) < 100 && soon(g.due_date)).map((g) => ({
      date: g.due_date, kind: 'Goal', order: 1, name: g.title, meta: `${g.progress ?? 0}% done`, href: '/app/goals',
    })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);

  const ul = make('ul', 'deadline-list');
  for (const item of items.slice(0, 6)) {
    const li = make('li');
    const row = make(item.href ? 'a' : 'button', 'deadline-row' + (item.selected ? ' selected' : ''));
    if (item.href) row.href = item.href;
    else {
      row.type = 'button';
      row.addEventListener('click', item.open);
    }
    const d = new Date(`${item.date}T00:00:00`);
    const tile = make('span', 'deadline-date' + (item.date === today ? ' is-today' : ''));
    tile.append(make('span', 'deadline-month', d.toLocaleDateString(undefined, { month: 'short' })),
      make('span', 'deadline-day', String(d.getDate())));
    const main = make('span', 'deadline-main');
    const meta = make('span', 'deadline-meta');
    const kind = make('span', `deadline-kind kind-${item.kind.toLowerCase()}`, item.kind);
    meta.append(kind);
    if (item.meta) {
      if (item.color) {
        const dot = make('span', 'project-dot');
        dot.style.background = item.color;
        meta.append(dot);
      }
      meta.append(make('span', 'deadline-sub', item.meta));
    }
    main.append(make('span', 'deadline-name', item.name), meta);
    const days = Math.round((d - new Date(`${today}T00:00:00`)) / 86400000);
    const when = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
    row.append(tile, main, make('span', 'deadline-when' + (days <= 1 ? ' is-soon' : ''), when));
    li.append(row);
    ul.append(li);
  }
  if (!items.length) ul.append(homeEmpty('No deadlines in the next 14 days.'));
  body.replaceChildren(ul, widgetFooter(
    make('span', 'widget-count', items.length ? `${plural(items.length, 'deadline')} in the next 14 days` : ''),
    footerLink('View my tasks', '/app/my-tasks'),
  ));
}

// Active projects: everything not archived and not marked Complete, most recently worked on first
function fillProjectsWidget(body) {
  const active = state.projects
    .filter((p) => !p.archived && p.status !== 'complete')
    .sort((a, b) => (b.last_task_at || '').localeCompare(a.last_task_at || '') || a.id - b.id);
  const ul = make('ul', 'dash-projects');
  for (const project of active.slice(0, 5)) {
    const total = project.total_tasks || 0;
    const done = total - (project.open_tasks || 0);
    const percent = total ? Math.round((done / total) * 100) : 0;

    const li = make('li');
    const link = make('a', 'dash-project');
    link.href = `/app/projects/${project.id}`;
    const icon = make('span', 'dash-project-icon', projectInitial(project));
    icon.style.background = project.color;
    const main = make('span', 'dash-project-main');
    const meta = make('span', 'dash-project-meta', total ? `${done} of ${plural(total, 'task')} done` : 'No tasks yet');
    if (project.overdue_tasks) meta.append(make('span', 'dash-project-late', ` · ${project.overdue_tasks} overdue`));
    main.append(make('span', 'dash-project-name', project.name), meta);
    const status = make('span', `dash-status status-${project.status || 'none'}`, STATUS_INFO[project.status] || 'No status');
    const progress = make('span', 'dash-project-progress');
    const bar = make('span', 'ds-progress');
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-valuenow', String(percent));
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', '100');
    bar.setAttribute('aria-label', `${project.name} progress`);
    const fill = make('span');
    fill.style.width = `${percent}%`;
    bar.append(fill);
    progress.append(bar, make('span', 'dash-project-percent', `${percent}%`));
    link.append(icon, main, status, progress);
    li.append(link);
    ul.append(li);
  }
  if (!active.length) {
    ul.append(homeEmpty(state.projects.length ? 'All your projects are complete or archived.' : 'No projects yet. Create one to get going.'));
  }
  body.replaceChildren(ul, widgetFooter(
    footerButton('+ New project', () => openNewProjectDialog()),
    footerLink(active.length > 5 ? `View all ${active.length}` : 'View all projects', '/app/projects'),
  ));
}

// Last 7 days of your tasks: completed (lime) and added (orange) per day
function fillWeeklyWidget(body, tools) {
  const mine = state.tasks.filter(isMine);
  const today = dateKey(new Date());
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days.push({ key: dateKey(d), date: d, done: 0, added: 0 });
  }
  const byKey = new Map(days.map((d) => [d.key, d]));
  for (const t of mine) {
    if (t.completed && t.completed_at) {
      const day = byKey.get(dateKey(parseServerDate(t.completed_at)));
      if (day) day.done += 1;
    }
    if (t.created_at) {
      const day = byKey.get(dateKey(parseServerDate(t.created_at)));
      if (day) day.added += 1;
    }
  }
  const totalDone = days.reduce((n, d) => n + d.done, 0);
  const totalAdded = days.reduce((n, d) => n + d.added, 0);
  const max = Math.max(1, ...days.map((d) => Math.max(d.done, d.added)));

  const legend = make('div', 'week-legend');
  legend.append(make('span', 'week-key key-done', `${totalDone} completed`), make('span', 'week-key key-added', `${totalAdded} added`));
  tools.replaceChildren(legend);

  const chart = make('div', 'week-chart');
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', `Last 7 days: ${totalDone} tasks completed, ${totalAdded} added. `
    + days.map((d) => `${d.date.toLocaleDateString(undefined, { weekday: 'long' })} ${d.done} completed, ${d.added} added`).join('; '));
  for (const d of days) {
    const col = make('div', 'week-col' + (d.key === today ? ' is-today' : ''));
    col.title = `${d.date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}: ${d.done} completed, ${d.added} added`;
    const bars = make('div', 'week-bars');
    for (const [kind, n] of [['done', d.done], ['added', d.added]]) {
      const bar = make('span', `week-bar bar-${kind}` + (n ? '' : ' is-zero'));
      bar.style.height = `${(n / max) * 100}%`;
      if (n) bar.append(make('span', 'week-num', String(n)));
      bars.append(bar);
    }
    col.append(bars, make('span', 'week-day', d.key === today ? 'Today' : d.date.toLocaleDateString(undefined, { weekday: 'short' })));
    chart.append(col);
  }
  const parts = [chart];
  if (!totalDone && !totalAdded) parts.push(make('p', 'week-note', 'No tasks completed or added in the last 7 days.'));
  body.replaceChildren(...parts);
}

// "marked this task complete" reads better in a feed as "marked <title> complete"
function feedParts(e) {
  const out = [];
  let named = false;
  for (const part of eventParts(e)) {
    if (typeof part === 'string' && part.includes('this task')) {
      const [before, after] = part.split('this task');
      out.push(before, { v: e.task_title }, after);
      named = true;
    } else {
      out.push(part);
    }
  }
  if (!named) out.push(' on ', { v: e.task_title });
  return out.filter((p) => p !== '');
}

function fillRecentWidget(body) {
  const list = homeState.activity;
  const ul = make('ul', 'dash-feed');
  if (!list) {
    for (let i = 0; i < 4; i++) ul.append(make('li', 'ds-skeleton is-row'));
    body.replaceChildren(ul);
    return;
  }
  for (const e of list.slice(0, 6)) {
    const li = make('li');
    const row = make('button', 'feed-row' + (e.task_id === state.openTaskId ? ' selected' : ''));
    row.type = 'button';
    row.addEventListener('click', () => {
      if (state.tasks.some((t) => t.id === e.task_id)) openDetail(e.task_id);
      else navigate(`/app/projects/${e.project_id}?task=${e.task_id}`);
    });
    let who;
    if (e.source === 'user' && e.actor_id) {
      who = avatar({ id: e.actor_id, name: e.actor_name || 'Someone' });
    } else {
      who = make('span', 'feed-system');
      who.innerHTML = DASH_ICONS.rule;
    }
    const main = make('span', 'feed-main');
    const text = make('span', 'feed-text');
    const actor = e.actor_id === state.user.id && e.source === 'user' ? 'You' : eventActor(e);
    text.append(make('span', 'feed-actor', actor), ' ');
    for (const part of feedParts(e)) text.append(typeof part === 'string' ? part : make('span', 'feed-value', part.v ?? ''));
    const meta = make('span', 'feed-meta');
    const dot = make('span', 'project-dot');
    dot.style.background = e.project_color;
    const time = make('span', 'feed-time', timeAgo(e.created_at));
    time.title = parseServerDate(e.created_at).toLocaleString();
    meta.append(dot, make('span', 'feed-project', e.project_name), time);
    main.append(text, meta);
    row.append(who, main);
    li.append(row);
    ul.append(li);
  }
  if (!list.length) ul.append(homeEmpty('Changes to tasks in your projects will show up here.'));
  body.replaceChildren(ul);
}

function fillAssignedWidget(body, tools) {
  widgetTabs(tools, 'assigned');
  const me = state.user.id;
  const given = state.tasks.filter((t) => t.assigned_by === me && t.assignee_id && t.assignee_id !== me);
  const tab = homeState.tabs.assigned;
  const list = pickTab(given, tab);

  const ul = make('ul', 'home-list');
  for (const task of list.slice(0, 6)) ul.append(buildHomeRow(task));
  const alone = homeState.people.length <= 1;
  if (!list.length) {
    ul.append(homeEmpty(alone ? 'Invite teammates, then assign them tasks to track them here.'
      : {
        upcoming: 'When you assign a task to a teammate, you can follow it here.',
        overdue: 'Nothing you assigned is overdue.',
        completed: 'Tasks your teammates finish show up here.',
      }[tab]));
  }
  body.replaceChildren(ul, widgetFooter(alone
    ? footerButton('+ Invite teammates', () => openInviteDialog())
    : footerButton('+ Assign a task', () => openNewTaskDialog())));
}

function fillPeopleWidget(body) {
  const today = dateKey(new Date());
  const week = addDays(7);
  const weekAgo = Date.now() - 7 * 86400000;
  const me = state.user.id;
  const people = homeState.people.length ? homeState.people : [state.user];

  const ul = make('ul', 'people-list');
  for (const person of people) {
    const theirs = state.tasks.filter((t) => (person.id === me ? isMine(t) : t.assignee_id === person.id));
    const overdue = theirs.filter((t) => !t.completed && t.due_date && t.due_date < today).length;
    const done = theirs.filter((t) => t.completed && t.completed_at && parseServerDate(t.completed_at).getTime() >= weekAgo).length;
    const upcoming = theirs.filter((t) => !t.completed && t.due_date && t.due_date >= today && t.due_date <= week).length;

    const li = make('li', 'person-row');
    const info = make('div', 'person-info');
    info.append(make('span', 'person-name', person.id === me ? `${person.name} (you)` : person.name),
      make('span', 'person-email', person.email || ''));
    const chips = make('div', 'person-chips');
    chips.append(
      make('span', 'person-chip overdue' + (overdue ? '' : ' zero'), `${overdue} overdue`),
      make('span', 'person-chip done' + (done ? '' : ' zero'), `${done} completed`),
      make('span', 'person-chip' + (upcoming ? '' : ' zero'), `${upcoming} upcoming`),
    );
    li.title = 'Completed in the last 7 days, upcoming in the next 7 days';
    li.append(avatar(person, 'md'), info, chips);
    ul.append(li);
  }
  const parts = [ul];
  if (people.length <= 1) {
    parts.push(make('p', 'home-empty people-hint', 'Invite teammates to see who is on track and who needs help.'));
    parts.push(widgetFooter(footerButton('+ Invite teammates', () => openInviteDialog())));
  }
  body.replaceChildren(...parts);
}

// Saved to your account a moment after you stop typing
function fillNotepadWidget(body, tools) {
  if (body.querySelector('textarea')) return; // keep what is being typed
  const area = make('textarea', 'notepad');
  area.value = homeState.notepad;
  area.maxLength = 10000;
  area.placeholder = 'Jot down a quick note, a to-do or a link. Only you can see this.';
  area.setAttribute('aria-label', 'Private notepad');
  const status = make('span', 'notepad-status');
  tools.replaceChildren(status);
  area.addEventListener('input', () => {
    homeState.notepad = area.value;
    status.textContent = 'Saving...';
    clearTimeout(homeState.noteTimer);
    homeState.noteTimer = setTimeout(async () => {
      try {
        await api('/api/me/home', { method: 'PUT', body: { notepad: homeState.notepad } });
        status.textContent = 'Saved';
      } catch {
        status.textContent = 'Not saved';
      }
    }, 700);
  });
  body.replaceChildren(area);
}

// One task: complete button, name, project, assignee and due date
function buildHomeRow(task) {
  const li = make('li', 'home-row'
    + (task.completed ? ' done' : '')
    + (task.id === state.openTaskId ? ' selected' : ''));
  const check = createCheck(task);
  check.setAttribute('aria-label', `${task.completed ? 'Mark incomplete' : 'Mark complete'}: ${task.title}`);
  const title = make('span', 'home-title', task.title);
  const who = task.assignee_id
    ? avatar({ id: task.assignee_id, name: task.assignee_name || 'Assignee' })
    : make('span', 'avatar avatar-sm home-unassigned');
  if (!task.assignee_id) who.title = 'Unassigned';
  const today = dateKey(new Date());
  const due = make('span', 'home-due'
    + (isOverdue(task) ? ' overdue' : '')
    + (!task.completed && task.due_date === today ? ' today' : ''), task.due_date ? formatDue(task.due_date) : 'No date');
  if (!task.due_date) due.classList.add('none');
  li.append(check, title, projectChip(task), who, due);
  li.addEventListener('click', () => openDetail(task.id));
  return li;
}
