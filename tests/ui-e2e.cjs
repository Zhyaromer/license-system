'use strict';
// Real-window test of the License Generator: Upload License Request (.lr) for Doctor and Market,
// all fields displayed, Generate License (.glic), save, history; corrupted/modified requests rejected;
// the previous key-pair generator still works.
//   node tests/ui-e2e.cjs                                       (source)
//   node tests/ui-e2e.cjs "<path to License Key Generator.exe>" (packaged)
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const fmt = require('../apps/keygen/license-format.cjs');
const { findAuthority } = require('../apps/keygen/authority.cjs');
const { launchGenerator, uploadRequest, generateAndSave } = require('./ui-driver.cjs');

const exe = process.argv[2] ? path.resolve(process.argv[2]) : null;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'keygen-ui-'));
const pub = findAuthority(); // public halves only are used below to build requests like the apps do
const results = [];
const record = (n, ok, d = '') => { results.push({ n, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? `  (${d})` : ''}`); };
async function check(n, fn) { try { record(n, true, (await fn()) || ''); } catch (e) { record(n, false, e.message.split('\n').filter(Boolean).slice(0, 4).join(' | ')); } }
const SERIAL = 'MB-UI-TEST-55120';

(async () => {
  const g = await launchGenerator(exe, path.join(work, 'profile'));
  const requests = {
    doctor: { clinicName: 'کلینیکی شیفا — Shifa', clientName: 'ئاراس محەمەد', phone: '0750 111 2233', appId: 'Shifa Clinic App', motherboardSerial: SERIAL, appType: 'doctor', dateCreated: '2026-11-04T10:20:30.000Z' },
    market: { clientName: 'هێمن', phone: '+964 750 444 5566', appId: 'سوپەرمارکێتی نوور', motherboardSerial: SERIAL, appType: 'market', dateCreated: '2026-11-04T11:00:00.000Z' }
  };
  for (const [type, req] of Object.entries(requests)) {
    const lr = path.join(work, `${type}.lr`);
    fs.writeFileSync(lr, fmt.encryptRequest(req, pub.encryptionPublicKey) + '\n');
    await check(`${type}: .lr decrypted and every field displayed`, async () => {
      const r = await uploadRequest(g, lr);
      assert.ok(!r.error, r.error);
      assert.equal(r.fields.clientName, req.clientName); assert.equal(r.fields.phone, req.phone); assert.equal(r.fields.appId, req.appId);
      assert.equal(r.fields.motherboardSerial, SERIAL); assert.match(r.fields.appType, new RegExp('^' + type));
      assert.ok(r.fields.dateCreated.includes(req.dateCreated));
      assert.equal(r.fields.clinicName, type === 'doctor' ? req.clinicName : null);
    });
    await check(`${type}: Generate License -> signed single-line .glic saved; verifies for that computer and APP ID`, async () => {
      const out = path.join(work, `license-${type}.glic`);
      const { text, shown } = await generateAndSave(g, out);
      assert.equal(text.trim(), shown); assert.match(text, /^GL1\.[A-Za-z0-9_-]+\n$/);
      const lic = fmt.openLicense(text, { verificationKey: pub.signingPublicKey, appType: type, appId: req.appId, serials: [SERIAL] });
      assert.equal(lic.clientName, req.clientName); assert.equal(lic.dateCreated, req.dateCreated);
      assert.equal(await g.page.textContent('#glic-file-label'), `license-${type}.glic`);
    });
  }
  await check('history lists both issued licenses (searchable by APP ID)', async () => {
    await g.page.fill('#search', 'نوور');
    assert.equal(await g.page.locator('#history-list li').count(), 1);
    await g.page.fill('#search', '');
    assert.equal(await g.page.locator('#history-list li').count(), 2);
  });
  const good = fs.readFileSync(path.join(work, 'doctor.lr'), 'utf8').trim();
  const b = Buffer.from(good.slice(4), 'base64url'); b[40] ^= 1;
  const bad = { 'modified .lr': 'LR1.' + b.toString('base64url'), 'truncated .lr': good.slice(0, 90), 'a .glic uploaded as request': fs.readFileSync(path.join(work, 'license-doctor.glic'), 'utf8'), 'empty file': ' ' };
  for (const [name, content] of Object.entries(bad)) {
    await check(`${name} rejected; nothing displayed`, async () => {
      const f = path.join(work, name.replace(/\W+/g, '-') + '.lr'); fs.writeFileSync(f, content);
      const r = await uploadRequest(g, f);
      assert.ok(r.error && /Rejected|not a license request/.test(r.error), r.error);
      assert.equal(r.detailsVisible, false);
      assert.equal(await g.page.isDisabled('#issue-glic').catch(() => true) || !(await g.page.isVisible('#issue-glic')), true);
    });
  }
  await check('previous key-pair generator still works', async () => {
    await g.page.fill('#name', 'Legacy Market'); await g.page.selectOption('#appType', 'market'); await g.page.fill('#phone', '07501234567');
    await g.page.fill('#secretCode', 'secret-code-1'); await g.page.fill('#motherboardSerial', SERIAL);
    await g.page.click('#generate');
    await g.page.waitForSelector('#result:not([hidden])', { timeout: 30000 });
    assert.match(await g.page.inputValue('#r-public'), /offline-license-v2/);
  });
  const info = await g.app.evaluate(({ app }) => ({ packaged: app.isPackaged, version: app.getVersion() }));
  await g.app.close();
  await check('history is encrypted at rest (no plaintext names)', async () => {
    const h = fs.readFileSync(path.join(work, 'profile', 'history.bin'));
    for (const v of ['Shifa', 'Legacy Market', SERIAL]) assert.ok(!h.includes(Buffer.from(v)), v);
  });
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${exe ? 'PACKAGED' : 'SOURCE'} License Generator (packaged=${info.packaged}, v${info.version}): ${results.length - failed.length}/${results.length} checks passed`);
  if (!failed.length) fs.rmSync(work, { recursive: true, force: true }); else console.log('evidence: ' + work);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('UI E2E FAILED', e); process.exit(1); });
