import { validateData } from './model.js?v=1.0.0';
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
const iterations = 600000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const aad = encoder.encode('Saldo backup version 1');
export const envelope = data => ({ format: 'saldo-backup', version: 1, createdAt: new Date().toISOString(), data: validateData(data) });
function encode(bytes) {
  let value = '';
  for (const byte of bytes) value += String.fromCharCode(byte);
  return btoa(value);
}
function decode(value, length) {
  if (typeof value !== 'string' || value.length > MAX_FILE_BYTES * 2 || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('Ungültige Backup-Datei.');
  const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0));
  if (length && bytes.length !== length) throw new Error('Ungültige Backup-Datei.');
  return bytes;
}
async function keyFor(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptBackup(data, password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 1024) throw new Error('Verwende ein Passwort mit mindestens 12 Zeichen.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFor(password, salt);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, encoder.encode(JSON.stringify(envelope(data))));
  return { format: 'saldo-encrypted', version: 1, cipher: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations, salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}
export async function readBackup(source, password = '') {
  if (typeof source !== 'string' || encoder.encode(source).length > MAX_FILE_BYTES) throw new Error('Datei ist zu groß (maximal 20 MB).');
  let backup;
  try { backup = JSON.parse(source); } catch { throw new Error('Die Datei enthält kein gültiges JSON.'); }
  if (backup?.format === 'saldo-encrypted') {
    if (backup.version !== 1 || backup.iterations !== iterations || backup.cipher !== 'AES-256-GCM' || backup.kdf !== 'PBKDF2-SHA256') throw new Error('Unbekanntes Backup-Format.');
    const salt = decode(backup.salt, 16);
    const iv = decode(backup.iv, 12);
    const ciphertext = decode(backup.ciphertext);
    try {
      const key = await keyFor(password, salt);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, ciphertext);
      backup = JSON.parse(decoder.decode(plain));
    } catch { throw new Error('Passwort falsch oder Backup beschädigt.'); }
  }
  if (backup?.format !== 'saldo-backup' || backup.version !== 1) throw new Error('Keine unterstützte Saldo-Backup- oder Migrationsdatei.');
  return validateData(backup.data);
}
