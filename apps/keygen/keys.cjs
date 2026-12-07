'use strict';
const crypto = require('node:crypto');
const { FORMAT, APP_TYPES, signedBytes, verifyLicense } = require('./verifier/verify-license.cjs');

class InputError extends Error {}
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

// Any non-empty motherboard serial is accepted exactly as Windows reports it, including values such as
// "Default string" or "To be filled by O.E.M." (no placeholder filter). Only an empty value or pasted
// text with line breaks (e.g. the whole "SerialNumber / ------ / value" output) is refused.
function serialProblem(serial) {
  if (!serial) return 'Motherboard serial number is required.';
  if (CONTROL.test(serial)) return 'Paste only the serial number itself (one line, without the "SerialNumber" heading).';
  return null;
}

function validate(input = {}) {
  const errors = [];
  const name = typeof input.name === 'string' ? input.name.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
  const appType = input.appType;
  const phone = typeof input.phone === 'string' ? input.phone.trim() : '';
  const date = typeof input.date === 'string' ? input.date.trim() : '';
  const secretCode = typeof input.secretCode === 'string' ? input.secretCode : '';
  // Trim the ends and collapse runs of spaces/tabs; internal line breaks are
  // rejected (e.g. pasting the whole "SerialNumber / ------ / value" output).
  const rawSerial = typeof input.motherboardSerial === 'string' ? input.motherboardSerial.trim() : '';
  const motherboardSerial = /[\r\n]/.test(rawSerial) ? rawSerial : rawSerial.replace(/[ \t]+/g, ' ');

  if (!name || name.length > 120 || CONTROL.test(name)) errors.push('Name is required (up to 120 characters).');
  if (!APP_TYPES.includes(appType)) errors.push('Choose an app type: Doctor, Market or Gym.');
  if (!/^\+?[0-9][0-9 ()\-]{4,29}$/.test(phone)) errors.push('Enter a valid phone number (digits, spaces, +, - or brackets).');
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(date + 'T00:00:00Z') : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) errors.push('Enter a valid date.');
  if (secretCode.length < 4 || secretCode.length > 256 || CONTROL.test(secretCode)) errors.push('Secret code is required (4–256 characters).');
  const serialError = serialProblem(motherboardSerial);
  if (serialError) errors.push(serialError);

  if (errors.length) throw new InputError(errors.join(' '));
  return { name, appType, phone, date, secretCode, motherboardSerial };
}

// `keyPair` is a test hook only.
function generate(input, { now = new Date(), id = crypto.randomUUID(), keyPair } = {}) {
  const { secretCode, ...fields } = validate(input);
  const { publicKey, privateKey } = keyPair || crypto.generateKeyPairSync('ed25519');
  const publicB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const details = { id, name: fields.name, appType: fields.appType, phone: fields.phone, date: fields.date, createdAt: now.toISOString(), motherboardSerial: fields.motherboardSerial };

  const license = { format: FORMAT, kind: 'public', ...details, publicKey: publicB64 };
  license.signature = crypto.sign(null, signedBytes(license), privateKey).toString('base64');
  const encryptedPrivate = privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: secretCode });

  const publicText = JSON.stringify(license, null, 2) + '\n';
  const privateText = JSON.stringify({ format: FORMAT, kind: 'private', ...details, publicKey: publicB64, privateKey: encryptedPrivate }, null, 2) + '\n';

  // Self-checks before anything is stored or handed out.
  verifyLicense({ publicLicense: publicText, trustedPublicKey: publicB64 });
  unlockPrivateKey(privateText, secretCode);
  return { format: FORMAT, ...details, secretCode, publicText, privateText };
}

/**
 * Decrypts a private key file with its secret code and confirms it is the
 * partner of the public key recorded in the file. Throws on a wrong code.
 */
function unlockPrivateKey(privateText, secretCode) {
  let file;
  try { file = JSON.parse(privateText); } catch { throw new Error('Private key file is not valid JSON.'); }
  if (!file || file.kind !== 'private' || typeof file.privateKey !== 'string') throw new Error('This is not a private key file.');
  let key;
  try { key = crypto.createPrivateKey({ key: file.privateKey, format: 'pem', passphrase: secretCode }); }
  catch { throw new Error('Wrong secret code, or the private key is damaged.'); }
  const publicKey = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');
  if (file.publicKey !== undefined && file.publicKey !== publicKey) throw new Error('Private key does not match its recorded public key.');
  return { privateKey: key, publicKey };
}

function fileBase(entry) {
  const slug = entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'customer';
  return `${slug}-${entry.appType}-${entry.date}`;
}

module.exports = { InputError, validate, generate, unlockPrivateKey, fileBase, serialProblem };
