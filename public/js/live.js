// Live updates: one EventSource (/api/events) per tab. The server sends tiny events
// ({ type, projectId, taskId, sectionId, origin }) when something in one of your
// projects changes, and { type: 'inbox' } when you get a notification. Events carry
// no data: this file refetches through the normal APIs and redraws, keeping the
// selection, scroll position, open task panel and anything being typed.
// Loaded last (after app.js and keys.js).

let liveSource = null;
let liveRetryMs = 1000;
let liveWasDown = false;
let liveOpenKinds = new Set(); // what to reload in the open task panel
let liveNeedFull = false;      // the open project needs a full reload (sections and all tasks)
let liveTaskIds = new Set();   // or just these tasks
const liveTimers = {};

// Many events in a row (e.g. a rule changing several fields) become one refresh
function liveLater(key, fn, wait = 150) {
  clearTimeout(liveTimers[key]);
  liveTimers[key] = setTimeout(fn, wait);
}

// GET without api()'s error toasts: a failed background refresh should stay quiet
async function liveGet(path) {
  const res = await fetch(path, { headers: { 'X-Client-Id': CLIENT_ID } });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

function connectLive() {
  if (liveSource) liveSource.close();
  const source = new EventSource('/api/events');
  liveSource = source;
  source.onopen = () => {
    liveRetryMs = 1000;
    // Back after a break (server restart, network drop): catch up on what was missed
    if (liveWasDown) {
      liveWasDown = false;
      liveResync();
    }
  };
  source.onmessage = (e) => {
    let data;
    try { data = JSON.parse(e.data); } catch { return; }
    handleLive(data);
  };
  source.onerror = () => {
    liveWasDown = true;
    // The browser reconnects by itself, unless the server refused the stream (then it is CLOSED)
    if (source.readyState === EventSource.CLOSED && liveSource === source) {
      setTimeout(() => { if (liveSource === source) connectLive(); }, liveRetryMs);
      liveRetryMs = Math.min(liveRetryMs * 2, 60000);
    }
  };
}

function liveResync() {
  refreshUnread();
  liveLater('counts', liveRefreshCounts, 100);
  if (state.page === 'project') liveRetryFull(100);
  if (state.page === 'home' || state.page === 'my-tasks') liveLater('all-tasks', liveRefreshAllTasks, 100);
  if (state.openTaskId) {
    liveOpenKinds = new Set(['comments', 'subtasks', 'dependencies', 'attachments']);
    liveLater('open', liveRefreshOpen, 100);
  }
}

const LIVE_TASK_TYPES = ['tasks', 'sections', 'comments', 'attachments'];

function handleLive(e) {
  if (e.type === 'inbox') {
    liveLater('inbox', () => {
      refreshUnread();
      if (state.page === 'inbox') loadInbox();
    }, 300);
    return;
  }
  if (!e.projectId) return;
  const mine = e.origin === CLIENT_ID; // this tab made the change and already drew it

  if (e.type === 'project' || e.type === 'members') {
    liveLater('project', liveProjectChanged, 300);
    return;
  }
  // Custom fields were added, renamed, reordered or deleted: reload them and the tasks
  if (e.type === 'fields') {
    if (!mine && state.page === 'project' && state.projectId === e.projectId) {
      liveLater('fields', () => liveRefreshFields(e.projectId), 150);
    }
    return;
  }
  if (!LIVE_TASK_TYPES.includes(e.type)) return;

  if (!mine) {
    liveLater('counts', liveRefreshCounts, 800); // sidebar numbers
    if (state.page === 'project' && state.projectId === e.projectId) {
      // One task changed: fetch only that task. Moves, sections, completions and rule
      // follow-ups change other tasks too, so those reload the whole project.
      if (e.type === 'sections' || e.sectionId || e.full || !e.taskId) liveNeedFull = true;
      else liveTaskIds.add(e.taskId);
      liveLater('tasks', liveRefreshProject);
    }
    if (state.page === 'home' || state.page === 'my-tasks') liveLater('all-tasks', liveRefreshAllTasks, 400);
  }
  // The open task's history always updates (own changes too). Subtasks, blockers and files
  // only reload when someone else changed exactly those (e.part says which). A deleted
  // task needs nothing here: the task list refresh closes its panel.
  if (e.taskId && e.taskId === state.openTaskId && !e.deleted) {
    liveOpenKinds.add('comments');
    if (!mine && e.part) liveOpenKinds.add(e.part);
    if (!mine && e.type === 'attachments') liveOpenKinds.add('attachments');
    liveLater('open', liveRefreshOpen);
  }
}

// Someone is typing in, or dragging inside, the area a redraw would rebuild: wait
function liveBusy() {
  if (typeof drag !== 'undefined' && drag) return true;
  const el = document.activeElement;
  if (!el || !el.matches('input, textarea, select, [contenteditable="true"]')) return false;
  if ($('detail').contains(el)) return false; // the panel keeps typed text itself (liveFillDetail)
  // An empty text field outside the redrawn rows and cards (the "+ Add task" box keeps focus
  // after adding a task, the search box) has nothing to lose. Waiting for it to lose focus
  // stopped live updates until the person clicked somewhere else.
  const redrawn = el.closest('#task-list, #board-view, #calendar-view, #timeline-view, #dashboard-view, #files-view');
  if (!redrawn && el.matches('input:not([type]), input[type="text"], input[type="search"], textarea') && !el.value) return false;
  return !!el.closest('#project-page, #home-page, #mytasks-page');
}

// Redraw the page with the new state.tasks, keeping scroll positions and the open panel
function liveRender() {
  const scrolled = [];
  for (const el of [document.scrollingElement, ...document.querySelectorAll('.main, .main *')]) {
    if (el && (el.scrollTop || el.scrollLeft)) scrolled.push([el, el.scrollTop, el.scrollLeft]);
  }
  render(); // keys.js keeps keyboard focus on the selected row
  if (state.openTaskId) {
    const task = openTask();
    if (task) {
      liveFillDetail(task);
    } else {
      closeDetail();
      toast('That task was deleted by someone else');
    }
  }
  for (const [el, top, left] of scrolled) {
    if (el.isConnected) { el.scrollTop = top; el.scrollLeft = left; }
  }
}

// fillDetail() overwrites the panel's fields; put back whatever is being typed
function liveFillDetail(task) {
  const el = document.activeElement;
  const typing = el && $('detail').contains(el) && el.matches('input, textarea, select');
  const saved = typing ? { el, value: el.value, start: el.selectionStart, end: el.selectionEnd } : null;
  fillDetail(task);
  if (!saved || !saved.el.isConnected) return;
  saved.el.value = saved.value;
  try { saved.el.setSelectionRange(saved.start, saved.end); } catch { /* not a text field */ }
  if (document.activeElement !== saved.el) saved.el.focus({ preventScroll: true });
}

// Tasks deleted in this tab but still waiting on their Undo toast stay hidden
const notPendingDelete = (t) => !pendingDeletes.has(t.id);

// True if this tab wrote something while the refresh was loading (see apiWrites in app.js)
const ownWriteSince = (writes) => apiWrites !== writes || apiWritesInFlight > 0;

// Try again later with a full reload (the safe choice once a refresh had to wait)
function liveRetryFull(wait) {
  liveNeedFull = true;
  liveLater('tasks', liveRefreshProject, wait);
}

async function liveRefreshProject() {
  const id = state.projectId;
  if (state.page !== 'project' || !id) return;
  if (liveBusy()) return liveRetryFull(1000);
  const full = liveNeedFull || liveTaskIds.size > 5;
  const ids = [...liveTaskIds];
  liveNeedFull = false;
  liveTaskIds = new Set();
  const writes = apiWrites;

  if (!full) {
    // Fetch just the changed tasks (a 404 means it was deleted or left the project)
    let fresh;
    try {
      fresh = await Promise.all(ids.map((taskId) => liveGet(`/api/tasks/${taskId}`)
        .catch((err) => (err.status === 404 ? { id: taskId, gone: true } : Promise.reject(err)))));
    } catch {
      return liveRetryFull(2000); // offline for a moment
    }
    if (state.page !== 'project' || state.projectId !== id) return;
    if (liveBusy()) return liveRetryFull(1000);
    if (ownWriteSince(writes)) return liveRetryFull(500);
    for (const task of fresh) {
      const index = state.tasks.findIndex((t) => t.id === task.id);
      if (task.gone || task.project_id !== id) {
        if (index !== -1) state.tasks.splice(index, 1);
      } else if (index !== -1) {
        Object.assign(state.tasks[index], task); // same object, so Undo and the open panel keep working
      } else if (notPendingDelete(task)) {
        state.tasks.push(task);
      }
    }
    liveRender();
    return;
  }

  let sections;
  let tasks;
  try {
    [sections, tasks] = await Promise.all([liveGet(`/api/projects/${id}/sections`), liveGet(`/api/projects/${id}/tasks`)]);
  } catch {
    return; // project gone or offline: liveProjectChanged / the next event handles it
  }
  if (state.page !== 'project' || state.projectId !== id) return;
  if (liveBusy()) return liveRetryFull(1000);
  if (ownWriteSince(writes)) return liveRetryFull(500);
  const shape = (list) => JSON.stringify(list.map((s) => [s.id, s.name, s.position]));
  if (shape(sections) !== shape(state.sections)) state.boardDirty = true;
  state.sections = sections;
  state.tasks = tasks.filter(notPendingDelete);
  liveRender();
}

async function liveRefreshFields(projectId) {
  let fields;
  try { fields = await liveGet(`/api/projects/${projectId}/fields`); } catch { return; }
  if (state.page !== 'project' || state.projectId !== projectId) return;
  setProjectFields(projectId, fields); // fields.js
  liveRetryFull(0); // values of a deleted field or option are gone too
}

async function liveRefreshAllTasks() {
  const page = state.page;
  if (page !== 'home' && page !== 'my-tasks') return;
  if (liveBusy()) return liveLater('all-tasks', liveRefreshAllTasks, 1000);
  const writes = apiWrites;
  let tasks;
  try { tasks = await liveGet('/api/my-tasks'); } catch { return; }
  if (state.page !== page) return;
  if (liveBusy() || ownWriteSince(writes)) return liveLater('all-tasks', liveRefreshAllTasks, 1000);
  state.tasks = tasks.filter(notPendingDelete);
  liveRender();
}

// Comments, history, subtasks, blockers and files of the open task
async function liveRefreshOpen() {
  const id = state.openTaskId;
  const kinds = liveOpenKinds;
  liveOpenKinds = new Set();
  if (!id) return;
  const panel = $('detail');
  const top = panel.scrollTop;
  const jobs = [loadComments(id, { keep: true })];
  // Don't rebuild the subtask list under someone editing a subtask title
  if (kinds.has('subtasks') && !$('subtask-list').contains(document.activeElement)) jobs.push(loadSubtasks(id));
  if (kinds.has('dependencies')) jobs.push(loadDependencies(id));
  if (kinds.has('attachments')) jobs.push(loadAttachments(id));
  await Promise.allSettled(jobs);
  if (state.openTaskId === id) panel.scrollTop = top;
}

// Sidebar counts, Home and the Projects page numbers
async function liveRefreshCounts() {
  let projects;
  try { projects = await liveGet('/api/projects'); } catch { return; }
  state.projects = projects;
  renderProjects();
  if (liveBusy()) return;
  if (state.page === 'home') renderHome();
  if (state.page === 'projects') renderProjectsPage();
}

// A project was renamed, deleted, got a new status, or its members changed
async function liveProjectChanged() {
  let projects;
  try { projects = await liveGet('/api/projects'); } catch { return; }
  state.projects = projects;
  renderProjects();
  if (state.page === 'project') {
    const project = currentProject();
    if (!project) {
      toast('This project was deleted or you were removed from it');
      navigate('/app');
      return;
    }
    if (document.activeElement !== $('project-title')) $('project-title').textContent = project.name;
    $('project-color').style.background = project.color;
    $('project-color').textContent = projectInitial(project);
    document.title = `${project.name} | Taskflow`;
    renderProjectTeam(project);
    renderProjectStatus(project);
  } else if (!liveBusy()) {
    if (state.page === 'home') renderHome();
    if (state.page === 'projects') renderProjectsPage();
  }
}

// Live updates, unless the server says they are off (on Vercel, see ON_VERCEL in server.js).
// Without them, coming back to the tab catches up on what changed meanwhile.
fetch('/api/config')
  .then((r) => r.json())
  .catch(() => ({}))
  .then((config) => {
    if (config.live !== false && typeof EventSource !== 'undefined') return connectLive();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) liveResync(); });
  });
