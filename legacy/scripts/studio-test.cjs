'use strict';
const { _electron: electron } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const password = process.env.LICENSE_TEST_INITIAL_PASSWORD;
if (!password) throw new Error('Set LICENSE_TEST_INITIAL_PASSWORD for the isolated test profile.');
const out = fs.mkdtempSync(path.join(root, 'test-results/studio-'));
const profile = path.join(out, 'profile'); const target = path.join(out, 'target'); const storage = path.join(out, 'activation');
fs.mkdirSync(target); fs.mkdirSync(storage);
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.LICENSE_TEST_INITIAL_PASSWORD;
const running = []; const errors = [];
async function launch(customProfile = profile, executable = process.env.LICENSE_STUDIO_EXE) {
  const app = await electron.launch({ executablePath: executable || require('electron'), args: [...(executable ? [] : [path.join(root,'apps/studio')]), '--user-data-dir=' + customProfile], env, timeout: 120000 });
  running.push(app);
  assert.equal(path.resolve(await app.evaluate(({app})=>app.getPath('userData'))).toLowerCase(), customProfile.toLowerCase());
  const page = await app.firstWindow(); page.setDefaultTimeout(25000); page.on('pageerror', e => errors.push(e.message));
  return {app,page};
}
async function choose(app, filename, save = false) {
  await app.evaluate(({dialog}, {filename,save})=>{
    if(save) dialog.showSaveDialog=async()=>({canceled:false,filePath:filename});
    else dialog.showOpenDialog=async()=>({canceled:false,filePaths:[filename]});
  },{filename,save});
}
async function message(page, pattern, issuer=false) {
  const id=issuer?'issuer-message':'message';
  try { await page.waitForFunction(({id,pattern})=>new RegExp(pattern,'i').test(document.getElementById(id).textContent),{id,pattern}); }
  catch(e) { throw new Error(e.message + '\nDisplayed: ' + await page.locator('#'+id).innerText()); }
}
async function login(page) { await page.locator('#password').fill(password); await page.locator('#login-form button').click(); await page.locator('#workspace').waitFor({state:'visible'}); }
async function snapshot(page, name) { await page.evaluate(()=>window.scrollTo(0,0)); await page.screenshot({path:path.join(out,name+'.png'),fullPage:true}); }
(async()=>{
  let {app,page}=await launch();
  console.log('Combined Studio launched.');
  for (const method of ['status','createKeys','generate','installGenerated']) {
    const result=await page.evaluate(method=>window.issuer[method](),method); assert.equal(result.error.code,'AUTH_REQUIRED');
  }
  await login(page); await page.locator('#generator-tab').click();
  await page.locator('#issuer-create-keys').click(); await message(page,'Private keys created',true);
  const keyId=await page.locator('#issuer-key-id').innerText();
  await snapshot(page,'01-generator');
  await page.locator('#manager-tab').click(); await page.locator('#key-banner').waitFor({state:'hidden'});
  const fields={appId:'test.studio.retail',displayName:'Retail Suite',ownerName:'Studio Test Owner',ownerPhone:'+964 750 123 4567',date:new Date().toISOString().slice(0,10),secretCode:'Disposable Studio test secret'};
  for (const [key,value] of Object.entries(fields)) await page.locator('#'+key).fill(value);
  await choose(app,target); await page.locator('#browse-app').click();
  await page.locator('details.storage summary').click(); await choose(app,storage); await page.locator('#browse-storage').click();
  await page.locator('#application-form button[type=submit]').click(); await message(page,'Configuration saved');
  const requestFile=path.join(out,'request.txt'); await choose(app,requestFile,true); await page.locator('#download').click(); await message(page,'downloaded');
  await page.locator('#generator-tab').click(); await page.locator('#issuer-selected-request').click(); await message(page,'request loaded',true);
  assert.equal(await page.locator('#issuer-appId').inputValue(),fields.appId);
  await page.locator('#issuer-never').check(); await page.locator('#issuer-generate').click(); await message(page,'License signed',true);
  const licenseFile=path.join(out,'license.txt'); await choose(app,licenseFile,true); await page.locator('#issuer-download-license').click(); await message(page,'downloaded',true);
  await page.locator('#issuer-install-license').click(); await message(page,'Activation successful',true);
  await snapshot(page,'02-issued-and-installed');
  await page.locator('#manager-tab').click(); assert.equal(await page.locator('#license-badge').innerText(),'Licensed');
  assert.equal(await page.locator('#expiry').innerText(),'Never expires');
  await snapshot(page,'03-manager-activated');
  // Keep TXT import/export working inside the same application, too.
  await choose(app,licenseFile); await page.locator('#upload').click(); await message(page,'Activation successful');
  await page.locator('#generator-tab').click(); await choose(app,requestFile); await page.locator('#issuer-upload-request').click(); await message(page,'decrypted',true);
  await page.locator('#issuer-never').uncheck(); await page.locator('#issuer-expires').fill(new Date(Date.now()+86400000*30).toISOString().slice(0,10));
  await page.locator('#issuer-generate').click(); await message(page,'License signed',true);
  await page.locator('#issuer-install-license').click(); await message(page,'Activation successful',true);
  // Exported kit stays public, even though the hosting EXE now has issuer code.
  await page.locator('#manager-tab').click(); await choose(app,out); await page.locator('#export-kit').click(); await message(page,'kit exported');
  const kit=path.join(out,fs.readdirSync(out).find(n=>n.startsWith('license-integration-')));
  const config=JSON.parse(fs.readFileSync(path.join(kit,'licensing.config.json')));
  assert.ok(!JSON.stringify(config).includes(fields.secretCode));
  assert.ok(!fs.existsSync(path.join(kit,'sdk','issuer.cjs')));
  // SDK is really usable by an independent application.
  fs.copyFileSync(path.join(kit,'licensing.config.json'),path.join(target,'licensing.config.json'));
  fs.writeFileSync(path.join(target,'package.json'),JSON.stringify({name:'studio-sdk-fixture',version:'1.0.0',main:'main.cjs'}));
  fs.writeFileSync(path.join(target,'main.cjs'),`const {app,BrowserWindow,safeStorage}=require('electron');const {createLicenseGuard}=require(${JSON.stringify(path.join(kit,'sdk'))});app.whenReady().then(async()=>{global.guard=await createLicenseGuard({app,safeStorage,config:require('./licensing.config.json')});const w=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});await w.loadURL('data:text/html,SDK fixture');});app.on('window-all-closed',()=>app.quit());`);
  const fixture=await electron.launch({executablePath:require('electron'),args:[target,'--user-data-dir='+path.join(out,'target-profile')],env,timeout:120000});running.push(fixture);await fixture.firstWindow();
  assert.equal(await fixture.evaluate(()=>global.guard.protect(()=>true)()),true);
  await page.locator('#ownerName').fill('Changed owner'); await page.locator('#application-form button[type=submit]').click(); await message(page,'Configuration saved');
  assert.equal(await fixture.evaluate(()=>{try{global.guard.assertLicensed();return 'BYPASS';}catch(e){return e.code;}}),'REQUEST_MISMATCH');
  await page.locator('#generator-tab').click();
  // Stale generated licenses cannot be installed after a configuration change.
  await page.locator('#issuer-install-license').click(); await message(page,'Configuration has changed',true);
  await page.locator('#issuer-selected-request').click(); await message(page,'request loaded',true); await page.locator('#issuer-generate').click(); await message(page,'License signed',true); await page.locator('#issuer-install-license').click(); await message(page,'Activation successful',true);
  const backup=path.join(out,'keys-backup.txt');await choose(app,backup,true);await page.locator('#issuer-backup-keys').click();await page.locator('#issuer-backup-password').fill('Disposable Studio key backup 123!');await page.locator('#issuer-backup-confirm').fill('Disposable Studio key backup 123!');await page.locator('#issuer-backup-submit').click();await message(page,'backup saved',true);
  await page.locator('#logout').click();await page.locator('#login-screen').waitFor({state:'visible'});
  assert.equal((await page.evaluate(()=>window.issuer.installGenerated())).error.code,'AUTH_REQUIRED');
  await login(page);await page.locator('#generator-tab').click();
  assert.equal((await page.evaluate(()=>window.issuer.installGenerated())).error.code,'LICENSE_MISSING');
  await app.close(); ({app,page}=await launch()); await login(page);assert.equal(await page.locator('#license-badge').innerText(),'Licensed');await page.locator('#generator-tab').click();await page.waitForFunction(()=>document.getElementById('issuer-key-id').textContent.includes('Key ID'));assert.equal(await page.locator('#issuer-key-id').innerText(),keyId);
  const restored=await launch(path.join(out,'restored-profile')); await login(restored.page); await restored.page.locator('#generator-tab').click();await choose(restored.app,backup);await restored.page.locator('#issuer-restore-keys').click();await restored.page.locator('#issuer-backup-password').fill('Disposable Studio key backup 123!');await restored.page.locator('#issuer-backup-submit').click();await message(restored.page,'keys restored',true);assert.equal(await restored.page.locator('#issuer-key-id').innerText(),keyId);
  assert.equal(await page.evaluate(()=>typeof window.require),'undefined'); assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({ok:true,packaged:!!process.env.LICENSE_STUDIO_EXE,checks:['authenticated issuer IPC','one-window tabs','automatic key connection','saved request to generator','TXT round trip','direct activation','expiry and never expires','public SDK export','SDK enforcement','stale license rejected','logout clears signing state','persistent manager and issuer vault','key backup and restore','renderer isolation']},null,2));
  console.log('Combined Studio workflow passed: '+out);
})().catch(e=>{console.error(e);fs.writeFileSync(path.join(out,'failure.txt'),String(e.stack));process.exitCode=1;}).finally(async()=>{for(const app of running.reverse())await app.close().catch(()=>{});});
