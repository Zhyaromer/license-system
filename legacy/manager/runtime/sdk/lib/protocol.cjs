'use strict';
// Public protocol only: no signing or decryption implementation belongs in this module.
const crypto = require('node:crypto');
const REQUEST = 'GANJINA-REQ-V1';
const LICENSE = 'GANJINA-LIC-V1';
const MAX_TEXT = 32768;
const SKEW_MS = 5 * 60_000;
class LicenseError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
function requireThat(ok, code, message) { if (!ok) throw new LicenseError(code, message); }
function canonical(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isId = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '2000-01-01' && value <= '9999-12-30' && Number.isFinite(Date.parse(value + 'T00:00:00.000Z')) && new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) === value;
}
function fields(input) {
  requireThat(input && typeof input === 'object' && !Array.isArray(input), 'CONFIG_INVALID', 'Complete all six configuration fields.');
  const limits = { appId: 100, displayName: 160, ownerName: 160, ownerPhone: 40, date: 10, secretCode: 256 };
  const out = {};
  for (const [key, max] of Object.entries(limits)) {
    const value = input[key];
    requireThat(typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value), 'CONFIG_INVALID', `Enter a valid ${key} (maximum ${max} characters).`);
    out[key] = key === 'secretCode' ? value : value.trim().normalize('NFC');
  }
  requireThat(/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,99}$/.test(out.appId), 'CONFIG_INVALID', 'App ID must contain 3–100 letters, numbers, dots, underscores or hyphens.');
  requireThat(/^[+\d() .-]{5,40}$/.test(out.ownerPhone) && out.ownerPhone.replace(/\D/g, '').length >= 5, 'CONFIG_INVALID', 'Enter a valid owner phone number.');
  requireThat(validDate(out.date), 'CONFIG_INVALID', 'Choose a valid configuration date.');
  return out;
}
function validateRequest(input) {
  requireThat(input && input.version === 1, 'REQUEST_INVALID', 'Unsupported request version.');
  const result = { version: 1, ...fields(input), hardwareFingerprint: input.hardwareFingerprint, installationId: input.installationId, requestId: input.requestId };
  requireThat(isHash(result.hardwareFingerprint) && isId(result.requestId) && isId(result.installationId), 'REQUEST_INVALID', 'Invalid request identity.');
  requireThat(canonical(result) === canonical(input), 'REQUEST_INVALID', 'Unexpected or non-canonical request fields.');
  return result;
}
const requestFingerprint = request => sha256(canonical(validateRequest(request)));
function decode(text) {
  requireThat(typeof text === 'string' && /^[A-Za-z0-9_-]+$/.test(text), 'FORMAT_INVALID', 'Invalid encoded data.');
  const buf = Buffer.from(text, 'base64url');
  requireThat(buf.toString('base64url') === text, 'FORMAT_INVALID', 'Invalid encoded data.');
  return buf;
}
function split(text, prefix, length) {
  requireThat(typeof text === 'string' && text.length <= MAX_TEXT, 'FORMAT_INVALID', 'File is empty or too large.');
  const parts = text.trim().split('.');
  requireThat(parts.length === length && parts[0] === prefix, 'FORMAT_INVALID', 'Unsupported or corrupted file format.');
  return parts;
}
function publicKeys(bundle) {
  requireThat(bundle?.version === 1, 'KEYS_MISSING', 'Licensing public keys are not configured.');
  const encryptionKey = crypto.createPublicKey(bundle.encryptionPublicKey);
  const verificationKey = crypto.createPublicKey(bundle.verificationPublicKey);
  requireThat(encryptionKey.asymmetricKeyType === 'rsa' && encryptionKey.asymmetricKeyDetails.modulusLength >= 3072 && verificationKey.asymmetricKeyType === 'ed25519', 'KEYS_INVALID', 'Invalid licensing public keys.');
  const keyId = sha256(encryptionKey.export({ type: 'spki', format: 'der' }));
  requireThat(keyId === bundle.keyId, 'KEYS_INVALID', 'Public key identifier mismatch.');
  return { encryptionKey, verificationKey, keyId };
}
function encryptRequest(request, bundle) {
  validateRequest(request);
  const keys = publicKeys(bundle);
  const key = crypto.randomBytes(32);
  try {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(REQUEST + '.' + keys.keyId));
    const ciphertext = Buffer.concat([cipher.update(canonical(request), 'utf8'), cipher.final()]);
    const wrapped = crypto.publicEncrypt({ key: keys.encryptionKey, oaepHash: 'sha256', padding: crypto.constants.RSA_PKCS1_OAEP_PADDING }, key);
    return [REQUEST, keys.keyId, wrapped.toString('base64url'), iv.toString('base64url'), ciphertext.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
  } finally { key.fill(0); }
}
function verifyLicense(text, bundle, expected, now = Date.now()) {
  const [, payloadText, signatureText] = split(text, LICENSE, 3);
  const payloadBytes = decode(payloadText);
  const signature = decode(signatureText);
  const keys = publicKeys(bundle);
  requireThat(signature.length === 64 && crypto.verify(null, Buffer.from(LICENSE + '.' + payloadText), keys.verificationKey, signature), 'SIGNATURE_INVALID', 'License signature is invalid.');
  let payload;
  try { payload = JSON.parse(payloadBytes.toString('utf8')); } catch { throw new LicenseError('FORMAT_INVALID', 'License payload is corrupted.'); }
  requireThat(payload && payload.version === 1 && payload.keyId === keys.keyId && isId(payload.licenseId), 'FORMAT_INVALID', 'Unsupported license version or key.');
  requireThat(canonical(payload) === payloadBytes.toString('utf8') && Object.keys(payload).sort().join(',') === 'appId,expiresOn,hardwareFingerprint,issuedAt,keyId,licenseId,requestFingerprint,version', 'FORMAT_INVALID', 'Invalid license payload.');
  requireThat(typeof payload.issuedAt === 'string' && Number.isFinite(Date.parse(payload.issuedAt)) && new Date(payload.issuedAt).toISOString() === payload.issuedAt, 'FORMAT_INVALID', 'Invalid issue date.');
  requireThat(payload.expiresOn === null || validDate(payload.expiresOn), 'FORMAT_INVALID', 'Invalid expiration date.');
  requireThat(isHash(payload.hardwareFingerprint) && isHash(payload.requestFingerprint), 'FORMAT_INVALID', 'Invalid license binding.');
  requireThat(payload.appId === expected.appId, 'APP_MISMATCH', 'License App ID does not match this configuration.');
  requireThat(payload.hardwareFingerprint === expected.hardwareFingerprint, 'HARDWARE_MISMATCH', 'License belongs to another computer.');
  requireThat(payload.requestFingerprint === expected.requestFingerprint, 'REQUEST_MISMATCH', 'Configuration has changed. Request a matching license.');
  requireThat(now + SKEW_MS >= Date.parse(payload.issuedAt), 'CLOCK_ROLLBACK', 'System clock is earlier than the license issue date. Correct the clock.');
  requireThat(payload.expiresOn === null || now < Date.parse(payload.expiresOn + 'T00:00:00.000Z') + 86400_000, 'EXPIRED', 'License Expired');
  return payload;
}
module.exports = { REQUEST, LICENSE, MAX_TEXT, SKEW_MS, LicenseError, requireThat, canonical, sha256, isHash, validDate, fields, validateRequest, requestFingerprint, decode, split, publicKeys, encryptRequest, verifyLicense };
