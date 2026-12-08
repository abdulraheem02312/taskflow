// Fills the database with demo data: a small product team working on 5 projects, with
// sections, tasks, subtasks, tags, custom fields, rules, forms, comments, likes, history,
// status updates, goals, portfolios and inbox notifications. Dates are relative to today,
// so "due today", "overdue" and the Home charts always look alive.
// Usage: node --env-file=.env seed.js [your-email]   (run again = skipped, demo data already there)
// Demo teammates log in with their email (name@demo.test) and the password below.
import { randomBytes } from 'node:crypto';
import db, { transaction } from './db.js';
import { hashPassword } from './auth.js';

const DEMO_PASSWORD = 'demo1234';
const ownerEmail = process.argv[2] || 'abdulraheem02312@gmail.com';

const owner = await db.prepare('SELECT id, name FROM users WHERE email = ?').get(ownerEmail);
if (!owner) {
  console.log(`No user with email ${ownerEmail}. Sign up first, then run this again.`);
  process.exit(1);
}
if (await db.prepare("SELECT 1 FROM users WHERE email LIKE '%@demo.test'").get()) {
  console.log('Demo data is already there, nothing to do.');
  process.exit(0);
}

// ---------- Date helpers ----------
const DAY = 86400000;
// 'YYYY-MM-DD', offset in days from today (negative = past)
const day = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
// 'YYYY-MM-DD HH:MM:SS' (UTC), some days ago (fractions are fine)
const ago = (days) => new Date(Date.now() - days * DAY).toISOString().replace('T', ' ').slice(0, 19);
// ISO string, the format completed_at uses
const agoIso = (days) => new Date(Date.now() - days * DAY).toISOString();

const run = async (sql, ...args) => Number((await db.prepare(sql).run(...args)).lastInsertRowid);

// ---------- The team ----------
const TEAM = [
  ['ayesha', 'Ayesha Noor'],    // product designer
  ['bilal', 'Bilal Hussain'],   // frontend developer
  ['hamza', 'Hamza Raza'],      // backend developer
  ['fatima', 'Fatima Zahra'],   // QA and support
  ['maryam', 'Maryam Iqbal'],   // marketing
];

const TAGS = [
  ['design', '#f472b6'], ['frontend', '#60a5fa'], ['backend', '#a78bfa'], ['bug', '#f87171'],
  ['content', '#4ade80'], ['urgent', '#fb923c'], ['research', '#2dd4bf'], ['qa', '#fbbf24'],
];

// A task: T(title, section index, assignee key ('me', a teammate or null), priority, due offset, extra)
// extra: start (offset), done (days ago it was completed), created (days ago), tags, notes,
//        subs ([title, done]), repeat, fields ({ fieldKey: value }), doing (in my "Doing" column)
const T = (title, s, a, p, due, extra = {}) => ({ title, s, a, p, due, ...extra });

const PROJECTS = [
  {
    key: 'web', name: 'Website Relaunch', color: '#fb923c', status: 'on_track', due: 24, favorite: true,
    members: ['ayesha', 'bilal', 'fatima', 'maryam'],
    sections: ['Backlog', 'In progress', 'In review', 'Done'],
    fields: [
      { key: 'effort', name: 'Effort', type: 'single_select', options: [['s', 'Small', '#4ade80'], ['m', 'Medium', '#fbbf24'], ['l', 'Large', '#f87171']] },
      { key: 'points', name: 'Story points', type: 'number' },
    ],
    rules: [{ trigger: 'moved', section: 3, action: 'complete' }],
    form: { title: 'Website feedback', description: 'Found a problem on the new site? Tell us here and we will look at it.', section: 0 },
    updates: [
      ['at_risk', 'Waiting on the final About page copy from marketing.', 8],
      ['on_track', 'Homepage and pricing designs are signed off. The build started this week.', 1],
    ],
    tasks: [
      T('Kickoff meeting with the team', 3, 'me', 'medium', -14, { done: 6, created: 18, notes: 'Goals, scope, owners and the launch date.' }),
      T('Define site map and page list', 3, 'me', 'medium', -10, { start: -14, done: 9, created: 17, tags: ['research'], subs: [['Audit the current pages', 1], ['Group pages by user goal', 1], ['Get sign-off', 1]], fields: { effort: 's', points: 2 } }),
      T('Homepage hero design', 3, 'ayesha', 'high', -5, { start: -9, done: 4, created: 12, tags: ['design'], notes: 'One clear headline, one primary button, product screenshot on the right.', subs: [['Three sketch directions', 1], ['Pick one with the team', 1], ['Final version in Figma', 1]], fields: { effort: 'm', points: 5 } }),
      T('Pricing page design', 3, 'ayesha', 'medium', -2, { start: -6, done: 1, created: 9, tags: ['design'], fields: { effort: 's', points: 3 } }),
      T('Approve hero animations', 2, 'me', 'high', 0, { created: 2, tags: ['design'], notes: 'Check the motion on a slow phone too.' }),
      T('Build responsive navbar', 2, 'bilal', 'high', 0, { start: -3, created: 6, tags: ['frontend'], notes: 'Sticky on scroll, turns into a drawer under 768px.', subs: [['Desktop layout', 1], ['Mobile drawer', 1], ['Keyboard focus order', 0]], fields: { effort: 'm', points: 5 } }),
      T('Homepage hero build', 1, 'me', 'high', 2, { start: -1, created: 3, tags: ['frontend'], subs: [['Layout', 1], ['Animations', 0], ['Lighthouse score 90+', 0]], fields: { effort: 'l', points: 8 }, doing: true }),
      T('Fix broken footer links', 1, 'bilal', 'medium', -1, { created: 4, tags: ['bug', 'frontend'], notes: 'Privacy and Terms go to a 404 page.', fields: { effort: 's', points: 1 } }),
      T('Write About page copy', 1, 'maryam', 'low', 4, { created: 5, tags: ['content'] }),
      T('Compress images and convert to WebP', 0, 'me', 'medium', 6, { created: 2, tags: ['frontend'], notes: 'Keep every image under 200 KB.', fields: { effort: 's', points: 2 } }),
      T('Contact form with spam protection', 0, 'bilal', 'medium', 10, { start: 7, created: 3, tags: ['frontend', 'backend'], subs: [['Form UI', 0], ['Email on submit', 0], ['Honeypot field', 0]], fields: { effort: 'm', points: 5 } }),
      T('Accessibility pass (WCAG AA)', 0, 'fatima', 'high', 14, { start: 11, created: 4, tags: ['qa'], subs: [['Keyboard only run', 0], ['Screen reader run', 0], ['Color contrast check', 0]], fields: { effort: 'm', points: 5 } }),
      T('SEO meta tags and sitemap', 0, null, 'low', 16, { created: 1, tags: ['content'] }),
      T('Launch day checklist', 0, 'me', 'high', 22, { start: 22, created: 7, notes: 'DNS, redirects, analytics, backups, a last check on phones.' }),
    ],
  },
  {
    key: 'app', name: 'Mobile App 2.0', color: '#60a5fa', status: 'at_risk', due: 38,
    members: ['hamza', 'bilal', 'fatima', 'ayesha'],
    sections: ['Backlog', 'This sprint', 'QA', 'Shipped'],
    fields: [],
    rules: [{ trigger: 'moved', section: 2, action: 'assign', person: 'fatima' }],
    updates: [
      ['on_track', 'Sprint 12 started. Push notifications and offline mode are in.', 7],
      ['at_risk', 'The Android login crash is blocking the beta. Hamza is on it; launch may slip one week.', 0.5],
    ],
    tasks: [
      T('Sprint 12 planning', 3, 'me', 'medium', -7, { done: 7, created: 9 }),
      T('Crash reporting with Sentry', 3, 'hamza', 'medium', -4, { done: 5, created: 11, tags: ['backend'] }),
      T('Onboarding screens', 3, 'ayesha', 'medium', -3, { start: -10, done: 3, created: 12, tags: ['design', 'frontend'] }),
      T('Login crashes on Android 12', 1, 'hamza', 'high', -2, { created: 6, tags: ['bug', 'urgent'], notes: 'Happens right after Google sign in. The token refresh returns null.' }),
      T('Reply to beta tester emails', 1, 'me', 'medium', -1, { created: 3 }),
      T('Regression test on 6 devices', 2, 'fatima', 'high', 1, { created: 2, tags: ['qa'], subs: [['Pixel 7', 1], ['Galaxy A54', 1], ['iPhone 13', 0], ['iPhone SE', 0], ['Redmi Note 12', 0], ['iPad', 0]] }),
      T('Push notifications', 1, 'hamza', 'high', 3, { start: -4, created: 8, tags: ['backend'], subs: [['Firebase setup', 1], ['Android', 1], ['iPhone', 0]] }),
      T('Offline mode for tasks', 1, 'bilal', 'medium', 8, { start: 1, created: 5, tags: ['backend', 'frontend'] }),
      T('App store screenshots', 0, 'me', 'medium', 18, { created: 2, tags: ['design'] }),
      T('Beta test with 25 users', 0, 'me', 'high', 24, { start: 19, created: 4, notes: 'Collect feedback with a Taskflow form.' }),
      T('Dark mode support', 0, 'bilal', 'low', 28, { start: 21, created: 6, tags: ['frontend'] }),
    ],
  },
  {
    key: 'mkt', name: 'Spring Marketing Campaign', color: '#4ade80', status: 'on_track', due: 45,
    members: ['maryam', 'ayesha'],
    sections: ['Ideas', 'Planned', 'In progress', 'Published'],
    fields: [
      { key: 'channel', name: 'Channel', type: 'single_select', options: [['ig', 'Instagram', '#f472b6'], ['yt', 'YouTube', '#f87171'], ['em', 'Email', '#60a5fa'], ['bl', 'Blog', '#4ade80']] },
      { key: 'budget', name: 'Budget (PKR)', type: 'number' },
    ],
    rules: [],
    updates: [['on_track', 'Moodboard approved. The first posts go out next Monday.', 2]],
    tasks: [
      T('Campaign brief sign-off', 3, 'me', 'high', -3, { done: 2, created: 10, notes: 'Audience, message, channels and budget.' }),
      T('Pick an analytics tool', 3, 'me', 'low', -6, { done: 5, created: 11, tags: ['research'] }),
      T('Campaign moodboard', 3, 'ayesha', 'medium', -5, { done: 6, created: 12, tags: ['design'], fields: { channel: 'ig' } }),
      T('Instagram post calendar for March', 2, 'maryam', 'medium', 3, { start: -2, created: 5, tags: ['content'], fields: { channel: 'ig', budget: 15000 }, subs: [['Week 1', 1], ['Week 2', 1], ['Week 3', 0], ['Week 4', 0]] }),
      T('Three blog posts', 2, 'maryam', 'medium', 7, { created: 4, tags: ['content'], fields: { channel: 'bl' }, subs: [['Getting started with Taskflow', 1], ['5 tips for small teams', 0], ['Customer case study', 0]] }),
      T('Weekly analytics report', 2, 'me', 'low', 2, { created: 6, repeat: 'weekly', notes: 'Every Friday: reach, clicks and sign-ups.', doing: true }),
      T('Email newsletter #12', 1, 'me', 'medium', 9, { created: 1, tags: ['content'], fields: { channel: 'em' } }),
      T('YouTube product walkthrough (60s)', 1, 'ayesha', 'high', 12, { start: 8, created: 3, tags: ['design', 'content'], fields: { channel: 'yt', budget: 40000 }, notes: 'Script: problem, three features, call to action.' }),
      T('Influencer shortlist', 0, 'maryam', 'low', 20, { created: 2, tags: ['research'], fields: { channel: 'ig', budget: 120000 } }),
      T('Giveaway contest', 0, null, 'low', 30, { created: 1 }),
    ],
  },
  {
    key: 'sup', name: 'Customer Support', color: '#a78bfa', status: 'on_track', due: null,
    members: ['fatima', 'hamza'],
    sections: ['New', 'Investigating', 'Waiting on customer', 'Resolved'],
    fields: [],
    rules: [
      { trigger: 'added', action: 'assign', person: 'fatima' },
      { trigger: 'moved', section: 3, action: 'complete' },
    ],
    form: { title: 'Support request', description: 'Tell us what went wrong and we will get back to you within a day.', section: 0 },
    updates: [['on_track', 'Average first reply is 3 hours this week, down from 5.', 3]],
    tasks: [
      T('Review support reply templates', 3, 'me', 'low', -3, { done: 3, created: 8, tags: ['content'] }),
      T('Login loop on Safari (#1031)', 3, 'hamza', 'high', -3, { done: 2, created: 7, tags: ['bug'] }),
      T('How do I invite teammates? (#1036)', 3, 'fatima', 'low', -1, { done: 0.3, created: 4, tags: ['content'] }),
      T('Cannot reset password (#1042)', 1, 'hamza', 'high', 0, { created: 2, tags: ['bug', 'urgent'], notes: 'The customer says the reset email never arrives. Gmail address.' }),
      T('Slow project board (#1039)', 2, 'hamza', 'medium', 1, { created: 5, tags: ['bug', 'backend'], notes: 'Asked for their browser and how many tasks the project has.' }),
      T('Invoice shows the wrong currency (#1045)', 0, 'fatima', 'medium', 2, { created: 1, tags: ['bug'] }),
      T('Request: export tasks to CSV (#1047)', 0, null, 'low', 6, { created: 0.6, tags: ['research'], notes: 'Can I export my tasks to Excel?\n\nSent by Omar Sheikh through the form.' }),
      T('Weekly support summary', 1, 'me', 'low', 4, { created: 3, repeat: 'weekly' }),
    ],
  },
  {
    key: 'map', name: 'Product Roadmap 2027', color: '#2dd4bf', status: 'on_hold', due: 300,
    members: ['ayesha', 'bilal', 'hamza'],
    sections: ['Q1', 'Q2', 'Q3', 'Q4'],
    fields: [],
    rules: [],
    updates: [['on_hold', 'Paused until the website relaunch ships. Planning picks up after launch day.', 4]],
    tasks: [
      T('@mention suggestions in comments', 0, 'bilal', 'medium', 25, { start: 10, created: 10, tags: ['frontend'] }),
      T('Team workspaces', 0, 'bilal', 'high', 40, { start: 5, created: 10, tags: ['backend', 'frontend'] }),
      T('Roles and permissions', 0, 'hamza', 'high', 55, { start: 20, created: 10, tags: ['backend'] }),
      T('Google Calendar sync', 1, 'hamza', 'medium', 95, { start: 60, created: 9, tags: ['backend'] }),
      T('Multi-select on phones', 1, 'ayesha', 'low', 90, { start: 70, created: 9, tags: ['design', 'frontend'] }),
      T('AI task summaries', 2, 'me', 'medium', 170, { start: 120, created: 8, tags: ['research'] }),
      T('Public API v1', 3, 'hamza', 'high', 260, { start: 200, created: 8, tags: ['backend'] }),
    ],
  },
];

// Comments: [task title, author, text, days ago]. Authors must be in the project.
const COMMENTS = [
  ['Login crashes on Android 12', 'hamza', 'Found it: the token refresh returns null after Google sign in. The fix is in review.', 1.2],
  ['Login crashes on Android 12', 'me', '@Hamza great, can you add a test so it does not come back?', 0.9],
  ['Login crashes on Android 12', 'fatima', 'Retested on Android 12 and 13. It still crashes once on a cold start.', 0.2],
  ['Homepage hero design', 'ayesha', 'The final version is in Figma, page 2.', 5],
  ['Homepage hero design', 'me', 'Love it. Make the button a bit bigger on mobile.', 4.8],
  ['Homepage hero design', 'ayesha', 'Done, updated in Figma.', 4.5],
  ['Build responsive navbar', 'bilal', 'Ready for review. Only the keyboard focus order is left.', 1],
  ['Build responsive navbar', 'fatima', 'Tab skips the search button on the mobile drawer.', 0.7],
  ['Instagram post calendar for March', 'maryam', 'Week 3 needs product photos. @Ayesha can you share them?', 1.5],
  ['Instagram post calendar for March', 'ayesha', 'Uploading them tonight.', 1.3],
  ['Cannot reset password (#1042)', 'fatima', 'Customer confirmed: nothing in spam either.', 1],
  ['Cannot reset password (#1042)', 'hamza', 'Their company domain blocks our sender. Checking SPF and DKIM.', 0.4],
  ['Push notifications', 'hamza', 'iPhone needs the APNs key from the Apple developer account.', 2],
  ['Email newsletter #12', 'maryam', '@abdul can you write the intro for this one?', 0.6],
  ['YouTube product walkthrough (60s)', 'ayesha', 'Script draft is in the notes. Feedback welcome!', 2.5],
  ['Team workspaces', 'bilal', 'I think this needs roles first, or at least at the same time.', 6],
];

// Inbox for the owner: [actor, type, project key, task title or null, body, read?, days ago]
const INBOX = [
  ['fatima', 'comment', 'app', 'Login crashes on Android 12', 'Retested on Android 12 and 13. It still crashes once on a cold start.', false, 0.2],
  [null, 'form', 'sup', 'Request: export tasks to CSV (#1047)', 'From Omar Sheikh', false, 0.6],
  ['maryam', 'mention', 'mkt', 'Email newsletter #12', '@abdul can you write the intro for this one?', false, 0.6],
  ['hamza', 'status', 'app', null, 'At risk: The Android login crash is blocking the beta. Hamza is on it; launch may slip one week.', false, 0.5],
  ['bilal', 'assigned', 'web', 'Homepage hero build', null, true, 3],
  ['ayesha', 'completed', 'web', 'Pricing page design', null, true, 1],
  ['ayesha', 'comment', 'web', 'Homepage hero design', 'Done, updated in Figma.', true, 4.5],
  ['fatima', 'added', 'sup', null, null, true, 9],
];

await transaction(async () => {
  const me = owner.id;
  const hash = hashPassword(DEMO_PASSWORD);
  const people = { me };
  const names = { me: owner.name };
  for (const [key, name] of TEAM) {
    people[key] = await run('INSERT INTO users (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)', name, `${key}@demo.test`, hash, ago(40));
    names[key] = name;
  }
  const uid = (key) => (key ? people[key] : null);

  const tags = {};
  for (const [name, color] of TAGS) {
    const existing = await db.prepare('SELECT id FROM tags WHERE user_id = ? AND name = ?').get(me, name);
    tags[name] = existing ? existing.id : await run('INSERT INTO tags (user_id, name, color) VALUES (?, ?, ?)', me, name, color);
  }

  const projectIds = {};
  const taskByTitle = new Map(); // title -> { id, projectId, assignee }
  const events = [];             // [taskId, projectId, actorId, type, field, from, to, createdAt]
  let taskCount = 0;

  for (const p of PROJECTS) {
    const pid = await run('INSERT INTO projects (user_id, name, color, status, due_date, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      me, p.name, p.color, p.status, p.due === null ? null : day(p.due), ago(20));
    projectIds[p.key] = pid;
    await run("INSERT INTO project_members (project_id, user_id, role, favorite, created_at) VALUES (?, ?, 'owner', ?, ?)", pid, me, p.favorite ? 1 : 0, ago(20));
    for (const key of p.members) await run("INSERT INTO project_members (project_id, user_id, role, created_at) VALUES (?, ?, 'member', ?)", pid, people[key], ago(19));

    const sectionIds = [];
    for (const [i, name] of p.sections.entries()) sectionIds.push(await run('INSERT INTO sections (project_id, name, position) VALUES (?, ?, ?)', pid, name, i));
    const positions = sectionIds.map(() => 0);

    // Custom fields (option ids are short fixed strings, like the app's own)
    const fieldIds = {};
    for (const [i, f] of p.fields.entries()) {
      const options = (f.options || []).map(([id, name, color]) => ({ id, name, color }));
      // custom_fields is not in db.js's id tables, so ask for the id here
      fieldIds[f.key] = await run('INSERT INTO custom_fields (project_id, name, type, options, position) VALUES (?, ?, ?, ?::jsonb, ?) RETURNING id',
        pid, f.name, f.type, JSON.stringify(options), i);
    }

    // Rules and the public form
    for (const r of p.rules) {
      await run('INSERT INTO rules (project_id, trigger, trigger_value, action, action_value, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        pid, r.trigger, r.trigger === 'moved' ? sectionIds[r.section] : null, r.action, r.person ? String(people[r.person]) : null, me, ago(15));
    }
    if (p.form) {
      await db.prepare('INSERT INTO forms (project_id, token, enabled, title, description, section_id) VALUES (?, ?, 1, ?, ?, ?)')
        .run(pid, randomBytes(12).toString('hex'), p.form.title, p.form.description, sectionIds[p.form.section]);
    }

    for (const t of p.tasks) {
      const assignee = uid(t.a);
      const created = t.created ?? 5;
      const doneAt = t.done === undefined ? null : agoIso(t.done);
      const tid = await run(`INSERT INTO tasks (project_id, section_id, position, title, notes, due_date, start_date, priority,
          completed, completed_at, assignee_id, assigned_by, repeat, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        pid, sectionIds[t.s], positions[t.s]++, t.title, t.notes || '', day(t.due), t.start === undefined ? null : day(t.start), t.p,
        doneAt ? 1 : 0, doneAt, assignee, assignee ? me : null, t.repeat || null, ago(created));
      taskCount++;
      taskByTitle.set(t.title, { id: tid, projectId: pid, assignee });

      for (const name of t.tags || []) await run('INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)', tid, tags[name]);
      for (const [i, [title, done]] of (t.subs || []).entries()) {
        await run('INSERT INTO subtasks (task_id, title, completed, position) VALUES (?, ?, ?, ?)', tid, title, doneAt || done ? 1 : 0, i);
      }
      for (const [key, value] of Object.entries(t.fields || {})) {
        await db.prepare('INSERT INTO task_field_values (task_id, field_id, value) VALUES (?, ?, ?::jsonb)').run(tid, fieldIds[key], JSON.stringify(value));
      }
      if (t.doing) await db.prepare("INSERT INTO my_task_state (user_id, task_id, state) VALUES (?, ?, 'doing')").run(me, tid);

      // History: created, then moved along, then completed
      const actor = t.a && t.a !== 'me' && t.s > 0 ? assignee : me;
      events.push([tid, pid, me, 'created', null, null, null, ago(created)]);
      if (assignee) events.push([tid, pid, me, 'changed', 'assignee', null, names[t.a], ago(created - 0.01)]);
      if (t.s > 0) {
        const movedAt = doneAt ? (t.done + created) / 2 : Math.max(0.1, created / 2);
        events.push([tid, pid, actor, 'changed', 'section', p.sections[0], p.sections[t.s], ago(movedAt)]);
      }
      if (doneAt) events.push([tid, pid, assignee || me, 'completed', null, null, null, ago(t.done)]);
    }

    for (const [status, body, daysAgo] of p.updates) {
      await run('INSERT INTO status_updates (project_id, user_id, status, body, created_at) VALUES (?, ?, ?, ?, ?)', pid, me, status, body, ago(daysAgo));
    }
  }

  // A few recent edits so the history and Home's "Recent activity" read naturally
  const edit = (title, actor, field, from, to, daysAgo) => {
    const t = taskByTitle.get(title);
    events.push([t.id, t.projectId, people[actor], 'changed', field, from, to, ago(daysAgo)]);
  };
  edit('Login crashes on Android 12', 'hamza', 'priority', 'medium', 'high', 1.4);
  edit('Fix broken footer links', 'bilal', 'due_date', day(-3), day(-1), 2);
  edit('YouTube product walkthrough (60s)', 'ayesha', 'notes', null, null, 2.4);
  edit('Approve hero animations', 'me', 'due_date', day(1), day(0), 0.3);

  // Insert the history oldest first, so ids follow time like real use
  events.sort((a, b) => a[7].localeCompare(b[7]));
  for (const e of events) {
    await run('INSERT INTO task_events (task_id, project_id, actor_id, type, field, old_value, new_value, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', ...e);
  }

  // Comments and likes
  for (const [title, author, body, daysAgo] of COMMENTS) {
    const cid = await run('INSERT INTO comments (task_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', taskByTitle.get(title).id, people[author], body, ago(daysAgo));
    if (author !== 'me' && daysAgo > 1) await run("INSERT INTO likes (kind, item_id, user_id) VALUES ('comment', ?, ?)", cid, me);
  }
  for (const [title, who] of [['Homepage hero design', 'bilal'], ['Homepage hero design', 'maryam'], ['Campaign moodboard', 'maryam'], ['Crash reporting with Sentry', 'fatima']]) {
    await run("INSERT INTO likes (kind, item_id, user_id) VALUES ('task', ?, ?)", taskByTitle.get(title).id, people[who]);
  }

  // Dependencies: a task can't really start until another one is done
  for (const [task, blockedBy] of [
    ['Beta test with 25 users', 'Login crashes on Android 12'],
    ['Launch day checklist', 'Accessibility pass (WCAG AA)'],
    ['Roles and permissions', 'Team workspaces'],
  ]) {
    await run('INSERT INTO task_dependencies (task_id, blocked_by_id) VALUES (?, ?)', taskByTitle.get(task).id, taskByTitle.get(blockedBy).id);
  }

  // Inbox
  for (const [actor, type, project, title, body, read, daysAgo] of INBOX) {
    await run('INSERT INTO notifications (user_id, actor_id, type, project_id, task_id, body, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      me, uid(actor), type, projectIds[project], title ? taskByTitle.get(title).id : null, body, read ? ago(Math.max(0, daysAgo - 0.1)) : null, ago(daysAgo));
  }

  // Goals (linked goals measure their progress from the projects)
  const goal = (title, notes, due, status, progress, projects) => run('INSERT INTO goals (user_id, title, notes, due_date, status, progress, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    me, title, notes, day(due), status, progress, ago(20)).then(async (gid) => {
    for (const key of projects) await run('INSERT INTO goal_projects (goal_id, project_id) VALUES (?, ?)', gid, projectIds[key]);
  });
  await goal('Launch the new website', 'New design, faster pages and a working contact form.', 25, 'on_track', 0, ['web']);
  await goal('Ship Mobile App 2.0 to both stores', 'Android and iPhone, with push notifications and offline mode.', 40, 'at_risk', 0, ['app']);
  await goal('Reach 5,000 newsletter subscribers', 'We are at 3,100. The spring campaign should bring the rest.', 90, 'on_track', 62, []);
  await goal('First support reply in under 4 hours', 'Measured every Friday in the support summary.', 30, 'on_track', 0, ['sup']);

  // Portfolios
  for (const [name, color, keys] of [['Client launches', '#fb923c', ['web', 'app', 'mkt']], ['Operations', '#2dd4bf', ['sup', 'map']]]) {
    const pf = await run('INSERT INTO portfolios (user_id, name, color, created_at) VALUES (?, ?, ?, ?)', me, name, color, ago(18));
    for (const key of keys) await run('INSERT INTO portfolio_projects (portfolio_id, project_id) VALUES (?, ?)', pf, projectIds[key]);
  }

  console.log(`Done. Added ${TEAM.length} teammates, ${PROJECTS.length} projects, ${taskCount} tasks and ${events.length} history events for ${owner.name}.`);
  console.log(`Teammates log in as ${TEAM.map(([k]) => k).join('/')}@demo.test with password ${DEMO_PASSWORD}`);
});
await db.pool.end();
