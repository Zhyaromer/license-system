'use strict';
(() => {
const $ = id => document.getElementById(id);
const keys = ['appId', 'displayName', 'ownerName', 'ownerPhone', 'date', 'secretCode'];
let selected = null, catalogue = null, storage = { kind: 'appData' }, dirty = true, busy = false;
function message(text, error = false) { $('message').hidden = !text; $('message').textContent = text || ''; $('message').className = 'notice' + (error ? ' error' : ''); }
async function call(name, ...args) { const result = await window.manager[name](...args); if (!result.ok) { const e = new Error(result.error.message); e.code = result.error.code; throw e; } return result.value; }
function lockButtons() {
  for (const button of document.querySelectorAll(window.studio ? '#manager-page button, .sidebar button, #login-screen button, #guide-dialog button, #password-dialog button' : 'button')) button.disabled = busy;
  for (const id of ['download', 'upload', 'export-kit']) $(id).disabled = busy || !selected || dirty;
  $('refresh').disabled = busy || !selected;
  $('browse-storage').disabled = busy || !!selected; $('default-storage').disabled = busy || !!selected;
  if (window.studio) window.dispatchEvent(new CustomEvent('studio-selection', { detail: { appId: selected, saved: !dirty } }));
}
async function run(action) {
  if (busy) return;
  busy = true; lockButtons(); message(''); $('login-message').textContent = '';
  try { await action(); }
  catch (e) {
    if (e.code === 'AUTH_REQUIRED') showLogin();
    message(e.message, true); $('login-message').textContent = e.message;
  } finally { busy = false; lockButtons(); }
}
function showLogin() { $('workspace').hidden = true; $('login-screen').hidden = false; $('password').value = ''; $('password').focus(); selected = null; catalogue = null; for (const k of keys) $(k).value = ''; $('app-list').replaceChildren(); window.dispatchEvent(new Event('studio-session-ended')); }
function updateCatalogue(data) {
  catalogue = data; $('app-count').textContent = data.entries.length;
  $('key-banner').hidden = !!data.keyId; $('import-keys').textContent = data.keyId ? 'Issuer public keys imported' : 'Import issuer public keys';
  $('fingerprint').textContent = data.hardwareFingerprint ? 'Hardware · ' + data.hardwareFingerprint : 'Hardware unavailable — check Windows WMI.';
  $('app-list').replaceChildren();
  for (const entry of data.entries) {
    const button = document.createElement('button'); button.className = 'app-item' + (selected === entry.appId ? ' active' : '');
    const name = document.createElement('span'); name.textContent = entry.displayName;
    const id = document.createElement('small'); id.textContent = entry.appId;
    button.append(name, id); button.addEventListener('click', () => run(() => select(entry.appId))); $('app-list').append(button);
  }
}
function status(entry) {
  $('license-badge').textContent = entry.status.valid ? 'Licensed' : entry.status.code === 'EXPIRED' ? 'Expired' : 'Not activated';
  $('license-badge').className = 'status-dot' + (entry.status.valid ? ' valid' : '');
  $('license-title').textContent = entry.status.valid ? 'Application activated' : entry.status.code === 'EXPIRED' ? 'License Expired' : 'Activation required';
  $('license-message').textContent = entry.status.message;
  $('expiry').textContent = entry.status.valid ? (entry.status.expiresOn ? 'Valid through ' + entry.status.expiresOn + ' (UTC)' : 'Never expires') : '';
  $('integration-title').textContent = entry.integration.code === 'SDK_SEEN' ? 'SDK startup observed' : 'Integration required';
  $('integration-message').textContent = entry.integration.message;
  $('storage-path').textContent = entry.storagePath;
}
async function select(appId) {
  if (window.studio) window.dispatchEvent(new Event('studio-show-manager'));
  const entry = await call('entry', appId); selected = appId; storage = entry.storage;
  for (const key of keys) $(key).value = entry.fields?.[key] || '';
  $('appId').readOnly = true; $('applicationPath').value = entry.applicationPath;
  $('page-title').textContent = entry.displayName; $('saved-badge').textContent = 'SAVED'; dirty = false; status(entry);
  updateCatalogue(await call('list'));
}
function newApp() {
  if (window.studio) window.dispatchEvent(new Event('studio-show-manager'));
  selected = null; storage = { kind: 'appData' }; dirty = true;
  for (const key of keys) $(key).value = '';
  $('appId').readOnly = false; $('applicationPath').value = '';
  $('page-title').textContent = 'Register an application'; $('saved-badge').textContent = 'NEW';
  $('storage-path').textContent = 'Default: this Windows account’s shared application-data directory, separated by App ID.';
  $('license-title').textContent = 'Ready to register'; $('license-message').textContent = 'Select an application and complete its configuration.';
  $('license-badge').textContent = 'Not configured'; $('license-badge').className = 'status-dot'; $('expiry').textContent = '';
  $('integration-title').textContent = 'Integration required'; $('integration-message').textContent = 'The target application must use the SDK to enforce activation.';
  if (catalogue) updateCatalogue(catalogue); lockButtons();
}
$('login-form').addEventListener('submit', e => { e.preventDefault(); run(async () => {
  const data = await call('login', $('username').value, $('password').value); $('password').value = '';
  $('login-screen').hidden = true; $('workspace').hidden = false; updateCatalogue(data);
  if (data.entries.length) await select(data.entries[0].appId); else newApp();
}); });
$('logout').onclick = () => run(async () => { await call('logout'); showLogin(); });
$('new-app').onclick = () => { message(''); newApp(); };
$('import-keys').onclick = () => run(async () => { const data = await call('importKeys'); if (data) { updateCatalogue(data); message('Public issuer keys imported. You can now save application requests.'); } });
$('browse-app').onclick = () => run(async () => { const p = await call('browse', $('path-kind').value); if (p) { $('applicationPath').value = p; dirty = true; } });
$('browse-storage').onclick = () => run(async () => { const p = await call('browse', 'storage'); if (p) { storage = { kind: 'absolute', path: p }; $('storage-path').textContent = p; dirty = true; } });
$('default-storage').onclick = () => { storage = { kind: 'appData' }; $('storage-path').textContent = 'Default: shared application-data directory, separated by App ID.'; dirty = true; lockButtons(); };
$('application-form').addEventListener('input', () => { dirty = true; lockButtons(); });
$('application-form').addEventListener('submit', e => { e.preventDefault(); run(async () => {
  if (!$('applicationPath').value) throw new Error('Use Browse to select the application folder or EXE.');
  const fields = Object.fromEntries(keys.map(k => [k, $(k).value]));
  const entry = await call('save', { fields, originalAppId: selected, applicationPath: $('applicationPath').value, storage });
  await select(entry.appId); message('Configuration saved. Download the encrypted request to send to your private issuer.');
}); });
$('download').onclick = () => run(async () => { const result = await call('download', selected); if (result) message(result.message); });
$('upload').onclick = () => run(async () => { const result = await call('upload', selected); if (result) { await select(selected); message('Activation successful. License installed in this application’s configured storage location.'); } });
$('refresh').onclick = () => run(async () => { const entry = await call('entry', selected); status(entry); updateCatalogue(await call('list')); });
$('export-kit').onclick = () => run(async () => { const result = await call('exportIntegration', selected); if (result) message('Integration kit exported to ' + result.path); });
$('guide-button').onclick = () => run(async () => { $('guide-content').textContent = await call('guide'); $('guide-dialog').showModal(); });
$('close-guide').onclick = () => $('guide-dialog').close();
$('password-button').onclick = () => $('password-dialog').showModal();
$('close-password').onclick = () => $('password-dialog').close();
$('change-password-form').onsubmit = e => { e.preventDefault(); run(async () => {
  if ($('next-password').value !== $('confirm-password').value) throw new Error('New passwords do not match.');
  await call('changePassword', $('current-password').value, $('next-password').value);
  $('change-password-form').reset(); $('password-dialog').close(); showLogin(); $('login-message').textContent = 'Password changed. Sign in again.';
}); };
if (window.studio) {
  window.addEventListener('studio-auth-required', showLogin);
  window.addEventListener('studio-keys-changed', () => call('list').then(updateCatalogue).catch(() => {}));
  window.addEventListener('studio-activated', () => {
    call('list').then(updateCatalogue).catch(() => {});
    if (selected && !dirty) call('entry', selected).then(status).catch(() => {});
  });
}
})();
