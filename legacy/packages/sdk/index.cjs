'use strict';
const { Activation, resolveStorage } = require('./lib/activation.cjs');
const { currentFingerprint } = require('./lib/hardware.cjs');
const { sharedWindowsProtector, atomicWrite } = require('./lib/storage.cjs');
const { canonical, sha256 } = require('./lib/protocol.cjs');
const path = require('node:path');
/** Call after app.whenReady(). Pin config in your app package; never accept it from a renderer. */
async function createLicenseGuard({ app, safeStorage, config }) {
  const root = resolveStorage(config, app.getPath('appData'));
  const activation = new Activation({ root, appId: config.appId, keys: config.publicKeys, protector: sharedWindowsProtector(root), hardware: await currentFingerprint().catch(e => e) });
  // A runtime receipt is evidence the SDK ran, not proof every application action is protected.
  atomicWrite(path.join(root, 'sdk-receipt.json'), JSON.stringify({ version: 1, appId: config.appId, configFingerprint: sha256(canonical(config)), executable: process.execPath, applicationRoot: app.getAppPath(), lastStartedAt: new Date().toISOString(), sdkVersion: '1.0.0' }));
  const timer = setInterval(() => { try { activation.checkpoint(); } catch { /* status/guards remain fail closed */ } }, 60_000);
  timer.unref();
  const dispose = () => { clearInterval(timer); try { activation.checkpoint(); } catch {} };
  app.once('before-quit', dispose);
  return Object.freeze({
    status: () => activation.status(),
    assertLicensed: () => activation.assertLicensed(),
    protect: handler => function (...args) { activation.assertLicensed(); return handler.apply(this, args); },
    middleware: () => (_req, res, next) => { const status = activation.status(); if (!status.valid) return res.status(423).json({ error: { code: status.code, message: status.message } }); next(); },
    dispose
  });
}
module.exports = { createLicenseGuard };
