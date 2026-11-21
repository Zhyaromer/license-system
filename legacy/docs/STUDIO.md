# One EXE: Offline License Studio 1.1

Open `release/studio/Offline-License-Studio-1.1.0.exe`. It is a portable Windows x64
application: both the Manager and private License Generator run in one window. Its
temporary runtime is extracted automatically; your registrations, keys and licenses
remain in persistent Windows application-data storage.

## Use it

1. Sign in as `admin` with your configured administrator password. New profiles use
   the original password from your project request; it is stored only as a salted verifier.
2. Open **Generate licenses**, then **Create private keys**. Their public keys are
   connected to Applications automatically. Back up the private keys with a passphrase.
3. Open **Applications**, register an App ID, enter the six fields, browse to its folder
   or EXE, and Save. Export its integration kit and integrate the SDK into the target.
4. For this computer, open **Generate licenses → Use selected application**. Choose an
   expiration or Never Expires, click **Generate License**, then **Activate on this computer**.
5. For another computer, use **Upload Request**, **Generate License**, and **Download License**.
   Import the signed TXT on that computer. A request generated here cannot activate different
   hardware. The original public-only manager remains available for customer computers.

Both sections share one administrator session. Signing, private-key operations and direct
activation are enforced in the main process. Signing out or changing the password clears
the loaded request and generated license. Reloading requires signing in again. The exported
SDK and application configuration remain public-only; no private issuer code or keys enter
the target application.

## Existing data

Studio reuses the existing `%APPDATA%/Offline License Manager/` profile, including its
administrator password, application registrations and Windows-protected catalogue.
Close the old manager before running Studio. Existing activation directories remain intact.

The old generator's private vault stays in its own original profile. To move existing issuing
keys, use **Back up keys** in the old generator, then **Restore keys** in Studio with that
backup passphrase. Do this before creating new keys. Studio refuses an issuer that conflicts
with keys already pinned to registered applications; it does not overwrite an existing vault.
No user profile, previous installer, target application or original POS project is deleted.

The new vault is stored in the shared manager profile as `issuer-keys.vault`, protected
with Windows safeStorage. Back up the entire profile for same-account recovery and use
the encrypted key backup for portable key recovery. Never distribute your private vault
or this administration tool with customer applications.

## Development and build

```powershell
npm.cmd ci
npm.cmd start
npm.cmd test
npm.cmd run test:studio
npm.cmd run build
npm.cmd run verify:packages
```

`START_LICENSE_STUDIO.bat` also launches the combined app from source. Automated UI tests
read `LICENSE_TEST_INITIAL_PASSWORD` from the environment and use disposable profiles.
Set `LICENSE_STUDIO_EXE` to the unpacked Studio EXE to run the same tests against the package.
`node scripts/portable-smoke.cjs` tests the actual single portable distribution file.

The combined build intentionally contains the issuer implementation, but no embedded
private-key material. The SDK still contains verification/public protocol only. Builds
are unsigned; no signing certificate has been configured. SDK integration, hardware
reactivation, expiry semantics and offline limitations remain documented in `INTEGRATION.md`.
