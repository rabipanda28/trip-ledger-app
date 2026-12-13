// The travel look: which picture goes with what. Decoration only, never the sole carrier of meaning.

export const CATEGORY_ICONS = {
  Fuel: '⛽', Food: '🍛', Stay: '🏨', Tickets: '🎟️', 'Tolls & parking': '🛣️', Shopping: '🛍️', Other: '✨',
};

const DAY_ICONS = [
  [/safari|\bgir\b|wildlife/i, '🦁'],
  [/beach|island|\bsea\b/i, '🏖️'],
  [/temple|darshan|somnath|dwarka local/i, '🛕'],
  [/drive home|to (pune|home)\b/i, '🏡'],
  [/→|\bto\b|drive/i, '🚗'],
  [/local|city|walk/i, '📍'],
];
export const dayIcon = (title) => DAY_ICONS.find(([re]) => re.test(title || ''))?.[1] || '🧭';

const DETAIL_ICONS = [
  [/hotel|stay|overnight/i, '🏨'], [/ticket|permit/i, '🎟️'], [/fuel/i, '⛽'],
  [/breakfast|lunch|dinner|food|meal/i, '🍛'], [/distance|drive|route/i, '🛣️'],
  [/evening|night/i, '🌆'], [/place|see|stop|optional/i, '📸'], [/timing|time/i, '⏰'],
];
export const detailIcon = (label) => DETAIL_ICONS.find(([re]) => re.test(label || ''))?.[1] || '•';

export function dietChip(text) {
  if (/^pure veg$/i.test(text)) return { text: '🥗 Pure veg day', tone: 'good' };
  if (/^veg or non-veg$/i.test(text)) return { text: '🍽️ Veg or non-veg', tone: 'warm' };
  return null;
}

// Only bookings.md wording: "… · Booked by …" or "… · Not booked".
export function bookingChip(text) {
  if (/· (not booked|not confirmed|possible)/i.test(text)) return { text: 'To book', tone: 'warm' };
  if (/· booked/i.test(text)) return { text: '✓ Booked', tone: 'good' };
  return null;
}

const DAY = 86400000;
export function countdown(today, start, end) {
  if (!start || !end) return '';
  const gap = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
  if (today < start) {
    const n = gap(today, start);
    return n === 1 ? '🎒 Starts tomorrow!' : `🎒 ${n} days to go`;
  }
  if (today <= end) return `🚗 Day ${gap(start, today) + 1} of ${gap(start, end) + 1}`;
  return '📸 Trip complete';
}
