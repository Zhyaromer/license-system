'use strict';
// Loads the license authority (private signing + decryption keys) used for Doctor / Market licenses.
// The file is created once by scripts/create-authority-keys.cjs and packaged with this application only.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const fmt = require('./license-format.cjs');

function candidates({ packaged, resourcesPath } = {}) {
  const list = [];
  if (process.env.LICENSE_AUTHORITY_FILE) list.push(path.resolve(process.env.LICENSE_AUTHORITY_FILE));
  if (packaged && resourcesPath) list.push(path.join(resourcesPath, 'authority', 'license-authority.json'));
  list.push(path.join(__dirname, '..', '..', 'authority', 'license-authority.json'));
  return list;
}

function loadAuthority(file) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error('The license authority key file is missing or damaged: ' + file); }
  if (!data || data.format !== 'offline-license-authority-v1' || !data.signing || !data.encryption) throw new Error('Unsupported license authority key file: ' + file);
  const signingPrivateKey = fmt.privateKeyOf(data.signing.privateKey, 'ed25519');
  const encryptionPrivateKey = fmt.privateKeyOf(data.encryption.privateKey, 'x25519');
  const signingPublicKey = fmt.spkiBase64(crypto.createPublicKey(signingPrivateKey));
  const encryptionPublicKey = fmt.spkiBase64(crypto.createPublicKey(encryptionPrivateKey));
  if (signingPublicKey !== data.signing.publicKey || encryptionPublicKey !== data.encryption.publicKey) throw new Error('The license authority key file is inconsistent: ' + file);
  return Object.freeze({ file, createdAt: data.createdAt, signingPrivateKey, encryptionPrivateKey, signingPublicKey, encryptionPublicKey });
}

function findAuthority(options) {
  for (const file of candidates(options)) if (fs.existsSync(file)) return loadAuthority(file);
  throw new Error('The license authority key file (license-authority.json) was not found. Run scripts/create-authority-keys.cjs once, then rebuild.');
}

module.exports = { candidates, loadAuthority, findAuthority };
