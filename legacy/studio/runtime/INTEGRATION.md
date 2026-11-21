# Integrate the reusable Electron licensing SDK

Selecting a folder or EXE registers it. It cannot add enforcement to an arbitrary
binary. Integrate the SDK into the application's source, rebuild it, and test every
protected operation. The manager never patches EXEs or rewrites application code.

## Generated integration kit

The manager exports `licensing.config.json`, this guide, and `sdk/`. The configuration
contains your App ID, public encryption/verification keys, and license storage choice.
It contains no Secret Code, owner details, private keys or customer request.

Copy `licensing.config.json` into your application's source and install the SDK:

```powershell
npm install "C:\path\to\exported-kit\sdk"
```

Alternatively run `npm run sdk:pack` in the licensing system project and install the
resulting `.tgz`. Include the SDK dependency and `licensing.config.json` in your app's
packaging allowlist. Bundle this configuration inside app.asar; do not load it from an
untrusted renderer, command line, downloaded file or user-editable activation folder.
App IDs are supplied by you, never inferred from the selected path.

## Main-process integration

```javascript
const { app, ipcMain, safeStorage } = require('electron');
const { createLicenseGuard } = require('@offline-licensing/electron-sdk');
const config = require('./licensing.config.json');

app.whenReady().then(async () => {
  // Show your existing loading/activation window before expensive initialization.
  const license = await createLicenseGuard({ app, safeStorage, config });
  const status = license.status();
  // Pass status to the loading window. Show normal login only if status.valid.
  // Keep your activation/help screen available when invalid or expired.

  // Keep your existing employee authentication and permissions as well.
  ipcMain.handle('sale:create', license.protect(async (event, sale) => {
    validateTrustedMainFrame(event); // your app's sender/frame/origin validation
    await requireAuthenticatedEmployee(event); // your existing authorization
    return createSale(sale);
  }));

  // For an Express API hosted in the main process:
  // api.use('/api', license.middleware());
  // Mount this BEFORE login, reads, writes and other protected routes.
  // Place only activation/status endpoints before the guard.

  // For non-IPC operations call license.assertLicensed() immediately before work.
  // For a long-running operation, recheck before committing its effects.
});
```

`protect(handler)` verifies on every call. `middleware()` responds with HTTP 423
when locked. `assertLicensed()` throws an error with `.code` and `.message`.
`status()` returns `{valid, code, message, expiresOn?, licenseId?}`. Failures must
deny access; never catch a verification failure and continue normal operations.
The SDK exposes no verification bypass, testing environment switch, private-key API,
or generic renderer IPC. Keep context isolation on, Node integration off, sandbox on,
and expose only your application's narrow IPC methods from its preload.

Do not guard only the UI. Protect all business operations in the main process and
all local server routes. Existing logged-in sessions must also be checked. Poll the
status in your UI periodically and return to the activation screen when expired.
The SDK checks hardware once per process and checks the signature, local protected
configuration, expiration and clock on each protected operation. Restart after
hardware replacement. An ongoing process does not poll motherboard hardware.

## Storage and customer deployment

Default storage is computed on each computer:
`app.getPath('appData')/OfflineLicensing/licenses/SHA256(App ID)/`.
This is outside installed EXEs and app.asar. Manager and target app must run under
the SAME Windows account. Manager's encrypted catalogue is in its `userData` folder.
The target SDK does not require the manager to be running after activation.

Files in each activation folder:

- `activation.bin`: AES-GCM-protected configuration and installation identity.
- `protection-key.bin`: per-activation AES key wrapped directly with Windows CurrentUser DPAPI,
  so different Electron profiles on the same Windows account can share activation safely.
- `clock.bin`: protected clock high-water mark.
- `license.txt`: Ed25519-signed, one-line public license.
- `request.txt`: RSA-OAEP/AES-GCM encrypted request export cache.
- `sdk-receipt.json`: non-secret startup observation used by the manager.

An absolute storage folder can be selected before first Save. Its exact path is
exported in the integration configuration and must exist/be writable on the target
computer. Prefer default storage for deployments to different computers. Do not
place license storage inside the selected application's source or install folder.
Each App ID needs its own storage directory. An App ID is immutable after registration;
register a new ID and rebuild its integration to change it.

On the shop computer install License Manager, import the SAME issuer public-key
bundle, select the installed application, and enter its exact compiled App ID. Save
the six fields, Download its request, issue privately, then Upload License. Requests
must be created on the computer being activated. A developer-computer request will
not activate a shop computer.

Exporting a kit leaves status as “Integration required.” The SDK writes a runtime
receipt after startup with matching App ID and configuration. The manager may then
show “SDK startup observed.” This receipt is diagnostic evidence, not a cryptographic
attestation or proof that all routes have been guarded. Review and test your integration.

## Expiry, hardware changes and recovery

Expiration is inclusive through the selected calendar date in UTC. At 00:00 UTC on
the following day the license is expired. “Never Expires” encodes a signed null expiry.
Renewals can use the same unchanged request; importing a matching new license replaces
the old one atomically. Saving identical fields preserves the request identity.
Changing a saved field or the motherboard hardware creates a new request ID and
immediately makes the old license invalid.

Hardware identity uses normalized SMBIOS motherboard/system UUID, falling back to
the baseboard serial when UUID is missing or a placeholder. Raw identifiers are never
persisted or exported. RAM, adapters and disks are not used. Motherboard replacement,
VM identity changes, or a change in available WMI identifiers requires reactivation.
If no usable identifier exists, activation fails closed with a diagnostic message.
Reinstalling the target application preserves activation while this Windows account's
activation folder remains. Removing activation data creates a new installation/request
and requires a new license, even though the hardware fingerprint stays the same.

The protected clock high-water mark permits five minutes of clock correction, checks
signed issuance time, checkpoints each minute and on shutdown, and checks before every
protected operation. Correct the Windows clock to recover from rollback detection.
Offline software cannot reliably distinguish a restored full disk/VM snapshot from
earlier genuine time; a local administrator can patch executable code. This is practical
offline enforcement, not an uncrackable DRM or hardware-attestation system.

Back up each complete activation directory and the manager catalogue. DPAPI backups
are tied to the same Windows account/machine; use new requests on a different account
or computer. Do not silently delete corrupted activation state. Restore a valid backup
or archive the entire activation folder and request reactivation.

## Security references

- Electron security: https://www.electronjs.org/docs/latest/tutorial/security
- Windows safeStorage/DPAPI: https://www.electronjs.org/docs/latest/api/safe-storage
- Node crypto: https://nodejs.org/api/crypto.html

This release uses Electron 42's synchronous safeStorage API. Upgrade the protector
adapter for the manager catalogue and issuer vault to the asynchronous API before moving
those applications to Electron 46 or later. Shared SDK activation uses direct Windows
DPAPI through a fixed PowerShell/.NET helper only when opening the per-activation key;
ordinary validation uses cached-key authenticated decryption and never launches a shell.
No secret is placed on the command line or in temporary plaintext files. If initialization
is interrupted before the key is created, remove the empty `.key-initialization` directory
only after closing both applications, then retry. Never delete an existing protection key.
