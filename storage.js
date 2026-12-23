import { emptyData, validateData, mergeData } from './model.js?v=1.0.0';

export class BudgetStore {
  static async open() {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('saldo-local', 1);
      request.onupgradeneeded = () => {
        // Future schema upgrades must migrate existing stores, never clear them.
        const db = request.result;
        if (!db.objectStoreNames.contains('budget')) db.createObjectStore('budget');
        if (!db.objectStoreNames.contains('recovery')) db.createObjectStore('recovery', { keyPath: 'id', autoIncrement: true });
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Bitte andere Saldo-Fenster schließen und erneut öffnen.'));
      request.onsuccess = () => resolve(request.result);
    });
    return new BudgetStore(db);
  }
  constructor(db) {
    this.db = db;
    db.onversionchange = () => { db.close(); window.dispatchEvent(new Event('saldo-storage-closed')); };
    this.channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('saldo-local') : null;
    this.channel?.addEventListener('message', () => window.dispatchEvent(new Event('saldo-data-changed')));
  }
  async read() {
    return new Promise((resolve, reject) => {
      const transaction = this.db.transaction('budget', 'readonly');
      let state;
      const request = transaction.objectStore('budget').get('current');
      request.onsuccess = () => { state = request.result; };
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => {};
      transaction.oncomplete = () => {
        try { resolve(state ? { ...state, data: validateData(state.data) } : { data: emptyData(), revision: 0 }); }
        catch (error) { reject(error); }
      };
    });
  }
  // The read, mutation, recovery copy and write share one serialized transaction.
  async change(mutate, { expectedRevision, recovery = false } = {}) {
    const result = await new Promise((resolve, reject) => {
      const transaction = this.db.transaction(['budget', 'recovery'], 'readwrite');
      const budget = transaction.objectStore('budget');
      let result;
      let failure;
      const request = budget.get('current');
      request.onsuccess = () => {
        try {
          const previous = request.result ?? { data: emptyData(), revision: 0 };
          if (expectedRevision !== undefined && expectedRevision !== previous.revision) throw new Error('Die Daten haben sich inzwischen geändert. Ansicht neu öffnen und erneut versuchen.');
          result = { data: validateData(mutate(structuredClone(previous.data))), revision: previous.revision + 1, updatedAt: new Date().toISOString() };
          if (recovery) {
            const copies = transaction.objectStore('recovery');
            copies.add({ data: previous.data, savedAt: new Date().toISOString() });
            const keys = copies.getAllKeys();
            keys.onsuccess = () => keys.result.slice(0, -5).forEach(key => copies.delete(key));
          }
          budget.put(result, 'current');
        } catch (error) { failure = error; transaction.abort(); }
      };
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure || transaction.error || new Error('Speichern abgebrochen.'));
      transaction.onerror = () => {};
    });
    this.channel?.postMessage({ revision: result.revision });
    return result;
  }
  saveEntry(row, expectedRevision) {
    return this.change(data => { data.entries = data.entries.filter(e => e.id !== row.id).concat(row); return data; }, { expectedRevision });
  }
  deleteEntry(id, expectedRevision) {
    return this.change(data => { data.entries = data.entries.filter(e => e.id !== id); return data; }, { expectedRevision, recovery: true });
  }
  savePlan(row, expectedRevision) {
    return this.change(data => {
      data.plans = data.plans.filter(p => p.id !== row.id).concat(row);
      data.adjustments = data.adjustments.filter(a => a.plan_id !== row.id || a.number <= row.installment_count);
      return data;
    }, { expectedRevision });
  }
  deletePlan(id, expectedRevision) {
    return this.change(data => {
      data.plans = data.plans.filter(p => p.id !== id);
      data.adjustments = data.adjustments.filter(a => a.plan_id !== id);
      return data;
    }, { expectedRevision, recovery: true });
  }
  saveInstallment(row, reset, expectedRevision) {
    return this.change(data => {
      data.adjustments = data.adjustments.filter(a => a.plan_id !== row.plan_id || a.number !== row.number);
      if (!reset) data.adjustments.push(row);
      return data;
    }, { expectedRevision });
  }
  importData(incoming, mode, expectedRevision) {
    const valid = validateData(incoming);
    if (!['merge', 'replace'].includes(mode)) throw new Error('Unbekannter Importmodus.');
    return this.change(data => mode === 'merge' ? mergeData(data, valid) : valid, { expectedRevision, recovery: true });
  }
  recoveryCopies() {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('recovery', 'readonly');
      const request = tx.objectStore('recovery').getAll();
      tx.oncomplete = () => resolve(request.result.reverse());
      tx.onabort = () => reject(tx.error);
    });
  }
}
