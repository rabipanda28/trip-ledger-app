// Turns an itinerary written in Markdown into a trip. Tolerant by design: it reads
// dated headings, dated table rows and checklists, and ignores what it cannot place
// (the full text stays viewable in the app).

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b';
const SEP = '\\s*(?:-|–|—|to)\\s*';
const ORD = '(?:st|nd|rd|th)?';

const pad = (n) => String(n).padStart(2, '0');
const monthOf = (name) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

function iso(y, m, d) {
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function addDays(isoDate, n) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function plain(text) {
  return String(text)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|[\s(])[*_]([^*_]+)[*_](?=$|[\s).,;:!?])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

// All single dates in a string, as {day, month, year|null, index, length}.
function findDates(text) {
  const found = [];
  const take = (re, map) => {
    for (const m of text.matchAll(re)) {
      const hit = { ...map(m), index: m.index, length: m[0].length };
      const overlaps = found.some((f) => hit.index < f.index + f.length && f.index < hit.index + hit.length);
      if (!overlaps && hit.month >= 1 && hit.month <= 12 && hit.day >= 1 && hit.day <= 31) found.push(hit);
    }
  };
  take(/\b(20\d\d)-(\d\d)-(\d\d)\b/g, (m) => ({ year: +m[1], month: +m[2], day: +m[3] }));
  take(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d\d)\b/g, (m) => ({ day: +m[1], month: +m[2], year: +m[3] }));
  take(new RegExp(`\\b(\\d{1,2})${ORD}[\\s-]+(?:of\\s+)?(${MON})(?:,?\\s*(20\\d\\d))?`, 'gi'),
    (m) => ({ day: +m[1], month: monthOf(m[2]), year: m[3] ? +m[3] : null }));
  take(new RegExp(`\\b(${MON})\\s+(\\d{1,2})${ORD}\\b(?:,?\\s*(20\\d\\d))?`, 'gi'),
    (m) => ({ day: +m[2], month: monthOf(m[1]), year: m[3] ? +m[3] : null }));
  return found.sort((a, b) => a.index - b.index);
}

// "17-26 Dec 2026" or "28 Dec - 3 Jan 2027".
function findRange(text) {
  let m = text.match(new RegExp(`\\b(\\d{1,2})${ORD}${SEP}(\\d{1,2})${ORD}\\s+(${MON})(?:,?\\s*(20\\d\\d))?`, 'i'));
  if (m) {
    const month = monthOf(m[3]);
    const year = m[4] ? +m[4] : null;
    return { from: { day: +m[1], month, year }, to: { day: +m[2], month, year } };
  }
  const dates = findDates(text);
  if (dates.length === 2) {
    const between = text.slice(dates[0].index + dates[0].length, dates[1].index);
    if (/^\s*(?:-|–|—|to)\s*(?:[a-z]{3,9},?\s*)?$/i.test(between)) return { from: dates[0], to: dates[1] };
  }
  return null;
}

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => plain(c.replace(/\\\|/g, '|')));
}

const isDivider = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);

export function parseAmount(text) {
  // First rupee figure, else first bare number with a thousands separator.
  const s = String(text);
  const m = s.match(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)\s*(lakh|k\b)?/i) || s.match(/\b(\d{1,3}(?:,\d{2,3})+)\b/);
  if (!m) return null;
  let n = Number(m[1].replace(/,/g, ''));
  if (/lakh/i.test(m[2] || '')) n *= 100000;
  else if (/k/i.test(m[2] || '')) n *= 1000;
  return Number.isFinite(n) ? n : null;
}

export function parseItinerary(markdown, { fileName = 'Trip', today = new Date() } = {}) {
  const lines = String(markdown).replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const heading = (l) => l.match(/^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/);

  const h1 = lines.map(heading).find((m) => m && m[1].length === 1);
  const title = plain(h1 ? h1[2] : fileName.replace(/\.(md|markdown|txt)$/i, ''));
  const defaultYear = +(String(markdown).match(/\b20\d\d\b/) || [today.getFullYear()])[0];

  const range = findRange(title) || lines.slice(0, 15).map((l) => findRange(plain(l))).find(Boolean) || null;
  const startMonth = range?.from.month ?? findDates(plain(markdown))[0]?.month ?? 1;
  // A trip that starts in December and reaches January rolls into the next year.
  const toIso = (d) => iso(d.year ?? (d.month < startMonth - 6 ? defaultYear + 1 : defaultYear), d.month, d.day);

  let rangeStart = range ? iso(range.from.year ?? range.to.year ?? defaultYear, range.from.month, range.from.day) : null;
  let rangeEnd = range ? toIso(range.to) : null;
  if (rangeStart && rangeEnd && rangeEnd < rangeStart) rangeStart = iso(+rangeStart.slice(0, 4) - 1, range.from.month, range.from.day);

  const byKey = new Map();
  const getDay = (date, number) => {
    let key = date;
    if (!key) key = `n${number}`;
    if (!byKey.has(key)) byKey.set(key, { date: date || null, number: number || null, title: '', details: [] });
    const day = byKey.get(key);
    if (number && !day.number) day.number = number;
    return day;
  };
  const addDetail = (day, label, text) => {
    if (!text || /^(-|–|—|n\/a)$/i.test(text)) return;
    if (!day.details.some((d) => d.label === label && d.text === text)) day.details.push({ label, text });
  };

  const checklist = [];
  const stayCosts = new Map();
  let current = null;
  let currentLevel = 0;
  let currentLabel = '';
  let inChecklist = 0;
  let inCode = false;
  let paragraph = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) { inCode = !inCode; paragraph = null; continue; }
    if (inCode) continue;

    const h = heading(line);
    if (h) {
      paragraph = null;
      const level = h[1].length;
      const text = plain(h[2]);
      if (level <= inChecklist) inChecklist = 0;
      if (/\b(to[- ]?book|to[- ]?do|checklist|pack(ing)?|before (we|you) (go|leave)|to check|open questions)\b/i.test(text)) inChecklist = level;

      const dates = findDates(text);
      const num = text.match(/^day\s*(\d+)\b/i);
      // "Variant: if the 24 Dec safari..." mentions a date but is not that day's plan.
      const isRange = level === 1 || findRange(text) || /^(variant|alternative|option|plan b|if)\b/i.test(text);
      if (!isRange && (dates.length || num)) {
        const n = num ? +num[1] : null;
        let date = dates.length ? toIso(dates[0]) : null;
        if (!date && n && rangeStart) date = addDays(rangeStart, n - 1);
        current = getDay(date, n);
        currentLevel = level;
        currentLabel = '';
        let rest = text.replace(/^day\s*\d+\b/i, '');
        for (const d of findDates(rest).reverse()) rest = rest.slice(0, d.index) + rest.slice(d.index + d.length);
        rest = rest
          .replace(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*day\b|\b(mon|tue|wed|thu|fri|sat|sun)\b,?/gi, '')
          .replace(/\(\s*\)/g, '')
          .replace(/^[\s:,.|–—-]+|[\s:,.|–—-]+$/g, '')
          .trim();
        // "(pure veg): Pune to Ahmedabad" is a note about the day followed by its title.
        const note = rest.match(/^\(([^)]*)\)\s*[:–—-]?\s*(.*)$/);
        if (note) {
          addDetail(current, '', note[1]);
          rest = note[2];
        }
        if (rest) current.title = rest;
      } else if (current && level > currentLevel) {
        currentLabel = text;
      } else {
        current = null;
        currentLabel = '';
      }
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && isDivider(lines[i + 1])) {
      paragraph = null;
      const headers = splitRow(line);
      let j = i + 2;
      for (; j < lines.length && lines[j].includes('|') && lines[j].trim(); j++) {
        const cells = splitRow(lines[j]);
        let dateCol = -1;
        let dates = [];
        for (let c = 0; c < cells.length; c++) {
          const isDateCol = c === 0 || /\b(date|day|night|when)\b/i.test(headers[c] || '');
          if (!isDateCol) continue;
          dates = findDates(cells[c]);
          const num = cells[c].match(/^(?:day\s*)?(\d{1,2})$/i);
          if (!dates.length && num && /day/i.test(headers[c] || cells[c]) && rangeStart) {
            const [y, m, d] = addDays(rangeStart, +num[1] - 1).split('-').map(Number);
            dates = [{ year: y, month: m, day: d }];
          }
          if (dates.length) { dateCol = c; break; }
        }
        if (dateCol < 0) {
          // A table inside a day section without its own dates belongs to that day.
          if (current) addDetail(current, cells[0], cells.slice(1).filter(Boolean).join(' · '));
          continue;
        }
        // "Mon 21 and Tue 22 Dec": pick up the day number that has no month.
        const shared = cells[dateCol].match(/\b(\d{1,2})\s*(?:and|&|\+|,)\s*(?:[a-z]{3}\s+)?\d{1,2}\s+[a-z]{3}/i);
        if (shared && dates.length === 1) dates = [{ ...dates[0], day: +shared[1] }, dates[0]];
        const days = dates.map((d) => toIso(d)).filter(Boolean).map((d) => getDay(d));
        days.forEach((day) => {
          cells.forEach((cell, c) => {
            if (c === dateCol || !cell) return;
            const label = headers[c] || '';
            addDetail(day, label, cell);
            if (/route/i.test(label) && !day.title) day.title = cell;
            if (/price|cost|rate/i.test(label) && !/alternative/i.test(label)) {
              const amount = parseAmount(cell);
              if (amount) stayCosts.set(day.date, /both|for \d+ nights/i.test(cell) ? amount / days.length : amount);
            }
          });
        });
      }
      i = j - 1;
      continue;
    }

    const task = line.match(/^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/);
    const bullet = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (task) {
      paragraph = null;
      checklist.push({ text: plain(task[2]), done: task[1] !== ' ' });
    } else if (inChecklist && bullet) {
      paragraph = null;
      checklist.push({ text: plain(bullet[1]), done: false });
    } else if (current && line.trim() && !/^\s*([-*_]\s*){3,}$/.test(line)) {
      const body = plain((bullet ? bullet[1] : line).replace(/^\s*>\s?/, ''));
      const kv = body.match(/^([A-Za-z][A-Za-z &/]{1,24}):\s+(.+)$/);
      if (kv) {
        addDetail(current, kv[1], kv[2]);
        if (/^route$/i.test(kv[1]) && !current.title) current.title = kv[2];
        paragraph = null;
      } else if (!bullet && paragraph) {
        paragraph.text += ` ${body}`;
      } else if (body) {
        const entry = { label: currentLabel, text: body };
        current.details.push(entry);
        paragraph = bullet ? null : entry;
      }
    } else {
      paragraph = null;
    }
  }

  const days = [...byKey.values()].sort((a, b) =>
    a.date && b.date ? a.date.localeCompare(b.date) : (a.number || 0) - (b.number || 0));
  const dated = days.filter((d) => d.date);
  const startDate = rangeStart || dated[0]?.date || null;
  const endDate = rangeEnd || dated[dated.length - 1]?.date || null;
  const stayEstimate = Math.round([...stayCosts.values()].reduce((a, b) => a + b, 0));

  return { title, startDate, endDate, days, checklist, stayEstimate };
}
