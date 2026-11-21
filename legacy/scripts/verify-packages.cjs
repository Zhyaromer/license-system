'use strict';
const fs = require('node:fs');
const path = require('node:path');
const asar = require('@electron/asar');
const root = path.resolve(__dirname, '..');
for (const name of ['manager', 'generator', 'studio']) {
  const archive = path.join(root, 'release', name, 'win-unpacked/resources/app.asar');
  if (!fs.existsSync(archive)) throw new Error('Build first: missing ' + archive);
  const files = asar.listPackage(archive).map(f => f.replace(/^[/\\]+/, '')).filter(f => !asar.statFile(archive, f).files);
  if (name === 'studio' && (!files.includes('issuer.cjs') || !files.includes('manager-controller.cjs'))) throw new Error('Combined Studio is missing a required component');
  for (const filename of files) {
    if (name === 'manager' && /issuer\.cjs|generator|private[-_]keys|\.vault$/.test(filename)) throw new Error('Forbidden issuer component in manager: ' + filename);
    if (/\.(?:cjs|js|json|html|md|txt|pem)$/.test(filename)) {
      const content = asar.extractFile(archive, filename).toString('utf8');
      if (/-----BEGIN (?:RSA |EC |ENCRYPTED )?PRIVATE KEY-----/.test(content)) throw new Error('Private key embedded in ' + filename);
      if ((name === 'manager' || /runtime[/\\]sdk[/\\]/.test(filename)) && /\.cjs$/.test(filename) && /crypto\.(?:privateDecrypt|sign|generateKeyPairSync)\(/.test(content)) throw new Error('Private issuer operation found in public manager/SDK: ' + filename);
    }
  }
  console.log(name + ': ' + files.length + ' packaged files; no embedded private keys' + (name === 'manager' ? ' or issuer components' : '') + '.');
}
const sdkFiles = JSON.parse(fs.readFileSync(path.join(root, 'packages/sdk/package.json'))).files;
if (sdkFiles.some(file => /issuer|auth|admin|generator/.test(file))) throw new Error('Unsafe SDK allowlist');
console.log('SDK package allowlist contains only verification, public protocol, hardware, protected storage and documentation.');
