# Offline License Studio — combined Manager + Generator

**Open `release/studio/Offline-License-Studio-1.1.0.exe`.** This single portable Windows
EXE provides Applications and Generate licenses in one window, behind one administrator
login. No installation is required. [Combined-app guide](docs/STUDIO.md).

Create or restore keys in Generate licenses; Applications connects to their public keys
automatically. For a registration on this computer, use **Use selected application →
Generate License → Activate on this computer**. TXT requests/licenses remain supported
for other computers. This combined EXE is your private administration tool.

`npm.cmd start` now runs Studio; `npm.cmd run build` now builds its single portable EXE.
The original manager-only and generator-only variants remain optional for customer
distribution or existing deployments. Their workflow is documented below.

Three independent deliverables: **Offline License Manager**, **Private License Generator**,
and **@offline-licensing/electron-sdk**. Register any number of Electron applications by
manually selecting their folder or EXE. No target app path, name or App ID is hardcoded.
Selecting an EXE does not add licensing to it: integrate the SDK into its source first.
No existing application is modified by this project.

## Run

Windows 10/11 x64, Node.js 22.13+ and npm are required to develop/build. End-user EXEs
include Electron and require no separate Node installation. Runtime operations are offline.
The first dependency install/build may download tooling.

```powershell
cd C:\Users\PC\Documents\offline-license-system
npm.cmd ci
npm.cmd start                 # combined License Studio
npm.cmd run start:manager     # optional manager-only variant
npm.cmd run start:generator   # separate private generator
```

The manager's initial username is `admin`. Use the initial administrator password you
specified in the project request; it is not reproduced in source or documentation.
Only its salted scrypt verifier ships. Change it using the sidebar after first sign-in.
This account is unrelated to any target application's login or owner Secret Code.
Five failed attempts trigger persistent escalating delays (30 seconds up to one hour).
Administrator sessions expire after 15 minutes without privileged activity and on reload.

## First issuer setup

1. Open **Private License Generator** on your own private Windows account.
2. Click **Create private keys**. A 3072-bit RSA encryption keypair and an Ed25519
   signing keypair are generated using Node's OS-backed cryptographic RNG.
3. Click **Export public keys**. Import that JSON bundle into License Manager.
4. Click **Back up keys**. Choose a strong passphrase of at least 16 characters and
   keep the encrypted backup and passphrase separately. Test restoring into an empty
   issuer profile before relying on a backup. The existing key vault is never overwritten.

Private keys are held only in `%APPDATA%/Private License Generator/issuer-keys.vault`,
protected with Windows DPAPI. They are never embedded in either EXE, the SDK or license.
The portable backup uses scrypt and AES-256-GCM. A single issuer supports many App IDs.
The manager pins one issuer keypair per catalogue to avoid breaking existing renewals.
Keep the original keys; losing them prevents signing compatible renewals. Do not share
the generator EXE or its private vault with customers.

For manager recovery, back up its complete `%APPDATA%/Offline License Manager/` profile,
including `Local State`, as well as each complete activation directory. Electron's
profile key is needed to open `catalogue.bin`; that file alone is not a portable backup.
Use the generator's passphrase-encrypted backup for portable issuer-key recovery.

## Register, integrate and activate

1. In the manager, sign in and import the issuer's public JSON bundle.
2. Click **Register application**, enter the six fields in order: App ID, Display
   Name, Owner Name, Owner Phone, Date, Secret Code.
3. Select Folder or EXE and click **Browse**. The chosen path is saved. Optionally
   choose a dedicated persistent license storage folder before first Save.
4. **Save** protects the configuration locally and generates an encrypted request.
5. **Export integration kit** creates the application-specific public config, SDK,
   and integration guide. Integrate and rebuild the application. Merely exporting
   the kit does not enforce licensing. [Full guide](docs/INTEGRATION.md).
6. On the actual customer computer, register the same App ID with the same public
   keys and storage setting. **Download** its one-line `license-request.txt`.
7. Transfer the request to your private generator. **Upload Request**, review the
   fields/hardware, select an expiration date (inclusive UTC) or **Never Expires**,
   then **Generate License** and **Download License**.
8. On the customer computer select the registration and **Upload License**. The
   manager validates it before atomically installing `license.txt` in that app's storage.
9. Launch the SDK-integrated target. Its main-process guards allow protected operations
   only when the license is valid. The manager does not need to stay open.

The Secret Code is never present in the signed license. Requests use RSA-OAEP-SHA256
to wrap a random AES-256-GCM key, with a fresh nonce and authenticated version/key ID.
License text is `GANJINA-LIC-V1.<canonical-payload>.<Ed25519-signature>`. The signature
covers the prefix and payload. Request fingerprints include the six fields, installation
ID, hardware hash and request ID using deterministic, sorted-key JSON serialization.
Saving changed fields invalidates activation; saving identical values preserves renewal
compatibility. Copying a license to a different computer fails hardware validation.

Application paths may be updated without changing the license binding. Moving a license
storage directory requires updating the app's compiled configuration and manager setup;
it is intentionally not an incidental path edit. Unrelated application data is never touched.

## Build and test

```powershell
npm.cmd test
npm.cmd run test:ui
npm.cmd run build             # single combined portable EXE
npm.cmd run test:studio       # combined application end-to-end tests
npm.cmd run build:manager     # optional separate variants
npm.cmd run build:generator
npm.cmd run sdk:pack
npm.cmd run verify:packages
```

UI tests require `LICENSE_TEST_INITIAL_PASSWORD` to be set for the first manager login;
they refuse to run without it. Set it interactively rather than storing it in a script.
Tests use isolated temporary profiles, disposable keys and fixture apps, not customer data.

Outputs:

- `release/manager/Offline-License-Manager-1.0.0.exe`
- `release/generator/Private-License-Generator-1.0.0.exe`
- `release/offline-licensing-electron-sdk-1.0.0.tgz`

Use your own Windows code-signing certificate for commercial distribution. These local
builds are unsigned. Build allowlists are separate for manager/generator; the SDK npm
allowlist contains no admin authentication or issuer code. Package verification inspects
actual ASAR contents for forbidden issuer files and private-key material.

See [verification results](docs/VERIFICATION.md), [storage/integration guide](docs/INTEGRATION.md),
and [FreshMart revert audit](audit/REVERT.md).
