const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const p = require('../packages/sdk/lib/protocol.cjs');
const { fingerprint } = require('../packages/sdk/lib/hardware.cjs');
const { Activation, resolveStorage } = require('../packages/sdk/lib/activation.cjs');
const { Manager } = require('../apps/manager/service.cjs');
const auth = require('../apps/manager/auth.cjs');
const issuer = require('../apps/generator/issuer.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-license-unit-'));
const vault = issuer.createKeys();
const hardware = fingerprint({ uuid: '11223344-5566-4778-8990-aabbccddeeff', board: 'BOARD-01' });
const otherHardware = fingerprint({ uuid: '11223344-5566-4778-8990-aabbccddee00' });
let testAdmin;
before(async () => { testAdmin = await auth.hash('Unit test administrator 123!'); });
after(() => fs.rmSync(root, { recursive: true, force: true }));
function protector() {
  const key = crypto.randomBytes(32);
  return {
    seal(value) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); const encrypted = Buffer.concat([c.update(JSON.stringify(value)), c.final()]); return Buffer.concat([iv, c.getAuthTag(), encrypted]); },
    open(data) { const c = crypto.createDecipheriv('aes-256-gcm', key, data.subarray(0, 12)); c.setAuthTag(data.subarray(12, 28)); return JSON.parse(Buffer.concat([c.update(data.subarray(28)), c.final()]).toString()); }
  };
}
const fields = { appId: 'test.retail.application', displayName: 'Retail', ownerName: 'Shop Owner', ownerPhone: '+964 750 123 4567', date: '2026-10-30', secretCode: 'Customer private secret' };
function fixture() {
  const state = { time: Date.parse('2026-10-30T12:00:00Z') };
  const options = { root: fs.mkdtempSync(path.join(root, 'activation-')), appId: fields.appId, hardware, keys: vault.publicKeys, protector: protector(), now: () => state.time };
  const activation = new Activation(options); activation.save(fields);
  const sign = (expires = '2026-11-30', request = activation.read().request) => issuer.issueLicense(request, expires, vault, state.time).text;
  return { activation, options, state, sign };
}
function fails(fn, code) { assert.throws(fn, error => error.code === code); }
test('valid encrypted request and signed license work across a restart', () => {
  const f = fixture(); const encrypted = f.activation.requestText();
  assert.ok(!encrypted.includes(fields.secretCode)); assert.ok(!/\s/.test(encrypted));
  assert.deepEqual(issuer.decryptRequest(encrypted, vault), f.activation.read().request);
  f.activation.install(f.sign()); assert.equal(f.activation.status().valid, true);
  assert.equal(new Activation(f.options).status().valid, true);
  assert.equal(f.activation.assertLicensed().code, 'LICENSED');
});
test('invalid signature and modified payload are rejected', () => {
  const f = fixture(); const parts = f.sign().split('.'); const signature = p.decode(parts[2]); signature[0] ^= 1;
  fails(() => f.activation.install([parts[0], parts[1], signature.toString('base64url')].join('.')), 'SIGNATURE_INVALID');
  const payload = JSON.parse(p.decode(parts[1])); payload.expiresOn = null;
  fails(() => f.activation.install([parts[0], Buffer.from(p.canonical(payload)).toString('base64url'), parts[2]].join('.')), 'SIGNATURE_INVALID');
});
test('missing license locks operation', () => { const f = fixture(); assert.equal(f.activation.status().code, 'LICENSE_MISSING'); fails(() => f.activation.assertLicensed(), 'LICENSE_MISSING'); });
test('expired license is rejected and cannot replace an installed valid license', () => {
  const f = fixture(); f.activation.install(f.sign()); const before = fs.readFileSync(f.activation.licenseFile, 'utf8');
  const expired = issuer.issueLicense(f.activation.read().request, '2026-10-29', vault, Date.parse('2026-10-28T00:00:00Z')).text;
  fails(() => f.activation.install(expired), 'EXPIRED'); assert.equal(fs.readFileSync(f.activation.licenseFile, 'utf8'), before);
});
test('wrong App ID and wrong computer are rejected', () => {
  const f = fixture(); const req = f.activation.read().request;
  fails(() => f.activation.install(f.sign('2026-11-30', { ...req, appId: 'different.app' })), 'APP_MISMATCH');
  fails(() => f.activation.install(f.sign('2026-11-30', { ...req, hardwareFingerprint: otherHardware })), 'HARDWARE_MISMATCH');
  f.activation.install(f.sign()); assert.equal(new Activation({ ...f.options, hardware: otherHardware }).status().code, 'HARDWARE_MISMATCH');
});
test('changing every editable configuration field invalidates the existing activation', () => {
  for (const [field, value] of Object.entries({ displayName: 'Changed', ownerName: 'Changed Owner', ownerPhone: '+964 11111111', date: '2026-10-31', secretCode: 'Changed secret' })) {
    const f = fixture(); f.activation.install(f.sign()); f.activation.save({ ...fields, [field]: value });
    assert.equal(f.activation.status().code, 'REQUEST_MISMATCH', field);
  }
  const f = fixture(); fails(() => f.activation.save({ ...fields, appId: 'changed.app' }), 'APP_MISMATCH');
});
test('same values preserve request identity, ordering does not affect fingerprints', () => {
  const f = fixture(); const request = f.activation.read().request; f.activation.install(f.sign());
  f.activation.save(Object.fromEntries(Object.entries(fields).reverse())); assert.equal(f.activation.read().request.requestId, request.requestId);
  assert.equal(f.activation.status().valid, true);
  assert.equal(p.requestFingerprint(request), p.requestFingerprint(Object.fromEntries(Object.entries(request).reverse())));
});
test('corrupted request ciphertext, authentication tag and metadata fail decryption', () => {
  const f = fixture(); const text = f.activation.requestText();
  for (const index of [2, 3, 4, 5]) { const parts = text.split('.'); const data = p.decode(parts[index]); data[0] ^= 1; parts[index] = data.toString('base64url'); fails(() => issuer.decryptRequest(parts.join('.'), vault), 'REQUEST_INVALID'); }
  const parts = text.split('.'); parts[1] = '0'.repeat(64); fails(() => issuer.decryptRequest(parts.join('.'), vault), 'KEY_MISMATCH');
});
test('renewal replaces expired license using same request', () => {
  const f = fixture(); f.activation.install(f.sign('2026-10-30')); f.state.time = Date.parse('2026-10-31T00:00:00Z');
  assert.equal(f.activation.status().code, 'EXPIRED'); f.activation.install(f.sign('2026-12-30')); assert.equal(f.activation.status().valid, true);
});
test('expiration boundary is inclusive UTC and enforced at exact next midnight', () => {
  const f = fixture(); f.activation.install(f.sign('2026-10-30'));
  f.state.time = Date.parse('2026-10-30T23:59:59.999Z'); assert.equal(f.activation.status().valid, true);
  f.state.time++; assert.equal(f.activation.status().code, 'EXPIRED');
});
test('never expires has signed null expiration and still obeys hardware/configuration checks', () => {
  const f = fixture(); const license = f.sign(null); f.activation.install(license);
  const payload = JSON.parse(p.decode(license.split('.')[1])); assert.equal(payload.expiresOn, null); assert.ok(!JSON.stringify(payload).includes(fields.secretCode));
  f.state.time = Date.parse('2045-01-01T00:00:00Z'); assert.equal(f.activation.status().valid, true);
});
test('clock rollback detected across restart; small corrections allowed', () => {
  const f = fixture(); f.activation.install(f.sign()); f.state.time += 3600_000; f.activation.checkpoint();
  f.state.time -= 2 * 60_000; assert.equal(new Activation(f.options).status().valid, true);
  f.state.time -= 10 * 60_000; assert.equal(new Activation(f.options).status().code, 'CLOCK_ROLLBACK');
});
test('deleted clock record and tampered protected configuration fail closed', () => {
  const f = fixture(); f.activation.install(f.sign()); fs.unlinkSync(f.activation.clockFile); assert.equal(f.activation.status().code, 'STORAGE_INVALID');
  const g = fixture(); fs.writeFileSync(g.activation.stateFile, 'corrupt'); assert.equal(g.activation.status().code, 'STORAGE_INVALID');
});
test('future issued license is rejected when clock is earlier than signed issue date', () => {
  const f = fixture(); const license = issuer.issueLicense(f.activation.read().request, null, vault, f.state.time + 3600000).text;
  fails(() => f.activation.install(license), 'CLOCK_ROLLBACK');
});
test('malformed, oversized, unsupported and noncanonical data rejected', () => {
  const f = fixture(); for (const text of ['', 'bad', 'x'.repeat(p.MAX_TEXT + 1), f.sign().replace('V1', 'V9')]) fails(() => f.activation.install(text), 'FORMAT_INVALID');
  assert.equal(p.validDate('2026-99-32'), false); assert.equal(p.validDate('2026-02-30'), false);
  fails(() => p.fields({ ...fields, secretCode: '' }), 'CONFIG_INVALID');
  fails(() => p.validateRequest({ ...f.activation.read().request, extra: 'unexpected' }), 'REQUEST_INVALID');
});
test('stable normalized hardware; motherboard fallback; missing hardware fails closed', () => {
  assert.equal(fingerprint({ uuid: ' {11223344-5566-4778-8990-AABBCCDDEEFF} ' }), hardware);
  assert.equal(fingerprint({ uuid: '00000000-0000-0000-0000-000000000000', board: 'board-123' }), fingerprint({ board: ' BOARD123 ' }));
  fails(() => fingerprint({ uuid: 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', board: 'To Be Filled By O.E.M.' }), 'HARDWARE_UNAVAILABLE');
  fails(() => fingerprint({}), 'HARDWARE_UNAVAILABLE');
});
test('hardware replacement can create a new request but old license remains invalid', () => {
  const f = fixture(); f.activation.install(f.sign()); const changed = new Activation({ ...f.options, hardware: otherHardware });
  changed.save(fields); assert.equal(changed.status().code, 'HARDWARE_MISMATCH');
  changed.install(issuer.issueLicense(changed.read().request, null, vault, f.state.time).text); assert.equal(changed.status().valid, true);
});
test('encrypted private backup round trip; wrong password/tampering rejected', () => {
  const backup = issuer.backupVault(vault, 'A long backup passphrase 123!');
  assert.ok(!backup.includes('PRIVATE KEY')); assert.deepEqual(issuer.restoreVault(backup, 'A long backup passphrase 123!'), vault);
  fails(() => issuer.restoreVault(backup, 'wrong'), 'BACKUP_INVALID');
  fails(() => issuer.restoreVault(backup.slice(0, -5) + 'xxxxx', 'A long backup passphrase 123!'), 'BACKUP_INVALID');
});
async function managerFixture() {
  const home = fs.mkdtempSync(path.join(root, 'manager-')); const protect = protector(); const time = { value: Date.parse('2026-10-30T12:00:00Z') };
  const opts = { userData: path.join(home, 'profile'), appData: path.join(home, 'appdata'), hardware, protector: protect, now: () => time.value };
  const appFolder = path.join(home, 'target-app'); fs.mkdirSync(appFolder);
  const m = new Manager(opts); const state = m.read(); state.admin = { ...testAdmin, failures: 0, lockedUntil: 0 }; m.write(state);
  return { m, opts, appFolder, time, home };
}
test('manager requires authenticated administrator for all configuration operations', async () => {
  const { m } = await managerFixture(); fails(() => m.list(1), 'AUTH_REQUIRED'); fails(() => m.importKeys(1, vault.publicKeys), 'AUTH_REQUIRED');
  await m.login(1, 'admin', 'Unit test administrator 123!'); assert.equal(m.list(1).entries.length, 0);
  m.logout(1); fails(() => m.list(1), 'AUTH_REQUIRED');
});
test('persistent failed-login throttling and session expiry', async () => {
  const { m, opts, time } = await managerFixture();
  for (let i = 0; i < 5; i++) await assert.rejects(m.login(1, 'admin', 'wrong'), e => e.code === 'AUTH_FAILED');
  const restarted = new Manager(opts); await assert.rejects(restarted.login(1, 'admin', 'Unit test administrator 123!'), e => e.code === 'AUTH_LOCKED');
  time.value += 30001; await restarted.login(1, 'admin', 'Unit test administrator 123!');
  time.value += 15 * 60_000 + 1; fails(() => restarted.list(1), 'AUTH_REQUIRED');
});
test('password changes persist and revoke sessions; old password no longer works', async () => {
  const { m, opts } = await managerFixture(); await m.login(1, 'admin', 'Unit test administrator 123!');
  await m.changePassword(1, 'Unit test administrator 123!', 'A changed test password 456!'); fails(() => m.list(1), 'AUTH_REQUIRED');
  const restarted = new Manager(opts); await assert.rejects(restarted.login(1, 'admin', 'Unit test administrator 123!'), e => e.code === 'AUTH_FAILED');
  await restarted.login(1, 'admin', 'A changed test password 456!'); assert.equal(restarted.list(1).entries.length, 0);
});
test('multiple applications, manual paths, independent storage and licenses persist', async () => {
  const { m, opts, appFolder, time } = await managerFixture(); await m.login(1, 'admin', 'Unit test administrator 123!'); m.importKeys(1, vault.publicKeys);
  const a = m.save(1, { fields, applicationPath: appFolder });
  const b = m.save(1, { fields: { ...fields, appId: 'test.restaurant', displayName: 'Restaurant' }, applicationPath: appFolder });
  assert.notEqual(a.storagePath, b.storagePath); assert.equal(a.integration.code, 'INTEGRATION_REQUIRED');
  const req = issuer.decryptRequest(m.download(1, fields.appId), vault); const license = issuer.issueLicense(req, null, vault, time.value).text;
  m.install(1, fields.appId, license); fails(() => m.install(1, 'test.restaurant', license), 'APP_MISMATCH');
  const restarted = new Manager(opts); await restarted.login(1, 'admin', 'Unit test administrator 123!');
  assert.equal(restarted.list(1).entries.length, 2); assert.equal(restarted.entry(1, fields.appId).applicationPath, appFolder); assert.equal(restarted.entry(1, fields.appId).status.valid, true);
  const config = restarted.integrationConfig(1, fields.appId); assert.equal(resolveStorage(config, opts.appData), a.storagePath); assert.ok(!JSON.stringify(config).includes(fields.secretCode));
});
test('manager rejects duplicate App ID, invalid app paths, and activation storage inside application', async () => {
  const { m, appFolder } = await managerFixture(); await m.login(1, 'admin', 'Unit test administrator 123!'); m.importKeys(1, vault.publicKeys);
  fails(() => m.save(1, { fields, applicationPath: 'relative/path' }), 'PATH_INVALID');
  fails(() => m.save(1, { fields, applicationPath: appFolder, storage: { kind: 'absolute', path: path.join(appFolder, 'licensing') } }), 'PATH_INVALID');
  m.save(1, { fields, applicationPath: appFolder }); fails(() => m.save(1, { fields, applicationPath: appFolder }), 'APP_ID_EXISTS');
});
test('concurrent SDK clock checkpoints do not overwrite a changed manager configuration', () => {
  const f = fixture(); const second = new Activation(f.options); second.status();
  f.activation.save({ ...fields, ownerName: 'New owner' }); f.state.time += 120000; second.checkpoint();
  assert.equal(f.activation.read().request.ownerName, 'New owner');
});
test('integration receipts must match the selected path and compiled public configuration', async () => {
  const { m, appFolder, home } = await managerFixture(); await m.login(1, 'admin', 'Unit test administrator 123!'); m.importKeys(1, vault.publicKeys);
  const entry = m.save(1, { fields, applicationPath: appFolder }); const config = m.integrationConfig(1, fields.appId);
  const receipt = { version: 1, appId: fields.appId, configFingerprint: p.sha256(p.canonical(config)), executable: path.join(home, 'unrelated.exe'), applicationRoot: path.join(home, 'other-app'), lastStartedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(entry.storagePath, 'sdk-receipt.json'), JSON.stringify(receipt));
  assert.equal(m.entry(1, fields.appId).integration.code, 'INTEGRATION_REQUIRED');
  receipt.applicationRoot = appFolder; fs.writeFileSync(path.join(entry.storagePath, 'sdk-receipt.json'), JSON.stringify(receipt));
  assert.equal(m.entry(1, fields.appId).integration.code, 'SDK_SEEN');
});
test('invalid storage selection is rejected before any protection files are created', async () => {
  const { m, appFolder } = await managerFixture(); await m.login(1, 'admin', 'Unit test administrator 123!'); m.importKeys(1, vault.publicKeys);
  let touched = false; m.activationProtector = () => { touched = true; throw new Error('must not run'); };
  fails(() => m.save(1, { fields, applicationPath: appFolder, storage: { kind: 'absolute', path: path.join(appFolder, 'license') } }), 'PATH_INVALID');
  assert.equal(touched, false); assert.deepEqual(fs.readdirSync(appFolder), []);
});
