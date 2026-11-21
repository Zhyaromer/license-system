'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generate, unlockPrivateKey, fileBase } = require('../apps/keygen/keys.cjs');
const { verifyLicense, signedBytes, canonicalJson, SIGNED_FIELDS, FORMAT_V1, FORMAT_V2 } = require('../apps/keygen/verifier/verify-license.cjs');
const { History, plainProtector } = require('../apps/keygen/history.cjs');

const input = { name: 'drust', appType: 'market', phone: '07703227250', date: '2026-11-04', secretCode: 'market-secret-01', motherboardSerial: '240436933507176' };
const rejects = (fn, code) => assert.throws(fn, error => { assert.equal(error.code, code, `expected ${code}, got ${error.code}: ${error.message}`); return true; });
const keyOf = entry => JSON.parse(entry.publicText).publicKey;
const verifyText = (text, entry) => verifyLicense({ publicLicense: text, trustedPublicKey: keyOf(entry) });
const edit = (entry, change) => { const json = JSON.parse(entry.publicText); change(json); return JSON.stringify(json, null, 2); };

test('valid license: exported files contain every field and verify', () => {
  const entry = generate(input);
  const pub = JSON.parse(entry.publicText); const priv = JSON.parse(entry.privateText);
  assert.equal(pub.format, FORMAT_V2); assert.equal(pub.kind, 'public'); assert.equal(priv.kind, 'private');
  for (const field of ['id', 'name', 'appType', 'phone', 'date', 'createdAt', 'motherboardSerial']) {
    assert.equal(pub[field], entry[field], 'public ' + field); assert.equal(priv[field], entry[field], 'private ' + field);
  }
  assert.equal(pub.motherboardSerial, '240436933507176');
  assert.match(priv.privateKey, /BEGIN ENCRYPTED PRIVATE KEY/);
  assert.equal(priv.publicKey, pub.publicKey);
  assert.ok(!entry.publicText.includes(input.secretCode) && !entry.privateText.includes(input.secretCode), 'secret never written to files');
  const result = verifyText(entry.publicText, entry);
  assert.equal(result.name, 'drust'); assert.equal(result.motherboardSerial, '240436933507176'); assert.equal(result.format, FORMAT_V2);
});

test('signed payload is canonical JSON of ALL license fields', () => {
  const entry = generate(input); const pub = JSON.parse(entry.publicText);
  assert.deepEqual([...SIGNED_FIELDS].sort(), ['appType', 'createdAt', 'date', 'format', 'id', 'motherboardSerial', 'name', 'phone', 'publicKey']);
  const expected = '{' + [...SIGNED_FIELDS].sort().map(k => JSON.stringify(k) + ':' + JSON.stringify(pub[k])).join(',') + '}';
  assert.equal(signedBytes(pub).toString('utf8'), expected);
  // Independent check with raw crypto, no project verifier involved.
  assert.ok(crypto.verify(null, Buffer.from(expected), crypto.createPublicKey({ key: Buffer.from(pub.publicKey, 'base64'), format: 'der', type: 'spki' }), Buffer.from(pub.signature, 'base64')));
  assert.equal(canonicalJson({ b: 1, a: ['x', { d: true, c: null }] }), '{"a":["x",{"c":null,"d":true}],"b":1}');
});

test('modifying any single signed field invalidates the signature', () => {
  const entry = generate(input);
  const changes = {
    name: 'another_customer', appType: 'doctor', phone: '07700000000', date: '2026-11-05',
    createdAt: '2026-11-04T15:38:17.651Z', motherboardSerial: '240436933507177', id: crypto.randomUUID()
  };
  for (const [field, value] of Object.entries(changes)) {
    rejects(() => verifyText(edit(entry, json => { json[field] = value; }), entry), 'SIGNATURE_INVALID');
    // Also fails when no trusted key is supplied (signature checked against the embedded key).
    rejects(() => verifyLicense({ publicLicense: edit(entry, json => { json[field] = value; }) }), 'SIGNATURE_INVALID');
  }
  // Case / whitespace edits count as modifications too.
  rejects(() => verifyText(edit(entry, json => { json.name = 'Drust'; }), entry), 'SIGNATURE_INVALID');
  rejects(() => verifyText(edit(entry, json => { json.motherboardSerial += ' '; }), entry), 'SIGNATURE_INVALID');
});

test('changing the format/version fails verification', () => {
  const entry = generate(input);
  rejects(() => verifyText(edit(entry, json => { json.format = FORMAT_V1; }), entry), 'SECRET_REQUIRED');
  rejects(() => verifyLicense({ publicLicense: edit(entry, json => { json.format = FORMAT_V1; }), trustedPublicKey: keyOf(entry), secretCode: input.secretCode }), 'SIGNATURE_INVALID');
  rejects(() => verifyText(edit(entry, json => { json.format = 'offline-license-v3'; }), entry), 'FORMAT_UNSUPPORTED');
  rejects(() => verifyText(edit(entry, json => { delete json.format; }), entry), 'FORMAT_UNSUPPORTED');
});

test('wrong or substituted public key fails', () => {
  const entry = generate(input); const other = generate(input);
  rejects(() => verifyLicense({ publicLicense: entry.publicText, trustedPublicKey: keyOf(other) }), 'WRONG_KEY');
  rejects(() => verifyText(edit(entry, json => { json.publicKey = keyOf(other); }), entry), 'WRONG_KEY');
  rejects(() => verifyLicense({ publicLicense: edit(entry, json => { json.publicKey = keyOf(other); }) }), 'SIGNATURE_INVALID');
  // Attacker re-signs edited data with their own key: rejected when the trusted key is used.
  const attacker = crypto.generateKeyPairSync('ed25519');
  const forged = JSON.parse(entry.publicText);
  forged.name = 'another_customer'; forged.publicKey = attacker.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  forged.signature = crypto.sign(null, signedBytes(forged), attacker.privateKey).toString('base64');
  rejects(() => verifyText(JSON.stringify(forged), entry), 'WRONG_KEY');
  rejects(() => verifyText(edit(entry, json => { json.publicKey = 'not-a-key'; }), entry), 'KEY_INVALID');
  rejects(() => verifyLicense({ publicLicense: entry.publicText, trustedPublicKey: 'garbage' }), 'KEY_INVALID');
  // PEM and KeyObject forms of the trusted key are accepted.
  const { publicKey } = unlockPrivateKey(entry.privateText, input.secretCode);
  const keyObject = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  assert.equal(verifyLicense({ publicLicense: entry.publicText, trustedPublicKey: keyObject }).id, entry.id);
  assert.equal(verifyLicense({ publicLicense: entry.publicText, trustedPublicKey: keyObject.export({ type: 'spki', format: 'pem' }) }).id, entry.id);
});

test('corrupted signature, missing fields, extra fields and bad files fail', () => {
  const entry = generate(input);
  const sig = Buffer.from(JSON.parse(entry.publicText).signature, 'base64'); sig[10] ^= 1;
  rejects(() => verifyText(edit(entry, json => { json.signature = sig.toString('base64'); }), entry), 'SIGNATURE_INVALID');
  rejects(() => verifyText(edit(entry, json => { json.signature = 'AAAA'; }), entry), 'SIGNATURE_INVALID');
  rejects(() => verifyText(edit(entry, json => { delete json.signature; }), entry), 'SIGNATURE_INVALID');
  for (const field of ['id', 'name', 'appType', 'phone', 'date', 'createdAt', 'motherboardSerial']) {
    rejects(() => verifyText(edit(entry, json => { delete json[field]; }), entry), 'FIELD_MISSING');
    rejects(() => verifyText(edit(entry, json => { json[field] = ''; }), entry), 'FIELD_MISSING');
    rejects(() => verifyText(edit(entry, json => { json[field] = 12345; }), entry), 'FIELD_MISSING');
  }
  rejects(() => verifyText(edit(entry, json => { delete json.publicKey; }), entry), 'FIELD_MISSING');
  rejects(() => verifyText(edit(entry, json => { json.expires = '2099-01-01'; }), entry), 'FILE_INVALID');
  rejects(() => verifyText(edit(entry, json => { json.kind = 'private'; }), entry), 'FILE_INVALID');
  rejects(() => verifyText(entry.privateText, entry), 'FILE_INVALID');
  rejects(() => verifyText(entry.publicText.slice(0, 80), entry), 'FILE_INVALID');
  rejects(() => verifyText('', entry), 'FILE_INVALID');
  rejects(() => verifyText('[]', entry), 'FILE_INVALID');
  // Duplicate key trick: JSON.parse keeps the last value, which is not what was signed.
  rejects(() => verifyText(entry.publicText.replace('"name": "drust",', '"name": "drust",\n  "name": "another_customer",'), entry), 'SIGNATURE_INVALID');
});

test('motherboard serial validation at generation', () => {
  for (const bad of ['', '   ', 'serial\nnext', 'SerialNumber\r\n------------\r\n240436933507176']) {
    assert.throws(() => generate({ ...input, motherboardSerial: bad }), /[Mm]otherboard serial|serial number itself/, JSON.stringify(bad));
  }
  // Any non-empty serial Windows returns is accepted (no placeholder filter).
  for (const ok of ['To be filled by O.E.M.', 'Default string', 'NONE', 'N/A', '00000000', '12345678', 'ab', 'A#12:34', 'a'.repeat(65)]) {
    assert.equal(generate({ ...input, motherboardSerial: ok }).motherboardSerial, ok, JSON.stringify(ok));
  }
  assert.throws(() => generate({ ...input, motherboardSerial: undefined }), /Motherboard serial number is required/);
  const trimmed = generate({ ...input, motherboardSerial: '   PF2ABC   12/34-5_6.7  ' });
  assert.equal(trimmed.motherboardSerial, 'PF2ABC 12/34-5_6.7');
  assert.equal(JSON.parse(trimmed.publicText).motherboardSerial, 'PF2ABC 12/34-5_6.7');
});

test('other input validation still applies', () => {
  assert.throws(() => generate({ ...input, name: '' }), /Name/);
  assert.throws(() => generate({ ...input, appType: 'pharmacy' }), /app type/);
  assert.throws(() => generate({ ...input, phone: 'abc' }), /phone/);
  assert.throws(() => generate({ ...input, date: '2026-02-30' }), /date/);
  assert.throws(() => generate({ ...input, secretCode: 'abc' }), /Secret/);
});

test('special characters and Unicode names sign and verify', () => {
  const names = ['د. ئاراس کەریم', 'محمد علي', 'Zoë "Quote" O\'Brien \\ / <tag> & 100%', '李小龍 🏥', 'éclair'];
  for (const name of names) {
    const entry = generate({ ...input, name });
    const result = verifyText(entry.publicText, entry);
    assert.equal(result.name, name.normalize('NFC'));
    rejects(() => verifyText(edit(entry, json => { json.name = json.name.normalize('NFD') === json.name ? json.name + '.' : json.name.normalize('NFD'); }), entry), 'SIGNATURE_INVALID');
  }
});

test('exported files re-imported from disk verify; history matches exports', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keygen-'));
  try {
    const file = path.join(dir, 'history.bin');
    const history = new History({ file, protector: plainProtector });
    const legacy = { id: 'old-1', name: 'Old Customer', appType: 'doctor', phone: '0750 000 0000', date: '2026-11-01', createdAt: '2026-11-01T10:00:00.000Z', secretCode: 'x', publicText: '{}', privateText: '{}' };
    history.write([legacy]); // a record from before this update
    const first = history.add(generate(input));
    const reopened = new History({ file, protector: plainProtector });
    const list = reopened.list();
    assert.deepEqual(list.map(item => item.id), [first.id, 'old-1']);
    assert.equal(list[0].motherboardSerial, '240436933507176'); assert.equal(list[0].format, FORMAT_V2);
    assert.equal(list[1].motherboardSerial, null); assert.equal(list[1].format, FORMAT_V1);
    assert.equal(list[0].secretCode, undefined, 'list does not expose secrets');

    const stored = reopened.get(first.id);
    fs.writeFileSync(path.join(dir, 'public-key.txt'), stored.publicText);
    fs.writeFileSync(path.join(dir, 'private-key.txt'), stored.privateText);
    const fromDisk = fs.readFileSync(path.join(dir, 'public-key.txt'));
    const result = verifyLicense({ publicLicense: fromDisk, trustedPublicKey: JSON.parse(fs.readFileSync(path.join(dir, 'private-key.txt'), 'utf8')).publicKey });
    for (const field of ['id', 'name', 'appType', 'phone', 'date', 'createdAt', 'motherboardSerial']) assert.equal(result[field], stored[field], field);
    // Re-formatted (minified, reordered keys, BOM) still verifies: the signature covers values, not layout.
    const reordered = Object.fromEntries(Object.entries(JSON.parse(stored.publicText)).reverse());
    assert.equal(verifyLicense({ publicLicense: '﻿' + JSON.stringify(reordered), trustedPublicKey: keyOf(stored) }).id, first.id);
    assert.equal(fileBase(first), 'drust-market-2026-11-04');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('encrypted private key: correct secret decrypts, wrong secret fails safely', () => {
  const entry = generate(input);
  const unlocked = unlockPrivateKey(entry.privateText, input.secretCode);
  assert.equal(unlocked.publicKey, keyOf(entry));
  // The unlocked key really is the signing key.
  const message = Buffer.from('probe');
  assert.ok(crypto.verify(null, message, crypto.createPublicKey(unlocked.privateKey), crypto.sign(null, message, unlocked.privateKey)));
  for (const wrong of ['market-secret-02', 'MARKET-SECRET-01', '', ' market-secret-01']) assert.throws(() => unlockPrivateKey(entry.privateText, wrong), /Wrong secret code/);
  assert.throws(() => unlockPrivateKey('not json', input.secretCode), /not valid JSON/);
  assert.throws(() => unlockPrivateKey(entry.publicText, input.secretCode), /not a private key file/);
});

test('legacy v1 licenses are handled explicitly', () => {
  // Rebuild a v1 license exactly as the previous generator did.
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pk = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const d = { id: crypto.randomUUID(), name: 'Old', appType: 'doctor', phone: '0750 111 2222', date: '2026-11-01', createdAt: '2026-11-01T10:00:00.000Z' };
  const msg = Buffer.from(JSON.stringify([FORMAT_V1, d.id, d.name, d.appType, d.phone, d.date, d.createdAt, pk, 'old-secret']), 'utf8');
  const v1 = JSON.stringify({ format: FORMAT_V1, kind: 'public', ...d, publicKey: pk, signature: crypto.sign(null, msg, privateKey).toString('base64') });
  const result = verifyLicense({ publicLicense: v1, trustedPublicKey: pk, secretCode: 'old-secret' });
  assert.equal(result.format, FORMAT_V1); assert.equal(result.motherboardSerial, null);
  rejects(() => verifyLicense({ publicLicense: v1, trustedPublicKey: pk }), 'SECRET_REQUIRED');
  rejects(() => verifyLicense({ publicLicense: v1, trustedPublicKey: pk, secretCode: 'wrong' }), 'SIGNATURE_INVALID');
  rejects(() => verifyLicense({ publicLicense: v1.replace('"Old"', '"New"'), trustedPublicKey: pk, secretCode: 'old-secret' }), 'SIGNATURE_INVALID');
});
