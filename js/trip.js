// Understands a "one folder per trip" repo: trips/<name>/itinerary.md with bookings.md,
// stays.md, logistics.md and README.md beside it.
import { parseItinerary } from './parser.js';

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
