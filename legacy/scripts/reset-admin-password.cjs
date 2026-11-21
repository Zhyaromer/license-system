'use strict';
// Offline admin password reset for the Manager/Studio catalogue.
// Run (with Studio and Manager CLOSED), from the project root, in PowerShell:
//   $env:RESET_ADMIN_PASSWORD = 'your new password here'
//   npx electron scripts/reset-admin-password.cjs
//   Remove-Item Env:RESET_ADMIN_PASSWORD
// Must run under the same Windows account that owns the catalogue.
// A backup copy of catalogue.bin is written next to it before changing anything.
const fs = require('node:fs');
const path = require('node:path');
const { app, safeStorage } = require('electron');
const auth = require('../apps/studio/runtime/auth.cjs');
const { windowsProtector, atomicWrite } = require('../apps/studio/runtime/storage.cjs');

const userData = process.env.RESET_USER_DATA || path.join(app.getPath('appData'), 'Offline License Manager');
app.setPath('userData', userData);

app.whenReady().then(async () => {
  try {
    const next = process.env.RESET_ADMIN_PASSWORD;
    if (typeof next !== 'string' || next.length < 12 || next.length > 256) throw new Error('Set RESET_ADMIN_PASSWORD to 12-256 characters.');
    const file = path.join(userData, 'catalogue.bin');
    if (!fs.existsSync(file)) throw new Error('No catalogue found at ' + file);
    const protector = windowsProtector(safeStorage);
    const raw = fs.readFileSync(file);
    const state = protector.open(raw);
    if (state.version !== 1 || !state.admin) throw new Error('Unexpected catalogue format.');
    const backup = file + '.backup-' + new Date().toISOString().replace(/[:.]/g, '-');
    fs.writeFileSync(backup, raw);
    state.admin = { ...(await auth.hash(next)), failures: 0, lockedUntil: 0 };
    atomicWrite(file, protector.seal(state));
    console.log('Admin password reset. Username: admin');
    console.log('Backup of previous catalogue: ' + backup);
    app.exit(0);
  } catch (e) {
    console.error('Reset failed: ' + e.message);
    app.exit(1);
  }
});
