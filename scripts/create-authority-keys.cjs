'use strict';
// Creates the license authority key pairs ONCE:
//   Ed25519 signing key   - signs every .glic license (private key stays in the License Generator)
//   X25519 encryption key - .lr requests are encrypted to it (private key stays in the License Generator)
// Writes authority/license-authority.json (PRIVATE - keep a safe offline backup) and
//        authority/license-authority-public.json (the two public keys that Doctor Clinic and Market POS embed).
// Refuses to overwrite: replacing the keys invalidates every issued license and every application build.
//   node scripts/create-authority-keys.cjs [output directory]
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'authority'));
const privateFile = path.join(dir, 'license-authority.json');
const publicFile = path.join(dir, 'license-authority-public.json');
if (fs.existsSync(privateFile)) { console.error(`Refusing to overwrite existing authority keys: ${privateFile}`); process.exit(1); }

const pair = (type) => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync(type);
  return { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
};
const createdAt = new Date().toISOString();
const signing = pair('ed25519');
const encryption = pair('x25519');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(privateFile, JSON.stringify({ format: 'offline-license-authority-v1', createdAt, signing, encryption }, null, 2) + '\n', { flag: 'wx' });
fs.writeFileSync(publicFile, JSON.stringify({ format: 'offline-license-authority-public-v1', createdAt, signingPublicKey: signing.publicKey, encryptionPublicKey: encryption.publicKey }, null, 2) + '\n', { flag: 'wx' });
console.log(`Created ${privateFile}\nCreated ${publicFile}\nsigningPublicKey:    ${signing.publicKey}\nencryptionPublicKey: ${encryption.publicKey}`);
