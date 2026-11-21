'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const password = process.env.LICENSE_TEST_INITIAL_PASSWORD;
if (!password) throw new Error('Set LICENSE_TEST_INITIAL_PASSWORD for the isolated manager login. It is never written to the test source or logs.');
const out = fs.mkdtempSync(path.join(root, 'test-results', 'ui-'));
const target = path.join(out, 'fixture-target'); const storage = path.join(out, 'activation');
fs.mkdirSync(target); fs.mkdirSync(storage);
const requestFile = path.join(out, 'license-request.txt'), licenseFile = path.join(out, 'license.txt'), keysFile = path.join(out, 'issuer-public-keys.json');
const apps = []; const errors = [];
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.LICENSE_TEST_INITIAL_PASSWORD;
async function launch(name, profile, packaged) {
  const app = await electron.launch({ executablePath: packaged || require('electron'), args: [...(packaged ? [] : [path.join(root, 'apps', name)]), '--user-data-dir=' + profile], env, cwd: root, timeout: 120000 });
  apps.push(app);
  const actual = await app.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(path.resolve(actual).toLowerCase(), path.resolve(profile).toLowerCase(), 'Test must have an isolated userData profile');
  const page = await app.firstWindow(); page.setDefaultTimeout(25000); page.on('pageerror', e => errors.push(e.message));
  return { app, page };
}
async function choose(app, filename, save = false) {
  await app.evaluate(({ dialog }, { filename, save }) => {
    if (save) dialog.showSaveDialog = async () => ({ canceled: false, filePath: filename });
    else dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
  }, { filename, save });
}
async function msg(page, pattern) {
  try { await page.waitForFunction(pattern => new RegExp(pattern, 'i').test(document.getElementById('message').textContent), pattern); }
  catch (e) { throw new Error(e.message + '\nDisplayed message: ' + await page.locator('#message').innerText()); }
}
async function login(page) { await page.locator('#password').fill(password); await page.locator('#login-form button').click(); await page.locator('#workspace').waitFor({ state: 'visible' }); }
async function screenshot(page, name) { await page.evaluate(() => window.scrollTo(0, 0)); await page.screenshot({ path: path.join(out, name + '.png'), fullPage: true }); }
async function fixtureApp(configPath) {
  fs.copyFileSync(configPath, path.join(target, 'licensing.config.json'));
  fs.writeFileSync(path.join(target, 'package.json'), JSON.stringify({ name: 'sdk-verification-fixture', version: '1.0.0', main: 'main.cjs' }));
  fs.writeFileSync(path.join(target, 'main.cjs'), `const {app,safeStorage,BrowserWindow,ipcMain}=require('electron');
const {createLicenseGuard}=require(${JSON.stringify(path.join(path.dirname(configPath), 'sdk'))});
app.whenReady().then(async()=>{const guard=await createLicenseGuard({app,safeStorage,config:require('./licensing.config.json')});
global.fixtureGuard=guard;ipcMain.handle('protected-operation',guard.protect(()=>({completed:true})));
const w=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}});
await w.loadURL('data:text/html,SDK integration fixture');});app.on('window-all-closed',()=>app.quit());`);
  const app = await electron.launch({ executablePath: require('electron'), args: [target, '--user-data-dir=' + path.join(out, 'fixture-profile')], env, timeout: 120000 }); apps.push(app);
  await app.firstWindow(); return app;
}
(async () => {
  const gen = await launch('generator', path.join(out, 'generator-profile'), process.env.LICENSE_UI_GENERATOR_EXE);
  console.log('Generator launched in isolated profile.');
  await gen.page.locator('#create-keys').click(); await msg(gen.page, 'Private keys created');
  await choose(gen.app, keysFile, true); await gen.page.locator('#export-public').click(); await msg(gen.page, 'Public keys exported');
  let manager = await launch('manager', path.join(out, 'manager-profile'), process.env.LICENSE_UI_MANAGER_EXE);
  console.log('Manager launched; testing registration and request export.');
  const unauthorized = await manager.page.evaluate(() => window.manager.list()); assert.equal(unauthorized.error.code, 'AUTH_REQUIRED');
  await screenshot(manager.page, '01-login'); await login(manager.page);
  await choose(manager.app, keysFile); await manager.page.locator('#import-keys').click(); await msg(manager.page, 'keys imported');
  const values = { appId: 'test.ui.retail', displayName: 'Retail Suite', ownerName: 'Integration Test Shop', ownerPhone: '+964 750 555 0100', date: new Date().toISOString().slice(0,10), secretCode: 'Disposable UI customer secret' };
  for (const [key, value] of Object.entries(values)) await manager.page.locator('#' + key).fill(value);
  await choose(manager.app, target); await manager.page.locator('#browse-app').click();
  await manager.page.locator('details.storage summary').click();
  await choose(manager.app, storage); await manager.page.locator('#browse-storage').click();
  await manager.page.locator('#application-form button[type=submit]').click(); await msg(manager.page, 'Configuration saved');
  assert.equal(await manager.page.locator('#integration-title').innerText(), 'Integration required');
  await screenshot(manager.page, '02-registered');
  await choose(manager.app, requestFile, true); await manager.page.locator('#download').click(); await msg(manager.page, 'request downloaded');
  await choose(manager.app, out); await manager.page.locator('#export-kit').click(); await msg(manager.page, 'kit exported');
  const kit = fs.readdirSync(out).find(n => n.startsWith('license-integration-'));
  assert.ok(kit); const configPath = path.join(out, kit, 'licensing.config.json');
  let fixture = await fixtureApp(configPath);
  console.log('Integration kit loaded by real SDK fixture; testing issuance and activation.');
  assert.equal((await fixture.evaluate(() => global.fixtureGuard.status())).valid, false);
  assert.equal(await fixture.evaluate(() => { try { global.fixtureGuard.protect(() => true)(); return 'BYPASSED'; } catch(e) { return e.code; } }), 'LICENSE_MISSING');
  await choose(gen.app, requestFile); await gen.page.locator('#upload-request').click(); await msg(gen.page, 'verified and decrypted');
  assert.equal(await gen.page.locator('#appId').inputValue(), values.appId);
  assert.equal(await gen.page.locator('#secretCode').getAttribute('type'), 'password');
  await gen.page.locator('#expires').fill(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
  await gen.page.locator('#generate').click(); await msg(gen.page, 'License signed');
  await screenshot(gen.page, '03-issued');
  await choose(gen.app, licenseFile, true); await gen.page.locator('#download-license').click(); await msg(gen.page, 'downloaded');
  const text = fs.readFileSync(licenseFile, 'utf8'); assert.ok(!/\s/.test(text)); assert.ok(!Buffer.from(text.split('.')[1], 'base64url').toString().includes(values.secretCode));
  await choose(manager.app, licenseFile); await manager.page.locator('#upload').click(); await msg(manager.page, 'Activation successful');
  assert.equal(await manager.page.locator('#license-badge').innerText(), 'Licensed');
  assert.equal(await manager.page.locator('#integration-title').innerText(), 'SDK startup observed');
  assert.equal(await fixture.evaluate(() => global.fixtureGuard.protect(() => 'PROTECTED_OPERATION_OK')()), 'PROTECTED_OPERATION_OK');
  const protectedResponse = await fixture.evaluate(() => { const res = {statusCode:200, status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}}; let next=false; global.fixtureGuard.middleware()({},res,()=>next=true); return {next,statusCode:res.statusCode}; });
  assert.deepEqual(protectedResponse, {next:true,statusCode:200});
  await screenshot(manager.page, '04-activated');
  // Native dialogs are stubbed only for deterministic file paths; crypto, DPAPI, IPC,
  // hardware, filesystem, UI, signatures and SDK gates above are real.
  const invalid = path.join(out, 'tampered.txt'); fs.writeFileSync(invalid, text.slice(0, -5) + 'xxxxx');
  await choose(manager.app, invalid); await manager.page.locator('#upload').click(); await msg(manager.page, 'invalid|corrupt');
  assert.equal(fs.readFileSync(path.join(storage, 'license.txt'), 'utf8'), text);
  await manager.app.close();
  manager = await launch('manager', path.join(out, 'manager-profile'), process.env.LICENSE_UI_MANAGER_EXE); await login(manager.page);
  assert.equal(await manager.page.locator('#applicationPath').inputValue(), target);
  assert.equal(await manager.page.locator('#license-badge').innerText(), 'Licensed');
  await fixture.close(); fixture = await fixtureApp(configPath);
  assert.equal((await fixture.evaluate(() => global.fixtureGuard.status())).valid, true);
  // A renewal with Never Expires remains bound to the original unchanged request.
  await gen.page.locator('#never').check(); await gen.page.locator('#generate').click(); await msg(gen.page, 'License signed');
  const renewal = path.join(out, 'renewal.txt'); await choose(gen.app, renewal, true); await gen.page.locator('#download-license').click(); await msg(gen.page, 'downloaded');
  await choose(manager.app, renewal); await manager.page.locator('#upload').click(); await msg(manager.page, 'Activation successful');
  assert.equal((await fixture.evaluate(() => global.fixtureGuard.status())).expiresOn, null);
  await manager.page.locator('#ownerName').fill('Changed owner'); await manager.page.locator('#application-form button[type=submit]').click(); await msg(manager.page, 'Configuration saved');
  assert.equal(await fixture.evaluate(() => { try { global.fixtureGuard.assertLicensed(); return 'BYPASSED'; } catch(e) { return e.code; } }), 'REQUEST_MISMATCH');
  const denied = await fixture.evaluate(() => { const res={statusCode:200,status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}};let next=false;global.fixtureGuard.middleware()({},res,()=>next=true);return {next,statusCode:res.statusCode}; });
  assert.deepEqual(denied, {next:false,statusCode:423});
  // A second App ID with a manually browsed EXE is independent from the first.
  await manager.page.locator('#new-app').click();
  for (const [key, value] of Object.entries({ ...values, appId: 'test.ui.restaurant', displayName: 'Restaurant Suite' })) await manager.page.locator('#' + key).fill(value);
  const dummyExe = path.join(target, 'selected-application.exe'); fs.writeFileSync(dummyExe, 'Selection fixture only; never executed or modified by manager.');
  await manager.page.locator('#path-kind').selectOption('exe'); await choose(manager.app, dummyExe); await manager.page.locator('#browse-app').click();
  const secondStorage = path.join(out, 'restaurant-activation'); fs.mkdirSync(secondStorage); await choose(manager.app, secondStorage);
  await manager.page.locator('details.storage summary').click(); await manager.page.locator('#browse-storage').click();
  await manager.page.locator('#application-form button[type=submit]').click(); await msg(manager.page, 'Configuration saved');
  assert.equal(await manager.page.locator('#app-count').innerText(), '2');
  await screenshot(manager.page, '05-multiple-applications');
  // Exercise the administrator password button and persist the replacement verifier.
  await manager.page.locator('#password-button').click();
  await manager.page.locator('#current-password').fill(password); await manager.page.locator('#next-password').fill('Disposable changed UI password 456!'); await manager.page.locator('#confirm-password').fill('Disposable changed UI password 456!');
  await manager.page.locator('#change-password-form button[type=submit]').click(); await manager.page.locator('#login-screen').waitFor({state:'visible'});
  await manager.page.locator('#password').fill('Disposable changed UI password 456!'); await manager.page.locator('#login-form button').click(); await manager.page.locator('#workspace').waitFor({state:'visible'});
  await manager.page.locator('#guide-button').click(); await manager.page.locator('#guide-dialog').waitFor({state:'visible'}); assert.ok((await manager.page.locator('#guide-content').innerText()).includes('assertLicensed')); await manager.page.locator('#close-guide').click();
  // Backup and restore issuer keys through actual GUI/DPAPI paths in another profile.
  const backupFile = path.join(out, 'encrypted-key-backup.txt'); await choose(gen.app, backupFile, true);
  await gen.page.locator('#backup-keys').click(); await gen.page.locator('#backup-password').fill('Disposable test backup passphrase 789!'); await gen.page.locator('#backup-confirm').fill('Disposable test backup passphrase 789!'); await gen.page.locator('#backup-submit').click(); await msg(gen.page,'backup saved');
  const restored = await launch('generator', path.join(out, 'restored-generator-profile'), process.env.LICENSE_UI_GENERATOR_EXE);
  await choose(restored.app, backupFile); await restored.page.locator('#restore-keys').click(); await restored.page.locator('#backup-password').fill('Disposable test backup passphrase 789!'); await restored.page.locator('#backup-submit').click(); await msg(restored.page,'keys restored');
  assert.equal(await restored.page.locator('#key-id').innerText(), await gen.page.locator('#key-id').innerText());
  // A real renderer cannot access Node or the private issuer's signing key.
  for (const {page} of [manager, gen]) assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  const external = await manager.page.evaluate(async () => { try { await fetch('https://example.com'); return false; } catch { return true; } }); assert.equal(external,true);
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ ok: true, scenarios: ['key generation', 'public-key export/import', 'administrator login', 'unauthenticated IPC rejected', 'folder and EXE Browse', 'custom storage', 'encrypted request', 'integration kit', 'real SDK startup', 'unlicensed operation blocked', 'private decryption', 'expiry selection', 'signed license', 'activation', 'protected operation allowed', 'invalid import preserves license', 'manager and SDK restart persistence', 'never-expires renewal', 'modified configuration blocks live SDK and HTTP middleware', 'multiple apps', 'administrator password change', 'integration guide', 'key backup and restore to another profile', 'renderer isolation', 'network blocked'], packaged: !!process.env.LICENSE_UI_MANAGER_EXE }, null, 2));
  console.log('UI workflow passed. Evidence: ' + out);
})().catch(error => { console.error(error); process.exitCode = 1; fs.writeFileSync(path.join(out, 'failure.txt'), String(error.stack)); }).finally(async () => { for (const app of apps.reverse()) await app.close().catch(() => {}); });
