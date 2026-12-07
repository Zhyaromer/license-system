'use strict';
/*
 * License format + Ed25519 signature verification. Standalone (Node built-ins only).
 *
 * offline-license-v2 (current)
 *   The signature covers a canonical JSON payload (keys sorted, no whitespace) of:
 *     format, id, name, appType, phone, date, createdAt, motherboardSerial, publicKey
 *   Changing ANY of these invalidates the signature. `kind` and `signature` are
 *   file metadata and are validated separately (kind must be "public").
 *
 * offline-license-v1 (legacy, read-only)
 *   Older licenses signed a JSON array that included the secret code and had no
 *   motherboard serial. They can only be verified when the secret code is supplied.
 *
 * Authenticity: pass `trustedPublicKey` (the key you expect, e.g. from the matching
 * private file or embedded in your app). Without it, verification only proves the
 * file is internally consistent — someone could re-sign it with their own key.
 *
 *   const { verifyLicense } = require('./verify-license.cjs');
 *   const license = verifyLicense({ publicLicense: fs.readFileSync('public-key.txt', 'utf8'), trustedPublicKey });
 */
const crypto = require('node:crypto');

const FORMAT_V1 = 'offline-license-v1';
const FORMAT_V2 = 'offline-license-v2';
const FORMAT = FORMAT_V2;
const APP_TYPES = Object.freeze(['doctor', 'market', 'gym']);
const DETAILS = Object.freeze(['id', 'name', 'appType', 'phone', 'date', 'createdAt', 'motherboardSerial']);
const SIGNED_FIELDS = Object.freeze(['format', ...DETAILS, 'publicKey']);
const MAX_TEXT = 64 * 1024;

class LicenseError extends Error {
  constructor(code, message) { super(message); this.name = 'LicenseError'; this.code = code; }
}
const fail = (code, message) => { throw new LicenseError(code, message); };

// Deterministic JSON: object keys sorted by code point, no whitespace.
function canonicalJson(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new TypeError('Non-finite number'); return JSON.stringify(value); }
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  throw new TypeError('Unsupported value in canonical JSON');
}

/** The exact object that is signed for a v2 license. */
function signedPayload(license) {
  const payload = {};
  for (const field of SIGNED_FIELDS) {
    if (typeof license[field] !== 'string' || !license[field]) fail('FIELD_MISSING', `License field "${field}" is missing or empty.`);
    payload[field] = license[field];
  }
  if (payload.format !== FORMAT_V2) fail('FORMAT_UNSUPPORTED', 'Signed payload must use ' + FORMAT_V2 + '.');
  return payload;
}
const signedBytes = license => Buffer.from(canonicalJson(signedPayload(license)), 'utf8');

// Legacy v1 message (kept only to verify old licenses).
function legacyV1Bytes(d, secretCode) {
  return Buffer.from(JSON.stringify([FORMAT_V1, d.id, d.name, d.appType, d.phone, d.date, d.createdAt, d.publicKey, secretCode]), 'utf8');
}

function toPublicKey(value, label) {
  try {
    if (value instanceof crypto.KeyObject) return value.type === 'public' ? value : crypto.createPublicKey(value);
    if (typeof value === 'string' && value.includes('BEGIN PUBLIC KEY')) return crypto.createPublicKey(value);
    if (typeof value === 'string' || Buffer.isBuffer(value)) return crypto.createPublicKey({ key: Buffer.isBuffer(value) ? value : Buffer.from(value, 'base64'), format: 'der', type: 'spki' });
  } catch { /* fall through */ }
  fail('KEY_INVALID', `The ${label} is not a valid public key.`);
}
const spkiBase64 = key => key.export({ type: 'spki', format: 'der' }).toString('base64');

function parseLicense(input) {
  if (input && typeof input === 'object' && !Buffer.isBuffer(input)) return input;
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : input;
  if (typeof text !== 'string' || !text.trim()) fail('FILE_INVALID', 'The license file is empty.');
  if (text.length > MAX_TEXT) fail('FILE_INVALID', 'The license file is too large.');
  try { return JSON.parse(text.replace(/^﻿/, '')); } catch { fail('FILE_INVALID', 'The license file is not valid JSON.'); }
}

/**
 * Verifies a public license file. Returns its details or throws LicenseError.
 * @param {{ publicLicense: string|Buffer|object, trustedPublicKey?: string|Buffer|KeyObject, secretCode?: string }} options
 *        secretCode is only used for legacy v1 licenses.
 */
function verifyLicense({ publicLicense, trustedPublicKey, secretCode } = {}) {
  const license = parseLicense(publicLicense);
  if (!license || typeof license !== 'object' || Array.isArray(license)) fail('FILE_INVALID', 'The license file is not a license.');
  if (license.kind !== 'public') fail('FILE_INVALID', 'This is not a public license file.');
  if (license.format !== FORMAT_V1 && license.format !== FORMAT_V2) fail('FORMAT_UNSUPPORTED', 'Unknown license format: ' + String(license.format));
  if (typeof license.signature !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(license.signature) || Buffer.from(license.signature, 'base64').length !== 64) fail('SIGNATURE_INVALID', 'The signature is missing or damaged.');
  if (typeof license.publicKey !== 'string') fail('FIELD_MISSING', 'License field "publicKey" is missing.');

  const embedded = toPublicKey(license.publicKey, 'license public key');
  if (embedded.asymmetricKeyType !== 'ed25519') fail('KEY_INVALID', 'Only Ed25519 licenses are supported.');
  let key = embedded;
  if (trustedPublicKey !== undefined) {
    key = toPublicKey(trustedPublicKey, 'trusted public key');
    // The license must name exactly the trusted signing identity.
    if (spkiBase64(key) !== spkiBase64(embedded)) fail('WRONG_KEY', 'This license was not signed by the expected key.');
  }

  let message;
  if (license.format === FORMAT_V2) {
    // Only signed fields plus kind/signature are allowed: no unsigned data can ride along.
    const extra = Object.keys(license).filter(key => !SIGNED_FIELDS.includes(key) && key !== 'kind' && key !== 'signature');
    if (extra.length) fail('FILE_INVALID', 'The license contains unsigned fields: ' + extra.join(', '));
    message = signedBytes(license);
  }
  else {
    for (const field of ['id', 'name', 'appType', 'phone', 'date', 'createdAt']) if (typeof license[field] !== 'string' || !license[field]) fail('FIELD_MISSING', `License field "${field}" is missing or empty.`);
    if (typeof secretCode !== 'string' || !secretCode) fail('SECRET_REQUIRED', 'Legacy v1 licenses can only be verified with their secret code.');
    message = legacyV1Bytes(license, secretCode);
  }
  let valid = false;
  try { valid = crypto.verify(null, message, key, Buffer.from(license.signature, 'base64')); } catch { valid = false; }
  if (!valid) fail('SIGNATURE_INVALID', 'Invalid signature: the license was modified or signed by a different key.');
  if (!APP_TYPES.includes(license.appType)) fail('FILE_INVALID', 'Unknown app type.');

  return Object.freeze({
    format: license.format,
    ...Object.fromEntries(DETAILS.map(field => [field, typeof license[field] === 'string' ? license[field] : null])),
    publicKey: license.publicKey
  });
}

module.exports = { FORMAT, FORMAT_V1, FORMAT_V2, APP_TYPES, DETAILS, SIGNED_FIELDS, LicenseError, canonicalJson, signedPayload, signedBytes, verifyLicense };
