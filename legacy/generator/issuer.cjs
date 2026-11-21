'use strict';
const crypto = require('node:crypto');
const p = require('./runtime/protocol.cjs');
function createKeys() {
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
  const ed = crypto.generateKeyPairSync('ed25519');
  const encryptionPublicKey = rsa.publicKey.export({ format: 'pem', type: 'spki' });
  const verificationPublicKey = ed.publicKey.export({ format: 'pem', type: 'spki' });
  const bundle = { version: 1, keyId: p.sha256(rsa.publicKey.export({ format: 'der', type: 'spki' })), encryptionPublicKey, verificationPublicKey };
  return { version: 1, publicKeys: bundle, decryptionPrivateKey: rsa.privateKey.export({ format: 'pem', type: 'pkcs8' }), signingPrivateKey: ed.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
}
function validateKeys(vault) {
  p.publicKeys(vault.publicKeys);
  const encryption = crypto.createPublicKey(vault.decryptionPrivateKey).export({ format: 'pem', type: 'spki' });
  const signing = crypto.createPublicKey(vault.signingPrivateKey).export({ format: 'pem', type: 'spki' });
  p.requireThat(encryption === vault.publicKeys.encryptionPublicKey && signing === vault.publicKeys.verificationPublicKey, 'KEYS_INVALID', 'Private keys do not match their public keys.');
  return vault;
}
function decryptRequest(text, vault) {
  try {
    const [, keyId, wrappedText, ivText, ciphertextText, tagText] = p.split(text, p.REQUEST, 6);
    p.requireThat(keyId === vault.publicKeys.keyId, 'KEY_MISMATCH', 'Request was encrypted for a different issuer.');
    const iv = p.decode(ivText); const tag = p.decode(tagText); const wrapped = p.decode(wrappedText);
    p.requireThat(iv.length === 12 && tag.length === 16 && wrapped.length === 384, 'REQUEST_INVALID', 'Invalid encrypted request.');
    const key = crypto.privateDecrypt({ key: vault.decryptionPrivateKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, wrapped);
    try {
      const cipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(p.REQUEST + '.' + keyId)); cipher.setAuthTag(tag);
      const plaintext = Buffer.concat([cipher.update(p.decode(ciphertextText)), cipher.final()]).toString('utf8');
      return p.validateRequest(JSON.parse(plaintext));
    } finally { key.fill(0); }
  } catch (e) { if (e.code === 'KEY_MISMATCH') throw e; throw new p.LicenseError('REQUEST_INVALID', 'Request is corrupted, modified, or cannot be decrypted.'); }
}
function issueLicense(request, expiresOn, vault, now = Date.now()) {
  p.validateRequest(request);
  p.requireThat(expiresOn === null || (p.validDate(expiresOn) && Date.parse(expiresOn + 'T00:00:00Z') + 86400_000 > now), 'EXPIRATION_INVALID', 'Choose today or a future expiration date, or Never Expires.');
  const payload = { version: 1, keyId: vault.publicKeys.keyId, licenseId: crypto.randomUUID(), appId: request.appId, hardwareFingerprint: request.hardwareFingerprint, requestFingerprint: p.requestFingerprint(request), issuedAt: new Date(now).toISOString(), expiresOn };
  const encoded = Buffer.from(p.canonical(payload)).toString('base64url');
  const signature = crypto.sign(null, Buffer.from(p.LICENSE + '.' + encoded), vault.signingPrivateKey).toString('base64url');
  return { text: [p.LICENSE, encoded, signature].join('.'), payload };
}
function backupVault(vault, passphrase) {
  p.requireThat(typeof passphrase === 'string' && passphrase.length >= 16 && passphrase.length <= 256, 'PASSWORD_INVALID', 'Backup passphrase must have 16–256 characters.');
  const salt = crypto.randomBytes(32); const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(passphrase, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from('OFFLINE-KEY-BACKUP-V1'));
    const data = Buffer.concat([cipher.update(JSON.stringify(vault)), cipher.final()]);
    return ['OFFLINE-KEY-BACKUP-V1', salt.toString('base64url'), iv.toString('base64url'), data.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
  } finally { key.fill(0); }
}
function restoreVault(text, passphrase) {
  try {
    p.requireThat(typeof passphrase === 'string' && passphrase.length <= 256, 'PASSWORD_INVALID', 'Invalid passphrase.');
    const [, saltText, ivText, dataText, tagText] = p.split(text, 'OFFLINE-KEY-BACKUP-V1', 5);
    const salt = p.decode(saltText); const iv = p.decode(ivText); const tag = p.decode(tagText);
    p.requireThat(salt.length === 32 && iv.length === 12 && tag.length === 16, 'BACKUP_INVALID', 'Invalid backup.');
    const key = crypto.scryptSync(passphrase, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
    try {
      const cipher = crypto.createDecipheriv('aes-256-gcm', key, iv); cipher.setAAD(Buffer.from('OFFLINE-KEY-BACKUP-V1')); cipher.setAuthTag(tag);
      return validateKeys(JSON.parse(Buffer.concat([cipher.update(p.decode(dataText)), cipher.final()]).toString('utf8')));
    } finally { key.fill(0); }
  } catch { throw new p.LicenseError('BACKUP_INVALID', 'Incorrect passphrase or corrupted key backup.'); }
}
module.exports = { createKeys, validateKeys, decryptRequest, issueLicense, backupVault, restoreVault };
