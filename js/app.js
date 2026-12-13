import { parseItinerary, addDays } from './parser.js';
import { CATEGORIES, toPaise, formatINR, total, totalsBy, settle, toCSV } from './money.js';
import { parseRepo, listMarkdown, readMarkdown } from './github.js';
import { findTrips, combineTrip, updateTrip, splitSource, fetchSource } from './trip.js';
import { CATEGORY_ICONS, dayIcon, detailIcon, dietChip, bookingChip, countdown } from './flair.js';

const STORE = 'trip-ledger-v1';
// Kept apart from trip data so the token never ends up in a backup.
const GITHUB = 'trip-ledger-github';
const $ = (sel, root = document) => root.querySelector(sel);

// Text only ever reaches the page through textContent, so file contents cannot inject markup.
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== false && c != null));
  return el;
}

function load() {
  try {
    const data = JSON.parse(localStorage.getItem(STORE));
    if (data && Array.isArray(data.trips)) return data;
  } catch { /* fall through to empty */ }
  return { trips: [], currentId: null };
}

const state = load();
let tab = 'plan';
let openDay = null;

function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify(state));
  } catch {
    alert('Could not save on this device. Export a backup from the Trip tab.');
  }
}

const trip = () => state.trips.find((t) => t.id === state.currentId) || null;
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

function todayISO() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function niceDate(iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
}

/* ---------- import ---------- */

async function importItinerary(file) {
  if (!file) return;
  if (file.size > 1_000_000) return alert('That file is over 1 MB. Choose the itinerary Markdown file.');
  importText(await file.text(), file.name);
}

function importText(markdown, fileName, source) {
  if (!markdown.trim()) return alert('That file is empty.');
  offerImport(parseItinerary(markdown, { fileName }), markdown, undefined, source);
}

function savedGithub() {
  try { return JSON.parse(localStorage.getItem(GITHUB)) || {}; } catch { return {}; }
}

let notice = '';
let refreshing = false;

async function refreshTrip(id) {
  const t = state.trips.find((x) => x.id === id);
  if (!t || refreshing) return;
  refreshing = true;
  notice = '';
  render();
  try {
    const latest = await fetchSource(t, savedGithub().token || '', { listMarkdown, readMarkdown });
    if (!latest.parsed.days.length) throw new Error('The file in the repo has no dated days, so your plan was left as it was.');
    // Look the trip up again: it may have changed, or gone, while downloading.
    const at = state.trips.findIndex((x) => x.id === id);
    if (at < 0) return;
    state.trips[at] = updateTrip(state.trips[at], latest.parsed, { markdown: latest.markdown, docs: latest.docs, source: t.source }, uid);
    notice = '✓ Plan updated from GitHub. Your expenses are unchanged.';
    openDay = null;
    save();
  } catch (err) {
    alert(err.message);
    // A missing or expired token is fixed on the import screen.
    if (/token/i.test(err.message)) githubSheet(splitSource(t.source).repo);
  } finally {
    refreshing = false;
    render();
  }
}

const refreshButton = (t) => splitSource(t.source) && h('button', {
  class: 'button secondary', disabled: refreshing, onclick: () => refreshTrip(t.id),
}, refreshing ? 'Updating…' : '🔄 Update plan from GitHub');

function githubSheet(presetRepo) {
  const saved = savedGithub();

  const sheet = $('#sheet');
  const repo = h('input', { value: (typeof presetRepo === 'string' && presetRepo) || saved.repo || '', placeholder: 'owner/name', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false' });
  const token = h('input', { type: 'password', value: saved.token || '', autocomplete: 'off', placeholder: 'Only for private repos' });
  const remember = h('input', { type: 'checkbox', checked: true });
  const status = h('p', { class: 'muted', role: 'status' });
  const files = h('ul', { class: 'card list' });
  const submit = h('button', { type: 'submit', class: 'button' }, 'Find itineraries');

  const attempt = async (message, work) => {
    status.className = 'muted';
    status.textContent = message;
    submit.disabled = true;
    try { await work(); } catch (err) { status.className = 'error'; status.textContent = err.message; }
    submit.disabled = false;
  };

  const pick = (name, path, key) => attempt('Downloading…', async () => {
    const markdown = await readMarkdown(name, path, key);
    if (!markdown.trim()) throw new Error('That file is empty.');
    sheet.close();
    importText(markdown, path.split('/').pop(), `${name}/${path}`);
  });

  const pickTrip = (name, found, key) => attempt('Downloading…', async () => {
    const docs = await Promise.all(found.files.map(async (path) => ({ path, text: await readMarkdown(name, path, key) })));
    const parsed = combineTrip(docs, found.name);
    sheet.close();
    offerImport(parsed, docs[0].text, docs.map((d) => ({ name: d.path.split('/').pop(), text: d.text })), `${name}/${found.files[0]}`);
  });

  const choice = (label, note, onclick) => h('li', {}, h('button', { type: 'button', class: 'row', onclick },
    h('span', {}, label), note && h('small', {}, note)));

  const showFiles = (name, paths, key) => {
    status.textContent = paths.length ? 'Choose your itinerary:' : 'No .md files in that repo yet.';
    files.replaceChildren(...paths.map((p) => choice(p, '', () => pick(name, p, key))));
  };

  const showTrips = (name, paths, key) => {
    const trips = findTrips(paths);
    if (!trips.length) return showFiles(name, paths, key);
    status.textContent = 'Choose your trip:';
    files.replaceChildren(
      ...trips.map((t) => choice(t.name, `${t.files.length} files`, () => pickTrip(name, t, key))),
      choice('Pick a single file instead', '', () => showFiles(name, paths, key)));
  };

  const find = (e) => {
    e.preventDefault();
    files.replaceChildren();
    const name = parseRepo(repo.value);
    const key = token.value.trim();
    if (!name) { status.className = 'error'; status.textContent = 'Enter the repo as owner/name, or paste its GitHub link.'; return; }
    attempt('Looking…', async () => {
      const paths = await listMarkdown(name, key);
      localStorage.setItem(GITHUB, JSON.stringify({ repo: name, token: remember.checked ? key : '' }));
      showTrips(name, paths, key);
    });
  };

  sheet.replaceChildren(h('form', { novalidate: true, onsubmit: find },
    h('div', { class: 'sheet-head' },
      h('button', { type: 'button', class: 'link', onclick: () => sheet.close() }, 'Cancel'),
      h('h2', {}, 'Import from GitHub'),
      h('span', { class: 'spacer' })),
    field('Repository', repo),
    field('Access token', token),
    h('label', { class: 'check' }, remember, 'Remember the token on this phone'),
    h('p', { class: 'muted' }, 'For a private repo, make a fine-grained token at github.com/settings/personal-access-tokens with access to that repo only, and Contents set to Read-only.'),
    submit, status, files,
    saved.token && h('button', {
      type: 'button', class: 'button danger',
      onclick: () => { localStorage.removeItem(GITHUB); token.value = ''; status.textContent = 'Token removed from this phone.'; },
    }, 'Forget saved token')));
  sheet.showModal();
}

// source says where the plan came from, so a later import can find the same trip.
function offerImport(parsed, markdown, docs, source) {
  const existing = (source && state.trips.find((t) => t.source === source))
    || state.trips.find((t) => (!source || !t.source) && t.name === parsed.title);
  if (!existing || !parsed.days.length) return reviewTrip(parsed, markdown, docs, source);

  const count = existing.expenses.length;
  openSheet('Update trip', [
    h('p', {}, `“${existing.name}” is already on this phone. Update its plan?`),
    h('p', { class: 'muted' }, `Your ${count} expense${count === 1 ? '' : 's'}, travellers, budget and ticked items are kept. The new plan has ${parsed.days.length} days.`),
  ], 'Update', () => {
    state.trips[state.trips.indexOf(existing)] = updateTrip(existing, parsed, { markdown, docs, source }, uid);
    state.currentId = existing.id;
    tab = 'plan';
    openDay = null;
    save();
  }, h('button', { type: 'button', class: 'button secondary', onclick: () => reviewTrip(parsed, markdown, docs, source) }, 'Create a separate trip instead'));
}

function reviewTrip(parsed, markdown, docs, source) {
  const name = h('input', { id: 'f-name', value: parsed.title, required: true });
  const start = h('input', { id: 'f-start', type: 'date', value: parsed.startDate || todayISO(), required: true });
  const end = h('input', { id: 'f-end', type: 'date', value: parsed.endDate || parsed.startDate || todayISO(), required: true });
  const people = h('input', { id: 'f-people', placeholder: 'Me, Asha, Ravi', autocapitalize: 'words' });
  const budget = h('input', { id: 'f-budget', inputmode: 'decimal', placeholder: 'Optional' });

  openSheet('New trip', [
    h('p', { class: 'muted' }, `Found ${parsed.days.length} days and ${parsed.checklist.length} checklist items.`),
    parsed.days.length === 0 && h('p', { class: 'warn' }, 'No dated headings or table rows were found. You can still track expenses, and the full file is under Plan.'),
    field('Trip name', name),
    h('div', { class: 'pair' }, field('Starts', start), field('Ends', end)),
    field('Travellers, separated by commas', people),
    field('Budget (₹)', budget),
    parsed.stayEstimate > 0 && h('p', { class: 'muted' }, `Stay prices in the file add up to about ${formatINR(parsed.stayEstimate * 100)}.`),
  ], 'Create trip', () => {
    if (end.value < start.value) return 'The end date is before the start date.';
    const travellers = [...new Set(people.value.split(',').map((p) => p.trim()).filter(Boolean))];
    if (budget.value.trim() && !toPaise(budget.value)) return 'Enter the budget as a number, or leave it empty.';
    const days = parsed.days.map((d) => ({ ...d, date: d.date || addDays(start.value, (d.number || 1) - 1) }));
    const created = {
      id: uid(), name: name.value.trim() || parsed.title,
      startDate: start.value, endDate: end.value,
      travellers: travellers.length ? travellers : ['Me'],
      budget: toPaise(budget.value) || 0,
      stayEstimate: parsed.stayEstimate, days, markdown, docs, source,
      checklist: parsed.checklist.map((c) => ({ ...c, id: uid() })),
      expenses: [],
    };
    state.trips.push(created);
    state.currentId = created.id;
    tab = 'plan';
    openDay = null;
    save();
    navigator.storage?.persist?.();
  });
}

function filePicker(label, accept, onFile, cls = 'button') {
  const input = h('input', {
    type: 'file', accept, class: 'visually-hidden',
    onchange: (e) => { const [f] = e.target.files; e.target.value = ''; onFile(f); },
  });
  return h('label', { class: cls }, label, input);
}

const mdPicker = (label, cls) => filePicker(label, '.md,.markdown,.txt,text/markdown,text/plain', importItinerary, cls);

/* ---------- sheet (modal form) ---------- */

function field(label, control) {
  return h('label', { class: 'field' }, h('span', {}, label), control);
}

function openSheet(title, body, submitLabel, onSubmit, extra) {
  const sheet = $('#sheet');
  const error = h('p', { class: 'error', role: 'alert' });
  sheet.replaceChildren(h('form', {
    novalidate: true,
    onsubmit: (e) => {
      e.preventDefault();
      const problem = onSubmit();
      if (problem) { error.textContent = problem; return; }
      sheet.close();
      render();
    },
  },
    h('div', { class: 'sheet-head' },
      h('button', { type: 'button', class: 'link', onclick: () => sheet.close() }, 'Cancel'),
      h('h2', {}, title),
      h('button', { type: 'submit', class: 'link strong' }, submitLabel)),
    error, body, extra));
  if (!sheet.open) sheet.showModal();
}

/* ---------- expenses ---------- */

function expenseSheet(existing, presetDate) {
  const t = trip();
  const today = todayISO();
  const amount = h('input', { inputmode: 'decimal', class: 'amount-input', placeholder: '0', value: existing ? String(existing.amount / 100) : '' });
  const category = h('select', {}, CATEGORIES.map((c) => h('option', { value: c }, `${CATEGORY_ICONS[c]} ${c}`)));
  category.value = existing?.category || 'Food';
  const note = h('input', { placeholder: 'What was it for?', value: existing?.note || '' });
  const date = h('input', { type: 'date', value: existing?.date || presetDate || today });
  const paidBy = h('select', {}, t.travellers.map((p) => h('option', { value: p }, p)));
  paidBy.value = existing?.paidBy || t.lastPayer || t.travellers[0];
  const boxes = t.travellers.map((p) => h('input', { type: 'checkbox', value: p, checked: existing ? existing.split.includes(p) : true }));

  openSheet(existing ? 'Edit expense' : 'Add expense', [
    field('Amount (₹)', amount),
    field('Category', category),
    field('Note', note),
    field('Date', date),
    t.travellers.length > 1 && [
      field('Paid by', paidBy),
      h('fieldset', {}, h('legend', {}, 'Split between'),
        boxes.map((box, i) => h('label', { class: 'check' }, box, t.travellers[i]))),
    ],
  ], 'Save', () => {
    const paise = toPaise(amount.value);
    if (!paise) return 'Enter an amount above zero.';
    if (!date.value) return 'Choose a date.';
    const split = boxes.filter((b) => b.checked).map((b) => b.value);
    if (!split.length) return 'Pick at least one person to split between.';
    const expense = {
      id: existing?.id || uid(), amount: paise, category: category.value,
      note: note.value.trim(), date: date.value, paidBy: paidBy.value, split,
    };
    if (existing) t.expenses[t.expenses.findIndex((e) => e.id === existing.id)] = expense;
    else t.expenses.push(expense);
    t.lastPayer = paidBy.value;
    save();
  }, existing && h('button', {
    type: 'button', class: 'button danger',
    onclick: () => {
      if (!confirm('Delete this expense?')) return;
      t.expenses = t.expenses.filter((e) => e.id !== existing.id);
      save();
      $('#sheet').close();
      render();
    },
  }, 'Delete expense'));
  if (!existing) amount.focus();
}

function expenseRow(e) {
  const t = trip();
  return h('li', {}, h('button', { class: 'row', onclick: () => expenseSheet(e) },
    h('span', { class: 'badge small', 'aria-hidden': 'true' }, CATEGORY_ICONS[e.category] || '✨'),
    h('span', { class: 'grow' },
      h('strong', {}, e.note || e.category),
      h('small', {}, [e.note ? e.category : null, t.travellers.length > 1 ? `${e.paidBy} paid` : null].filter(Boolean).join(' · '))),
    h('span', { class: 'money' }, formatINR(e.amount))));
}

/* ---------- views ---------- */

const chip = ({ text, tone }) => h('span', { class: `chip ${tone}` }, text);

function planView(t) {
  const today = todayISO();
  if (openDay === null) openDay = t.days.find((d) => d.date === today)?.date || t.days[0]?.date || '';
  return [
    notice && h('p', { class: 'notice', role: 'status' }, notice),
    refreshButton(t),
    t.days.map((day, index) => {
      const spent = total(t.expenses.filter((e) => e.date === day.date));
      const shown = day.details.filter((d) => d.text !== day.title);
      const diet = shown.map((d) => dietChip(d.text)).find(Boolean);
      const details = h('details', { class: `card day tone${index % 4}${day.date === today ? ' today' : ''}`, open: day.date === openDay },
        h('summary', {},
          h('span', { class: 'badge', 'aria-hidden': 'true' }, dayIcon(day.title)),
          h('span', { class: 'day-text' },
            h('span', { class: 'date' }, `Day ${index + 1} · ${niceDate(day.date)}`, day.date === today && h('em', {}, 'Today')),
            h('strong', {}, day.title || 'Plans'),
            (diet || spent > 0) && h('span', { class: 'chips' },
              diet && chip(diet),
              spent > 0 && chip({ text: `💸 ${formatINR(spent)}`, tone: 'plain' })))),
        h('dl', {}, shown.filter((d) => !dietChip(d.text)).map((d) => {
          const booking = bookingChip(d.text);
          return h('div', {},
            h('span', { class: 'detail-icon', 'aria-hidden': 'true' }, detailIcon(d.label)),
            h('span', {}, d.label && h('dt', {}, d.label, booking && chip(booking)), h('dd', {}, d.text)));
        })),
        h('button', { class: 'button secondary', onclick: () => expenseSheet(null, day.date) }, '＋ Add expense for this day'));
      details.addEventListener('toggle', () => { if (details.open) openDay = day.date; });
      return details;
    }),
    !t.days.length && h('p', { class: 'muted' }, 'No days were recognised in this file.'),
    (t.docs || [{ name: 'Full itinerary file', text: t.markdown }]).map((doc) =>
      h('details', { class: 'card' }, h('summary', {}, h('strong', {}, `📄 ${doc.name}`)), h('pre', {}, doc.text))),
  ];
}

function expensesView(t) {
  const dates = [...new Set(t.expenses.map((e) => e.date))].sort().reverse();
  return [
    h('button', { class: 'button', onclick: () => expenseSheet() }, '＋ Add expense'),
    !t.expenses.length && h('div', { class: 'nothing' }, h('span', { 'aria-hidden': 'true' }, '🧾'), h('p', {}, 'Nothing spent yet.'), h('p', { class: 'muted' }, 'Your first chai goes here.')),
    dates.map((date) => {
      const list = t.expenses.filter((e) => e.date === date).reverse();
      return h('section', {},
        h('h3', {}, h('span', {}, niceDate(date)), h('span', {}, formatINR(total(list)))),
        h('ul', { class: 'card list' }, list.map(expenseRow)));
    }),
  ];
}

function bar(label, amount, max, icon) {
  return h('li', {},
    h('div', { class: 'bar-label' }, h('span', {}, icon && h('span', { 'aria-hidden': 'true' }, `${icon} `), label), h('span', { class: 'money' }, formatINR(amount))),
    h('progress', { max, value: amount, 'aria-label': label }));
}

function summaryView(t) {
  const spent = total(t.expenses);
  const left = t.budget - spent;
  const byCategory = totalsBy(t.expenses, 'category').sort((a, b) => b[1] - a[1]);
  const byDay = totalsBy(t.expenses, 'date').sort((a, b) => a[0].localeCompare(b[0]));
  const { balance, transfers } = settle(t.expenses, t.travellers);
  return [
    h('div', { class: 'card hero' },
      h('small', {}, 'Spent so far'),
      h('div', { class: 'big' }, formatINR(spent)),
      t.budget > 0 && [
        h('progress', { max: t.budget, value: Math.min(spent, t.budget), class: left < 0 ? 'over' : '', 'aria-label': 'Budget used' }),
        h('p', { class: left < 0 ? 'error' : 'muted' }, left < 0 ? `${formatINR(-left)} over budget` : `${formatINR(left)} left of ${formatINR(t.budget)}`),
      ],
      t.stayEstimate > 0 && h('p', { class: 'muted' }, `Stay estimate from itinerary: ${formatINR(t.stayEstimate * 100)}`)),
    byCategory.length > 0 && h('section', {}, h('h3', {}, 'By category'),
      h('ul', { class: 'card bars' }, byCategory.map(([c, a]) => bar(c, a, byCategory[0][1], CATEGORY_ICONS[c])))),
    byDay.length > 0 && h('section', {}, h('h3', {}, 'By day'),
      h('ul', { class: 'card bars' }, byDay.map(([d, a]) => bar(niceDate(d), a, Math.max(...byDay.map((x) => x[1])))))),
    t.travellers.length > 1 && spent > 0 && h('section', {}, h('h3', {}, 'Settle up'),
      h('ul', { class: 'card list' },
        transfers.length
          ? transfers.map((x) => h('li', { class: 'row' }, h('span', {}, `${x.from} pays ${x.to}`), h('span', { class: 'money' }, formatINR(x.amount))))
          : h('li', { class: 'row' }, 'Everyone is square.')),
      h('ul', { class: 'card list' }, [...balance].map(([p, v]) => h('li', { class: 'row' },
        h('span', {}, p),
        h('small', {}, v === 0 ? 'square' : v > 0 ? `is owed ${formatINR(v)}` : `owes ${formatINR(-v)}`))))),
  ];
}

function checklistView(t) {
  const input = h('input', { placeholder: 'Add an item', 'aria-label': 'New checklist item' });
  return [
    h('form', {
      class: 'add-row',
      onsubmit: (e) => {
        e.preventDefault();
        if (!input.value.trim()) return;
        t.checklist.push({ id: uid(), text: input.value.trim(), done: false });
        save();
        render();
      },
    }, input, h('button', { class: 'button' }, 'Add')),
    t.checklist.length > 0 && h('ul', { class: 'card list' }, t.checklist.map((item) => h('li', { class: 'row' },
      h('label', { class: `check${item.done ? ' done' : ''}` },
        h('input', { type: 'checkbox', checked: item.done, onchange: (e) => { item.done = e.target.checked; save(); render(); } }),
        h('span', {}, item.text)),
      h('button', {
        class: 'link', 'aria-label': `Remove ${item.text}`,
        onclick: () => { t.checklist = t.checklist.filter((c) => c.id !== item.id); save(); render(); },
      }, '✕')))),
  ];
}

/* ---------- trip settings, backup ---------- */

async function share(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function validTrip(t) {
  return t && typeof t.id === 'string' && typeof t.name === 'string'
    && ['days', 'checklist', 'expenses', 'travellers'].every((k) => Array.isArray(t[k]))
    && t.expenses.every((e) => Number.isInteger(e.amount) && typeof e.date === 'string' && Array.isArray(e.split));
}

async function restore(file) {
  if (!file) return;
  let trips;
  try { trips = JSON.parse(await file.text()).trips; } catch { /* reported below */ }
  if (!Array.isArray(trips) || !trips.every(validTrip)) return alert('That is not a Trip Ledger backup.');
  const clashes = trips.filter((t) => state.trips.some((x) => x.id === t.id)).length;
  if (clashes && !confirm(`Replace ${clashes} trip(s) on this phone with the backup copy?`)) return;
  for (const t of trips) {
    const at = state.trips.findIndex((x) => x.id === t.id);
    if (at >= 0) state.trips[at] = t;
    else state.trips.push(t);
  }
  state.currentId = trips[0]?.id || state.currentId;
  openDay = null;
  save();
  render();
}

function tripView(t) {
  const name = h('input', { value: t.name });
  const people = h('input', { value: t.travellers.join(', ') });
  const budget = h('input', { inputmode: 'decimal', value: t.budget ? String(t.budget / 100) : '' });
  const message = h('p', { role: 'status', class: 'muted' });
  return [
    h('form', {
      class: 'card pad',
      onsubmit: (e) => {
        e.preventDefault();
        const next = [...new Set(people.value.split(',').map((p) => p.trim()).filter(Boolean))];
        const used = new Set(t.expenses.flatMap((x) => [x.paidBy, ...x.split]));
        const missing = [...used].filter((p) => !next.includes(p));
        if (!next.length) { message.textContent = 'Keep at least one traveller.'; return; }
        if (missing.length) { message.textContent = `${missing.join(', ')} still has expenses, so cannot be removed or renamed.`; return; }
        if (budget.value.trim() && !toPaise(budget.value)) { message.textContent = 'Enter the budget as a number.'; return; }
        t.name = name.value.trim() || t.name;
        t.travellers = next;
        t.budget = toPaise(budget.value) || 0;
        save();
        render();
      },
    }, field('Trip name', name), field('Travellers, separated by commas', people), field('Budget (₹)', budget), message,
    h('button', { class: 'button' }, 'Save changes')),

    state.trips.length > 1 && h('section', {}, h('h3', {}, 'Your trips'),
      h('ul', { class: 'card list' }, state.trips.map((x) => h('li', {}, h('button', {
        class: 'row', 'aria-current': x.id === t.id ? 'true' : false,
        onclick: () => { state.currentId = x.id; openDay = null; tab = 'plan'; notice = ''; save(); render(); },
      }, h('span', {}, x.name), h('small', {}, x.id === t.id ? 'Open' : niceDate(x.startDate))))))),

    refreshButton(t),
    mdPicker('Import another itinerary', 'button secondary'),
    h('button', { class: 'button secondary', onclick: githubSheet }, 'Import from GitHub'),
    h('button', { class: 'button secondary', onclick: () => share('expenses.csv', toCSV(t.expenses), 'text/csv') }, 'Export expenses (CSV)'),
    h('button', { class: 'button secondary', onclick: () => share('trip-ledger-backup.json', JSON.stringify({ trips: state.trips }), 'application/json') }, 'Back up all trips'),
    filePicker('Restore a backup', '.json,application/json', restore, 'button secondary'),
    h('button', {
      class: 'button danger',
      onclick: () => {
        if (!confirm(`Delete "${t.name}" and its ${t.expenses.length} expenses? This cannot be undone.`)) return;
        state.trips = state.trips.filter((x) => x.id !== t.id);
        state.currentId = state.trips[0]?.id || null;
        openDay = null;
        tab = 'plan';
        save();
        render();
      },
    }, 'Delete this trip'),
  ];
}

const TABS = [
  ['plan', 'Plan', planView, '🗺️'],
  ['expenses', 'Expenses', expensesView, '💸'],
  ['summary', 'Summary', summaryView, '📊'],
  ['checklist', 'Checklist', checklistView, '✅'],
  ['trip', 'Trip', tripView, '🧳'],
];

function render() {
  const t = trip();
  const nav = $('#tabs');
  nav.hidden = !t;
  if (!t) {
    $('#header').replaceChildren();
    $('#main').replaceChildren(h('div', { class: 'empty' },
      h('div', { class: 'postcard', 'aria-hidden': 'true' }, h('span', { class: 'sun' }), h('span', { class: 'ride' }, '🚗')),
      h('h1', {}, 'Trip Ledger'),
      h('p', { class: 'tagline' }, 'Pack light. Track everything.'),
      h('p', {}, 'Choose your itinerary Markdown file to create a trip. Everything stays on this phone.'),
      mdPicker('Import itinerary', 'button'),
      h('button', { class: 'button secondary', onclick: githubSheet }, 'Import from GitHub'),
      filePicker('Restore a backup', '.json,application/json', restore, 'button secondary')));
    return;
  }
  const [, label, view] = TABS.find(([id]) => id === tab);
  $('#header').replaceChildren(
    h('div', { class: 'banner' },
      h('span', { class: 'sun', 'aria-hidden': 'true' }),
      h('h1', {}, t.name),
      h('p', {}, `${niceDate(t.startDate, { day: 'numeric', month: 'short' })} – ${niceDate(t.endDate, { day: 'numeric', month: 'short', year: 'numeric' })}`),
      h('div', { class: 'chips' },
        chip({ text: countdown(todayISO(), t.startDate, t.endDate), tone: 'glass' }),
        chip({ text: `💸 ${formatINR(total(t.expenses))} spent`, tone: 'glass' }))));
  $('#main').replaceChildren(h('h2', { class: 'visually-hidden' }, label), ...[view(t)].flat(Infinity).filter(Boolean));
  nav.replaceChildren(...TABS.map(([id, text, , icon]) => h('button', {
    'aria-current': id === tab ? 'page' : false,
    onclick: () => { tab = id; notice = ''; render(); window.scrollTo(0, 0); },
  }, h('span', { class: 'tab-icon', 'aria-hidden': 'true' }, icon), text)));
}

render();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
