'use strict';
// Drives the real License Generator window (source or packaged EXE) through the .lr -> .glic workflow.
// Only native file dialogs are answered from outside (Playwright cannot click them).
const fs = require('node:fs');
const path = require('node:path');
const { _electron: electron } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
async function launchGenerator(exe, userData) {
  const env = { ...process.env, LICENSE_GENERATOR_USER_DATA: userData };
  delete env.ELECTRON_RUN_AS_NODE; delete env.LICENSE_AUTHORITY_FILE;
  const app = exe ? await electron.launch({ executablePath: exe, env }) : await electron.launch({ executablePath: require('electron'), args: [path.join(ROOT, 'apps', 'keygen')], env });
  const page = await app.firstWindow();
  await page.waitForSelector('#upload-lr');
  return { app, page };
}
const answerOpen = (app, file) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
const answerSave = (app, file) => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, file);

/** Uploads a .lr file. Returns { fields } shown in the UI, or { error } when it was rejected. */
async function uploadRequest({ app, page }, lrFile) {
  await page.evaluate(() => { document.getElementById('message').hidden = true; });
  await answerOpen(app, lrFile);
  await page.click('#upload-lr');
  await page.waitForFunction(() => !document.getElementById('message').hidden, null, { timeout: 30000 });
  const notice = await page.evaluate(() => ({ text: document.getElementById('message').textContent, error: document.getElementById('message').classList.contains('error') }));
  if (notice.error) return { error: notice.text, detailsVisible: await page.isVisible('#lr-details') };
  const fields = {};
  for (const k of ['clinicName', 'clientName', 'phone', 'appId', 'motherboardSerial', 'appType', 'dateCreated']) {
    fields[k] = (await page.isVisible(`#lr-${k}`)) ? (await page.textContent(`#lr-${k}`)).trim() : null;
  }
  return { fields };
}
/** Clicks Generate License and saves the .glic through the Save button. Returns the file content. */
async function generateAndSave({ app, page }, outFile) {
  await page.click('#issue-glic');
  await page.waitForSelector('#glic-result:not([hidden])', { timeout: 30000 });
  await answerSave(app, outFile);
  await page.evaluate(() => { document.getElementById('message').hidden = true; });
  await page.click('#save-glic');
  await page.waitForFunction(() => /Saved to/.test(document.getElementById('message').textContent) && !document.getElementById('message').hidden, null, { timeout: 15000 });
  return { text: fs.readFileSync(outFile, 'utf8'), shown: (await page.inputValue('#glic-text')).trim() };
}
module.exports = { launchGenerator, uploadRequest, generateAndSave, answerOpen, answerSave };
