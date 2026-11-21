'use strict';
/*
 * Offline license verifier — drop this single file into your app backend.
 * No dependencies (Node.js built-in crypto only).
 *
 * Your backend ships with:   private-key.txt  (encrypted with the secret code)
 * The customer is given:     public-key.txt
 * At startup the backend loads both, unlocks the private key with the secret
 * code and checks that the public key belongs to it.
 *
 * Example (Electron main process, before creating any window):
 *
 *   const path = require('node:path');
 *   const { app, dialog } = require('electron');
 *   const { verifyLicenseFiles } = require('./verify-license.cjs');
 *
 *   app.whenReady().then(() => {
 *     try {
 *       const license = verifyLicenseFiles({
 *         publicKeyPath:  path.join(path.dirname(app.getPath('exe')), 'public-key.txt'),
 *         privateKeyPath: path.join(__dirname, 'private-key.txt'),
 *         secretCode: 'THE SECRET CODE USED WHEN GENERATING',
 *         appType: 'doctor'            // or 'market' — optional extra check
 *       });
 *       console.log('Licensed to', license.name, license.phone);
 *       // ...start the app normally
 *     } catch (e) {
 *       dialog.showErrorBox('License problem', e.message);   // e.code = machine-readable reason
 *       app.quit();
 *     }
 *   });
 */
const crypto = require('node:crypto');
const fs = require('node:fs');

const FORMAT = 'offline-license-v1';
const APP_TYPES = Object.freeze(['doctor', 'market']);
const DETAILS = Object.freeze(['id', 'name', 'appType', 'phone', 'date', 'createdAt']);

class LicenseError extends Error {
  constructor(code, message) { super(message); this.name = 'LicenseError'; this.code = code; }
}
const fail = (code, message) => { throw new LicenseError(code, message); };

// The exact bytes that are signed. JSON array encoding keeps fields unambiguous.
function signedMessage(details, publicKey, secretCode) {
  return Buffer.from(JSON.stringify([FORMAT, details.id, details.name, details.appType, details.phone, details.date, details.createdAt, publicKey, secretCode]), 'utf8');
}

function parseKeyFile(text, kind) {
  let value;
  try { value = JSON.parse(String(text).replace(/^﻿/, '')); } catch { fail('FILE_INVALID', `The ${kind} key file is damaged or not a key file.`); }
  if (!value || value.format !== FORMAT || value.kind !== kind) fail('FILE_INVALID', `This is not a ${kind} key file.`);
  return value;
}

function verifyLicense({ publicKeyText, privateKeyText, secretCode, appType } = {}) {
  const pub = parseKeyFile(publicKeyText, 'public');
  const priv = parseKeyFile(privateKeyText, 'private');
  for (const field of DETAILS) {
    if (typeof pub[field] !== 'string' || pub[field] !== priv[field]) fail('MISMATCH', `The public and private key files do not belong together (${field} differs).`);
  }
  if (!APP_TYPES.includes(pub.appType)) fail('FILE_INVALID', 'Unknown app type in key file.');
  if (appType !== undefined && pub.appType !== appType) fail('WRONG_APP_TYPE', `This key is for a "${pub.appType}" app, not "${appType}".`);
  if (typeof secretCode !== 'string' || !secretCode) fail('SECRET_REQUIRED', 'Secret code is required.');
  if (typeof pub.publicKey !== 'string' || typeof pub.signature !== 'string' || typeof priv.privateKey !== 'string') fail('FILE_INVALID', 'Key file is incomplete.');

  let privateKey;
  try { privateKey = crypto.createPrivateKey({ key: priv.privateKey, format: 'pem', passphrase: secretCode }); }
  catch { fail('SECRET_INVALID', 'Wrong secret code, or the private key file is damaged.'); }
  if (privateKey.asymmetricKeyType !== 'ed25519') fail('FILE_INVALID', 'Unsupported private key type.');

  // 1) The public key must be the exact partner of the private key.
  const derived = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' }).toString('base64');
  if (derived !== pub.publicKey) fail('KEY_MISMATCH', 'The public key does not match this app\'s private key.');

  // 2) The details in the public file must be untouched and bound to the secret code.
  let valid = false;
  try { valid = crypto.verify(null, signedMessage(pub, pub.publicKey, secretCode), crypto.createPublicKey(privateKey), Buffer.from(pub.signature, 'base64')); } catch { valid = false; }
  if (!valid) fail('SIGNATURE_INVALID', 'The public key file has been modified.');

  return Object.freeze(Object.fromEntries(DETAILS.map(field => [field, pub[field]])));
}

function verifyLicenseFiles({ publicKeyPath, privateKeyPath, secretCode, appType } = {}) {
  const read = (file, kind) => {
    try { return fs.readFileSync(file, 'utf8'); } catch { fail('FILE_MISSING', `The ${kind} key file was not found: ${file}`); }
  };
  return verifyLicense({ publicKeyText: read(publicKeyPath, 'public'), privateKeyText: read(privateKeyPath, 'private'), secretCode, appType });
}

module.exports = { FORMAT, APP_TYPES, LicenseError, signedMessage, verifyLicense, verifyLicenseFiles };
