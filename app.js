import { MIN_MONTH, MAX_MONTH, categories, currentMonth, monthTitle, monthInput, parseMonth, dateInput, parseDate, parseAmount, amountInput, euros, shortDate, clampedDay, compareNames, budgetFor } from './model.js?v=1.0.0';
import { BudgetStore } from './storage.js?v=1.0.0';
import { MAX_FILE_BYTES, envelope, encryptBackup, readBackup } from './backup.js?v=1.0.0';

const VERSION = '1.0.0';
const app = document.querySelector('#app');
const toolbar = document.querySelector('#toolbar');
const sheet = document.querySelector('#sheet');
const backdrop = document.querySelector('#quick-backdrop');
const singular = ['Ausgabe', 'Variable Ausgabe', 'Einnahme'];
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
let store;
let state;
let selectedMonth = currentMonth();
let lastCalendarMonth = selectedMonth;
let category = 0;
let collapsed = new Set();
let showRates = true;
let quickOpen = false;
let offlineReady = false;
let registration;
let sheetDirty = false;
let busy = false;
let focusBeforeSheet;
let toastTimer;
let suppressClickUntil = 0;
let preparedURL;
let reloadWhenClosed = false;
const settingsIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16"/><circle cx="9" cy="5" r="3" fill="currentColor" stroke="none"/><circle cx="16" cy="12" r="3" fill="currentColor" stroke="none"/><circle cx="9" cy="19" r="3" fill="currentColor" stroke="none"/></svg>';

function notify(message) {
  document.querySelector('#toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { document.querySelector('#toast').textContent = ''; }, 4500);
}
function errorText(error) {
  if (error?.name === 'QuotaExceededError') return 'Gerätespeicher voll. Die Änderung wurde nicht gespeichert. Bitte Speicher freigeben und erneut versuchen.';
  return error?.message || 'Die Änderung konnte nicht gespeichert werden. Bitte erneut versuchen.';
}
function row(title, detail, cents, action, attrs = '', prefix = '') {
  return `<button type="button" class="row" data-action="${action}" ${attrs}><span class="copy"><span class="name">${escape(title)}</span>${detail ? `<span class="detail">${escape(detail)}</span>` : ''}</span><span class="money">${prefix}${escape(euros(cents))}</span></button>`;
}
function render() {
  const budget = budgetFor(state.data, selectedMonth);
  const entries = budget.entries.filter(entry => entry.category === category);
  app.removeAttribute('aria-busy');
  app.innerHTML = `<header class="top"><h1>Monatsbudget</h1><button type="button" class="icon-button" data-action="data" aria-label="Daten und Einstellungen">${settingsIcon}</button></header>
    <section class="balance" aria-label="Monatsbilanz"><p class="caption">Geplant frei</p><p class="amount">${escape(euros(budget.balance))}</p><div class="totals"><div><span>Einnahmen</span><strong>${escape(euros(budget.income))}</strong></div><div><span>Ausgaben gesamt</span><strong>${escape(euros(budget.expenses))}</strong></div></div></section>
    <div class="segments" role="tablist" aria-label="Buchungen anzeigen">${categories.map((name, i) => `<button role="tab" type="button" aria-selected="${category === i}" data-action="category" data-category="${i}" id="tab-${i}" aria-controls="entries">${name}</button>`).join('')}</div>
    <section class="section" id="entries" role="tabpanel" aria-labelledby="tab-${category}">
    ${category !== 2 ? `<button type="button" class="section-toggle" data-action="collapse" aria-expanded="${!collapsed.has(category)}">${category === 1 ? 'Variable Ausgaben' : 'Ausgaben'}<span class="chevron" aria-hidden="true">${collapsed.has(category) ? '›' : '⌄'}</span></button>` : ''}
    ${collapsed.has(category) ? '' : entries.map(entry => {
      const detail = [entry.day ? shortDate(selectedMonth, entry.day) : '', entry.repeats ? 'Monatlich' : '', entry.note].filter(Boolean).join(' · ');
      return row(entry.name, detail, entry.cents, 'entry', `data-id="${escape(entry.id)}"`, category === 2 ? '+ ' : '');
    }).join('') || `<p class="empty">${['Keine Ausgaben für diesen Monat', 'Keine variablen Ausgaben für diesen Monat', 'Keine Einnahmen für diesen Monat'][category]}</p>`}</section>
    ${category === 0 ? `<section class="section"><button type="button" class="section-toggle" data-action="rates" aria-expanded="${showRates}">Ratenkäufe<span class="chevron" aria-hidden="true">${showRates ? '⌄' : '›'}</span></button>${showRates ? budget.groups.map(group => `<details data-provider="${escape(group.key)}"><summary><span class="provider-name">${escape(group.provider)}</span><span class="provider-total">${escape(euros(group.cents))} <span class="chevron" aria-hidden="true">⌄</span></span></summary>${group.installments.map(item => row(item.plan.name, `${shortDate(selectedMonth, item.day)} · Rate ${item.number} von ${item.plan.installment_count}`, item.cents, 'installment', `data-id="${escape(item.plan.id)}" data-number="${item.number}"`)).join('')}</details>`).join('') + '<button type="button" class="row link-row" data-action="plans">Ratenpläne verwalten <span aria-hidden="true">›</span></button>' : ''}</section>` : ''}
    <p class="notice" id="offline-state">${offlineReady ? '<span class="status-dot"></span>Auf diesem Gerät gespeichert · Offline bereit' : 'Offline-Speicherung wird vorbereitet …'}</p>`;
  renderToolbar();
}
function renderToolbar() {
  toolbar.innerHTML = `<nav class="bottom-controls" aria-label="Monatsnavigation"><div class="month-control" ${quickOpen ? 'inert' : ''}><button type="button" data-action="previous" aria-label="Vorheriger Monat" ${selectedMonth <= MIN_MONTH ? 'disabled' : ''}>‹</button><button type="button" class="month-label" data-action="month" aria-label="${escape(monthTitle(selectedMonth))}, Monat auswählen">${escape(monthTitle(selectedMonth))} ⌄</button><button type="button" data-action="next" aria-label="Nächster Monat" ${selectedMonth >= MAX_MONTH ? 'disabled' : ''}>›</button></div><div class="add-stack">${quickOpen ? `<div class="quick-items"><button class="quick-action" data-action="new-entry" data-category="${category === 1 ? 1 : 0}" aria-label="${category === 1 ? 'Variable Ausgabe' : 'Ausgabe'} hinzufügen"><span>${category === 1 ? 'Variable Ausgabe' : 'Ausgabe'}</span><i aria-hidden="true">−</i></button><button class="quick-action" data-action="new-entry" data-category="2" aria-label="Einnahme hinzufügen"><span>Einnahme</span><i aria-hidden="true">+</i></button><button class="quick-action" data-action="new-plan" aria-label="Ratenplan hinzufügen"><span>Ratenplan</span><i aria-hidden="true">▦</i></button></div>` : ''}<button type="button" class="circle" data-action="quick" aria-label="${quickOpen ? 'Hinzufügen schließen' : 'Hinzufügen'}" aria-expanded="${quickOpen}">${quickOpen ? '×' : '+'}</button></div></nav>`;
}
function setQuick(open) {
  quickOpen = open;
  backdrop.hidden = !open;
  document.body.classList.toggle('quick-open', open);
  app.inert = open;
  renderToolbar();
}
function goMonth(month) {
  if (month < MIN_MONTH || month > MAX_MONTH) return;
  selectedMonth = month;
  render();
  window.scrollTo({ top: 0 });
}
function openSheet(title, content, save) {
  setQuick(false);
  const wasOpen = sheet.open;
  if (!wasOpen) {
    focusBeforeSheet = document.activeElement;
    history.pushState({ saldoSheet: true }, '');
  }
  if (preparedURL) { URL.revokeObjectURL(preparedURL); preparedURL = null; }
  sheetDirty = false;
  sheet.innerHTML = `<div class="sheet-wrap"><header class="sheet-header"><button type="button" data-action="close">${save ? 'Abbrechen' : 'Fertig'}</button><h2 id="sheet-title">${escape(title)}</h2>${save ? '<button class="save" type="submit" form="editor">Speichern</button>' : '<span></span>'}</header><div class="sheet-body">${save ? `<form id="editor" novalidate>${content}<p class="error-box" id="form-error" role="alert"></p></form>` : content + '<p class="error-box" id="form-error" role="alert"></p>'}</div></div>`;
  if (!wasOpen) sheet.showModal();
  if (save) {
    const form = sheet.querySelector('form');
    form.addEventListener('input', () => { sheetDirty = true; });
    form.addEventListener('change', () => { sheetDirty = true; });
    form.addEventListener('submit', event => {
      event.preventDefault();
      runForm(async () => { await save(new FormData(form)); sheetDirty = false; });
    });
  }
  sheet.querySelector('.sheet-body').scrollTop = 0;
}
function canClose() { return !busy && (!sheetDirty || confirm('Ungespeicherte Änderungen verwerfen?')); }
function closeSheet(force = false) {
  if (!force && !canClose()) return;
  sheetDirty = false;
  sheet.close();
  if (history.state?.saldoSheet) history.back();
  focusBeforeSheet?.focus?.();
  if (reloadWhenClosed) location.reload();
}
async function runForm(action) {
  if (busy) return;
  busy = true;
  const buttons = [...sheet.querySelectorAll('button')];
  buttons.forEach(button => { button.disabled = true; });
  const errorBox = sheet.querySelector('#form-error');
  if (errorBox) errorBox.textContent = '';
  try { await action(); }
  catch (error) {
    if (sheet.open && errorBox?.isConnected) { errorBox.textContent = errorText(error); errorBox.scrollIntoView({ block: 'nearest' }); }
    else notify(errorText(error));
  } finally { busy = false; buttons.forEach(button => { button.disabled = false; }); }
}
const field = (label, input, stacked = false) => `<label class="field${stacked ? ' stacked' : ''}"><span>${label}</span>${input}</label>`;
const input = (name, value, type = 'text', attrs = '') => `<input name="${name}" type="${type}" value="${escape(value)}" ${attrs}>`;
const check = (name, checked) => input(name, 'yes', 'checkbox', checked ? 'checked' : '');
const hint = value => `<p class="hint">${value}</p>`;
const valueText = (form, key) => String(form.get(key) || '').trim();
const checked = (form, key) => form.get(key) === 'yes';
function suggestedDate(month) {
  return dateInput(month, month === currentMonth() ? new Date().getDate() : 1);
}
function openEntry(entry = null, type = category) {
  const revision = state.revision;
  const originalMonth = selectedMonth;
  const start = entry?.start_month ?? selectedMonth;
  const selectedCategory = entry?.category ?? type;
  openSheet(entry ? 'Eintrag bearbeiten' : 'Neuer Eintrag', `<section class="section">
    ${field('Typ', `<select name="category">${singular.map((name, i) => `<option value="${i}" ${selectedCategory === i ? 'selected' : ''}>${name}</option>`).join('')}</select>`)}
    ${field('Name', input('name', entry?.name ?? '', 'text', 'required maxlength="200" autocomplete="off" placeholder="z. B. Miete"'), true)}
    ${field('Betrag in Euro', input('amount', entry ? amountInput(entry.cents) : '', 'text', 'required inputmode="decimal" autocomplete="off" placeholder="0,00"'), true)}</section>
    <section class="section">${field('Monatlich wiederholen', check('repeats', entry?.repeats === 1))}
    <div id="income-start">${field('Startmonat', input('start_month', monthInput(start), 'month', 'min="0001-01" max="9999-12"'))}</div>
    <div id="repeat-fields">${field('Endmonat festlegen', check('has_end', entry?.last_month !== null && entry?.last_month !== undefined))}<div id="end-field">${field('Bis einschließlich', input('last_month', monthInput(entry?.last_month ?? start), 'month', 'min="0001-01" max="9999-12"'))}</div></div></section>
    ${hint('Änderungen und Löschen gelten für die gesamte Serie. Der Endmonat zählt noch mit. Bei einer Gehaltsänderung den alten Zeitraum beenden und einen neuen Eintrag anlegen.')}
    <section class="section">${field('Datum eintragen', check('dated', entry?.day !== null && entry?.day !== undefined))}
    <div id="date-field">${field('Datum', input('date', entry?.day ? dateInput(start, entry.day) : suggestedDate(start), 'date', 'min="0001-01-01" max="9999-12-31"'))}</div>
    <div id="payday-field">${field('Zahltag', `<select name="payday">${Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}" ${(entry?.day ?? 1) === i + 1 ? 'selected' : ''}>${i + 1}. des Monats</option>`).join('')}</select>`)}</div>
    ${field('Notiz (optional)', `<textarea name="note" maxlength="4000" rows="2">${escape(entry?.note ?? '')}</textarea>`, true)}</section>
    ${entry ? '<section class="section"><button class="form-action destructive" type="button" data-action="delete-entry">Eintrag löschen</button></section>' : ''}`, async form => {
    const name = valueText(form, 'name');
    if (!name) throw new Error('Gib einen Namen ein.');
    const entryCategory = Number(form.get('category'));
    const repeats = checked(form, 'repeats');
    const dated = checked(form, 'dated');
    const incomePeriod = entryCategory === 2 && repeats;
    const date = dated && !incomePeriod ? parseDate(valueText(form, 'date')) : null;
    const first = incomePeriod ? parseMonth(valueText(form, 'start_month')) : date?.month ?? entry?.start_month ?? originalMonth;
    const updated = { id: entry?.id ?? crypto.randomUUID(), name, category: entryCategory, cents: parseAmount(valueText(form, 'amount')), start_month: first, day: incomePeriod ? (dated ? Number(form.get('payday')) : null) : date?.day ?? null, note: valueText(form, 'note'), repeats: repeats ? 1 : 0, last_month: repeats && checked(form, 'has_end') ? parseMonth(valueText(form, 'last_month')) : null };
    state = await store.saveEntry(updated, revision);
    category = entryCategory;
    selectedMonth = first === entry?.start_month ? originalMonth : first;
    render(); closeSheet(true); notify('Eintrag gespeichert');
  });
  const form = sheet.querySelector('form');
  function updateFields() {
    const incomePeriod = Number(form.elements.category.value) === 2 && form.elements.repeats.checked;
    sheet.querySelector('#income-start').hidden = !incomePeriod;
    sheet.querySelector('#repeat-fields').hidden = !form.elements.repeats.checked;
    sheet.querySelector('#end-field').hidden = !form.elements.has_end.checked;
    sheet.querySelector('#date-field').hidden = !form.elements.dated.checked || incomePeriod;
    sheet.querySelector('#payday-field').hidden = !form.elements.dated.checked || !incomePeriod;
  }
  form.addEventListener('change', updateFields);
  updateFields();
  sheet.querySelector('[data-action="delete-entry"]')?.addEventListener('click', () => {
    if (confirm(entry.repeats ? 'Gesamte Serie in allen Monaten löschen?' : 'Eintrag löschen?')) runForm(async () => {
      state = await store.deleteEntry(entry.id, revision); render(); closeSheet(true); notify('Eintrag gelöscht');
    });
  });
}
function openPlans() {
  const plans = [...state.data.plans].sort((a, b) => b.start_month - a.start_month || b.start_day - a.start_day || compareNames(a.name, b.name));
  openSheet('Ratenpläne', `<section class="section">${plans.map(plan => row(plan.name, `${plan.provider} · ${plan.installment_count} Raten ab ${monthTitle(plan.start_month)}`, plan.cents, 'plan', `data-id="${escape(plan.id)}"`)).join('') || '<p class="empty">Keine Ratenpläne. Lege einen Ratenkauf an, damit seine Zahlungen in den jeweiligen Monaten erscheinen.</p>'}<button type="button" class="row link-row" data-action="new-plan">+ Ratenkauf hinzufügen</button></section>`);
}
function openPlan(plan = null) {
  const revision = state.revision;
  openSheet(plan ? 'Ratenplan bearbeiten' : 'Neuer Ratenkauf', `<section class="section">${field('Anbieter', input('provider', plan?.provider ?? '', 'text', 'required maxlength="200" placeholder="z. B. Klarna"'), true)}${field('Kauf', input('name', plan?.name ?? '', 'text', 'required maxlength="200" placeholder="z. B. Kopfhörer"'), true)}</section>
    <section class="section">${field('Monatliche Rate in Euro', input('amount', plan ? amountInput(plan.cents) : '', 'text', 'inputmode="decimal" required placeholder="0,00"'), true)}${field('Anzahl der Raten', input('count', plan?.installment_count ?? '', 'text', 'inputmode="numeric" required placeholder="z. B. 12"'), true)}${field('Erste Fälligkeit', input('first_date', plan ? dateInput(plan.start_month, plan.start_day) : suggestedDate(selectedMonth), 'date', 'required min="0001-01-01" max="9999-12-31"'))}</section><p id="plan-end" class="hint"></p>
    ${hint('Änderungen am Plan gelten für alle Monate. Einzelne Raten kannst du in der Monatsübersicht anpassen.')}
    ${plan ? '<section class="section"><button type="button" class="form-action destructive" data-action="delete-plan">Ratenplan löschen</button></section>' : ''}`, async form => {
    const first = parseDate(valueText(form, 'first_date'));
    const updated = { id: plan?.id ?? crypto.randomUUID(), provider: valueText(form, 'provider'), name: valueText(form, 'name'), cents: parseAmount(valueText(form, 'amount')), start_month: first.month, start_day: first.day, installment_count: Number(valueText(form, 'count')) };
    state = await store.savePlan(updated, revision);
    render(); openPlans(); notify('Ratenplan gespeichert');
  });
  const form = sheet.querySelector('form');
  function endLabel() {
    const label = sheet.querySelector('#plan-end');
    try {
      const first = parseDate(form.elements.first_date.value);
      const count = Number(form.elements.count.value);
      const end = first.month + count - 1;
      label.textContent = Number.isSafeInteger(count) && count > 0 && end <= MAX_MONTH ? `Letzte reguläre Rate im ${monthTitle(end)}.` : '';
    } catch { label.textContent = ''; }
  }
  form.addEventListener('input', endLabel); endLabel();
  sheet.querySelector('[data-action="delete-plan"]')?.addEventListener('click', () => {
    if (confirm('Ratenplan und alle zugehörigen Raten in allen Monaten löschen?')) runForm(async () => {
      state = await store.deletePlan(plan.id, revision); render(); openPlans(); notify('Ratenplan gelöscht');
    });
  });
}
function openInstallment(id, number) {
  const item = budgetFor(state.data, selectedMonth).installments.find(item => item.plan.id === id && item.number === number);
  if (!item) return;
  const revision = state.revision;
  const normalMonth = item.plan.start_month + number - 1;
  openSheet('Rate bearbeiten', `<section class="section"><div class="readout">${escape(item.plan.name)}<br><small>${escape(item.plan.provider)} · Rate ${number} von ${item.plan.installment_count}</small></div></section><section class="section">${field('Betrag in Euro', input('amount', amountInput(item.cents), 'text', 'inputmode="decimal" required'), true)}${field('Fälligkeit', input('date', dateInput(item.month, item.day), 'date', 'required min="0001-01-01" max="9999-12-31"'))}</section>${hint('Die Änderung gilt nur für diese Rate. Eine verschobene Rate erscheint im neuen Fälligkeitsmonat.')}<section class="section"><button type="button" class="form-action" id="reset-rate">Werte aus dem Ratenplan übernehmen</button></section>`, async form => {
    const date = parseDate(valueText(form, 'date'));
    const cents = parseAmount(valueText(form, 'amount'));
    const reset = date.month === normalMonth && date.day === clampedDay(normalMonth, item.plan.start_day) && cents === item.plan.cents;
    state = await store.saveInstallment({ plan_id: id, number, month: date.month, day: date.day, cents }, reset, revision);
    selectedMonth = date.month;
    render(); closeSheet(true); notify('Rate gespeichert');
  });
  sheet.querySelector('#reset-rate').addEventListener('click', () => {
    const form = sheet.querySelector('form');
    form.elements.amount.value = amountInput(item.plan.cents);
    form.elements.date.value = dateInput(normalMonth, item.plan.start_day);
    sheetDirty = true;
  });
}
function openMonth() {
  openSheet('Monat auswählen', `<section class="section">${field('Monat', input('month', monthInput(selectedMonth), 'month', 'required min="0001-01" max="9999-12"'))}</section><section class="section"><button type="button" class="row link-row" data-action="today">Aktueller Monat</button><button type="button" class="row link-row" data-action="setup-next" ${selectedMonth >= MAX_MONTH ? 'disabled' : ''}>Nächsten Monat einrichten</button><button type="button" class="row link-row" data-action="forecast">Kommende 6 Monate <span aria-hidden="true">›</span></button></section>`, async form => {
    goMonth(parseMonth(valueText(form, 'month'))); closeSheet(true);
  });
  sheet.querySelector('button.save').textContent = 'Anzeigen';
}
function openForecast() {
  const first = currentMonth();
  const months = Array.from({ length: Math.min(6, MAX_MONTH - first) }, (_, i) => first + i + 1);
  openSheet('Kommende 6 Monate', `<button type="button" class="back-link" data-action="month">‹ Monat auswählen</button><p class="section-label">Monat und voraussichtlich freier Betrag</p><section class="section">${months.map(month => {
    const totals = budgetFor(state.data, month);
    return row(monthTitle(month), `Einnahmen ${euros(totals.income)} · Ausgaben ${euros(totals.expenses)}`, totals.balance, 'payments', `data-month="${month}"`);
  }).join('')}</section>${hint('Die Vorschau zählt wiederkehrende Posten, erfasste Einträge und fällige Raten.')}`);
}
function openPayments(month) {
  const budget = budgetFor(state.data, month);
  const payments = budget.entries.filter(e => e.category !== 2).map(e => ({ name: e.name, day: e.day, detail: singular[e.category], cents: e.cents }));
  payments.push(...budget.installments.map(item => ({ name: item.plan.name, day: item.day, detail: `${item.plan.provider} · Rate ${item.number} von ${item.plan.installment_count}`, cents: item.cents })));
  payments.sort((a, b) => (a.day ?? 32) - (b.day ?? 32) || compareNames(a.name, b.name));
  openSheet(monthTitle(month), `<button type="button" class="back-link" data-action="forecast">‹ Kommende 6 Monate</button><p class="section-label">Geplante Zahlungen</p><section class="section">${payments.map(p => `<div class="row"><span class="copy"><span class="name">${escape(p.name)}</span><span class="detail">${escape(`${p.day ? shortDate(month, p.day) : 'Ohne Datum'} · ${p.detail}`)}</span></span><span class="money">${escape(euros(p.cents))}</span></div>`).join('') || '<p class="empty">Für diesen Monat sind keine Zahlungen erfasst.</p>'}</section><button type="button" class="primary-button" data-action="edit-month" data-month="${month}">Monat bearbeiten</button>`);
}
async function openData() {
  const persistent = await navigator.storage?.persisted?.().catch(() => false);
  openSheet('Daten und Einstellungen', `<section class="section"><div class="readout"><strong>Alles bleibt auf deinem Gerät</strong><br><small>Finanzdaten werden ausschließlich in IndexedDB gespeichert. Regelmäßige Backups schützen bei Gerätewechsel oder gelöschten Website-Daten.</small></div><div class="readout"><span class="status-dot"></span>${offlineReady ? 'Offline bereit' : 'Offline-Vorbereitung läuft'}<br><small>${persistent ? 'Dauerhafter Speicher wurde gewährt.' : 'Safari verwaltet den Speicher. Du kannst dauerhaften Speicher anfragen.'}</small></div><button type="button" class="form-action" data-action="persist">Dauerhaften Speicher anfragen</button></section>
    <p class="section-label">Sicherung und Migration</p><section class="section"><button type="button" class="row link-row" data-action="backup">Verschlüsseltes Backup erstellen <span aria-hidden="true">›</span></button><button type="button" class="row link-row" data-action="export">JSON exportieren <span aria-hidden="true">›</span></button><button type="button" class="row link-row" data-action="import">Backup oder iOS-Daten importieren <span aria-hidden="true">›</span></button><button type="button" class="row link-row" data-action="recovery">Lokale Wiederherstellung <span aria-hidden="true">›</span></button></section>
    <section class="section"><div class="install-steps"><strong>Auf dem iPhone installieren</strong>In Safari das Teilen-Menü öffnen und „Zum Home-Bildschirm“ wählen. Falls angeboten, „Als Web-App öffnen“ aktivieren. Danach Saldo über das neue Icon starten und „Offline bereit“ abwarten.</div></section>
    <p class="section-label">App-Version ${VERSION}</p><section class="section"><button type="button" class="row link-row" data-action="update">${registration?.waiting ? 'Update installieren' : 'Nach Updates suchen'}</button></section><p class="hint">Updates betreffen die App-Dateien. Die Budgetdaten bleiben in derselben IndexedDB. Verwende dauerhaft dieselbe HTTPS-Adresse.</p>`);
}
function showDownload(payload, encrypted) {
  if (preparedURL) URL.revokeObjectURL(preparedURL);
  const text = JSON.stringify(payload, null, 2);
  const blob = new Blob([text], { type: 'application/json' });
  if (blob.size > MAX_FILE_BYTES) throw new Error('Das Backup überschreitet das unterstützte Dateilimit von 20 MB. Es wurde keine unvollständige Datei erstellt.');
  const name = `saldo-${encrypted ? 'backup' : 'export'}-${new Date().toISOString().slice(0, 10)}.${encrypted ? 'saldo' : 'json'}`;
  preparedURL = URL.createObjectURL(blob);
  const area = sheet.querySelector('#prepared-file');
  area.innerHTML = `<div class="section readout"><p class="success">Datei erstellt. Speichere sie jetzt außerhalb der App.</p><a id="download-file" download="${name}" href="${preparedURL}">Datei speichern</a><button type="button" id="share-file" class="form-action" hidden>Teilen / In Dateien sichern</button></div>`;
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    const share = sheet.querySelector('#share-file');
    share.hidden = false;
    share.addEventListener('click', async () => {
      try { await navigator.share({ files: [file], title: 'Saldo Backup' }); }
      catch (error) { if (error.name !== 'AbortError') notify('Bitte über „Datei speichern“ sichern.'); }
    });
  }
}
function openBackup() {
  openSheet('Verschlüsseltes Backup', `<section class="section"><div class="readout"><strong>Mit Passwort sichern</strong><br><small>Das Passwort wird nicht gespeichert. Ohne Passwort lässt sich das Backup nicht wiederherstellen.</small></div>${field('Passwort (mind. 12 Zeichen)', input('password', '', 'password', 'autocomplete="new-password" minlength="12" maxlength="1024"'), true)}${field('Passwort wiederholen', input('repeat_password', '', 'password', 'autocomplete="new-password" maxlength="1024"'), true)}</section><button type="button" class="primary-button" id="create-backup">Backup-Datei erstellen</button><div id="prepared-file" class="ready-file"></div>`);
  sheet.querySelector('#create-backup').addEventListener('click', () => runForm(async () => {
    const password = sheet.querySelector('[name=password]').value;
    if (password !== sheet.querySelector('[name=repeat_password]').value) throw new Error('Die Passwörter stimmen nicht überein.');
    const latest = await store.read();
    const backup = await encryptBackup(latest.data, password);
    sheet.querySelectorAll('input[type=password]').forEach(field => { field.value = ''; });
    showDownload(backup, true);
  }));
}
function openExport() {
  openSheet('JSON exportieren', `<section class="section"><div class="readout">Dieser Export enthält alle Finanzdaten im Klartext. Bewahre ihn an einem geschützten Ort auf. Für regelmäßige Sicherungen kannst du ein verschlüsseltes Backup erstellen.</div></section><button type="button" class="primary-button" id="create-export">Unverschlüsselten Export erstellen</button><div id="prepared-file" class="ready-file"></div>`);
  sheet.querySelector('#create-export').addEventListener('click', () => runForm(async () => {
    showDownload(envelope((await store.read()).data), false);
  }));
}
function openImport() {
  openSheet('Daten importieren', `<section class="section">${field('Backup oder Migration', '<input id="import-file" type="file" accept=".json,.saldo,application/json">', true)}${field('Backup-Passwort (falls verschlüsselt)', input('password', '', 'password', 'autocomplete="off" maxlength="1024"'), true)}</section><p class="hint">Wähle ein Saldo-Backup (.saldo), einen JSON-Export oder die lokal konvertierte iOS-Datenbank. Die Datei wird ausschließlich auf diesem Gerät gelesen.</p><button class="primary-button" type="button" id="check-import">Datei prüfen</button>`);
  sheet.querySelector('#check-import').addEventListener('click', () => runForm(async () => {
    const file = sheet.querySelector('#import-file').files[0];
    if (!file) throw new Error('Wähle eine Datei aus.');
    if (file.size > MAX_FILE_BYTES) throw new Error('Datei ist zu groß (maximal 20 MB).');
    const incoming = await readBackup(await file.text(), sheet.querySelector('[name=password]').value);
    state = await store.read();
    openImportPreview(incoming);
  }));
}
function openImportPreview(incoming) {
  const revision = state.revision;
  openSheet('Import prüfen', `<section class="section"><div class="import-summary"><strong>Geprüfte Datei</strong><br>${incoming.entries.length} Buchungen<br>${incoming.plans.length} Ratenpläne<br>${incoming.adjustments.length} einzelne Ratenanpassungen</div>${field('Importmodus', '<select id="import-mode"><option value="merge">Zusammenführen</option><option value="replace">Vorhandene Daten ersetzen</option></select>')}</section><p class="hint">Zusammenführen fügt neue IDs hinzu und überspringt identische Datensätze. Bei abweichenden Daten derselben ID wird der gesamte Import abgebrochen. Vor jedem Import legt Saldo eine lokale Wiederherstellungskopie an.</p><button type="button" class="primary-button" id="commit-import">Import bestätigen</button>`);
  sheet.querySelector('#commit-import').addEventListener('click', () => {
    const mode = sheet.querySelector('#import-mode').value;
    if (mode === 'replace' && !confirm('Alle aktuellen Budgetdaten durch die geprüfte Datei ersetzen? Eine lokale Wiederherstellungskopie wird angelegt.')) return;
    runForm(async () => {
      state = await store.importData(incoming, mode, revision);
      render(); openData(); notify('Daten vollständig importiert');
    });
  });
}
async function openRecovery() {
  const copies = await store.recoveryCopies();
  openSheet('Lokale Wiederherstellung', `<p class="hint">Die letzten fünf Stände vor Importen und Löschungen. Diese Kopien liegen auf demselben Gerät. Ein extern gespeichertes Backup schützt zusätzlich vor Geräteverlust.</p><section class="section">${copies.map(copy => `<button type="button" class="row" data-recovery="${copy.id}"><span class="copy"><span class="name">${escape(new Date(copy.savedAt).toLocaleString('de-DE'))}</span><span class="detail">${copy.data.entries.length} Buchungen · ${copy.data.plans.length} Ratenpläne</span></span><span aria-hidden="true">›</span></button>`).join('') || '<p class="empty">Noch keine Wiederherstellungskopien vorhanden.</p>'}</section>`);
  for (const button of sheet.querySelectorAll('[data-recovery]')) button.addEventListener('click', () => {
    if (!confirm('Diesen Stand wiederherstellen und die aktuellen Daten ersetzen?')) return;
    const copy = copies.find(c => c.id === Number(button.dataset.recovery));
    const revision = state.revision;
    runForm(async () => { state = await store.importData(copy.data, 'replace', revision); render(); openData(); notify('Daten wiederhergestellt'); });
  });
}
async function handleAction(button) {
  const { action, id } = button.dataset;
  switch (action) {
    case 'category': category = Number(button.dataset.category); render(); document.querySelector(`#tab-${category}`).focus(); break;
    case 'collapse': collapsed.has(category) ? collapsed.delete(category) : collapsed.add(category); render(); break;
    case 'rates': showRates = !showRates; render(); break;
    case 'previous': goMonth(selectedMonth - 1); break;
    case 'next': goMonth(selectedMonth + 1); break;
    case 'month': openMonth(); break;
    case 'quick': setQuick(!quickOpen); break;
    case 'entry': openEntry(state.data.entries.find(e => e.id === id)); break;
    case 'new-entry': openEntry(null, Number(button.dataset.category)); break;
    case 'plans': openPlans(); break;
    case 'plan': openPlan(state.data.plans.find(p => p.id === id)); break;
    case 'new-plan': openPlan(); break;
    case 'installment': openInstallment(id, Number(button.dataset.number)); break;
    case 'today': goMonth(currentMonth()); closeSheet(true); break;
    case 'setup-next': {
      const field = sheet.querySelector('[name=month]');
      goMonth(parseMonth(field.value) + 1); closeSheet(true); break;
    }
    case 'forecast': openForecast(); break;
    case 'payments': openPayments(Number(button.dataset.month)); break;
    case 'edit-month': goMonth(Number(button.dataset.month)); closeSheet(true); break;
    case 'close': closeSheet(); break;
    case 'data': await openData(); break;
    case 'backup': openBackup(); break;
    case 'export': openExport(); break;
    case 'import': openImport(); break;
    case 'recovery': await openRecovery(); break;
    case 'persist': {
      const granted = await navigator.storage?.persist?.();
      notify(granted ? 'Dauerhafter Speicher gewährt' : 'Safari verwaltet den Speicher weiterhin. Bitte regelmäßig sichern.');
      await openData(); break;
    }
    case 'update': await updateApp(); break;
  }
}
document.addEventListener('click', event => {
  if (Date.now() < suppressClickUntil) return;
  const button = event.target.closest('button[data-action]');
  if (button && !button.disabled) handleAction(button).catch(error => notify(errorText(error)));
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && quickOpen) setQuick(false);
  const tab = event.target.closest('[role=tab]');
  if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    category = event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (category + (event.key === 'ArrowRight' ? 1 : 2)) % 3;
    render(); document.querySelector(`#tab-${category}`).focus();
  }
});
backdrop.addEventListener('click', () => setQuick(false));
sheet.addEventListener('cancel', event => { event.preventDefault(); closeSheet(); });
sheet.addEventListener('click', event => { if (event.target === sheet) closeSheet(); });
window.addEventListener('popstate', () => {
  if (!sheet.open) return;
  if (!canClose()) { history.pushState({ saldoSheet: true }, ''); return; }
  sheetDirty = false; sheet.close();
  if (reloadWhenClosed) location.reload();
});
window.addEventListener('beforeunload', event => { if (sheetDirty || busy) { event.preventDefault(); event.returnValue = ''; } });
let touchStart;
app.addEventListener('touchstart', event => {
  const control = event.target.closest('button,input,textarea,select,summary,a');
  if (event.touches.length !== 1 || (control && !control.matches('button[data-action="entry"],button[data-action="installment"]'))) { touchStart = null; return; }
  const touch = event.touches[0];
  touchStart = touch.clientX > 25 && touch.clientX < innerWidth - 25 ? { x: touch.clientX, y: touch.clientY } : null;
}, { passive: true });
app.addEventListener('touchend', event => {
  if (!touchStart || quickOpen || sheet.open) return;
  const dx = event.changedTouches[0].clientX - touchStart.x;
  const dy = event.changedTouches[0].clientY - touchStart.y;
  if (Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy) * 1.4) {
    suppressClickUntil = Date.now() + 400;
    goMonth(selectedMonth + (dx < 0 ? 1 : -1));
  }
  touchStart = null;
}, { passive: true });
app.addEventListener('touchcancel', () => { touchStart = null; });
async function refresh() {
  if (!store) return;
  try {
    const latest = await store.read();
    if (latest.revision !== state.revision) { state = latest; render(); if (sheet.open) notify('Daten in anderem Fenster geändert. Bei Konflikten den Editor neu öffnen.'); }
    const calendarMonth = currentMonth();
    if (calendarMonth !== lastCalendarMonth && !sheet.open) { lastCalendarMonth = calendarMonth; goMonth(calendarMonth); }
  } catch (error) { notify(errorText(error)); }
}
window.addEventListener('saldo-data-changed', refresh);
window.addEventListener('saldo-storage-closed', () => notify('Datenspeicher aktualisiert. Bitte Saldo neu öffnen.'));
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
function setOfflineStatus(ready, message) {
  offlineReady = ready;
  const status = document.querySelector('#offline-state');
  if (status) { status.textContent = message || (ready ? 'Auf diesem Gerät gespeichert · Offline bereit' : 'Offline-Speicherung wird vorbereitet …'); status.classList.toggle('error', !ready && !!message); }
}
async function prepareOffline() {
  if (!('serviceWorker' in navigator) || !isSecureContext) {
    setOfflineStatus(false, 'Offline-Installation benötigt Safari und HTTPS.'); return;
  }
  try {
    const cache = await caches.open(`saldo-shell-${VERSION}`);
    const cachedApp = await cache.match(new URL(`./app.js?v=${VERSION}`, location.href).href);
    if (cachedApp) setOfflineStatus(true);
    registration = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    setOfflineStatus(!!(await cache.match(new URL(`./app.js?v=${VERSION}`, location.href).href)));
    registration.addEventListener('updatefound', () => {
      registration.installing?.addEventListener('statechange', () => {
        if (registration.waiting && navigator.serviceWorker.controller) notify('Update verfügbar – unter Daten und Einstellungen installieren.');
      });
    });
  } catch {
    if (!offlineReady) setOfflineStatus(false, 'Offline-Vorbereitung fehlgeschlagen. Mit Internet erneut öffnen und freien Speicher prüfen.');
  }
}
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  if (registration?.active?.scriptURL && reloadWhenClosed) {
    if (!sheetDirty && !busy) location.reload();
  }
});
async function updateApp() {
  if (!registration) throw new Error('Offline-Installation ist noch nicht bereit.');
  await registration.update();
  if (!registration.waiting) { notify('Update-Prüfung abgeschlossen. Falls ein Update lädt, kurz warten und erneut prüfen.'); return; }
  if (!confirm('Neue App-Version installieren und Saldo neu laden? Deine Budgetdaten bleiben erhalten.')) return;
  reloadWhenClosed = true;
  registration.waiting.postMessage({ type: 'ACTIVATE_UPDATE' });
}
// Match the keyboard's visible area without reducing the page's text zoom.
function keyboardViewport() {
  if (!sheet.open || !visualViewport) return;
  sheet.style.maxHeight = `${Math.max(180, visualViewport.height - 16)}px`;
}
window.visualViewport?.addEventListener('resize', keyboardViewport);
sheet.addEventListener('close', () => { sheet.style.maxHeight = ''; });
async function start() {
  try {
    store = await BudgetStore.open(); state = await store.read(); render();
    navigator.storage?.persist?.().catch(() => {});
    prepareOffline();
  } catch (error) {
    app.removeAttribute('aria-busy');
    app.innerHTML = `<h1>Budget nicht verfügbar</h1><p class="notice error">${escape(errorText(error))}</p><button class="primary-button" id="retry">Erneut versuchen</button>`;
    document.querySelector('#retry').addEventListener('click', () => location.reload());
  }
}
start();
