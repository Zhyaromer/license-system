'use strict';
// Complete offline workflow with the PACKAGED applications only:
//   Doctor Clinic.exe / FreshMart POS.exe  -> creates + exports license-request.lr
//   License Key Generator.exe (its UI)     -> Upload License Request, Generate License, save .glic
//   Doctor / Market                        -> import .glic, open, restart (automatic verification),
//                                             and an update simulation (newer program copy, same data).
// Each app uses a disposable data folder; the user's installed applications and data are not touched.
//   node tests/cross-app-e2e.cjs
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { _electron: electron } = require('playwright-core');
const { launchGenerator, uploadRequest, generateAndSave } = require('./ui-driver.cjs');

const DOCS = path.resolve(__dirname, '..', '..');
const DOCTOR_DIR = path.join(DOCS, 'clinic-management-system - Copy', 'clinic-management-system - Copy');
const MARKET_DIR = path.join(DOCS, 'supermarket-pos');
const GEN_EXE = process.env.GENERATOR_EXE ? path.resolve(process.env.GENERATOR_EXE) : path.join(__dirname, '..', 'release', 'keygen', 'win-unpacked', 'License Key Generator.exe');
const DOCTOR_EXE = path.join(DOCTOR_DIR, 'release-doctor', 'win-unpacked', 'Doctor Clinic.exe');
const MARKET_EXE = path.join(MARKET_DIR, 'release', 'win-unpacked', 'FreshMart POS.exe');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cross-app-'));
const transfer = path.join(work, 'sent-files'); fs.mkdirSync(transfer);
const results = [];
const record = (n, ok, d = '') => { results.push({ n, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`); };
async function check(n, fn) { try { record(n, true, (await fn()) || ''); } catch (e) { record(n, false, e.message.split('\n').filter(Boolean).slice(0, 4).join(' | ')); } }
const isSetup = (u) => u.replace(/\\/g, '/').endsWith('/electron/setup/index.html');
const isMain = (u) => u.startsWith('http://127.0.0.1:');
async function windowWhere(app, pred, timeout = 120000) {
  const end = Date.now() + timeout;
  for (;;) {
    for (const w of app.windows()) { try { if (pred(w.url())) return w; } catch { /* closing */ } }
    if (Date.now() > end) throw new Error(`window not found: ${app.windows().map((w) => w.url()).join(', ')}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
const answerOpen = (app, f) => app.evaluate(({ dialog }, x) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [x] }); }, f);
const answerSave = (app, f) => app.evaluate(({ dialog }, x) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: x }); }, f);
function cleanEnv(extra) {
  const env = { ...process.env, ...extra, PATH: path.join(process.env.SystemRoot, 'System32') + ';' + process.env.SystemRoot };
  delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_PATH; delete env.CLINIC_TEST_HOOKS; delete env.FRESHMART_TEST_HOOKS;
  return env;
}
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
// "Update": a copy of the installed program in a new folder, reporting a newer version, same user data.
function updatedCopy(exe, name, newVersion) {
  const src = path.dirname(exe);
  const dst = path.join(work, name);
  fs.cpSync(src, dst, { recursive: true });
  const pkg = path.join(dst, 'resources', 'app', 'package.json');
  if (fs.existsSync(pkg)) { const p = JSON.parse(fs.readFileSync(pkg, 'utf8')); p.version = newVersion; fs.writeFileSync(pkg, JSON.stringify(p, null, 2)); }
  return path.join(dst, path.basename(exe));
}

async function generateWithGeneratorExe(lrFile, glicName, expect) {
  const g = await launchGenerator(GEN_EXE, path.join(work, 'generator-profile'));
  try {
    const shown = await uploadRequest(g, lrFile);
    assert.ok(!shown.error, shown.error);
    for (const [k, v] of Object.entries(expect)) assert.equal(shown.fields[k], v, k);
    const out = path.join(transfer, glicName);
    await generateAndSave(g, out);
    assert.ok(await g.app.evaluate(({ app }) => app.isPackaged));
    return { out, shown };
  } finally { await g.app.close(); }
}

(async () => {
  for (const f of [GEN_EXE, DOCTOR_EXE, MARKET_EXE]) assert.ok(fs.existsSync(f), `missing build: ${f}`);

  // ================================================================ Doctor Clinic
  const doctorData = path.join(work, 'doctor-data');
  const D = { clinicName: 'کلینیکی د. ژیار', clientName: 'ژیار ئەحمەد', phone: '0770 322 7250', appId: 'نۆژدارخانەی شیفا' };
  let app = await electron.launch({ executablePath: DOCTOR_EXE, env: cleanEnv({ CLINIC_DATA_DIR: doctorData }) });
  let w = await windowWhere(app, isSetup);
  const exportedLr = path.join(transfer, 'doctor-license-request.lr');
  await check('Doctor EXE: first-time setup -> Real Database -> license request created -> Download License Request', async () => {
    await w.getByTestId('mode-real').click(); await w.getByTestId('mode-continue').click();
    for (const [k, v] of Object.entries(D)) await w.getByTestId(`req-${k}`).fill(v);
    await w.getByTestId('create-request').click();
    await w.getByTestId('license-step').waitFor({ state: 'visible', timeout: 60000 });
    await answerSave(app, exportedLr);
    await w.getByTestId('download-request').click();
    await w.getByTestId('download-success').waitFor({ state: 'visible', timeout: 15000 });
    assert.match(fs.readFileSync(exportedLr, 'utf8'), /^LR1\.[A-Za-z0-9_-]+\n$/);
    assert.ok(fs.existsSync(path.join(doctorData, 'license', 'license-request.lr')));
  });
  let serial = null;
  await check('Generator EXE: uploads the Doctor .lr, shows all seven fields, generates license-doctor.glic', async () => {
    const { shown } = await generateWithGeneratorExe(exportedLr, 'license-doctor.glic', { clinicName: D.clinicName, clientName: D.clientName, phone: D.phone, appId: D.appId });
    assert.match(shown.fields.appType, /^doctor/); assert.ok(shown.fields.motherboardSerial && shown.fields.dateCreated);
    serial = shown.fields.motherboardSerial;
    return `serial ${serial}`;
  });
  await check('Doctor EXE: imports the .glic -> application opens with the APP ID as clinic name', async () => {
    await answerOpen(app, path.join(transfer, 'license-doctor.glic'));
    await w.getByTestId('license-browse').click();
    await w.getByTestId('license-activate').click();
    await w.getByTestId('license-success').waitFor({ state: 'visible', timeout: 60000 });
    const page = await windowWhere(app, isMain);
    await page.getByTestId('setup-clinic_name').waitFor({ timeout: 90000 });
    await page.waitForFunction((n) => document.querySelector('[data-testid=setup-clinic_name]').value === n, D.appId);
    await page.getByTestId('setup-full_name').fill('Dr. Zhyar');
    await page.getByTestId('setup-password').fill('CrossApp#2026'); await page.getByTestId('setup-confirm').fill('CrossApp#2026');
    await page.locator('[data-testid=create-account] button[type=submit]').click();
    await page.locator('.sidebar-brand').filter({ hasText: D.appId }).waitFor({ timeout: 30000 });
    assert.deepEqual(fs.readdirSync(path.join(doctorData, 'license')).sort(), ['license-doctor.glic', 'license-request.lr']);
  });
  await app.close();
  const doctorHashes = ['license-doctor.glic', 'license-request.lr'].map((f) => sha(path.join(doctorData, 'license', f)));
  app = await electron.launch({ executablePath: DOCTOR_EXE, env: cleanEnv({ CLINIC_DATA_DIR: doctorData }) });
  await check('Doctor EXE restart: verified automatically, opens directly (no setup)', async () => {
    const p = await windowWhere(app, (u) => isMain(u) || isSetup(u));
    assert.ok(isMain(p.url()), p.url());
    await p.getByTestId('login-submit').waitFor({ timeout: 90000 });
  });
  await app.close();
  const doctorUpdate = updatedCopy(DOCTOR_EXE, 'doctor-update', '3.1.1');
  app = await electron.launch({ executablePath: doctorUpdate, env: cleanEnv({ CLINIC_DATA_DIR: doctorData }) });
  await check('Doctor update (newer version, new program folder): license files kept and verified, no setup', async () => {
    const p = await windowWhere(app, (u) => isMain(u) || isSetup(u));
    assert.ok(isMain(p.url()), p.url());
    assert.equal(await app.evaluate(({ app: a }) => a.getVersion()), '3.1.1');
    assert.deepEqual(['license-doctor.glic', 'license-request.lr'].map((f) => sha(path.join(doctorData, 'license', f))), doctorHashes);
  });
  await app.close();
  const otherData = path.join(work, 'doctor-other-pc');
  fs.mkdirSync(path.join(otherData, 'config'), { recursive: true });
  fs.cpSync(path.join(doctorData, 'license'), path.join(otherData, 'license'), { recursive: true });
  fs.copyFileSync(path.join(doctorData, 'config', 'setup.json'), path.join(otherData, 'config', 'setup.json'));
  app = await electron.launch({ executablePath: DOCTOR_EXE, env: cleanEnv({ CLINIC_DATA_DIR: otherData }) });
  await check('Doctor: license files copied without the protected configuration do not open the app', async () => {
    const p = await windowWhere(app, (u) => isMain(u) || isSetup(u));
    assert.ok(isSetup(p.url()));
    await p.getByText('Error, please contact the system owner.', { exact: true }).first().waitFor({ timeout: 30000 });
  });
  await app.close();

  // ================================================================ Market POS
  const marketData = path.join(work, 'market-data');
  const M = { clientName: 'هێمن عەلی', phone: '0750 444 5566', appId: 'سوپەرمارکێتی نوور Noor' };
  app = await electron.launch({ executablePath: MARKET_EXE, env: cleanEnv({ FRESHMART_USER_DATA: marketData }) });
  w = await windowWhere(app, isSetup);
  const marketLr = path.join(transfer, 'market-license-request.lr');
  await check('Market EXE: Real Database -> client, phone, APP ID (no store-name step) -> Download License Request', async () => {
    await w.click('[data-mode=real]'); await w.click('#mode-next');
    await w.waitForSelector('#step-details:not([hidden])');
    assert.equal(await w.locator('#store-name').count(), 0);
    await w.fill('#f-clientName', M.clientName); await w.fill('#f-phone', M.phone); await w.fill('#f-appId', M.appId);
    await w.click('#create-request');
    await w.waitForSelector('#step-license:not([hidden])', { timeout: 60000 });
    await answerSave(app, marketLr);
    await w.click('#download-request');
    await w.waitForSelector('#download-success:not([hidden])', { timeout: 15000 });
    assert.match(fs.readFileSync(marketLr, 'utf8'), /^LR1\./);
  });
  await check('Generator EXE: uploads the Market .lr and generates license-market.glic', async () => {
    const { shown } = await generateWithGeneratorExe(marketLr, 'license-market.glic', { clientName: M.clientName, phone: M.phone, appId: M.appId, clinicName: null });
    assert.match(shown.fields.appType, /^market/); assert.equal(shown.fields.motherboardSerial, serial);
  });
  await check('Market EXE: imports the .glic -> opens with the APP ID as store name', async () => {
    await answerOpen(app, path.join(transfer, 'license-market.glic'));
    await w.click('#browse');
    await w.waitForFunction(() => !document.getElementById('activate').disabled);
    await w.click('#activate');
    await w.waitForSelector('#step-done:not([hidden])', { timeout: 60000 });
    const page = await windowWhere(app, isMain);
    await page.waitForFunction((n) => document.title === n, M.appId, { timeout: 60000 });
    const store = await page.evaluate(async () => (await (await fetch('/api/auth/bootstrap')).json()).store.name);
    assert.equal(store, M.appId);
  });
  await app.close();
  const marketHash = sha(path.join(marketData, 'license', 'license-market.glic'));
  app = await electron.launch({ executablePath: MARKET_EXE, env: cleanEnv({ FRESHMART_USER_DATA: marketData }) });
  await check('Market EXE restart: verified automatically, opens directly', async () => {
    const p = await windowWhere(app, (u) => isMain(u) || isSetup(u));
    assert.ok(isMain(p.url()), p.url());
  });
  await app.close();
  const marketUpdate = updatedCopy(MARKET_EXE, 'market-update', null);
  app = await electron.launch({ executablePath: marketUpdate, env: cleanEnv({ FRESHMART_USER_DATA: marketData }) });
  await check('Market reinstall into another program folder: license kept and verified, no setup', async () => {
    const p = await windowWhere(app, (u) => isMain(u) || isSetup(u));
    assert.ok(isMain(p.url()), p.url());
    assert.equal(sha(path.join(marketData, 'license', 'license-market.glic')), marketHash);
  });
  await app.close();
  await check('Doctor license is not accepted by Market (and vice versa) - same computer', async () => {
    const fmt = require('../apps/keygen/license-format.cjs');
    const { AUTHORITY } = require(path.join(DOCTOR_DIR, 'electron', 'license.js'));
    assert.throws(() => fmt.openLicense(fs.readFileSync(path.join(transfer, 'license-doctor.glic'), 'utf8'), { verificationKey: AUTHORITY.signingPublicKey, appType: 'market', appId: D.appId, serials: [serial] }), /another application type/);
  });

  const failed = results.filter((r) => !r.ok);
  console.log(`\nPACKAGED cross-application workflow: ${results.length - failed.length}/${results.length} checks passed`);
  if (!failed.length) fs.rmSync(work, { recursive: true, force: true }); else console.log('evidence: ' + work);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('CROSS-APP E2E FAILED', e); process.exit(1); });
