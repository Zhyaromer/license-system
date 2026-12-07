'use strict';
// .lr -> .glic workflow of the License Generator, checked against the real application modules of
// Doctor Clinic and Market POS (sibling projects in Documents; skipped when not present).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fmt = require('../apps/keygen/license-format.cjs');
const { loadAuthority, findAuthority } = require('../apps/keygen/authority.cjs');
const { History, plainProtector } = require('../apps/keygen/history.cjs');

const DOCS = path.resolve(__dirname, '..', '..');
const DOCTOR = path.join(DOCS, 'clinic-management-system - Copy', 'clinic-management-system - Copy', 'electron');
const MARKET = path.join(DOCS, 'supermarket-pos', 'electron');
const GYM = path.join(DOCS, 'gym-hawari_shar', 'electron');
const SERIAL = 'MB-TEST-240436';
const authority = findAuthority();
const has = (dir) => ({ skip: fs.existsSync(path.join(dir, 'license-format.cjs')) ? false : `not found: ${dir}` });

test('authority file: consistent Ed25519 signing and X25519 encryption pairs', () => {
  assert.equal(authority.signingPrivateKey.asymmetricKeyType, 'ed25519');
  assert.equal(authority.encryptionPrivateKey.asymmetricKeyType, 'x25519');
  const pub = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'authority', 'license-authority-public.json'), 'utf8'));
  assert.equal(pub.signingPublicKey, authority.signingPublicKey);
  assert.equal(pub.encryptionPublicKey, authority.encryptionPublicKey);
  // Inconsistent or damaged files are refused.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'authority-'));
  const data = JSON.parse(fs.readFileSync(authority.file, 'utf8'));
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ ...data, signing: { ...data.signing, publicKey: data.encryption.publicKey } }));
  assert.throws(() => loadAuthority(path.join(dir, 'a.json')));
  fs.writeFileSync(path.join(dir, 'b.json'), '{');
  assert.throws(() => loadAuthority(path.join(dir, 'b.json')));
});

test('the build packages the authority key with the generator only', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'apps', 'keygen', 'package.json'), 'utf8'));
  assert.ok(pkg.build.files.includes('license-format.cjs') && pkg.build.files.includes('authority.cjs'));
  assert.deepEqual(pkg.build.extraResources, [{ from: '../../authority/license-authority.json', to: 'authority/license-authority.json' }]);
});

for (const [name, dir, appType] of [['Doctor Clinic', DOCTOR, 'doctor'], ['Market POS', MARKET, 'market'], ['Ganjina Gym', GYM, 'gym']]) {
  test(`${name}: identical format module, embedded keys = authority public keys`, has(dir), () => {
    assert.ok(fs.readFileSync(path.join(dir, 'license-format.cjs')).equals(fs.readFileSync(path.join(__dirname, '..', 'apps', 'keygen', 'license-format.cjs'))));
    const app = require(path.join(dir, appType === 'doctor' ? 'license.js' : 'license.cjs'));
    assert.equal(app.APP_TYPE, appType);
    assert.equal(app.AUTHORITY.signingPublicKey, authority.signingPublicKey);
    assert.equal(app.AUTHORITY.encryptionPublicKey, authority.encryptionPublicKey);
  });

  test(`${name}: request from the app -> generator decrypts -> license verifies in the app`, has(dir), () => {
    const app = require(path.join(dir, appType === 'doctor' ? 'license.js' : 'license.cjs'));
    const details = { clinicName: 'کلینیکی شیفا', clientName: 'ئاراس', phone: '07501234567', appId: `${name} ئەپ` };
    const { fields, text } = app.createRequest(details, [SERIAL]);
    const request = fmt.decryptRequest(text, authority.encryptionPrivateKey);
    assert.deepEqual({ ...request }, fields);
    assert.equal(request.appType, appType);
    assert.equal('clinicName' in request, appType === 'doctor');
    const glic = fmt.issueLicense(request, authority.signingPrivateKey).text;
    const lic = app.verifyLicense(glic, { appId: request.appId, serials: [SERIAL] });
    assert.equal(lic.appId, request.appId); assert.equal(lic.appType, appType); assert.equal(lic.motherboardSerial, SERIAL);
    assert.throws(() => app.verifyLicense(glic, { appId: request.appId, serials: ['OTHER-SERIAL-1'] }));
  });
}

test('decryptRequest rejects modified, truncated, foreign and malformed requests', () => {
  const fields = { clientName: 'Client', phone: '07501234567', appId: 'Store', motherboardSerial: SERIAL, appType: 'market', dateCreated: new Date().toISOString() };
  const text = fmt.encryptRequest(fields, authority.encryptionPublicKey);
  assert.deepEqual({ ...fmt.decryptRequest(text, authority.encryptionPrivateKey) }, fields);
  const body = Buffer.from(text.slice(4), 'base64url');
  for (let i = 0; i < body.length; i += 7) {
    const b = Buffer.from(body); b[i] ^= 0x10;
    assert.throws(() => fmt.decryptRequest('LR1.' + b.toString('base64url'), authority.encryptionPrivateKey), (e) => ['DECRYPT_FAILED', 'FILE_INVALID'].includes(e.code), `byte ${i}`);
  }
  for (const bad of ['', 'LR1.', text.slice(0, 50), 'LR2.' + text.slice(4), text + '=', '{"kind":"offline-license-request"}']) {
    assert.throws(() => fmt.decryptRequest(bad, authority.encryptionPrivateKey), fmt.LicenseFormatError);
  }
  const other = crypto.generateKeyPairSync('x25519');
  assert.throws(() => fmt.decryptRequest(fmt.encryptRequest(fields, other.publicKey), authority.encryptionPrivateKey), (e) => e.code === 'DECRYPT_FAILED');
  // Invalid content cannot even be encrypted into a request.
  assert.throws(() => fmt.encryptRequest({ ...fields, appType: 'other' }, authority.encryptionPublicKey), (e) => e.code === 'FIELD_INVALID');
  // Placeholder / unusual hardware identifiers are accepted; only empty, control characters and >128 chars are refused.
  for (const bad of ['', '   ', 'A\u0000B', 'A\u001fB', 'A\u007fB', 'x'.repeat(129)]) {
    assert.throws(() => fmt.encryptRequest({ ...fields, motherboardSerial: bad }, authority.encryptionPublicKey), (e) => e.code === 'FIELD_INVALID', JSON.stringify(bad));
  }
  for (const ok of ['To be filled by O.E.M.', 'Default string', 'MB#12:34', '4C4C4544-0042-3510-8051-B4C04F4E3132', 'x'.repeat(128)]) {
    assert.equal(fmt.decryptRequest(fmt.encryptRequest({ ...fields, motherboardSerial: ok }, authority.encryptionPublicKey), authority.encryptionPrivateKey).motherboardSerial, ok);
  }
});

test('placeholder serial "Default string": request decrypts, license issues and verifies only with that serial', () => {
  const fields = { clientName: 'Client', phone: '07501234567', appId: 'Store', motherboardSerial: 'Default string', appType: 'market', dateCreated: new Date().toISOString() };
  const request = fmt.decryptRequest(fmt.encryptRequest(fields, authority.encryptionPublicKey), authority.encryptionPrivateKey);
  assert.equal(request.motherboardSerial, 'Default string');
  const { text, license } = fmt.issueLicense(request, authority.signingPrivateKey);
  assert.equal(license.motherboardSerial, 'Default string');
  const opts = { verificationKey: authority.signingPublicKey, appType: 'market', appId: 'Store' };
  assert.equal(fmt.openLicense(text, { ...opts, serials: ['Default string'] }).motherboardSerial, 'Default string');
  assert.equal(fmt.openLicense(text, { ...opts, serials: ['OTHER-SERIAL-1', '  Default   string ', 'MACHINE-GUID'] }).motherboardSerial, 'Default string');
  for (const serials of [['OTHER-SERIAL-1'], ['default string'], ['DefaultString'], ['To be filled by O.E.M.']]) {
    assert.throws(() => fmt.openLicense(text, { ...opts, serials }), (e) => e.code === 'DECRYPT_FAILED', JSON.stringify(serials));
  }
  assert.throws(() => fmt.openLicense(text, { ...opts, serials: [] }), (e) => e.code === 'HARDWARE_UNAVAILABLE');
  assert.throws(() => fmt.openLicense(text, { ...opts, serials: ['Default string'], appId: 'Other' }), (e) => e.code === 'DECRYPT_FAILED');
});

test('issued licenses are single-line, contain no plaintext and are stored in the encrypted history', () => {
  const request = { clinicName: 'Shifa Clinic', clientName: 'Aras Client', phone: '07501234567', appId: 'Shifa App', motherboardSerial: SERIAL, appType: 'doctor', dateCreated: new Date().toISOString() };
  const { text, license } = fmt.issueLicense(request, authority.signingPrivateKey);
  assert.match(text, /^GL1\.[A-Za-z0-9_-]+$/);
  for (const v of ['Shifa', 'Aras', SERIAL, 'doctor']) assert.ok(!text.includes(v) && !Buffer.from(text.slice(4), 'base64url').includes(Buffer.from(v)), v);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glic-history-'));
  const history = new History({ file: path.join(dir, 'h.bin'), protector: plainProtector });
  history.add({ kind: 'glic', format: 'offline-license-glic-v1', id: license.licenseId, name: license.appId, appType: 'doctor', phone: license.phone, date: license.dateCreated.slice(0, 10), createdAt: license.issuedAt, motherboardSerial: SERIAL, appId: license.appId, clientName: license.clientName, clinicName: license.clinicName, glicText: text });
  const [item] = history.list();
  assert.equal(item.kind, 'glic'); assert.equal(item.appId, 'Shifa App'); assert.equal(item.clientName, 'Aras Client');
  assert.equal(history.get(license.licenseId).glicText, text);
  assert.ok(!('glicText' in item), 'list exposes the license text');
});

test('a Gym license is refused by Market POS and a Market license by the Gym', { skip: !(fs.existsSync(path.join(GYM, 'license.cjs')) && fs.existsSync(path.join(MARKET, 'license.cjs'))) }, () => {
  const gym = require(path.join(GYM, 'license.cjs'));
  const market = require(path.join(MARKET, 'license.cjs'));
  const details = { clientName: 'Client', phone: '07501234567', appId: 'Shared ID' };
  const gymLic = fmt.issueLicense(fmt.decryptRequest(gym.createRequest(details, [SERIAL]).text, authority.encryptionPrivateKey), authority.signingPrivateKey).text;
  const marketLic = fmt.issueLicense(fmt.decryptRequest(market.createRequest(details, [SERIAL]).text, authority.encryptionPrivateKey), authority.signingPrivateKey).text;
  assert.equal(gym.verifyLicense(gymLic, { appId: 'Shared ID', serials: [SERIAL] }).appType, 'gym');
  assert.throws(() => market.verifyLicense(gymLic, { appId: 'Shared ID', serials: [SERIAL] }));
  assert.throws(() => gym.verifyLicense(marketLic, { appId: 'Shared ID', serials: [SERIAL] }));
});
