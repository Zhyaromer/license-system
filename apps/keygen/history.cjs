'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Generation history. The whole file is encrypted with Windows protected storage
// (via the protector) because it contains secret codes and private keys.
class History {
  constructor({ file, protector }) { this.file = file; this.protector = protector; }

  read() {
    if (!fs.existsSync(this.file)) return [];
    try {
      const value = this.protector.open(fs.readFileSync(this.file));
      if (!Array.isArray(value)) throw new Error();
      return value;
    } catch { throw new Error('History file is damaged or belongs to another Windows account: ' + this.file); }
  }

  write(entries) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(temp, this.protector.seal(entries));
    fs.renameSync(temp, this.file);
  }

  add(entry) { const entries = this.read(); entries.unshift(entry); this.write(entries); return entry; }
  get(id) { return this.read().find(entry => entry.id === id) || null; }
  list() {
    return this.read().map(({ id, name, appType, phone, date, createdAt, motherboardSerial, format, kind, appId, clientName, clinicName }) =>
      ({ id, name, appType, phone, date, createdAt, motherboardSerial: motherboardSerial || null, format: format || 'offline-license-v1',
        kind: kind === 'glic' ? 'glic' : 'keypair', appId: appId || null, clientName: clientName || null, clinicName: clinicName || null }));
  }
}

const plainProtector = { seal: value => Buffer.from(JSON.stringify(value)), open: buffer => JSON.parse(buffer.toString('utf8')) };
function safeStorageProtector(safeStorage) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows protected storage is unavailable.');
  return { seal: value => safeStorage.encryptString(JSON.stringify(value)), open: buffer => JSON.parse(safeStorage.decryptString(buffer)) };
}

module.exports = { History, plainProtector, safeStorageProtector };
