// All amounts are integers in paise, so splits and totals never drift.

export const CATEGORIES = ['Fuel', 'Food', 'Stay', 'Tickets', 'Tolls & parking', 'Shopping', 'Other'];

export function toPaise(input) {
  const s = String(input).replace(/[₹,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$|^\.\d{1,2}$/.test(s)) return null;
  const paise = Math.round(Number(s) * 100);
  return paise > 0 ? paise : null;
}

export function formatINR(paise) {
  const whole = paise % 100 === 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR',
    minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2,
  }).format(paise / 100);
}

export const total = (expenses) => expenses.reduce((sum, e) => sum + e.amount, 0);

export function totalsBy(expenses, key) {
  const out = new Map();
  for (const e of expenses) out.set(e[key], (out.get(e[key]) || 0) + e.amount);
  return [...out.entries()];
}

export function shares(amount, people) {
  const base = Math.floor(amount / people.length);
  const extra = amount - base * people.length;
  return people.map((p, i) => [p, base + (i < extra ? 1 : 0)]);
}

// Who has paid more or less than their share, and the fewest-step way to square up.
export function settle(expenses, travellers) {
  const balance = new Map(travellers.map((t) => [t, 0]));
  for (const e of expenses) {
    if (!e.paidBy || !e.split?.length) continue;
    balance.set(e.paidBy, (balance.get(e.paidBy) || 0) + e.amount);
    for (const [p, share] of shares(e.amount, e.split)) balance.set(p, (balance.get(p) || 0) - share);
  }
  const owed = [...balance].filter(([, v]) => v > 0).map(([n, v]) => ({ n, v })).sort((a, b) => b.v - a.v);
  const owing = [...balance].filter(([, v]) => v < 0).map(([n, v]) => ({ n, v: -v })).sort((a, b) => b.v - a.v);
  const transfers = [];
  let i = 0;
  let j = 0;
  while (i < owed.length && j < owing.length) {
    const amount = Math.min(owed[i].v, owing[j].v);
    transfers.push({ from: owing[j].n, to: owed[i].n, amount });
    owed[i].v -= amount;
    owing[j].v -= amount;
    if (!owed[i].v) i++;
    if (!owing[j].v) j++;
  }
  return { balance, transfers };
}

export function toCSV(expenses) {
  // A leading quote stops spreadsheets from reading text as a formula.
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = [['Date', 'Category', 'Note', 'Amount (INR)', 'Paid by', 'Split between']];
  for (const e of [...expenses].sort((a, b) => a.date.localeCompare(b.date))) {
    rows.push([e.date, e.category, e.note, (e.amount / 100).toFixed(2), e.paidBy, (e.split || []).join('; ')]);
  }
  return rows.map((r) => r.map(cell).join(',')).join('\r\n');
}
