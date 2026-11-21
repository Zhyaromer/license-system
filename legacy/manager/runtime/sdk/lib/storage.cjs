'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
function atomicWrite(filename, data) {
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const temp = path.join(path.dirname(filename), '.' + path.basename(filename) + '.' + randomUUID() + '.tmp');
  let fd;
  try {
    fd = fs.openSync(temp, 'wx', 0o600);
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(temp, filename);
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}
function readLimited(filename, max = 131072) {
  const fd = fs.openSync(filename, 'r');
  try {
    if (!fs.fstatSync(fd).isFile() || fs.fstatSync(fd).size > max) throw new Error('File is too large or is not a regular file.');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}
function windowsProtector(safeStorage) {
  if (process.platform !== 'win32' || !safeStorage.isEncryptionAvailable()) throw new Error('Windows protected storage is unavailable. Licensing remains locked.');
  return { seal: value => safeStorage.encryptString(JSON.stringify(value)), open: value => JSON.parse(safeStorage.decryptString(value)) };
}
function dpapi(data, decrypt) {
  if (process.platform !== 'win32') throw new Error('Windows DPAPI is required.');
  // Only a static script is executed. Secrets travel over stdin, never argv, a
  // shell-built command, logs or a temporary plaintext file. CurrentUser scope
  // permits different Electron profiles under the SAME Windows account.
  const method = decrypt ? 'Unprotect' : 'Protect';
  const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); $entropy=[Text.Encoding]::UTF8.GetBytes('OfflineLicensing.SharedKey.v1'); $result=[Security.Cryptography.ProtectedData]::" + method + "($bytes,$entropy,[Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($result))";
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const output = execFileSync(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { input: data.toString('base64'), encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 16384, stdio: ['pipe', 'pipe', 'pipe'] });
  return Buffer.from(output.trim(), 'base64');
}
function sharedWindowsProtector(root) {
  const filename = path.join(root, 'protection-key.bin');
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(filename)) {
    if (fs.existsSync(path.join(root, 'activation.bin'))) throw new Error('Activation protection key is missing. Restore the complete activation folder.');
    const lock = path.join(root, '.key-initialization');
    // Fail closed on a concurrent first initialization; never overwrite a key.
    fs.mkdirSync(lock);
    try {
      if (!fs.existsSync(filename)) {
        const generated = crypto.randomBytes(32);
        try { atomicWrite(filename, dpapi(generated, false)); } finally { generated.fill(0); }
      }
    } finally { fs.rmdirSync(lock); }
  }
  const key = dpapi(readLimited(filename, 16384), true);
  if (key.length !== 32) { key.fill(0); throw new Error('Invalid activation protection key.'); }
  const aad = Buffer.from('OfflineLicensing.ActivationStorage.v1');
  return {
    seal(value) {
      const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', key, iv); cipher.setAAD(aad);
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
      return Buffer.concat([Buffer.from('OLM1'), iv, cipher.getAuthTag(), ciphertext]);
    },
    open(value) {
      if (value.length < 33 || value.subarray(0, 4).toString() !== 'OLM1') throw new Error('Invalid protected activation envelope.');
      const cipher = crypto.createDecipheriv('aes-256-gcm', key, value.subarray(4, 16)); cipher.setAAD(aad); cipher.setAuthTag(value.subarray(16, 32));
      return JSON.parse(Buffer.concat([cipher.update(value.subarray(32)), cipher.final()]).toString('utf8'));
    }
  };
}
module.exports = { atomicWrite, readLimited, windowsProtector, sharedWindowsProtector };
