# Verification — 30 October 2026

## Combined Studio 1.1 update

The user requested a single EXE combining both tools. Delivered:
`release/studio/Offline-License-Studio-1.1.0.exe` (portable Windows x64, 91,915,259 bytes).
One administrator session protects both Applications and Generate licenses. The two
sections share one window; keys connect automatically, saved requests can be loaded
directly, and generated licenses can be installed on this computer without intermediate
file transfers. TXT import/export is retained.

- All 26 core tests passed after the shared-controller refactor.
- Existing separate-tool GUI regression passed: `test-results/ui-q2gAjy/result.json`.
- Combined source workflow passed: `test-results/studio-uFJdVB/result.json`.
- Combined packaged workflow passed: `test-results/studio-yy0SBV/result.json`.
- Actual portable distribution file launch passed, without installation:
  `test-results/portable-1R8phX/result.json`.
- The combined ASAR contains 26 files, including both controllers and the issuer,
  with no embedded private-key material. Its exported SDK remains public-only.

Combined tests cover unauthenticated issuer rejection, tab switching, automatic public-key
connection, selecting saved requests, expiry/Never Expires, direct activation, TXT round
trips, public SDK export and enforcement, stale-license rejection after configuration
changes, logout clearing signing state, restart persistence, and encrypted key backup/restore.
The portable launch test checks login, both sections, key creation, automatic key connection,
renderer isolation and clean shutdown. The shipped portable EXE is unsigned.

The original separate-tool build results below are retained as historical verification.

## Delivered artifacts

- `release/manager/Offline-License-Manager-1.0.0.exe` — Windows x64 NSIS installer.
- `release/generator/Private-License-Generator-1.0.0.exe` — separate Windows x64 NSIS installer.
- `release/offline-licensing-electron-sdk-1.0.0.tgz` — installable seven-file SDK package.
- Unpacked executable directories are retained under each release directory for direct launch.
- `release/SHA256SUMS.txt` records the exact delivered files.

Both builds completed successfully with Electron 42.11.3 and electron-builder 26.15.3.
Authenticode status is **NotSigned**. A commercial signing certificate was not provided.
The NSIS installers were built; the test launches the packaged EXEs from their unpacked
release directories, without installing or changing this computer's application registrations.

## Automated core tests

`npm.cmd test`: **26 passed, 0 failed**. Tests use mocked motherboard identifiers,
disposable issuer keys and isolated storage. They cover:

- Valid activation and restart; missing license; signature tampering; modified payload.
- Expiry, exact UTC midnight boundary, Never Expires, future issue time and renewal.
- Wrong App ID and hardware; each editable configuration field; stable identical saves.
- Canonical field ordering; malformed/oversized/versioned data; corrupted GCM requests.
- Clock rollback across restart, permitted small correction, deleted watermark, damaged state.
- Hardware normalization, invalid OEM placeholders, fallback and replacement/reactivation.
- Password hashing/change, persistent throttling, session expiry and unauthenticated access.
- Multiple registrations, independent license storage, wrong-app imports and path persistence.
- Private-key encrypted backup/restore and wrong passphrase rejection.
- Concurrent clock updates preserving changed configuration.
- SDK receipt matching for selected application path and public configuration.
- Rejecting storage inside an application before writing any protection files.

## Real Electron UI and SDK workflow

The source applications passed the GUI workflow. The final packaged applications also
passed using the **SDK exported by the packaged manager**, rather than relying on the
development SDK directory. Evidence: `test-results/ui-cEuNjv/result.json` and its PNGs.
The final packaged run verifies:

1. Real key generation and public-key export/import.
2. The requested initial administrator credential; unauthenticated IPC rejection.
3. Folder and EXE Browse, saved application paths and separate custom storage locations.
4. Configuration Save, encrypted request Download, private request decryption.
5. Exporting a usable integration kit from inside the packaged ASAR.
6. Actual Windows motherboard identification and cross-profile CurrentUser DPAPI storage.
7. A separate SDK-integrated fixture app failing closed without a license.
8. Expiry selection, Ed25519 issuance and one-line license download without the Secret Code.
9. Import/activation and protected-operation success in the separate target app.
10. Tampered import rejection without replacing the installed valid license.
11. Manager and SDK restart persistence.
12. Never Expires renewal against the original unchanged request.
13. Immediate invalidation after saved owner changes; main-process operation rejected and
    Express middleware returning 423 despite an existing target process.
14. Two independently managed App IDs, including a manually selected EXE path.
15. Administrator password change and login with the replacement password.
16. Embedded integration guide and private-key backup/restore into another issuer profile.
17. Renderer Node isolation and blocked external network access.

Native file dialogs are stubbed only to choose deterministic fixture paths in automated
tests. The UI buttons, preload bridge, IPC handlers, cryptography, filesystem operations,
Windows hardware query, protected storage, and SDK guards are real. All profiles, keys,
licenses and fixture applications are disposable and isolated under `test-results/`.
Tests do not install licensing in any existing user application.

## Packaging isolation

`npm.cmd run verify:packages` inspected actual ASAR contents:

- Manager: **21 packaged files**, no private-key material, issuer implementation,
  request decryption, signing operation, key generation or private vault.
- Private generator: **12 packaged files**, no embedded private keys. Its keys are
  generated into the private Windows profile only when Create private keys is clicked.
- SDK: seven allowlisted files covering public protocol, verification, protected storage,
  hardware identity and documentation; no manager administrator or private issuer code.

Two issues found through real testing were fixed before the final pass: activation
storage needed a DPAPI-wrapped shared key across different Electron profiles, and
exporting the SDK from ASAR required explicit archive-aware file reads.

## Existing project preservation

The original `supermarket-pos` project was restored using the task-specific reverse patch.
Final `git status --short` and `git diff --exit-code` were clean. See
`audit/REVERT.md` and `audit/supermarket-licensing-only.patch` for exact scope and procedure.
No POS databases or unrelated application work were changed.

## Practical limits

Each target needs source-level SDK integration and protection of all its important operations.
An SDK startup receipt is diagnostic, not proof of comprehensive integration. A full disk/VM
snapshot restore, cloned SMBIOS identity, or a local administrator patching code cannot be
prevented reliably by an entirely offline Electron licensing system. Hardware replacement,
Windows account changes, or deleted activation state may require reactivation. These limits
and the recovery procedure are documented in `INTEGRATION.md`.
