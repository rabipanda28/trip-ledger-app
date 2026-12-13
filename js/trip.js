// Understands a "one folder per trip" repo: trips/<name>/itinerary.md with bookings.md,
// stays.md, logistics.md and README.md beside it.
import { parseItinerary, addDays } from './parser.js';

const FOLDER_FILES = ['itinerary.md', 'bookings.md', 'stays.md', 'logistics.md', 'decisions.md', 'README.md'];
const fileName = (path) => path.slice(path.lastIndexOf('/') + 1);

export function findTrips(paths) {
  return paths
    .filter((p) => fileName(p).toLowerCase() === 'itinerary.md')
    .map((p) => {
      const folder = p.slice(0, p.lastIndexOf('/') + 1);
      const files = FOLDER_FILES
        .map((want) => paths.find((x) => x.toLowerCase() === `${folder}${want}`.toLowerCase()))
        .filter(Boolean);
      return { name: folder ? folder.slice(0, -1).split('/').pop() : 'This repo', files };
    });
}

// bookings.md rows arrive as one detail per cell. Join each row back into one line.
function bookingLines(details) {
  const lines = [];
  for (const { label, text } of details) {
    if (/^(property|hotel|item)$/i.test(label)) lines.push({ label: /^item$/i.test(label) ? 'Ticket' : 'Hotel', parts: [text] });
    else if (lines.length && label && !/^add$/i.test(text)) {
      lines[lines.length - 1].parts.push(/^status$/i.test(label) ? text : `${label}: ${text}`);
    }
  }
  return lines.map((l) => ({ label: l.label, text: l.parts.join(' · '), name: l.parts[0], status: l.parts[1] || '' }));
}

const shortDate = (iso) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  .format(new Date(`${iso}T00:00:00Z`)).replace(',', '');

// docs: [{ path, text }] from one trip folder.
export function combineTrip(docs, folderName) {
  const get = (name) => docs.find((d) => fileName(d.path).toLowerCase() === name)?.text;
  const trip = parseItinerary(get('itinerary.md') || '', { fileName: folderName });
  const heading = get('readme.md')?.match(/^#\s+(.+)$/m);
  if (heading) trip.title = heading[1].trim();

  const todo = [...trip.checklist];
  const add = (text) => { if (!todo.some((t) => t.text === text)) todo.push({ text, done: false }); };

  const bookings = get('bookings.md');
  if (bookings) {
    for (const day of parseItinerary(bookings).days) {
      const target = trip.days.find((d) => d.date === day.date);
      if (!target) continue;
      for (const line of bookingLines(day.details)) {
        target.details.unshift({ label: line.label, text: line.text });
        if (/^not (booked|confirmed)|possible/i.test(line.status)) add(`Book ${line.label.toLowerCase()}: ${line.name}, ${shortDate(day.date)}`);
      }
    }
  }
  for (const name of ['logistics.md', 'readme.md']) {
    for (const item of parseItinerary(get(name) || '').checklist) add(item.text);
  }

  trip.checklist = todo;
  // Only some nights have a price before everything is booked, so a total would mislead.
  trip.stayEstimate = 0;
  return trip;
}

// The checklist as it came from a stored trip's own files, before any edits on the phone.
function importedItems(trip) {
  const parsed = trip.docs
    ? combineTrip(trip.docs.map((d) => ({ path: d.name, text: d.text })), trip.name)
    : parseItinerary(trip.markdown || '');
  return parsed.checklist.map((c) => c.text);
}

// A newer plan for a trip already on the phone. Expenses, travellers, budget and name stay.
export function updateTrip(trip, parsed, { markdown, docs, source }, newId) {
  const before = new Set(importedItems(trip));
  const current = new Map(trip.checklist.map((c) => [c.text, c]));
  const incoming = parsed.checklist
    // Something removed on the phone stays removed.
    .filter((c) => current.has(c.text) || !before.has(c.text))
    .map((c) => {
      const old = current.get(c.text);
      return { id: old?.id || newId(), text: c.text, done: c.done || Boolean(old?.done) };
    });
  const fresh = new Set(parsed.checklist.map((c) => c.text));
  const ownItems = trip.checklist.filter((c) => !before.has(c.text) && !fresh.has(c.text));

  const startDate = parsed.startDate || trip.startDate;
  return {
    ...trip,
    startDate,
    endDate: parsed.endDate || trip.endDate,
    days: parsed.days.map((d) => ({ ...d, date: d.date || addDays(startDate, (d.number || 1) - 1) })),
    checklist: [...incoming, ...ownItems],
    stayEstimate: parsed.stayEstimate,
    markdown,
    docs,
    source,
  };
}

// A trip's source is "owner/repo/path/to/file.md".
export function splitSource(source) {
  const [owner, name, ...rest] = String(source || '').split('/');
  return owner && name && rest.length ? { repo: `${owner}/${name}`, path: rest.join('/') } : null;
}

// Fetches the latest version of the plan a trip was imported from.
export async function fetchSource(trip, token, { listMarkdown, readMarkdown }) {
  const { repo, path } = splitSource(trip.source);
  if (!trip.docs) {
    const markdown = await readMarkdown(repo, path, token);
    return { parsed: parseItinerary(markdown, { fileName: path.split('/').pop() }), markdown };
  }
  const found = findTrips(await listMarkdown(repo, token)).find((t) => t.files[0] === path);
  if (!found) throw new Error(`${path} is no longer in ${repo}.`);
  const docs = await Promise.all(found.files.map(async (p) => ({ path: p, text: await readMarkdown(repo, p, token) })));
  return {
    parsed: combineTrip(docs, found.name),
    markdown: docs[0].text,
    docs: docs.map((d) => ({ name: d.path.split('/').pop(), text: d.text })),
  };
}
