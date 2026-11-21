# @offline-licensing/electron-sdk

Windows-only offline license verification for Electron. No runtime npm dependencies.
Call `createLicenseGuard({app, safeStorage, config})` after Electron is ready. Pin the
manager-generated public configuration in your application package. Use `status()` at
startup and `protect(handler)`, `assertLicensed()`, or `middleware()` around every
protected operation. Verification fails closed. The SDK contains public crypto operations
only; no private issuer keys, key generation, request decryption, or license signing.

The manager's exported kit includes the full `INTEGRATION.md` with main-process/Express
examples, storage rules, UTC expiry semantics, hardware replacement, and clock limitations.
Requires Windows, Electron 35–45 (tested with 42.11.3), and Node 22.13+.
