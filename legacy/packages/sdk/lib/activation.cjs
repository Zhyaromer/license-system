'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const p = require('./protocol.cjs');
const { atomicWrite, readLimited } = require('./storage.cjs');
function resolveStorage(config, appData) {
  p.requireThat(config?.version === 1 && typeof config.appId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,99}$/.test(config.appId), 'CONFIG_INVALID', 'Invalid application integration configuration.');
  p.publicKeys(config.publicKeys);
  const storage = config.storage;
  if (storage?.kind === 'absolute') {
    p.requireThat(typeof storage.path === 'string' && path.isAbsolute(storage.path), 'CONFIG_INVALID', 'License storage must be an absolute path.');
    return path.resolve(storage.path);
  }
  p.requireThat(storage?.kind === 'appData', 'CONFIG_INVALID', 'Unsupported license storage configuration.');
  // App ID hash, not display name or executable path, identifies the shared activation location.
  return path.join(appData, 'OfflineLicensing', 'licenses', p.sha256(config.appId));
}
class Activation {
  constructor({ root, appId, keys, hardware, protector, now = Date.now }) {
    this.root = root; this.appId = appId; this.keys = keys; this.hardware = hardware; this.protector = protector; this.now = now;
    this.stateFile = path.join(root, 'activation.bin'); this.licenseFile = path.join(root, 'license.txt'); this.clockFile = path.join(root, 'clock.bin');
    this.highest = 0; this.lastPersist = 0;
  }
  read() {
    p.requireThat(fs.existsSync(this.stateFile), 'CONFIG_MISSING', 'Register and save this application in Offline License Manager.');
    try {
      const state = this.protector.open(readLimited(this.stateFile));
      p.requireThat(state.version === 1 && Number.isFinite(state.lastSeen) && state.installationId === state.request?.installationId, 'STORAGE_INVALID', 'Invalid activation state.');
      p.validateRequest(state.request); return state;
    } catch { throw new p.LicenseError('STORAGE_INVALID', 'Activation data is damaged or belongs to another Windows account. Restore a backup or request reactivation.'); }
  }
  write(state) { atomicWrite(this.stateFile, this.protector.seal(state)); }
  clock(state, force = false) {
    const now = this.now();
    let watermark;
    try {
      watermark = this.protector.open(readLimited(this.clockFile));
      p.requireThat(watermark.installationId === state.installationId && Number.isFinite(watermark.lastSeen), 'STORAGE_INVALID', 'Invalid clock state.');
    } catch { throw new p.LicenseError('STORAGE_INVALID', 'Protected clock state is missing or damaged. Restore the complete activation backup.'); }
    const highest = Math.max(state.lastSeen, watermark.lastSeen, this.highest);
    p.requireThat(now + p.SKEW_MS >= highest, 'CLOCK_ROLLBACK', 'System clock rollback detected. Correct Windows date and time.');
    this.highest = Math.max(highest, now);
    if (force || this.highest - Math.max(this.lastPersist, watermark.lastSeen) >= 60_000) {
      atomicWrite(this.clockFile, this.protector.seal({ version: 1, installationId: state.installationId, lastSeen: this.highest })); this.lastPersist = this.highest;
    }
    return now;
  }
  expected(state) {
    if (this.hardware instanceof Error) throw this.hardware;
    p.requireThat(state.request.appId === this.appId, 'APP_MISMATCH', 'Activation belongs to another App ID.');
    p.requireThat(state.request.hardwareFingerprint === this.hardware, 'HARDWARE_MISMATCH', 'Computer hardware does not match. Save a new request for reactivation.');
    return { appId: this.appId, hardwareFingerprint: this.hardware, requestFingerprint: p.requestFingerprint(state.request) };
  }
  status() {
    try {
      const state = this.read(); const now = this.clock(state); const expected = this.expected(state);
      p.requireThat(fs.existsSync(this.licenseFile), 'LICENSE_MISSING', 'No license installed.');
      const license = p.verifyLicense(readLimited(this.licenseFile, p.MAX_TEXT).toString('utf8'), this.keys, expected, now);
      return { valid: true, code: 'LICENSED', message: 'Licensed', appId: license.appId, expiresOn: license.expiresOn, licenseId: license.licenseId };
    } catch (e) { return { valid: false, code: e.code || 'LICENSE_INVALID', message: e instanceof p.LicenseError ? e.message : 'License file or public keys are invalid.' }; }
  }
  assertLicensed() { const s = this.status(); p.requireThat(s.valid, s.code, s.message); return s; }
  checkpoint() { const state = this.read(); this.clock(state, true); }
  save(input) {
    const fields = p.fields(input);
    p.requireThat(fields.appId === this.appId, 'APP_MISMATCH', 'App ID does not match this registration.');
    if (this.hardware instanceof Error) throw this.hardware;
    p.requireThat(p.isHash(this.hardware), 'HARDWARE_UNAVAILABLE', 'Hardware identity is unavailable.');
    let state; let created = false;
    if (fs.existsSync(this.stateFile)) { state = this.read(); this.clock(state); }
    else {
      p.requireThat(!fs.existsSync(this.licenseFile), 'STORAGE_INVALID', 'License exists without its activation state. Restore the state or use a new storage folder.');
      state = { version: 1, installationId: randomUUID(), lastSeen: this.now(), request: null };
      created = true;
    }
    const unchanged = state.request && p.canonical(p.fields(state.request)) === p.canonical(fields) && state.request.hardwareFingerprint === this.hardware;
    if (!unchanged) state.request = { version: 1, ...fields, hardwareFingerprint: this.hardware, installationId: state.installationId, requestId: randomUUID() };
    const encrypted = p.encryptRequest(state.request, this.keys);
    state.lastSeen = Math.max(state.lastSeen, this.highest, this.now()); this.write(state);
    if (created) atomicWrite(this.clockFile, this.protector.seal({ version: 1, installationId: state.installationId, lastSeen: state.lastSeen }));
    atomicWrite(path.join(this.root, 'request.txt'), encrypted);
    return state;
  }
  requestText() { const state = this.read(); this.clock(state); this.expected(state); return p.encryptRequest(state.request, this.keys); }
  install(text) {
    const state = this.read(); const now = this.clock(state);
    p.verifyLicense(text, this.keys, this.expected(state), now);
    atomicWrite(this.licenseFile, text.trim()); this.clock(state, true);
    return this.status();
  }
}
module.exports = { Activation, resolveStorage };
