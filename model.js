export const MIN_MONTH = 12;
export const MAX_MONTH = 119999;
export const categories = ['Ausgaben', 'Variabel', 'Einnahmen'];
const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });
export const compareNames = (a, b) => collator.compare(a, b);
export const currentMonth = () => {
  const now = new Date();
  return now.getFullYear() * 12 + now.getMonth();
};
export const monthTitle = month => `${['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'][month % 12]} ${Math.floor(month / 12)}`;
export const monthInput = month => `${String(Math.floor(month / 12)).padStart(4, '0')}-${String(month % 12 + 1).padStart(2, '0')}`;
export function parseMonth(value) {
  if (!/^\d{4}-\d{2}$/.test(value)) throw new Error('Wähle einen gültigen Monat.');
  const [year, month] = value.split('-').map(Number);
  if (year < 1 || year > 9999 || month < 1 || month > 12) throw new Error('Ungültiger Monat.');
  return year * 12 + month - 1;
}
export function lastDay(month) {
  const year = Math.floor(month / 12);
  const number = month % 12 + 1;
  if (number === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(number) ? 30 : 31;
}
export const clampedDay = (month, day) => Math.min(day, lastDay(month));
export const dateInput = (month, day = 1) => `${monthInput(month)}-${String(clampedDay(month, day)).padStart(2, '0')}`;
export function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Wähle ein gültiges Datum.');
  const month = parseMonth(value.slice(0, 7));
  const day = Number(value.slice(8));
  if (day < 1 || day > lastDay(month)) throw new Error('Ungültiger Tag.');
  return { month, day };
}
export function parseAmount(value) {
  const match = /^(\d{1,9})(?:[,.](\d{1,2}))?$/.exec(String(value).trim());
  if (!match) throw new Error('Betrag größer als 0 eingeben, zum Beispiel 12,50.');
  const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'));
  if (!cents) throw new Error('Der Betrag muss größer als 0 sein.');
  return cents;
}
export const amountInput = cents => `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, '0')}`;
export const euros = cents => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(cents / 100);
export const shortDate = (month, day) => `${clampedDay(month, day)}. ${['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'][month % 12]}`;
export const emptyData = () => ({ entries: [], plans: [], adjustments: [] });
function integer(value, min, max, label) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Ungültiger Wert für ${label}.`);
  return value;
}
function text(value, max, label, empty = false) {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) throw new Error(`Ungültiger Text für ${label}.`);
  return value;
}
// Every import and write passes through the same bounded, explicit schema.
export function validateData(input) {
  if (!input || typeof input !== 'object') throw new Error('Ungültige Budgetdaten.');
  for (const key of ['entries', 'plans', 'adjustments']) {
    if (!Array.isArray(input[key]) || input[key].length > 50000) throw new Error(`Ungültige oder zu große Liste: ${key}.`);
  }
  const month = value => integer(value, MIN_MONTH, MAX_MONTH, 'Monat');
  const money = value => integer(value, 1, 99999999999, 'Centbetrag');
  const day = value => integer(value, 1, 31, 'Tag');
  const id = value => text(value, 200, 'ID');
  const entries = input.entries.map(e => {
    const row = { id: id(e.id), name: text(e.name, 200, 'Name'), category: integer(e.category, 0, 2, 'Kategorie'), cents: money(e.cents), start_month: month(e.start_month), day: e.day === null ? null : day(e.day), note: text(e.note, 4000, 'Notiz', true), repeats: integer(e.repeats, 0, 1, 'Wiederholung'), last_month: e.last_month === null ? null : month(e.last_month) };
    if (row.last_month !== null && (!row.repeats || row.last_month < row.start_month)) throw new Error('Endmonat liegt vor dem Start oder gehört zu einer einmaligen Buchung.');
    return row;
  });
  const plans = input.plans.map(p => ({ id: id(p.id), provider: text(p.provider, 200, 'Anbieter'), name: text(p.name, 200, 'Kauf'), cents: money(p.cents), start_month: month(p.start_month), start_day: day(p.start_day), installment_count: integer(p.installment_count, 1, MAX_MONTH - p.start_month + 1, 'Ratenanzahl') }));
  const byID = new Map(plans.map(p => [p.id, p]));
  const adjustments = input.adjustments.map(a => {
    const plan = byID.get(a.plan_id);
    if (!plan) throw new Error('Ratenanpassung ohne zugehörigen Plan.');
    return { plan_id: id(a.plan_id), number: integer(a.number, 1, plan.installment_count, 'Ratennummer'), month: month(a.month), day: day(a.day), cents: money(a.cents) };
  });
  for (const [rows, key] of [[entries, r => r.id], [plans, r => r.id], [adjustments, r => JSON.stringify([r.plan_id, r.number])]]) {
    if (new Set(rows.map(key)).size !== rows.length) throw new Error('Doppelte Datensatz-ID.');
  }
  if (!Number.isSafeInteger([...entries, ...plans, ...adjustments].reduce((sum, row) => sum + row.cents, 0))) throw new Error('Die Gesamtsumme der Daten ist zu groß.');
  return { entries, plans, adjustments };
}
export function budgetFor(data, month) {
  integer(month, MIN_MONTH, MAX_MONTH, 'Monat');
  const entries = data.entries.filter(e => e.start_month === month || (e.repeats === 1 && e.start_month < month && (e.last_month === null || e.last_month >= month)))
    .sort((a, b) => (a.day ?? 32) - (b.day ?? 32) || compareNames(a.name, b.name));
  const changes = new Map(data.adjustments.map(a => [JSON.stringify([a.plan_id, a.number]), a]));
  const changesInMonth = new Map();
  for (const change of data.adjustments) {
    if (change.month !== month) continue;
    if (!changesInMonth.has(change.plan_id)) changesInMonth.set(change.plan_id, []);
    changesInMonth.get(change.plan_id).push(change);
  }
  const installments = [];
  for (const plan of data.plans) {
    const number = month - plan.start_month + 1;
    if (number >= 1 && number <= plan.installment_count && !changes.has(JSON.stringify([plan.id, number]))) {
      installments.push({ plan, number, month, day: clampedDay(month, plan.start_day), cents: plan.cents });
    }
    for (const change of changesInMonth.get(plan.id) ?? []) {
      installments.push({ plan, ...change, day: clampedDay(month, change.day) });
    }
  }
  installments.sort((a, b) => a.day - b.day || compareNames(a.plan.name, b.plan.name) || a.number - b.number);
  const groups = new Map();
  for (const item of installments) {
    const key = item.plan.provider.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('de');
    if (!groups.has(key)) groups.set(key, { key, provider: item.plan.provider, installments: [], cents: 0 });
    const group = groups.get(key);
    group.installments.push(item);
    group.cents += item.cents;
  }
  const income = entries.filter(e => e.category === 2).reduce((total, e) => total + e.cents, 0);
  const expenses = entries.filter(e => e.category !== 2).reduce((total, e) => total + e.cents, 0) + installments.reduce((total, e) => total + e.cents, 0);
  if (![income, expenses].every(Number.isSafeInteger)) throw new Error('Die Monatssumme ist zu groß.');
  return { entries, installments, groups: [...groups.values()].sort((a, b) => compareNames(a.provider, b.provider)), income, expenses, balance: income - expenses };
}
export function mergeData(current, incoming) {
  const result = emptyData();
  for (const key of Object.keys(result)) {
    const identity = key === 'adjustments' ? r => JSON.stringify([r.plan_id, r.number]) : r => r.id;
    const rows = new Map(current[key].map(row => [identity(row), row]));
    for (const row of incoming[key]) {
      const previous = rows.get(identity(row));
      if (previous && JSON.stringify(previous) !== JSON.stringify(row)) throw new Error('Gleiche ID mit abweichenden Daten. Zusammenführen abgebrochen. Nutze eine leere Installation oder gezieltes Ersetzen nach einem Backup.');
      rows.set(identity(row), row);
    }
    result[key] = [...rows.values()];
  }
  return validateData(result);
}
