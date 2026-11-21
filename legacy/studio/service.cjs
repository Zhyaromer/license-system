'use strict';
const fs = require('node:fs');
const path = require('node:path');
const p = require('./runtime/protocol.cjs');
const auth = require('./runtime/auth.cjs');
const { atomicWrite, readLimited } = require('./runtime/storage.cjs');
const { Activation, resolveStorage } = require('./runtime/activation.cjs');
class Manager {
  constructor({ userData, appData, protector, activationProtector = () => protector, hardware, now = Date.now }) {
    Object.assign(this, { userData, appData, protector, activationProtector, hardware, now });
    this.filename = path.join(userData, 'catalogue.bin'); this.sessions = new Map(); this.busy = false;
    this.activations = new Map(); this.highest = 0;
    if (!fs.existsSync(this.filename)) this.write({ version: 1, admin: { ...auth.INITIAL, failures: 0, lockedUntil: 0 }, lastSeen: now(), entries: [], publicKeys: null });
    this.highest = this.read().lastSeen;
  }
  read() {
    try {
      const value = this.protector.open(readLimited(this.filename, 4 * 1024 * 1024));
      p.requireThat(value.version === 1 && Array.isArray(value.entries) && Number.isFinite(value.lastSeen) && value.admin?.hash, 'STORAGE_INVALID', 'Invalid catalogue.');
      return value;
    } catch { throw new p.LicenseError('STORAGE_INVALID', 'Manager catalogue is damaged or belongs to another Windows account. Restore its protected backup.'); }
  }
  write(value) { atomicWrite(this.filename, this.protector.seal(value)); }
  clock(value) {
    const now = this.now(); this.highest = Math.max(this.highest, value.lastSeen);
    p.requireThat(now + p.SKEW_MS >= this.highest, 'CLOCK_ROLLBACK', 'Correct Windows date and time before continuing.');
    this.highest = Math.max(now, this.highest); value.lastSeen = this.highest;
    return now;
  }
  authorize(owner) {
    p.requireThat(this.sessions.has(owner) && this.sessions.get(owner) > this.now(), 'AUTH_REQUIRED', 'Administrator session expired. Sign in again.');
    const state = this.read(); this.clock(state);
    this.sessions.set(owner, this.now() + 15 * 60_000);
  }
  async login(owner, username, password) {
    p.requireThat(!this.busy, 'AUTH_BUSY', 'A login is already being verified.'); this.busy = true;
    try {
      let state = this.read(); const now = this.clock(state);
      p.requireThat(now >= state.admin.lockedUntil, 'AUTH_LOCKED', 'Too many failed attempts. Retry after ' + new Date(state.admin.lockedUntil).toISOString() + '.');
      const matches = await auth.verify(password, state.admin);
      state = this.read(); this.clock(state);
      if (!matches || username !== 'admin') {
        state.admin.failures++;
        if (state.admin.failures >= 5) state.admin.lockedUntil = now + Math.min(3600_000, 30_000 * 2 ** Math.min(7, state.admin.failures - 5));
        this.write(state); throw new p.LicenseError('AUTH_FAILED', 'Incorrect administrator username or password.');
      }
      state.admin.failures = 0; state.admin.lockedUntil = 0; this.write(state);
      this.sessions.set(owner, now + 15 * 60_000); return this.list(owner);
    } finally { this.busy = false; }
  }
  logout(owner) { this.sessions.delete(owner); }
  async changePassword(owner, current, next) {
    this.authorize(owner);
    p.requireThat(typeof next === 'string' && next.length >= 12 && next.length <= 256 && next !== current, 'PASSWORD_INVALID', 'Choose a different password with 12–256 characters.');
    await this.login(owner, 'admin', current);
    const record = await auth.hash(next); const state = this.read();
    state.admin = { ...record, failures: 0, lockedUntil: 0 }; this.write(state); this.sessions.clear();
    return { message: 'Password changed. Sign in again.' };
  }
  importKeys(owner, bundle) {
    this.authorize(owner); p.publicKeys(bundle);
    p.requireThat(Object.keys(bundle).sort().join(',') === 'encryptionPublicKey,keyId,verificationPublicKey,version', 'KEYS_INVALID', 'Import a public-key bundle only.');
    const state = this.read();
    p.requireThat(!state.publicKeys || p.canonical(state.publicKeys) === p.canonical(bundle) || state.entries.length === 0, 'KEYS_IN_USE', 'Issuer keys are pinned to this catalogue. Existing applications require their original issuer; use a separate Windows profile/catalogue for a different issuer.');
    state.publicKeys = bundle; this.write(state); return this.list(owner);
  }
  config(entry, keys) { return { version: 1, appId: entry.appId, publicKeys: keys, storage: entry.storage }; }
  activation(entry, keys) {
    const config = this.config(entry, keys); const root = resolveStorage(config, this.appData);
    const key = entry.appId + '\0' + root;
    if (!this.activations.has(key)) this.activations.set(key, new Activation({ root, appId: entry.appId, keys, hardware: this.hardware, protector: this.activationProtector(root), now: this.now }));
    return this.activations.get(key);
  }
  integration(entry, keys) {
    const root = resolveStorage(this.config(entry, keys), this.appData);
    try {
      const receipt = JSON.parse(readLimited(path.join(root, 'sdk-receipt.json'), 16384).toString('utf8'));
      const expected = p.sha256(p.canonical(this.config(entry, keys)));
      const target = path.resolve(entry.applicationPath).toLowerCase();
      const insideTarget = candidate => {
        if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) return false;
        const relative = path.relative(target, path.resolve(candidate).toLowerCase());
        return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
      };
      const matchesPath = fs.statSync(entry.applicationPath).isDirectory() ? (insideTarget(receipt.applicationRoot) || insideTarget(receipt.executable)) : typeof receipt.executable === 'string' && path.resolve(receipt.executable).toLowerCase() === target;
      if (receipt.appId === entry.appId && receipt.configFingerprint === expected && matchesPath) return { code: 'SDK_SEEN', message: 'SDK startup observed for this path. Confirm all protected operations are guarded.', lastStartedAt: receipt.lastStartedAt };
    } catch {}
    return { code: 'INTEGRATION_REQUIRED', message: 'Integration required — export the setup kit and integrate the SDK in the application source.' };
  }
  list(owner) {
    this.authorize(owner); const state = this.read();
    return { keyId: state.publicKeys?.keyId || null, hardwareFingerprint: this.hardware instanceof Error ? null : this.hardware, entries: state.entries.map(entry => {
      const storagePath = resolveStorage(this.config(entry, state.publicKeys), this.appData);
      let status;
      try { status = this.activation(entry, state.publicKeys).status(); }
      catch { status = { valid: false, code: 'STORAGE_UNAVAILABLE', message: 'License storage or its Windows protection key is unavailable. Restore the complete activation folder.' }; }
      return { ...entry, storagePath, status, integration: this.integration(entry, state.publicKeys) };
    }) };
  }
  entry(owner, appId) {
    this.authorize(owner); const state = this.read(); const entry = state.entries.find(e => e.appId === appId);
    p.requireThat(entry, 'NOT_FOUND', 'Select a registered application.');
    const activation = this.activation(entry, state.publicKeys);
    let fields = null; let requestId = null;
    try { const s = activation.read(); fields = p.fields(s.request); requestId = s.request.requestId; } catch (error) { if (error.code !== 'CONFIG_MISSING') throw error; }
    return { ...entry, fields, requestId, storagePath: activation.root, status: activation.status(), integration: this.integration(entry, state.publicKeys) };
  }
  save(owner, input) {
    this.authorize(owner); const fields = p.fields(input.fields); const state = this.read(); p.publicKeys(state.publicKeys);
    p.requireThat(typeof input.applicationPath === 'string' && path.isAbsolute(input.applicationPath), 'PATH_INVALID', 'Browse to an application folder or EXE.');
    const applicationPath = path.resolve(input.applicationPath);
    let stat; try { stat = fs.statSync(applicationPath); } catch { throw new p.LicenseError('PATH_INVALID', 'Selected application path no longer exists. Browse again.'); }
    p.requireThat(stat.isDirectory() || (stat.isFile() && path.extname(applicationPath).toLowerCase() === '.exe'), 'PATH_INVALID', 'Select an application folder or .exe file.');
    p.requireThat(!input.originalAppId || input.originalAppId === fields.appId, 'APP_ID_IMMUTABLE', 'App ID identifies the integration. Register a new application to change it.');
    const existing = state.entries.find(e => e.appId === fields.appId);
    p.requireThat(!existing || input.originalAppId === fields.appId, 'APP_ID_EXISTS', 'This App ID is already registered. Select it to edit.');
    const storage = existing?.storage || input.storage || { kind: 'appData' };
    const entry = { appId: fields.appId, displayName: fields.displayName, applicationPath, storage };
    const storageRoot = resolveStorage(this.config(entry, state.publicKeys), this.appData);
    p.requireThat(!state.entries.some(e => e.appId !== entry.appId && resolveStorage(this.config(e, state.publicKeys), this.appData).toLowerCase() === storageRoot.toLowerCase()), 'STORAGE_IN_USE', 'Choose a separate license storage folder for each App ID.');
    // Never place activation secrets inside an application installation or source directory.
    const appFolder = stat.isDirectory() ? applicationPath : path.dirname(applicationPath);
    const rel = path.relative(appFolder, storageRoot);
    p.requireThat(rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel), 'PATH_INVALID', 'Choose persistent license storage outside the selected application folder.');
    const activation = this.activation(entry, state.publicKeys);
    activation.save(fields);
    state.entries = [...state.entries.filter(e => e.appId !== entry.appId), entry]; this.clock(state); this.write(state);
    return this.entry(owner, entry.appId);
  }
  withEntry(owner, appId, fn) {
    this.authorize(owner); const state = this.read(); const entry = state.entries.find(e => e.appId === appId);
    p.requireThat(entry, 'NOT_FOUND', 'Select a registered application.');
    return fn(this.activation(entry, state.publicKeys), entry, state.publicKeys);
  }
  download(owner, appId) { return this.withEntry(owner, appId, a => a.requestText()); }
  install(owner, appId, text) { return this.withEntry(owner, appId, a => a.install(text)); }
  integrationConfig(owner, appId) { return this.withEntry(owner, appId, (_a, e, keys) => this.config(e, keys)); }
}
module.exports = { Manager };
