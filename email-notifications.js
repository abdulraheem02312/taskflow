// Email notifications: per-user preferences, instant emails (batched), the daily
// digest, invite emails and one-click unsubscribe links.
// Every email goes through sendMail() in mail.js, which only logs (never sends)
// test addresses and everything when MAIL_DISABLED=1.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import db, { outsideTransaction } from './db.js';
import { sendMail, escapeHtml, getOutbox } from './mail.js';

const PORT = process.env.PORT || 3000;
const APP_URL = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const IS_PROD = process.env.NODE_ENV === 'production';

// ---------- Preferences ----------

export const EMAIL_TYPES = [
  { key: 'assigned', label: 'Tasks assigned to you', choices: ['instant', 'digest', 'off'] },
  { key: 'mention', label: 'Mentions in comments', choices: ['instant', 'digest', 'off'] },
  { key: 'comment', label: 'Comments on your tasks', choices: ['instant', 'digest', 'off'] },
  { key: 'due_soon', label: 'Tasks due today or tomorrow', choices: ['digest', 'off'] },
  { key: 'added_to_project', label: 'Added to a project', choices: ['instant', 'digest', 'off'] },
  { key: 'status_update', label: 'Project status updates', choices: ['instant', 'digest', 'off'] },
];
const TYPE_BY_KEY = Object.fromEntries(EMAIL_TYPES.map((t) => [t.key, t]));
const DEFAULTS = { assigned: 'instant', mention: 'instant', comment: 'digest', due_soon: 'digest', added_to_project: 'instant', status_update: 'digest' };
// In-app notification type -> email preference key. Other in-app types (completed,
// attached, form) stay in the inbox only.
const PREF_FOR = { assigned: 'assigned', mention: 'mention', comment: 'comment', status: 'status_update', added: 'added_to_project' };

const validZone = (tz) => {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
};

export async function getSettings(userId) {
  const row = await db.prepare('SELECT prefs, paused, timezone, last_digest_at FROM notification_settings WHERE user_id = ?').get(userId);
  const saved = row?.prefs || {};
  const prefs = {};
  for (const t of EMAIL_TYPES) prefs[t.key] = t.choices.includes(saved[t.key]) ? saved[t.key] : DEFAULTS[t.key];
  return { prefs, paused: !!row?.paused, timezone: row?.timezone || null, last_digest_at: row?.last_digest_at ?? null };
}

// body: { prefs?: { type: choice }, paused?: bool, timezone?: string }. Returns an error string or null.
export async function saveSettings(userId, body) {
  const current = await getSettings(userId);
  const prefs = { ...current.prefs };
  if (body.prefs !== undefined) {
    if (!body.prefs || typeof body.prefs !== 'object' || Array.isArray(body.prefs)) return 'prefs must be an object';
    for (const [key, value] of Object.entries(body.prefs)) {
      const type = TYPE_BY_KEY[key];
      if (!type) return `Unknown email type: ${String(key).slice(0, 40)}`;
      if (!type.choices.includes(value)) return `${type.label} can be: ${type.choices.join(', ')}`;
      prefs[key] = value;
    }
  }
  const paused = body.paused === undefined ? current.paused : !!body.paused;
  let timezone = current.timezone;
  if (body.timezone !== undefined && body.timezone !== null) {
    if (!validZone(body.timezone)) return 'Unknown time zone';
    timezone = body.timezone;
  }
  await db.prepare(`
    INSERT INTO notification_settings (user_id, prefs, paused, timezone) VALUES (?, ?::jsonb, ?, ?)
    ON CONFLICT (user_id) DO UPDATE SET prefs = EXCLUDED.prefs, paused = EXCLUDED.paused, timezone = EXCLUDED.timezone
  `).run(userId, JSON.stringify(prefs), paused ? 1 : 0, timezone);
  return null;
}

// ---------- Unsubscribe tokens (HMAC signed, key kept in the database) ----------

let keyPromise = null;
function signingKey() {
  keyPromise ||= (async () => {
    await db.prepare('INSERT INTO app_secrets (name, value) VALUES (?, ?) ON CONFLICT (name) DO NOTHING')
      .run('unsubscribe_key', randomBytes(32).toString('hex'));
    return (await db.prepare('SELECT value FROM app_secrets WHERE name = ?').get('unsubscribe_key')).value;
  })().catch((err) => { keyPromise = null; throw err; });
  return keyPromise;
}

// 'digest' is a special type: it turns off every type that is set to the daily digest
const UNSUB_TYPES = new Set([...EMAIL_TYPES.map((t) => t.key), 'digest']);

async function unsubscribeToken(userId, type) {
  const payload = `${userId}.${type}`;
  const sig = createHmac('sha256', await signingKey()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

async function readToken(token) {
  const m = /^(\d{1,10})\.([a-z_]{1,32})\.([A-Za-z0-9_-]{43})$/.exec(String(token || ''));
  if (!m || !UNSUB_TYPES.has(m[2])) return null;
  const expected = createHmac('sha256', await signingKey()).update(`${m[1]}.${m[2]}`).digest();
  const given = Buffer.from(m[3], 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { userId: Number(m[1]), type: m[2] };
}

async function unsubscribeUrl(userId, type) {
  return `${APP_URL}/unsubscribe?token=${encodeURIComponent(await unsubscribeToken(userId, type))}`;
}

// ---------- Building emails ----------

const SETTINGS_URL = `${APP_URL}/app/settings`;
const oneLine = (value, max = 140) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function itemLink(n) {
  if (n.project_id && n.task_id) return `${APP_URL}/app/projects/${n.project_id}?task=${n.task_id}`;
  if (n.project_id) return `${APP_URL}/app/projects/${n.project_id}`;
  return `${APP_URL}/app`;
}

// One notification -> { text, quote, link }
function describe(n) {
  const who = oneLine(n.actor_name, 80) || 'Someone';
  const task = oneLine(n.task_title, 120) || 'a task';
  const project = oneLine(n.project_name, 120) || 'a project';
  const quote = n.body ? oneLine(n.body) : '';
  switch (n.type) {
    case 'assigned': return { text: `${who} assigned you "${task}" in ${project}`, quote: '', link: itemLink(n) };
    case 'mention': return { text: `${who} mentioned you on "${task}"`, quote, link: itemLink(n) };
    case 'comment': return { text: `${who} commented on "${task}"`, quote, link: itemLink(n) };
    case 'status': return { text: `${who} posted a status update on ${project}`, quote, link: itemLink(n) };
    case 'added': return { text: `${who} added you to the project ${project}`, quote: '', link: itemLink(n) };
    default: return { text: `New activity on ${project}`, quote, link: itemLink(n) };
  }
}

function layout({ title, intro, rows, footerLinks }) {
  const rowHtml = rows.map((r) => `
      <div style="padding:14px 0;border-top:1px solid #2a2a2a">
        <div style="color:#f4f4f4;font-size:15px;line-height:1.5">${escapeHtml(r.text)}</div>
        ${r.quote ? `<div style="color:#a3a3a3;font-size:14px;line-height:1.5;margin-top:4px">"${escapeHtml(r.quote)}"</div>` : ''}
        ${r.link ? `<a href="${escapeHtml(r.link)}" style="display:inline-block;margin-top:8px;color:#fff;font-size:14px;font-weight:600">${escapeHtml(r.linkLabel || 'Open in Taskflow')}</a>` : ''}
      </div>`).join('');
  const footer = footerLinks.map((l) => `<a href="${escapeHtml(l.url)}" style="color:#8a8a8a">${escapeHtml(l.label)}</a>`).join(' &middot; ');
  return `
  <div style="background:#050505;padding:32px 16px;font-family:Inter,Segoe UI,Arial,sans-serif">
    <div style="max-width:520px;margin:0 auto;background:#111;border:1px solid #2a2a2a;border-radius:16px;padding:28px;color:#f4f4f4">
      <div style="font-size:18px;font-weight:700;margin-bottom:20px">Taskflow</div>
      <h1 style="font-size:20px;margin:0 0 8px">${escapeHtml(title)}</h1>
      ${intro ? `<p style="color:#a3a3a3;line-height:1.6;margin:0 0 12px">${escapeHtml(intro)}</p>` : ''}
      ${rowHtml}
      <p style="color:#6b6b6b;font-size:12px;line-height:1.7;margin:24px 0 0;border-top:1px solid #2a2a2a;padding-top:16px">${footer}</p>
    </div>
  </div>`;
}

function plainText({ greeting, intro, rows, footerLinks }) {
  const lines = [greeting, ''];
  if (intro) lines.push(intro, '');
  for (const r of rows) {
    lines.push(`- ${r.text}`);
    if (r.quote) lines.push(`  "${r.quote}"`);
    if (r.link) lines.push(`  ${r.link}`);
    lines.push('');
  }
  lines.push('--');
  for (const l of footerLinks) lines.push(`${l.label}: ${l.url}`);
  return lines.join('\n');
}

const cleanSubject = (value) => oneLine(value, 150);

async function deliver(user, { subject, title, intro, rows, unsubTypes, kind }) {
  const footerLinks = [{ label: 'Email settings', url: SETTINGS_URL }];
  for (const type of unsubTypes) {
    const label = type === 'digest' ? 'Stop daily digest emails' : `Unsubscribe from "${TYPE_BY_KEY[type].label}" emails`;
    footerLinks.push({ label, url: await unsubscribeUrl(user.id, type) });
  }
  const text = plainText({ greeting: `Hi ${oneLine(user.name, 80)},`, intro, rows, footerLinks });
  const html = layout({ title, intro, rows, footerLinks });
  const headers = unsubTypes.length === 1 ? {
    'List-Unsubscribe': `<${footerLinks[1].url}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  } : undefined;
  await sendMail({ to: user.email, subject: cleanSubject(subject), text, html, headers });
  await db.prepare('INSERT INTO email_log (user_id, kind, sent_at) VALUES (?, ?, ?)').run(user.id, kind, Date.now());
}

// ---------- Instant emails (batched, rate limited) ----------

const BATCH_MS = 2 * 60 * 1000;
const MAX_PER_HOUR = 30;
const batches = new Map(); // user id -> { lastSentAt, timer, ids: [] }

async function overLimit(userId) {
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM email_log WHERE user_id = ? AND sent_at > ?')
    .get(userId, Date.now() - 60 * 60 * 1000);
  return n >= MAX_PER_HOUR;
}

const NOTIFICATION_ROWS = `
  SELECT n.*, a.name AS actor_name, p.name AS project_name, t.title AS task_title
  FROM notifications n
  LEFT JOIN users a ON a.id = n.actor_id
  LEFT JOIN projects p ON p.id = n.project_id
  LEFT JOIN tasks t ON t.id = n.task_id
`;

async function sendInstant(userId, ids) {
  const user = await db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(userId);
  if (!user || !ids.length) return;
  const settings = await getSettings(userId);
  const rows = (await db.prepare(`${NOTIFICATION_ROWS} WHERE n.user_id = ? AND n.id = ANY(?::int[]) AND n.emailed_at IS NULL ORDER BY n.id`)
    .all(userId, ids)).filter((n) => settings.prefs[PREF_FOR[n.type]] === 'instant');
  if (!rows.length || settings.paused) return;
  if (await overLimit(userId)) {
    // Too many emails this hour: these wait for the daily digest instead
    await db.prepare("UPDATE notifications SET email_mode = 'digest' WHERE id = ANY(?::int[])").run(rows.map((n) => n.id));
    return;
  }
  const items = rows.map(describe);
  const single = rows.length === 1;
  const invite = single && rows[0].type === 'added';
  const subject = invite
    ? `${oneLine(rows[0].actor_name, 60) || 'Someone'} added you to ${oneLine(rows[0].project_name, 80)} on Taskflow`
    : single ? items[0].text : `${rows.length} new updates on Taskflow`;
  await deliver(user, {
    subject,
    title: invite ? "You've been added to a project" : single ? 'New on Taskflow' : `${rows.length} new updates`,
    intro: invite ? 'You can now see and work on its tasks.' : single ? '' : 'Here is what happened in the last few minutes.',
    rows: items.map((r) => ({ ...r, linkLabel: invite ? 'Open the project' : 'Open in Taskflow' })),
    unsubTypes: [...new Set(rows.map((n) => PREF_FOR[n.type]))],
    kind: invite ? 'invite' : 'instant',
  });
  await db.prepare('UPDATE notifications SET emailed_at = now_text() WHERE id = ANY(?::int[])').run(rows.map((n) => n.id));
}

function flushLater(userId, batch) {
  const wait = Math.max(1000, batch.lastSentAt + BATCH_MS - Date.now());
  batch.timer = setTimeout(() => {
    const ids = batch.ids.splice(0);
    batch.timer = null;
    batch.lastSentAt = Date.now();
    sendInstant(userId, ids).catch((err) => console.error('Could not send the notification email:', err.message));
  }, wait);
  batch.timer.unref?.();
}

async function queueInstant(userId, id) {
  let batch = batches.get(userId);
  if (!batch) batches.set(userId, (batch = { lastSentAt: 0, timer: null, ids: [] }));
  if (batch.timer || Date.now() - batch.lastSentAt < BATCH_MS) {
    // An email just went out: collect everything for the rest of the 2 minutes into one email
    batch.ids.push(id);
    if (!batch.timer) flushLater(userId, batch);
    return;
  }
  batch.lastSentAt = Date.now();
  await sendInstant(userId, [id]);
}

// Called by notify() in server.js right after an inbox notification is saved.
export function onNotification({ id, userId, actorId, type }) {
  const pref = PREF_FOR[type];
  if (!pref || !id || !userId || userId === actorId) return;
  outsideTransaction(() => {
    (async () => {
      const settings = await getSettings(userId);
      const mode = settings.prefs[pref];
      if (settings.paused || mode === 'off') return;
      await db.prepare('UPDATE notifications SET email_mode = ? WHERE id = ?').run(mode, id);
      if (mode !== 'instant') return;
      if (type === 'added') await sendInstant(userId, [id]); // invite emails go out on their own, right away
      else await queueInstant(userId, id);
    })().catch((err) => console.error('Could not send the notification email:', err.message));
  });
}

// ---------- Daily digest ----------

function zoneNow(tz, date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}
const nextDay = (ymd) => new Date(Date.parse(`${ymd}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
const utcText = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

// Sends one digest to this user if there is anything in it. Returns what happened.
export async function runDigest(userId) {
  const user = await db.prepare('SELECT id, name, email FROM users WHERE id = ?').get(userId);
  if (!user) return { sent: false, reason: 'no user' };
  const settings = await getSettings(userId);
  const tz = validZone(settings.timezone) ? settings.timezone : 'UTC';
  const markDone = () => db.prepare(`
    INSERT INTO notification_settings (user_id, last_digest_at) VALUES (?, ?)
    ON CONFLICT (user_id) DO UPDATE SET last_digest_at = EXCLUDED.last_digest_at
  `).run(userId, Date.now());
  if (settings.paused) { await markDone(); return { sent: false, reason: 'paused' }; }

  // Unread notifications set to the digest, plus instant ones that never went out
  // (rate limited, or the server restarted inside a 2 minute batch). At most a week back.
  const notes = (await db.prepare(`${NOTIFICATION_ROWS}
    WHERE n.user_id = ? AND n.emailed_at IS NULL AND n.read_at IS NULL AND n.archived_at IS NULL
      AND n.created_at > ?
      AND (n.email_mode = 'digest' OR (n.email_mode = 'instant' AND n.created_at < ?))
    ORDER BY n.id LIMIT 100`).all(userId, utcText(Date.now() - 7 * 86400000), utcText(Date.now() - 10 * 60000)))
    .filter((n) => settings.prefs[PREF_FOR[n.type]] !== 'off');

  let due = [];
  const today = zoneNow(tz).date;
  // Due tasks go in at most one digest per local day (a second run the same day skips them)
  const hadDigestToday = settings.last_digest_at && zoneNow(tz, new Date(Number(settings.last_digest_at))).date >= today;
  if (settings.prefs.due_soon === 'digest' && !hadDigestToday) {
    const tomorrow = nextDay(today);
    due = await db.prepare(`
      SELECT t.id, t.title, t.due_date, t.project_id, p.name AS project_name FROM tasks t
      JOIN projects p ON p.id = t.project_id AND p.archived = 0
      JOIN project_members m ON m.project_id = t.project_id AND m.user_id = t.assignee_id
      WHERE t.assignee_id = ? AND t.completed = 0 AND t.due_date IN (?, ?)
      ORDER BY t.due_date, t.id LIMIT 50
    `).all(userId, today, tomorrow);
    due = due.map((t) => ({
      text: `"${oneLine(t.title, 120)}" in ${oneLine(t.project_name, 120)} is due ${t.due_date === today ? 'today' : 'tomorrow'}`,
      quote: '',
      link: `${APP_URL}/app/projects/${t.project_id}?task=${t.id}`,
    }));
  }

  if (!notes.length && !due.length) { await markDone(); return { sent: false, reason: 'nothing to send' }; }

  const rows = [...due, ...notes.map(describe)];
  const parts = [];
  if (due.length) parts.push(`${due.length} task${due.length === 1 ? '' : 's'} due soon`);
  if (notes.length) parts.push(`${notes.length} update${notes.length === 1 ? '' : 's'}`);
  await deliver(user, {
    subject: `Your Taskflow digest: ${parts.join(', ')}`,
    title: 'Your daily digest',
    intro: parts.join(' and ') + '.',
    rows,
    unsubTypes: ['digest'],
    kind: 'digest',
  });
  if (notes.length) await db.prepare('UPDATE notifications SET emailed_at = now_text() WHERE id = ANY(?::int[])').run(notes.map((n) => n.id));
  await markDone();
  return { sent: true, notifications: notes.length, due: due.length };
}

// Every 10 minutes: anyone whose local time is 8:00 or later and who has not had
// today's digest gets it. Runs only in production, or when EMAIL_DIGEST_SCHEDULER=1,
// so a dev server never emails real people by itself (use POST /api/dev/run-digest).
let digestRunning = false;
async function digestTick() {
  if (digestRunning) return;
  digestRunning = true;
  try {
    const users = await db.prepare(`
      SELECT u.id, s.timezone, s.last_digest_at FROM users u
      LEFT JOIN notification_settings s ON s.user_id = u.id
      WHERE COALESCE(s.paused, 0) = 0
    `).all();
    for (const u of users) {
      const tz = validZone(u.timezone) ? u.timezone : 'UTC';
      const now = zoneNow(tz);
      if (now.hour < 8) continue;
      if (u.last_digest_at && zoneNow(tz, new Date(Number(u.last_digest_at))).date >= now.date) continue;
      await runDigest(u.id).catch((err) => console.error('Digest failed for a user:', err.message));
    }
  } catch (err) {
    console.error('Digest run failed:', err.message);
  } finally {
    digestRunning = false;
  }
}

export function startDigestScheduler() {
  if (!IS_PROD && process.env.EMAIL_DIGEST_SCHEDULER !== '1') return false;
  setTimeout(digestTick, 60 * 1000).unref();
  setInterval(digestTick, 10 * 60 * 1000).unref();
  return true;
}

// ---------- Routes ----------

const CHOICE_NAMES = { instant: 'Instant email', digest: 'Daily digest', off: 'Off' };

function unsubscribePage({ ok, heading, message }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${ok ? 'Unsubscribed' : 'Link not valid'} | Taskflow</title>
  <meta name="robots" content="noindex">
  <link rel="icon" href="/img/favicon.png" type="image/png">
  <script>(function(){var M={midnight:"dark",forest:"dark",sand:"light",rose:"light"};var p="system";try{p=localStorage.getItem("theme")||"system"}catch(e){}var t=p==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):(M[p]||(p==="light"?"light":"dark"));var h=document.documentElement;h.dataset.theme=t;if(M[p])h.dataset.palette=p;else delete h.dataset.palette;})();</script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Inter+Tight:wght@500;600;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/css/style.css">
  <link rel="stylesheet" href="/css/site.css">
  <link rel="stylesheet" href="/css/system.css">
</head>
<body class="site">
  <header class="site-nav">
    <div class="nav-inner">
      <a class="logo" href="/"><img class="logo-mark" src="/img/logo.png" alt="" width="26" height="26"> Taskflow</a>
    </div>
  </header>
  <main class="hero not-found">
    <span class="glass-pill"><span class="dot"></span> Email settings</span>
    <h1><span class="shine">${escapeHtml(heading)}</span></h1>
    <p class="lead">${escapeHtml(message)}</p>
    <div class="hero-cta">
      <a class="btn btn-primary btn-lg" href="/app/settings">Open email settings</a>
      <a class="btn btn-lg" href="/">Back to home</a>
    </div>
  </main>
</body>
</html>`;
}

async function applyUnsubscribe(token) {
  const found = await readToken(token);
  if (!found) return null;
  const user = await db.prepare('SELECT id FROM users WHERE id = ?').get(found.userId);
  if (!user) return null;
  const { prefs } = await getSettings(found.userId);
  const changes = {};
  if (found.type === 'digest') {
    for (const [key, value] of Object.entries(prefs)) if (value === 'digest') changes[key] = 'off';
  } else {
    changes[found.type] = 'off';
  }
  await saveSettings(found.userId, { prefs: changes });
  return found;
}

export function installEmailRoutes(app, requireUser) {
  app.get('/api/me/notification-settings', requireUser, async (req, res) => {
    const s = await getSettings(req.user.id);
    res.json({ prefs: s.prefs, paused: s.paused, timezone: s.timezone, types: EMAIL_TYPES, choiceNames: CHOICE_NAMES });
  });

  app.put('/api/me/notification-settings', requireUser, async (req, res) => {
    const error = await saveSettings(req.user.id, req.body || {});
    if (error) return res.status(400).json({ error });
    const s = await getSettings(req.user.id);
    res.json({ prefs: s.prefs, paused: s.paused, timezone: s.timezone, types: EMAIL_TYPES, choiceNames: CHOICE_NAMES });
  });

  // Opening the link in the email turns that email type off and says so
  app.get('/unsubscribe', async (req, res) => {
    res.set({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    const done = await applyUnsubscribe(req.query.token);
    if (!done) {
      return res.status(400).send(unsubscribePage({ ok: false, heading: 'This link does not work', message: 'The unsubscribe link is broken or no longer valid. You can still change every email setting in Taskflow.' }));
    }
    const what = done.type === 'digest' ? 'daily digest emails' : `"${TYPE_BY_KEY[done.type].label}" emails`;
    res.send(unsubscribePage({ ok: true, heading: "You're unsubscribed", message: `You will no longer get ${what}. You can turn them back on any time in Settings.` }));
  });

  // One-click unsubscribe from mail apps (List-Unsubscribe-Post)
  app.post('/unsubscribe', async (req, res) => {
    const done = await applyUnsubscribe(req.query.token);
    res.status(done ? 200 : 400).type('text').send(done ? 'Unsubscribed' : 'Invalid link');
  });

  // Dev-only helpers for testing without sending anything. Not added in production.
  if (!IS_PROD) {
    app.get('/api/dev/outbox', requireUser, (req, res) => {
      res.json(getOutbox(req.user.email));
    });
    app.post('/api/dev/run-digest', requireUser, async (req, res) => {
      res.json(await runDigest(req.user.id));
    });
  }
}
