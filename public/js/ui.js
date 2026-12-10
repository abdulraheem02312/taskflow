// Small UI helpers used instead of the browser's alert() and confirm():
// toast() shows a short message at the bottom, confirmDialog() asks a yes/no question.

// Dropdown lists are drawn by the page now (see "Dropdown lists" in system.css), so Escape
// on an open list reaches our own Escape handlers too and also closed the dialog or task
// panel behind it. While a list is open, Escape only closes the list.
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  let listOpen = false;
  try { listOpen = !!document.querySelector('select:open'); } catch { /* browser without :open */ }
  if (listOpen) e.stopImmediatePropagation();
}, true);

function toastStack() {
  let stack = document.querySelector('.toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.className = 'toast-stack';
    stack.setAttribute('role', 'status');
    stack.setAttribute('aria-live', 'polite');
    document.body.append(stack);
  }
  return stack;
}

function toast(message, type = 'info') {
  const stack = toastStack();
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  const dot = document.createElement('span');
  dot.className = 'toast-dot';
  const text = document.createElement('span');
  text.textContent = message;
  el.append(dot, text);
  stack.append(el);

  setTimeout(() => {
    el.classList.add('leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }, 3200);
}

// ---------- Undo toast ----------
// undoToast(message, { onUndo, onCommit }) shows a toast with an Undo button for
// about 6 seconds. Only one undo toast is live at a time: a new one commits the old.
// onUndo runs when Undo is clicked (or Ctrl+Z / Cmd+Z), onCommit when the toast
// expires, is closed or is replaced. Exactly one of the two runs.

const UNDO_MS = 6000;
let activeUndo = null;

function undoToast(message, { onUndo, onCommit } = {}) {
  if (activeUndo) activeUndo.finish('commit');
  const stack = toastStack();
  const el = document.createElement('div');
  el.className = 'toast toast-undo';
  const dot = document.createElement('span');
  dot.className = 'toast-dot';
  const text = document.createElement('span');
  text.className = 'toast-text';
  text.textContent = message;
  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'toast-action';
  undoBtn.textContent = 'Undo';
  undoBtn.title = 'Undo (Ctrl+Z)';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss');
  closeBtn.textContent = '×';
  const bar = document.createElement('span');
  bar.className = 'toast-timer';
  bar.style.animationDuration = `${UNDO_MS}ms`;
  el.append(dot, text, undoBtn, closeBtn, bar);
  stack.append(el);

  let timer = null;
  let left = UNDO_MS;
  let started = 0;
  const start = () => { started = Date.now(); timer = setTimeout(() => entry.finish('commit'), left); el.classList.remove('paused'); };
  const pause = () => { if (!timer) return; clearTimeout(timer); timer = null; left -= Date.now() - started; el.classList.add('paused'); };

  const entry = {
    done: false,
    finish(how) {
      if (entry.done) return;
      entry.done = true;
      clearTimeout(timer);
      if (activeUndo === entry) activeUndo = null;
      const hadFocus = el.contains(document.activeElement);
      el.classList.add('leaving');
      el.addEventListener('animationend', () => el.remove(), { once: true });
      setTimeout(() => el.remove(), 400); // in case animations are off
      if (hadFocus) {
        // Focus goes back to the keyboard-selected task, if there is one
        const row = document.querySelector('.kb-selected[data-task-id]');
        if (row) row.focus({ preventScroll: true }); else document.activeElement.blur();
      }
      try {
        if (how === 'undo') onUndo?.();
        else onCommit?.();
      } catch (err) { console.error(err); }
    },
  };

  undoBtn.addEventListener('click', () => entry.finish('undo'));
  closeBtn.addEventListener('click', () => entry.finish('commit'));
  // Hovering or focusing the toast pauses the countdown, so it can be read and reached
  el.addEventListener('mouseenter', pause);
  el.addEventListener('mouseleave', () => { if (!el.contains(document.activeElement)) start(); });
  el.addEventListener('focusin', pause);
  el.addEventListener('focusout', (e) => { if (!el.contains(e.relatedTarget) && !el.matches(':hover')) start(); });
  start();
  activeUndo = entry;
  return entry;
}

// Ctrl+Z (Cmd+Z on Mac) runs the latest Undo, but never while typing in a field
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z') return;
  if (!activeUndo || e.defaultPrevented) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
  e.preventDefault();
  activeUndo.finish('undo');
});

// A glass dialog with a title and close button. Escape (only when it is on top),
// a click outside, or close() shut it, and focus goes back where it was.
// Returns { modal, body, close } so the caller can fill in the body.
// Favorite star, outlined; buttons with the "on" class fill it (CSS)
const STAR_ICON = '<svg class="star-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2l1.75 3.6 3.95.55-2.86 2.77.68 3.93L8 11.2l-3.52 1.85.68-3.93L2.3 6.35l3.95-.55z"/></svg>';

// Call on a Tab keydown while a dialog is open: Tab and Shift+Tab wrap around inside
// box instead of reaching the page behind. A dropdown menu opened from the dialog
// keeps its own keyboard handling.
function keepTabInside(e, box) {
  const active = document.activeElement;
  if (active?.closest('.menu, .tag-picker')) return;
  const items = [...box.querySelectorAll('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.getClientRects().length);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const inside = box.contains(active);
  if (e.shiftKey && (active === first || !inside)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (active === last || !inside)) { e.preventDefault(); first.focus(); }
}

function openModal({ title, className = '' }) {
  const opener = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  const modal = document.createElement('div');
  modal.className = `modal ${className}`;
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');

  const head = document.createElement('div');
  head.className = 'modal-head';
  const heading = document.createElement('h3');
  heading.id = `modal-${Date.now()}`;
  heading.textContent = title;
  modal.setAttribute('aria-labelledby', heading.id);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'icon-btn';
  closeBtn.title = 'Close';
  closeBtn.setAttribute('aria-label', 'Close');
  closeBtn.textContent = '×';
  head.append(heading, closeBtn);

  const body = document.createElement('div');
  modal.append(head, body);
  backdrop.append(modal);
  document.body.append(backdrop);

  function close() {
    document.removeEventListener('keydown', onKey, true);
    backdrop.remove();
    opener?.focus?.();
  }
  function onKey(e) {
    if (e.key !== 'Escape' && e.key !== 'Tab') return;
    const open = document.querySelectorAll('.modal-backdrop');
    if (open[open.length - 1] !== backdrop) return; // a dialog on top of this one handles it
    if (e.key === 'Tab') return keepTabInside(e, modal);
    e.preventDefault();
    e.stopPropagation();
    close();
  }
  document.addEventListener('keydown', onKey, true);
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(); });
  modal.addEventListener('click', (e) => e.stopPropagation());
  return { modal, body, close };
}

// Rough password strength: 0 (empty) to 4 (strong)
function passwordStrength(password) {
  if (!password) return 0;
  let score = 0;
  if (password.length >= 8) score++;
  if (password.length >= 12) score++;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score++;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score++;
  return password.length < 8 ? 1 : Math.max(1, score);
}

// Colored bar + label under a new-password box
function bindStrengthMeter(input, meter) {
  const labels = ['', 'Too short or weak', 'Okay', 'Good', 'Strong'];
  const update = () => {
    const score = passwordStrength(input.value);
    meter.dataset.score = String(score);
    meter.querySelector('.meter-label').textContent = labels[score];
  };
  input.addEventListener('input', update);
  update();
}

// Resolves to true (confirmed) or false (cancelled, Escape, or click outside)
function confirmDialog({ title, message, confirmText = 'Delete', danger = true }) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;

    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.setAttribute('role', 'alertdialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'modal-title');

    const heading = document.createElement('h3');
    heading.id = 'modal-title';
    heading.textContent = title;
    const text = document.createElement('p');
    text.textContent = message;

    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const cancel = document.createElement('button');
    cancel.className = 'btn btn-ghost';
    cancel.textContent = 'Cancel';
    const ok = document.createElement('button');
    ok.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    ok.textContent = confirmText;
    actions.append(cancel, ok);

    modal.append(heading, text, actions);
    backdrop.append(modal);
    document.body.append(backdrop);
    ok.focus();

    function close(result) {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      previousFocus?.focus?.();
      resolve(result);
    }
    // Capture phase, so Escape here doesn't also close the task panel behind it
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(false);
      } else if (e.key === 'Tab') {
        // Keep keyboard focus inside the dialog
        e.preventDefault();
        (document.activeElement === ok ? cancel : ok).focus();
      }
    }
    document.addEventListener('keydown', onKey, true);
    cancel.addEventListener('click', () => close(false));
    ok.addEventListener('click', () => close(true));
    backdrop.addEventListener('mousedown', (e) => { if (e.target === backdrop) close(false); });
    modal.addEventListener('click', (e) => e.stopPropagation()); // don't trigger "click outside" closers
  });
}
