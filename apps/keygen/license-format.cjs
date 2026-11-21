'use strict';
// Offline license formats shared by Doctor Clinic, Market POS and the License Key Generator.
// THIS FILE MUST BE BYTE-IDENTICAL IN ALL THREE PROJECTS (tests/doctor-market-license.test.cjs checks it):
//   offline-license-system/apps/keygen/license-format.cjs
//   Doctor Clinic: electron/license-format.cjs
//   Market POS:    electron/license-format.cjs
//
// license-request.lr  (customer computer -> license administrator), one line:
//   "LR1." + base64url( 0x01 | ephemeral X25519 public key (32) | nonce (12) | AES-256-GCM ciphertext | tag (16) )
//   key = HKDF-SHA256(X25519(ephemeral private, generator public), salt = ephemeral || generator public)
//   Applications hold only the generator's PUBLIC encryption key; only the generator can read a request,
//   and any modified byte fails authentication.
//
// license-<app>.glic  (license administrator -> customer computer), one line:
//   "GL1." + base64url( 0x01 | salt (16) | nonce (12) | AES-256-GCM ciphertext | tag (16) )
//   plaintext = canonical JSON { license, signature }; signature = Ed25519 by the generator's private
//   signing key over a domain-separated canonical JSON of EVERY license field.
//   The encryption key is HKDF(motherboard serial, APP ID), so the file is unreadable elsewhere.
//   Tamper protection comes from the signature, verified with the key EMBEDDED in each application;
//   a key found inside a file is never trusted.
const crypto = require('node:crypto');

const VERSION = 1;
const REQUEST_PREFIX = 'LR1.';
const LICENSE_PREFIX = 'GL1.';
const REQUEST_KIND = 'offline-license-request';
const LICENSE_KIND = 'offline-license';
const REQUEST_INFO = 'offline-license/request/v1';
const LICENSE_INFO = 'offline-license/license/v1';
const SIGN_CONTEXT = 'offline-license/signature/v1\n';
const MAX_LINE = 16 * 1024;
const APP_TYPES = Object.freeze(['doctor', 'market']);
const MAX_NAME = 120;

// Fields of a request. Doctor requests also carry the clinic / doctor name.
const COMMON_FIELDS = Object.freeze(['clientName', 'phone', 'appId', 'motherboardSerial', 'appType', 'dateCreated']);
const requestFields = (appType) => (appType === 'doctor' ? ['clinicName', ...COMMON_FIELDS] : [...COMMON_FIELDS]);
const licenseFields = (appType) => ['licenseId', ...requestFields(appType), 'issuedAt'];

class LicenseFormatError extends Error {
  constructor(code, message, fields) {
    super(message || code);
    this.name = 'LicenseFormatError';
    this.code = code;
    if (fields) this.fields = fields;
  }
}
const fail = (code, message, fields) => { throw new LicenseFormatError(code, message, fields); };

// Keys sorted by code point, no whitespace. Used for everything that is signed or encrypted.
function canonicalJson(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new TypeError('Non-finite number'); return JSON.stringify(value); }
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (typeof value === 'object') return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  throw new TypeError('Unsupported value in canonical JSON');
}

// ------------------------------------------------------------------ field rules
// Control characters, line/paragraph separators, bidi embedding/override/isolate controls and BOM are
// refused. Kurdish, Arabic and English letters (and LRM/RLM marks) are allowed.
function bannedCodePoint(cp) {
  return cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029 || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0xfeff;
}
function hasBanned(text) { for (const ch of text) if (bannedCodePoint(ch.codePointAt(0))) return true; return false; }
// Arabic-Indic and Extended Arabic-Indic (Kurdish / Persian) digits become 0-9.
function latinDigits(text) {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x660 && cp <= 0x669) out += String(cp - 0x660);
    else if (cp >= 0x6f0 && cp <= 0x6f9) out += String(cp - 0x6f0);
    else out += ch;
  }
  return out;
}
function cleanName(value) {
  if (typeof value !== 'string') return null;
  const name = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (!name || [...name].length > MAX_NAME || hasBanned(name)) return null;
  return name;
}
function cleanPhone(value) {
  if (typeof value !== 'string') return null;
  const phone = latinDigits(value.normalize('NFC')).trim().replace(/\s+/g, ' ');
  return /^\+?[0-9][0-9 ()-]{4,29}$/.test(phone) ? phone : null;
}

// Values many boards report instead of a real serial number.
const PLACEHOLDER_SERIALS = new Set([
  'NONE', 'N/A', 'NA', 'NULL', 'NIL', 'UNKNOWN', 'DEFAULT', 'DEFAULT STRING', 'OEM', 'O.E.M.', 'INVALID', 'EMPTY', 'TBD',
  'TO BE FILLED BY O.E.M.', 'TO BE FILLED BY OEM', 'NOT APPLICABLE', 'NOT SPECIFIED', 'NOT AVAILABLE', 'NOT DEFINED',
  'SYSTEM SERIAL NUMBER', 'BASE BOARD SERIAL NUMBER', 'BASEBOARD SERIAL NUMBER', 'SERIAL NUMBER', 'SERIALNUMBER',
  'CHASSIS SERIAL NUMBER', 'MB SERIAL NUMBER', '123456789', '0123456789', '1234567890', '12345678',
]);
const normalizeSerial = (s) => (typeof s === 'string' ? s.trim().replace(/[ \t]+/g, ' ') : '');
/** A unique-looking serial (preferred). Placeholders and odd values are still accepted, see acceptableSerial. */
function usableSerial(serial) {
  if (typeof serial !== 'string' || !serial || /[\r\n]/.test(serial)) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._\-/]{2,63}$/.test(serial)) return false;
  const compact = serial.replace(/[\s._\-/]/g, '');
  return !(compact.length < 3 || PLACEHOLDER_SERIALS.has(serial.toUpperCase()) || /^(.)\1*$/i.test(compact));
}
/**
 * Any hardware identifier Windows reports (no placeholder filter): some boards only report values such
 * as "Default string" or serials with unusual characters, and licensing must still work on them.
 * Only empty values, control characters and absurd lengths are refused.
 */
function acceptableSerial(serial) {
  return typeof serial === 'string' && serial.length >= 1 && serial.length <= 128 && !/[\u0000-\u001f\u007f]/.test(serial);
}
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
function validTime(value) {
  if (typeof value !== 'string' || !ISO_TIME.test(value)) return false;
  const d = new Date(value);
  return !Number.isNaN(d.getTime()) && d.toISOString() === value;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const FIELD_MESSAGES = Object.freeze({
  clinicName: 'Clinic name / doctor name is required (1-120 characters).',
  clientName: 'Client name is required (1-120 characters).',
  phone: 'Enter a valid phone number (digits, spaces, +, - or brackets).',
  appId: 'APP ID is required (1-120 characters).',
  motherboardSerial: 'The motherboard serial number of this computer could not be read.',
  appType: 'Unknown application type.',
  dateCreated: 'The creation date is not valid.',
});

/** Normalizes and validates the request fields. Throws FIELD_INVALID with per-field messages. */
function validateRequest(input) {
  const src = input && typeof input === 'object' ? input : {};
  const appType = APP_TYPES.includes(src.appType) ? src.appType : null;
  const out = {}; const errors = {};
  if (!appType) errors.appType = FIELD_MESSAGES.appType;
  if (appType === 'doctor') { out.clinicName = cleanName(src.clinicName); if (!out.clinicName) errors.clinicName = FIELD_MESSAGES.clinicName; }
  out.clientName = cleanName(src.clientName); if (!out.clientName) errors.clientName = FIELD_MESSAGES.clientName;
  out.phone = cleanPhone(src.phone); if (!out.phone) errors.phone = FIELD_MESSAGES.phone;
  out.appId = cleanName(src.appId); if (!out.appId) errors.appId = FIELD_MESSAGES.appId;
  out.motherboardSerial = normalizeSerial(src.motherboardSerial); if (!acceptableSerial(out.motherboardSerial)) errors.motherboardSerial = FIELD_MESSAGES.motherboardSerial;
  out.appType = appType;
  out.dateCreated = src.dateCreated; if (!validTime(out.dateCreated)) errors.dateCreated = FIELD_MESSAGES.dateCreated;
  if (Object.keys(errors).length) fail('FIELD_INVALID', Object.values(errors).join(' '), errors);
  const ordered = {};
  for (const f of requestFields(appType)) ordered[f] = out[f];
  return ordered;
}

// ------------------------------------------------------------------ keys and encoding
const X25519_SPKI = Buffer.from('302a300506032b656e032100', 'hex');
function publicKeyOf(key, type) {
  let k = key;
  try {
    if (typeof key === 'string') k = crypto.createPublicKey({ key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' });
    else if (key && key.type === 'private') k = crypto.createPublicKey(key);
  } catch (e) { k = null; }
  if (!k || k.type !== 'public' || k.asymmetricKeyType !== type) fail('KEY_INVALID', `A ${type} public key is required.`);
  return k;
}
function privateKeyOf(key, type) {
  let k = key;
  try { if (typeof key === 'string') k = crypto.createPrivateKey(key); } catch (e) { k = null; }
  if (!k || k.type !== 'private' || k.asymmetricKeyType !== type) fail('KEY_INVALID', `A ${type} private key is required.`);
  return k;
}
const rawPublic = (key) => key.export({ type: 'spki', format: 'der' }).subarray(12);
const spkiBase64 = (key) => key.export({ type: 'spki', format: 'der' }).toString('base64');

function decodeLine(input, prefix) {
  let text = Buffer.isBuffer(input) ? input.toString('utf8') : input;
  if (typeof text !== 'string') fail('FILE_INVALID', 'The file is empty or unreadable.');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  text = text.trim();
  if (!text || text.length > MAX_LINE || !text.startsWith(prefix)) fail('FILE_INVALID', 'The file is not in the expected format.');
  const body = text.slice(prefix.length);
  if (!/^[A-Za-z0-9_-]+$/.test(body)) fail('FILE_INVALID', 'The file is damaged.');
  const buf = Buffer.from(body, 'base64url');
  if (buf.toString('base64url') !== body) fail('FILE_INVALID', 'The file is damaged.');
  return buf;
}
function seal(key, aad, plaintext) {
  const nonce = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, nonce);
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([nonce, ct, c.getAuthTag()]);
}
function open(key, aad, sealed) {
  if (sealed.length < 12 + 16 + 2) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
    d.setAAD(aad);
    d.setAuthTag(sealed.subarray(sealed.length - 16));
    return Buffer.concat([d.update(sealed.subarray(12, sealed.length - 16)), d.final()]);
  } catch (e) { return null; }
}
function parseObject(buf) {
  let value;
  try { value = JSON.parse(buf.toString('utf8')); } catch (e) { fail('FILE_INVALID', 'The decrypted content is damaged.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('FILE_INVALID', 'The decrypted content is damaged.');
  return value;
}
const sameKeys = (obj, keys) => Object.keys(obj).length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(obj, k));

// ------------------------------------------------------------------ license request (.lr)
function requestKey(shared, ephRaw, recipientRaw) {
  if (shared.every((b) => b === 0)) fail('DECRYPT_FAILED', 'The request cannot be decrypted.');
  return Buffer.from(crypto.hkdfSync('sha256', shared, Buffer.concat([ephRaw, recipientRaw]), REQUEST_INFO, 32));
}

/** Encrypts the request for the generator's X25519 public key. Returns the one-line file content. */
function encryptRequest(input, generatorEncryptionPublicKey) {
  const fields = validateRequest(input);
  const recipient = publicKeyOf(generatorEncryptionPublicKey, 'x25519');
  const eph = crypto.generateKeyPairSync('x25519');
  const ephRaw = rawPublic(eph.publicKey);
  const key = requestKey(crypto.diffieHellman({ privateKey: eph.privateKey, publicKey: recipient }), ephRaw, rawPublic(recipient));
  const header = Buffer.from([VERSION]);
  const sealed = seal(key, Buffer.concat([Buffer.from(REQUEST_PREFIX), header, ephRaw]), Buffer.from(canonicalJson({ kind: REQUEST_KIND, v: VERSION, ...fields }), 'utf8'));
  return REQUEST_PREFIX + Buffer.concat([header, ephRaw, sealed]).toString('base64url');
}

/** Decrypts and authenticates a request with the generator's X25519 private key. */
function decryptRequest(text, generatorEncryptionPrivateKey) {
  const buf = decodeLine(text, REQUEST_PREFIX);
  if (buf.length < 1 + 32 + 12 + 16 + 2 || buf[0] !== VERSION) fail('FILE_INVALID', 'The file is not a supported license request.');
  const priv = privateKeyOf(generatorEncryptionPrivateKey, 'x25519');
  const ephRaw = buf.subarray(1, 33);
  let eph;
  try { eph = crypto.createPublicKey({ key: Buffer.concat([X25519_SPKI, ephRaw]), format: 'der', type: 'spki' }); } catch (e) { fail('DECRYPT_FAILED', 'The request cannot be decrypted.'); }
  let shared;
  try { shared = crypto.diffieHellman({ privateKey: priv, publicKey: eph }); } catch (e) { fail('DECRYPT_FAILED', 'The request cannot be decrypted.'); }
  const key = requestKey(shared, ephRaw, rawPublic(crypto.createPublicKey(priv)));
  const plain = open(key, Buffer.concat([Buffer.from(REQUEST_PREFIX), buf.subarray(0, 1), ephRaw]), buf.subarray(33));
  if (!plain) fail('DECRYPT_FAILED', 'The request cannot be decrypted or was modified.');
  const obj = parseObject(plain);
  if (obj.kind !== REQUEST_KIND || obj.v !== VERSION) fail('FILE_INVALID', 'The file is not a supported license request.');
  const { kind, v, ...rest } = obj; // eslint-disable-line no-unused-vars
  const fields = validateRequest(rest);
  if (canonicalJson({ kind: REQUEST_KIND, v: VERSION, ...fields }) !== plain.toString('utf8')) fail('FIELD_INVALID', 'The request contains unexpected or non-canonical fields.');
  return Object.freeze(fields);
}

// ------------------------------------------------------------------ license (.glic)
function licenseKey(serial, appId, salt) {
  return Buffer.from(crypto.hkdfSync('sha256', Buffer.from(canonicalJson([serial, appId]), 'utf8'), salt, LICENSE_INFO, 32));
}
const signedMessage = (license) => Buffer.from(SIGN_CONTEXT + canonicalJson(license), 'utf8');

function validateLicense(license) {
  if (!license || typeof license !== 'object' || Array.isArray(license)) fail('FIELD_INVALID', 'License content is missing.');
  if (license.kind !== LICENSE_KIND || license.v !== VERSION) fail('FIELD_INVALID', 'Unsupported license content.');
  if (!APP_TYPES.includes(license.appType)) fail('FIELD_INVALID', 'Unknown application type.');
  if (!sameKeys(license, ['kind', 'v', ...licenseFields(license.appType)])) fail('FIELD_INVALID', 'The license fields are not complete.');
  if (typeof license.licenseId !== 'string' || !UUID.test(license.licenseId)) fail('FIELD_INVALID', 'The license ID is not valid.');
  if (!validTime(license.issuedAt)) fail('FIELD_INVALID', 'The issue date is not valid.');
  const req = {};
  for (const f of requestFields(license.appType)) req[f] = license[f];
  let normalized;
  try { normalized = validateRequest(req); } catch (e) { fail('FIELD_INVALID', 'A license field is not valid.'); }
  for (const f of Object.keys(normalized)) if (normalized[f] !== license[f]) fail('FIELD_INVALID', 'A license field is not in canonical form.');
}

/** Builds, signs (Ed25519) and encrypts a license for a decrypted request. Returns the file content. */
function issueLicense(request, signingPrivateKey, { now = new Date(), licenseId = crypto.randomUUID() } = {}) {
  const fields = validateRequest(request);
  const license = { kind: LICENSE_KIND, v: VERSION, licenseId, ...fields, issuedAt: now.toISOString() };
  validateLicense(license);
  const signature = crypto.sign(null, signedMessage(license), privateKeyOf(signingPrivateKey, 'ed25519')).toString('base64');
  const plaintext = Buffer.from(canonicalJson({ license, signature }), 'utf8');
  const salt = crypto.randomBytes(16);
  const header = Buffer.from([VERSION]);
  const sealed = seal(licenseKey(fields.motherboardSerial, fields.appId, salt), Buffer.concat([Buffer.from(LICENSE_PREFIX), header, salt]), plaintext);
  return { text: LICENSE_PREFIX + Buffer.concat([header, salt, sealed]).toString('base64url'), license: Object.freeze(license) };
}

/**
 * Opens and verifies a license on a customer computer. Every argument comes from the application
 * itself: the embedded verification key, its hardcoded app type, its protected APP ID and the
 * motherboard serial(s) just read from Windows. Throws LicenseFormatError; returns the license fields.
 */
function openLicense(text, { verificationKey, appType, appId, serials }) {
  const key = publicKeyOf(verificationKey, 'ed25519');
  const buf = decodeLine(text, LICENSE_PREFIX);
  if (buf.length < 1 + 16 + 12 + 16 + 2 || buf[0] !== VERSION) fail('FILE_INVALID', 'The file is not a supported license.');
  const candidates = [...new Set((Array.isArray(serials) ? serials : []).map(normalizeSerial).filter(acceptableSerial))];
  if (!candidates.length) fail('HARDWARE_UNAVAILABLE', 'No usable motherboard serial number.');
  if (typeof appId !== 'string' || !appId) fail('APP_ID_MISMATCH', 'No APP ID is configured.');
  const salt = buf.subarray(1, 17);
  const aad = Buffer.concat([Buffer.from(LICENSE_PREFIX), buf.subarray(0, 1), salt]);
  let plain = null;
  for (const serial of candidates) { plain = open(licenseKey(serial, appId, salt), aad, buf.subarray(17)); if (plain) break; }
  if (!plain) fail('DECRYPT_FAILED', 'The license cannot be decrypted (other computer, other APP ID, damaged or modified).');
  const obj = parseObject(plain);
  if (!sameKeys(obj, ['license', 'signature'])) fail('FIELD_INVALID', 'Unexpected license content.');
  const sig = typeof obj.signature === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(obj.signature) ? Buffer.from(obj.signature, 'base64') : null;
  if (!sig || sig.length !== 64) fail('SIGNATURE_INVALID', 'The license signature is missing or damaged.');
  validateLicense(obj.license);
  let valid = false;
  try { valid = crypto.verify(null, signedMessage(obj.license), key, sig); } catch (e) { valid = false; }
  if (!valid) fail('SIGNATURE_INVALID', 'The license signature is not valid.');
  if (canonicalJson(obj) !== plain.toString('utf8')) fail('FIELD_INVALID', 'The license content is not canonical.');
  const lic = obj.license;
  if (lic.appType !== appType) fail('APP_TYPE_MISMATCH', 'The license is for another application type.');
  if (lic.appId !== appId) fail('APP_ID_MISMATCH', 'The license is for another APP ID.');
  if (!candidates.includes(lic.motherboardSerial)) fail('HARDWARE_MISMATCH', 'The license is for another computer.');
  return Object.freeze({ ...lic });
}

module.exports = {
  VERSION, REQUEST_PREFIX, LICENSE_PREFIX, APP_TYPES, MAX_NAME, COMMON_FIELDS, FIELD_MESSAGES,
  LicenseFormatError, canonicalJson, requestFields, licenseFields, cleanName, cleanPhone, normalizeSerial, usableSerial, acceptableSerial, validTime,
  validateRequest, encryptRequest, decryptRequest, issueLicense, openLicense, publicKeyOf, privateKeyOf, spkiBase64,
};
