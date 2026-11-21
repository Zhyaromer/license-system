'use strict';
const { execFile } = require('node:child_process');
const path = require('node:path');
const { promisify } = require('node:util');
const { sha256, LicenseError } = require('./protocol.cjs');
function normalize(value) {
  const v = String(value || '').trim().toUpperCase().replace(/[\s{}.\-]/g, '');
  if (!v || /^(0+|F+|UNKNOWN|NONE|DEFAULTSTRING|TOBEFILLEDBYOEM|SYSTEMSERIALNUMBER|SERIALNUMBER|NOTSPECIFIED|NOTAPPLICABLE|NA|OEM|123456789|0123456789)$/.test(v)) return null;
  return v;
}
function fingerprint(identifiers) {
  const uuid = normalize(identifiers.uuid);
  const board = normalize(identifiers.board);
  // Prefer one primary stable identifier: adding/removing disks or adapters never changes it.
  if (uuid && /^[A-F0-9]{32}$/.test(uuid)) return sha256('ganjina-hw-v1:uuid:' + uuid);
  if (board && board.length >= 4) return sha256('ganjina-hw-v1:board:' + board);
  throw new LicenseError('HARDWARE_UNAVAILABLE', 'No usable motherboard UUID or serial was found. Restore Windows WMI access or contact support.');
}
async function currentFingerprint() {
  if (process.platform !== 'win32') throw new LicenseError('HARDWARE_UNAVAILABLE', 'This license system requires Windows.');
  const script = "$ErrorActionPreference='Stop'; $u=$null; $b=$null; try {$u=(Get-CimInstance Win32_ComputerSystemProduct).UUID} catch {}; try {$b=(Get-CimInstance Win32_BaseBoard | Select-Object -First 1).SerialNumber} catch {}; @{uuid=$u;board=$b} | ConvertTo-Json -Compress";
  try {
    const { stdout } = await promisify(execFile)(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { timeout: 15000, windowsHide: true, maxBuffer: 16384, encoding: 'utf8' });
    return fingerprint(JSON.parse(stdout.replace(/^\uFEFF/, '').trim()));
  } catch (e) {
    if (e instanceof LicenseError) throw e;
    throw new LicenseError('HARDWARE_UNAVAILABLE', 'Windows hardware identification failed. Check the WMI service and restart the POS.');
  }
}
module.exports = { normalize, fingerprint, currentFingerprint };
