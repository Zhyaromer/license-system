'use strict';
(() => {
const $ = id => document.getElementById((window.studio ? 'issuer-' : '') + id);
let hasKeys = false, hasRequest = false, hasLicense = false, busy = false, backupMode = 'backup';
let selectedAppId = null;
async function call(method, ...args) { const result = await window.issuer[method](...args); if (!result.ok) { if (result.error.code === 'AUTH_REQUIRED') window.dispatchEvent(new Event('studio-auth-required')); throw new Error(result.error.message); } return result.value; }
function message(text, error = false) { $('message').hidden = !text; $('message').textContent = text || ''; $('message').className = 'notice' + (error ? ' error' : ''); }
function buttons() {
  for (const button of document.querySelectorAll(window.studio ? '#issuer-page button, #issuer-backup-dialog button' : 'button')) button.disabled = busy;
  $('create-keys').disabled = busy || hasKeys; $('restore-keys').disabled = busy || hasKeys;
  for (const id of ['export-public', 'backup-keys', 'upload-request']) $(id).disabled = busy || !hasKeys;
  $('generate').disabled = busy || !hasRequest; $('download-license').disabled = busy || !hasLicense;
  $('expires').disabled = busy || $('never').checked;
  if (window.studio) {
    $('selected-request').disabled = busy || !hasKeys || !selectedAppId;
    $('install-license').disabled = busy || !hasLicense;
  }
}
async function run(fn) { if (busy) return; busy = true; buttons(); message(''); try { await fn(); } catch (e) { message(e.message, true); } finally { busy = false; buttons(); } }
function showKeys(status) { hasKeys = status.hasKeys; $('key-title').textContent = hasKeys ? 'Private vault ready' : 'Create your issuer identity'; $('key-id').textContent = hasKeys ? 'Key ID · ' + status.keyId : 'Create once, back up securely, and keep these keys for all future renewals.'; if (window.studio) window.dispatchEvent(new Event('studio-keys-changed')); }
$('create-keys').onclick = () => run(async () => { showKeys(await call('createKeys')); message(window.studio ? 'Private keys created and connected to Applications. Back up your keys before issuing licenses.' : 'Private keys created. Export public keys for the manager, then make an encrypted backup.'); });
$('export-public').onclick = () => run(async () => { const result = await call('exportPublic'); if (result) message(result.message); });
function displayRequest(request) {
  hasRequest = true; hasLicense = false; $('request-empty').hidden = true; $('request-details').hidden = false;
  for (const key of ['appId', 'displayName', 'ownerName', 'ownerPhone', 'date', 'secretCode']) $(key).value = request[key];
  $('hardware').textContent = request.hardwareFingerprint; $('request-id').textContent = request.requestId;
  $('result-title').textContent = 'Ready to generate'; $('result-info').textContent = 'Choose an expiration date or Never Expires, then generate the signed license.';
}
$('upload-request').onclick = () => run(async () => {
  try {
    const request = await call('uploadRequest'); if (!request) return;
    displayRequest(request);
    message('Encrypted request verified and decrypted.');
  } catch (e) { hasRequest = false; hasLicense = false; $('request-details').hidden = true; $('request-empty').hidden = false; throw e; }
});
$('generate').onclick = () => run(async () => {
  const result = await call('generate', $('never').checked ? null : $('expires').value); hasLicense = true;
  $('result-title').textContent = 'License ready'; $('result-info').textContent = 'App: ' + result.appId + '\n' + (result.expiresOn ? 'Expires: ' + result.expiresOn + ' (UTC)' : 'Never expires') + '\nLicense ID: ' + result.licenseId;
  message('License signed. Download the TXT and return it to the customer.');
});
$('download-license').onclick = () => run(async () => { const result = await call('download'); if (result) message(result.message); });
for (const id of ['never', 'expires']) $(id).onchange = () => { hasLicense = false; $('result-title').textContent = 'Awaiting generation'; buttons(); };
function backup(mode) { backupMode = mode; $('backup-form').reset(); $('backup-title').textContent = mode === 'backup' ? 'Back up private keys' : 'Restore private keys'; $('backup-submit').textContent = mode === 'backup' ? 'Save encrypted backup' : 'Open encrypted backup'; $('backup-confirm-label').hidden = mode !== 'backup'; $('backup-confirm').required = mode === 'backup'; $('backup-dialog').showModal(); }
$('backup-keys').onclick = () => backup('backup'); $('restore-keys').onclick = () => backup('restore');
$('backup-cancel').onclick = () => { $('backup-dialog').close(); $('backup-form').reset(); };
$('backup-form').onsubmit = e => { e.preventDefault(); run(async () => {
  if (backupMode === 'backup' && $('backup-password').value !== $('backup-confirm').value) throw new Error('Passphrases do not match.');
  const result = await call(backupMode, $('backup-password').value); if (!result) return;
  $('backup-dialog').close(); $('backup-form').reset();
  if (backupMode === 'restore') { showKeys(result); message('Issuer keys restored into Windows protected storage.'); } else message(result.message);
}); };
const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10); $('expires').value = tomorrow;
if (window.studio) {
  window.addEventListener('studio-generator-open', () => run(async () => showKeys(await call('status'))));
  window.addEventListener('studio-selection', event => { selectedAppId = event.detail.saved ? event.detail.appId : null; buttons(); });
  window.addEventListener('studio-session-ended', () => {
    hasRequest = false; hasLicense = false; hasKeys = false; selectedAppId = null;
    for (const key of ['appId', 'displayName', 'ownerName', 'ownerPhone', 'date', 'secretCode']) $(key).value = '';
    $('request-details').hidden = true; $('request-empty').hidden = false;
    $('backup-dialog').close(); $('backup-form').reset(); buttons();
  });
  $('selected-request').onclick = () => run(async () => { displayRequest(await call('useSelected', selectedAppId)); message('Saved application request loaded and verified.'); });
  $('install-license').onclick = () => run(async () => { await call('installGenerated'); window.dispatchEvent(new Event('studio-activated')); message('Activation successful. License installed for this application on this computer.'); });
} else run(async () => showKeys(await call('status')));
})();
