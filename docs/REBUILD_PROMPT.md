# Prompt: Build the "License Key Generator" (offline license system)

You will build a complete, working project from scratch. Read this whole prompt before you write anything.

- Follow every rule exactly. Names, file paths, constants, byte layouts, error messages, UI labels and behaviours are requirements, not suggestions.
- Where this prompt gives an exact string, use it character for character.
- Where something is not specified, choose the simplest secure option that is consistent with the rest of the design.

---

## 1. What you are building

Build an **offline Windows desktop application** with **Electron**. The product name is **License Key Generator** and the version is **2.1.0**.

A software vendor (the "license administrator") uses it to issue licenses for two of the vendor's own point-of-sale products:

- **Doctor POS / Doctor Clinic**: app type string `doctor`
- **Market POS**: app type string `market`

The application never uses the network. It does three jobs.

**1. Main workflow: license request (`.lr`) to license (`.glic`).**
1. The customer's POS application creates an encrypted one-line file, `license-request.lr`.
2. The customer sends it to the vendor.
3. The vendor opens it in this tool. The tool decrypts it, authenticates it and shows its fields.
4. The vendor clicks "Generate License". The tool produces an encrypted, digitally signed one-line file: `license-doctor.glic` or `license-market.glic`.
5. That file works only on that customer's computer (motherboard serial number) and with that customer's APP ID. The customer imports it into their POS app once.

**2. Older workflow: per-customer key pairs (format `offline-license-v2`).**
From a form, the tool creates a new Ed25519 key pair for one customer. It produces a signed `public-key.txt` and a `private-key.txt` whose private key is encrypted with a secret code. This workflow is kept for backwards compatibility.

**3. History.**
Everything generated is stored in an encrypted, searchable history. Any entry can be reopened and saved again.

The tool also exports a standalone **backend verifier**: a single JavaScript file that verifies the older key-pair licenses.

License enforcement does **not** happen in this tool. It happens inside the POS applications, which are separate projects. They share exactly one module with this tool, the license format module (section 6). That module must be **byte-identical** in all three projects.

---

## 2. Technology rules

**Versions and dependencies**
- Node.js **22.13 or newer**.
- Electron **42.11.3**, electron-builder **26.15.3** and playwright-core **1.63.0**. All three are devDependencies with exact versions (no `^`).
- **No runtime dependencies.**

**Cryptography**
- Use only Node's built-in `node:crypto`: Ed25519, X25519, HKDF-SHA256, AES-256-GCM, and PKCS#8 export encrypted with AES-256-CBC.
- Never add a crypto library.

**Code**
- CommonJS, and every source file starts with `'use strict'`.
- Every source file uses the `.cjs` extension, except the browser script `ui/app.js` (which is still strict).
- The UI is plain HTML, CSS and vanilla JavaScript: no framework, no bundler, no external fonts or assets.
- Style is compact and readable: small modules, short functions, and comments only where the reason is not obvious.

**Tests**
- Unit tests use `node:test` and `node:assert/strict`.
- UI and end-to-end tests use `playwright-core`'s `_electron` launcher.

---

## 3. Folder layout

The root folder is `offline-license-system`. Create exactly this structure.

**Root files**

| File | Contents |
|---|---|
| `package.json` | Root manifest (section 13). |
| `.npmrc` | The single line `cache=.npm-cache`. |
| `.gitignore` | Ignores `node_modules/`, `.npm-cache/`, `.electron-cache/`, `.builder-cache/`, `release/`, `apps/*/runtime/`, `test-results/`, `*.tmp`, `*.log`, `*.pem` and `*.vault`. |
| `START_KEY_GENERATOR.bat` | Switches to its own folder, runs `npm.cmd start`, and pauses only if that fails. |
| `README.md` | Documentation (section 15). |

**`apps/keygen/` — the Electron application**

| File | Role |
|---|---|
| `package.json` | App manifest and electron-builder configuration. |
| `main.cjs` | Electron main process. |
| `window.cjs` | Factory for a hardened window. |
| `preload.cjs` | Bridge that exposes the API to the page. |
| `keys.cjs` | Key-pair (v2) generation and input validation. |
| `history.cjs` | Encrypted history store. |
| `authority.cjs` | Loads the vendor's private authority keys. |
| `license-format.cjs` | The `.lr` and `.glic` formats, shared with the POS apps. |
| `verifier/verify-license.cjs` | Standalone verifier for v1 and v2 key-pair licenses. |
| `ui/index.html`, `ui/app.js`, `ui/style.css` | The user interface. |

**Other folders**
- `authority/license-authority.json`: the PRIVATE authority keys. The script creates it; never write it by hand.
- `authority/license-authority-public.json`: the public keys that the POS apps embed.
- `scripts/create-authority-keys.cjs`: creates the authority keys once.
- `tests/`: `keys.test.cjs`, `doctor-market-license.test.cjs`, `ui-driver.cjs`, `ui-e2e.cjs` and `cross-app-e2e.cjs`.

---

## 4. Architecture and security model

**Renderer (the page)**
- Sandboxed: `contextIsolation` on, `nodeIntegration` off, `sandbox` on, `webSecurity` on, spellcheck off.
- It can only call the functions the preload exposes as `window.keys`.
- It never receives private keys, the authority file, or anything it does not need to display.

**Main process**
- Does all file access, all native dialogs, all cryptography and all history access.
- The authority private keys are loaded only here and never leave it.

### 4.1 Window hardening (`window.cjs`)

Export `secureWindow({ entry, preload, title })`, which returns `{ window, trusted, load }`.

1. Convert `entry` (the absolute path of `ui/index.html`) to a `file://` URL.
2. On the default session:
   - deny every permission request and every permission check;
   - cancel every web request whose protocol is not `file:`, `data:` or `devtools:`.
3. Create the BrowserWindow:
   - width 1320, height 920, minimum width 980, minimum height 720;
   - the given title, `show: false`, background `#f3f5f9`, `autoHideMenuBar: true`;
   - the security web preferences from above and the given preload.
4. Remove the menu. Deny every `window.open`, prevent every `will-navigate`, and prevent every `will-attach-webview`.
5. Show the window on `ready-to-show`.

`trusted(event)` is true only when all three hold:
- the IPC sender is this window's webContents;
- the sender frame is the main frame;
- the frame URL is exactly the entry URL.

`load()` loads the entry URL.

### 4.2 Main process (`main.cjs`)

**Startup**
1. Call `app.setName('License Key Generator')`.
2. If the environment variable `LICENSE_GENERATOR_USER_DATA` is set, set Electron's `userData` path to its resolved value. Tests use this to isolate their profile.
3. Take the single-instance lock. If that fails, quit. When a second instance starts, show and focus the existing window.
4. When the app is ready:
   1. create the History with file `<userData>/history.bin` and the safeStorage protector;
   2. read it once, so the app fails early if it cannot be opened;
   3. create the secure window titled "License Key Generator";
   4. register the IPC handlers;
   5. load the window.
5. If startup throws, show an error box titled `License Key Generator could not start` with the error message, then quit.
6. Quit when all windows are closed.

**IPC wrapper**
- Each handler is registered on the channel `keys:<name>`.
- It first checks `trusted(event)`. If that fails, it throws `Untrusted window.`
- It returns `{ ok: true, value }` on success, or `{ ok: false, error }` on failure.
- `error` is the message of an `InputError`, or else the error's own message, or else `Unexpected error.`

**Helpers**
- `find(id)` returns the history entry, or throws `Key not found in history.`
- `saveFile(defaultName, content)` opens a save dialog with filter "Text" (`txt`), writes the file, and returns the path. It returns `null` if the dialog is cancelled.

**Handlers**

| Channel | Behaviour |
|---|---|
| `keys:generate(input)` | Generate a v2 key pair (section 7), add it to history, and return the full entry. |
| `keys:history()` | Return the history summary list (section 8). |
| `keys:get(id)` | Return the full entry. |
| `keys:save(id, which)` | Save key files; see below. |
| `keys:saveVerifier()` | Save the contents of `verifier/verify-license.cjs`, default name `verify-license.cjs`. |
| `keys:openRequest()` | Open and decrypt a `.lr` file; see below. |
| `keys:issueLicense()` | Issue a `.glic` for the pending request; see below. |
| `keys:saveGlic(id)` | Save a `.glic` from history; see below. |
| `keys:authority()` | Return `{ signingPublicKey, encryptionPublicKey, createdAt }`. |

**`keys:save(id, which)`**
- `which` must be `public`, `private` or `both`; anything else throws `Unknown file.`
- `public` and `private` open a save dialog. The default name is `<fileBase>-public-key.txt` or `<fileBase>-private-key.txt`.
- `both`:
  1. Open a folder picker titled `Choose a folder for both key files` (choose a directory; creating one is allowed).
  2. The files to write are `public-key.txt` and `private-key.txt` in that folder.
  3. If either file already exists, show a warning box `This folder already has key files. Replace them?` with buttons Replace and Cancel. Cancel is both the default and the cancel button. The detail text lists the existing paths.
  4. Write both files.
- Return the path or folder, or `null` if cancelled.

**`keys:openRequest()`**
1. Load the authority (lazily, on first use).
2. Open a file dialog titled `Upload License Request (.lr)` with filters "License request" (`lr`) and "All files" (`*`). If cancelled, return `null`.
3. Clear the pending request.
4. The file must be a regular file of 1 to 16,384 bytes. Otherwise throw InputError `This file is not a license request (empty or too large).`
5. Decrypt it with the authority's X25519 private key. On any failure throw InputError `Rejected: this license request cannot be decrypted or authenticated. It is damaged, was modified, or was not created for this License Generator.`
6. Keep the decrypted request in memory as the "pending request" and return `{ fileName, request }`.

**`keys:issueLicense()`**
1. If there is no pending request, throw InputError `Upload a license request (.lr) first.`
2. Issue a `.glic` with the authority's Ed25519 private key.
3. **Self-check:** open and verify it exactly as the customer's app will, using the authority public signing key, the request's app type, its APP ID, and its serial as the only serial.
4. Clear the pending request.
5. Add a glic history entry (section 8) and return it.

**`keys:saveGlic(id)`**
1. The entry must be of kind `glic`. Otherwise throw `This history entry is not a .glic license.`
2. Open a save dialog titled `Save license`, with the entry's file name as the default and filter "License" (`glic`).
3. Write the license text plus one newline, in UTF-8.
4. Return the path, or `null` if cancelled.

### 4.3 Preload (`preload.cjs`)

Expose a **frozen** object as `window.keys`. Each method invokes the matching channel:

`generate(input)`, `history()`, `get(id)`, `save(id, which)`, `saveVerifier()`, `openRequest()`, `issueLicense()`, `saveGlic(id)`, `authority()`

---

## 5. Authority keys

### 5.1 Creation script (`scripts/create-authority-keys.cjs`)

**Usage:** `node scripts/create-authority-keys.cjs [output directory]`. The default directory is `<repo>/authority`.

1. If `license-authority.json` already exists in the directory, print `Refusing to overwrite existing authority keys: <path>` and exit with code 1.
2. Generate an **Ed25519** key pair (signing) and an **X25519** key pair (encryption).
   - Public key: base64 of the SPKI DER encoding.
   - Private key: **unencrypted** PKCS#8 PEM.
3. Write `license-authority.json`:
   - `format`: `offline-license-authority-v1`
   - `createdAt`: ISO time
   - `signing`: `{ publicKey, privateKey }`
   - `encryption`: `{ publicKey, privateKey }`
4. Write `license-authority-public.json`:
   - `format`: `offline-license-authority-public-v1`
   - `createdAt`
   - `signingPublicKey`
   - `encryptionPublicKey`
5. Both files are pretty JSON (2-space indent, trailing newline), written in exclusive-create mode.
6. Print the paths and both public keys.

### 5.2 Loader (`authority.cjs`)

Exports: `candidates`, `loadAuthority`, `findAuthority`.

**Search order**
1. The `LICENSE_AUTHORITY_FILE` environment variable.
2. When packaged: `<process.resourcesPath>/authority/license-authority.json`.
3. `<repo>/authority/license-authority.json`.

**`loadAuthority(file)`**
1. Parse the JSON. On failure throw `The license authority key file is missing or damaged: <file>`.
2. Require `format` = `offline-license-authority-v1`, plus `signing` and `encryption`. Otherwise throw `Unsupported license authority key file: <file>`.
3. Load both private keys and derive their public keys. If either differs from the stored public key, throw `The license authority key file is inconsistent: <file>`.
4. Return a frozen object: `file`, `createdAt`, `signingPrivateKey`, `encryptionPrivateKey`, `signingPublicKey`, `encryptionPublicKey`.

**`findAuthority(options)`** loads the first candidate that exists. If none exists, it throws `The license authority key file (license-authority.json) was not found. Run scripts/create-authority-keys.cjs once, then rebuild.`

**Packaging and risk.** The private file reaches the installer only through electron-builder `extraResources`.
- Losing it means no new licenses can be issued for existing POS builds.
- Leaking it means anyone can issue licenses.
- Replacing it requires rebuilding both POS apps with the new public keys.

---

## 6. The license format module (`license-format.cjs`) — the core

**Header comment.** It states that the file must be byte-identical in three places, and it summarises both formats:
- `apps/keygen/license-format.cjs` in this repo;
- `electron/license-format.cjs` in Doctor Clinic;
- `electron/license-format.cjs` in Market POS.

### 6.1 Constants

| Name | Value |
|---|---|
| `VERSION` | `1` |
| `REQUEST_PREFIX` | `LR1.` |
| `LICENSE_PREFIX` | `GL1.` |
| Request kind | `offline-license-request` |
| License kind | `offline-license` |
| HKDF info for requests | `offline-license/request/v1` |
| HKDF info for licenses | `offline-license/license/v1` |
| Signature context | `offline-license/signature/v1` followed by a newline character |
| Maximum line length | 16 × 1024 characters |
| `APP_TYPES` | frozen `['doctor', 'market']` |
| `MAX_NAME` | `120` (counted in code points) |

### 6.2 Fields

- `COMMON_FIELDS`, in this order: `clientName`, `phone`, `appId`, `motherboardSerial`, `appType`, `dateCreated`.
- Request fields: `doctor` uses `clinicName` followed by the common fields; `market` uses only the common fields.
- License fields: `licenseId`, then the request fields, then `issuedAt`. A license object also carries `kind` and `v`.

### 6.3 Error type

`LicenseFormatError` extends Error:
- `name` is `LicenseFormatError`;
- it has a `code`;
- for field errors, it has a `fields` map of per-field messages.

### 6.4 Canonical JSON

`canonicalJson(value)`:
- null, strings and booleans: as `JSON.stringify` writes them;
- numbers: must be finite, otherwise throw;
- arrays: serialised recursively;
- objects: serialised recursively, with keys sorted by code point;
- no whitespace anywhere;
- any other type throws.

Everything that is signed or encrypted is serialised this way.

### 6.5 Field rules

**Banned code points:**
- U+0000–U+001F and U+007F–U+009F;
- U+2028 and U+2029;
- bidi controls U+202A–U+202E and U+2066–U+2069;
- U+FEFF.

Kurdish, Arabic and Latin letters are allowed, and so are the LRM/RLM marks.

**Names (`cleanName`)**
1. Normalise to NFC.
2. Trim, and collapse every run of whitespace to one space.
3. The result must be 1–120 code points with no banned code points. Otherwise the value is invalid.

**Phone (`cleanPhone`)**
1. Normalise to NFC.
2. Convert Arabic-Indic digits (U+0660–0669) and Extended Arabic-Indic digits (U+06F0–06F9) to 0–9.
3. Trim, and collapse whitespace.
4. The result must be an optional `+`, then a digit, then 4–29 more characters, each a digit, space, `(`, `)` or `-`.

**Motherboard serials**
- **There is no placeholder filter anywhere.** Values like "Default string" or "To be filled by O.E.M." are accepted exactly as Windows reports them, because some motherboards only report such values and licensing must still work on them.
- `normalizeSerial(s)`: trim, then collapse runs of spaces or tabs to one space. A non-string becomes `''`.
- `usableSerial(serial)`: a non-empty string with no control characters (U+0000–001F or U+007F). The POS apps use it to pick the serial they read from Windows.
- `acceptableSerial(serial)`: a string of 1–128 characters with no control characters (U+0000–001F or U+007F). This is the validation rule.

**Timestamps (`validTime`)**
- Exactly the pattern `YYYY-MM-DDTHH:mm:ss.sssZ`.
- The value must round-trip unchanged through `new Date(value).toISOString()`.

**License ID**
- A lowercase UUID: `8-4-4-4-12` hex digits, version digit 1–8, variant digit `8`, `9`, `a` or `b`.

**Per-field error messages**

| Field | Message |
|---|---|
| clinicName | `Clinic name / doctor name is required (1-120 characters).` |
| clientName | `Client name is required (1-120 characters).` |
| phone | `Enter a valid phone number (digits, spaces, +, - or brackets).` |
| appId | `APP ID is required (1-120 characters).` |
| motherboardSerial | `The motherboard serial number of this computer could not be read.` |
| appType | `Unknown application type.` |
| dateCreated | `The creation date is not valid.` |

**`validateRequest(input)`**
1. Determine the app type.
2. Clean each field:
   - `clinicName` only for doctor;
   - `appId` uses the name rules;
   - the serial is normalised, then checked with `acceptableSerial`.
3. Collect all the errors. If there are any, throw `FIELD_INVALID`. The message is all the messages joined by spaces, and `fields` is the map.
4. Otherwise return a new object with the fields in the official order.

### 6.6 Key helpers

- `publicKeyOf(key, type)`
  - Accepts a base64 SPKI DER string, a public KeyObject, or a private KeyObject (its public key is derived).
  - The result must be a public key of `type` (`ed25519` or `x25519`). Otherwise throw `KEY_INVALID` with `A <type> public key is required.`
- `privateKeyOf(key, type)`
  - Accepts a PEM string or a private KeyObject of the right type.
  - Otherwise throw `KEY_INVALID` with `A <type> private key is required.`
- **Raw 32-byte public key:** the SPKI DER encoding minus its first 12 bytes. For X25519 that prefix is hex `302a300506032b656e032100`; put the prefix back to rebuild a key from raw bytes.
- `spkiBase64(key)`: base64 of the SPKI DER encoding.

### 6.7 Line decoding, AES-GCM and parsing

**Line decoding**
1. Accept a Buffer or a string.
2. Strip a leading BOM, then trim.
3. The text must start with the expected prefix and be at most 16 KB. Otherwise throw `FILE_INVALID` `The file is not in the expected format.`
4. The body after the prefix must contain only base64url characters. It must decode, and re-encoding it must give exactly the same text. Otherwise throw `FILE_INVALID` `The file is damaged.`

**AES-GCM**
- Seal: AES-256-GCM with a random 12-byte nonce and the given AAD. Output = nonce, ciphertext, 16-byte tag.
- Open: returns null on any failure, and also when the input is shorter than 12 + 16 + 2 bytes.

**Parsing decrypted content**
- It must be a plain JSON object. Otherwise throw `FILE_INVALID` `The decrypted content is damaged.`

### 6.8 License request `.lr` (customer app → generator)

**`encryptRequest(fields, generatorEncryptionPublicKey)`**
1. Validate the fields.
2. Generate an ephemeral X25519 key pair.
3. Compute the shared secret with the generator's public key. If it is all zero bytes, throw `DECRYPT_FAILED`.
4. Derive the key with HKDF-SHA256:
   - input key material: the shared secret;
   - salt: the ephemeral raw public key, then the generator raw public key;
   - info: the request info string;
   - length: 32.
5. Header: the single byte `0x01`.
6. AAD: the ASCII bytes `LR1.`, then the header, then the ephemeral raw public key.
7. Plaintext: UTF-8 canonical JSON of `{ kind: <request kind>, v: 1, ...fields }`.
8. Output: `LR1.` + base64url of (header, ephemeral raw public key [32], nonce [12], ciphertext, tag [16]).

**`decryptRequest(text, generatorEncryptionPrivateKey)`**
1. Decode the line.
2. The data must be at least 1 + 32 + 12 + 16 + 2 bytes, with first byte = 1. Otherwise throw `FILE_INVALID` `The file is not a supported license request.`
3. Rebuild the ephemeral key and redo the key exchange. Failures throw `DECRYPT_FAILED` `The request cannot be decrypted.`
4. Open the sealed data with the same AAD. On failure throw `DECRYPT_FAILED` `The request cannot be decrypted or was modified.`
5. Parse the plaintext. It must have the request kind and `v` = 1, otherwise throw `FILE_INVALID`.
6. Remove `kind` and `v`, and validate the remaining fields.
7. The canonical re-serialisation must equal the plaintext byte for byte. Otherwise throw `FIELD_INVALID` `The request contains unexpected or non-canonical fields.`
8. Return the fields frozen.

### 6.9 License `.glic` (generator → customer app)

**License encryption key**
- HKDF-SHA256 with:
  - input key material: UTF-8 canonical JSON of the array `[motherboardSerial, appId]`;
  - salt: a random 16-byte salt;
  - info: the license info string;
  - length: 32.
- Result: the file is unreadable on another computer or with another APP ID.

**Signed message:** the signature context string followed by the canonical JSON of the license object, in UTF-8.

**`validateLicense(license)`** — any failure throws `FIELD_INVALID`:
- it is an object with the license kind and `v` = 1;
- it has a known app type;
- it has **exactly** the keys `kind`, `v` and the license fields;
- it has a valid license ID and a valid `issuedAt`;
- its request fields pass `validateRequest` **and are already in normalised form**.

**`issueLicense(request, signingPrivateKey, { now, licenseId })`** (defaults: the current time and a random UUID)
1. Validate the request.
2. Build `{ kind, v, licenseId, ...fields, issuedAt: now as ISO }` and validate it.
3. Sign it with Ed25519; the signature is base64.
4. Plaintext: canonical JSON of `{ license, signature }`.
5. Header: `0x01`. AAD: `GL1.`, then the header, then the salt.
6. Output: `GL1.` + base64url of (header, salt [16], nonce [12], ciphertext, tag [16]).
7. Return the text and the license frozen.

**`openLicense(text, { verificationKey, appType, appId, serials })`**

The POS apps run this on every start, and the generator runs it as its self-check.
1. The verification key must be Ed25519.
2. Decode the line, then check the minimum size and the version byte (`FILE_INVALID`).
3. Normalise the candidate serials, keep the acceptable ones, and remove duplicates. If none remain, throw `HARDWARE_UNAVAILABLE`.
4. If `appId` is missing, throw `APP_ID_MISMATCH`.
5. Try to decrypt with each candidate serial. If none works, throw `DECRYPT_FAILED` `The license cannot be decrypted (other computer, other APP ID, damaged or modified).`
6. The parsed content must have exactly the keys `license` and `signature`.
7. The signature must be standard base64 that decodes to exactly 64 bytes, otherwise throw `SIGNATURE_INVALID`.
8. Validate the license.
9. Verify the Ed25519 signature with the **given verification key**, never a key from a file. Failure throws `SIGNATURE_INVALID`.
10. The canonical re-serialisation must equal the plaintext exactly.
11. Check the app type (`APP_TYPE_MISMATCH`), the APP ID (`APP_ID_MISMATCH`), and that the license serial is one of the candidates (`HARDWARE_MISMATCH`).
12. Return a frozen copy of the license.

Serials are compared exactly after normalisation:
- `'  Default   string '` matches `Default string`;
- `default string` does not match;
- `DefaultString` does not match.

**Exports:** `VERSION`, `REQUEST_PREFIX`, `LICENSE_PREFIX`, `APP_TYPES`, `MAX_NAME`, `COMMON_FIELDS`, `FIELD_MESSAGES`, `LicenseFormatError`, `canonicalJson`, `requestFields`, `licenseFields`, `cleanName`, `cleanPhone`, `normalizeSerial`, `usableSerial`, `acceptableSerial`, `validTime`, `validateRequest`, `encryptRequest`, `decryptRequest`, `issueLicense`, `openLicense`, `publicKeyOf`, `privateKeyOf`, `spkiBase64`.

---

## 7. The older key-pair format

### 7.1 Verifier (`verifier/verify-license.cjs`)

The file must be standalone: Node built-ins only, because users drop it into their backends. Its header comment explains both formats and warns that without a trusted public key, verification proves only that the file is internally consistent.

**Constants**
- `FORMAT_V1` = `offline-license-v1`; `FORMAT_V2` = `offline-license-v2`; `FORMAT` = v2.
- `APP_TYPES` = doctor and market.
- `DETAILS` = `id`, `name`, `appType`, `phone`, `date`, `createdAt`, `motherboardSerial`.
- `SIGNED_FIELDS` = `format`, then the details, then `publicKey`.
- Maximum file size: 64 KB.

**Building blocks**
- `LicenseError` has a `code`, and its `name` is `LicenseError`.
- Its own `canonicalJson`, with the same behaviour as section 6.4.
- `signedPayload(license)` picks out the signed fields.
  - Each must be a non-empty string, otherwise throw `FIELD_MISSING` `License field "<field>" is missing or empty.`
  - The format must be v2, otherwise throw `FORMAT_UNSUPPORTED`.
- `signedBytes` is the UTF-8 canonical JSON of that payload.
- The legacy v1 message is the UTF-8 `JSON.stringify` of the array `[format, id, name, appType, phone, date, createdAt, publicKey, secretCode]`.
- Public key input accepts a KeyObject, a PEM string, a base64 SPKI DER string or a Buffer. Anything else throws `KEY_INVALID` `The <label> is not a valid public key.`
- Parsing:
  - an object is used as it is;
  - text must be non-empty and within the size limit;
  - a leading BOM is removed;
  - the text must be valid JSON;
  - any failure throws `FILE_INVALID`.

**`verifyLicense({ publicLicense, trustedPublicKey, secretCode })`**
1. Parse the input. It must be an object with `kind` = `public`.
2. The format must be v1 or v2. Otherwise throw `FORMAT_UNSUPPORTED` `Unknown license format: …`.
3. The signature must be base64 that decodes to 64 bytes. Otherwise throw `SIGNATURE_INVALID` `The signature is missing or damaged.`
4. `publicKey` must be present, and the embedded key must be Ed25519. Otherwise throw `KEY_INVALID` `Only Ed25519 licenses are supported.`
5. If a trusted key is given, it must equal the embedded key. Otherwise throw `WRONG_KEY` `This license was not signed by the expected key.`
6. v2: any key other than the signed fields, `kind` and `signature` throws `FILE_INVALID` `The license contains unsigned fields: …`.
7. v1: the six basic details are required, and so is the secret code. Without the code throw `SECRET_REQUIRED` `Legacy v1 licenses can only be verified with their secret code.`
8. Verify the signature. Failure throws `SIGNATURE_INVALID` `Invalid signature: the license was modified or signed by a different key.`
9. An unknown app type throws `FILE_INVALID`.
10. Return a frozen object: the format, each detail (or null), and the public key.

**Exports:** `FORMAT`, `FORMAT_V1`, `FORMAT_V2`, `APP_TYPES`, `DETAILS`, `SIGNED_FIELDS`, `LicenseError`, `canonicalJson`, `signedPayload`, `signedBytes`, `verifyLicense`.

### 7.2 Generation (`keys.cjs`)

`InputError` is a plain subclass of Error. `CONTROL` is the character class U+0000–001F and U+007F–009F.

**Validation (`validate`).** Collect every problem, then throw them all at once as one `InputError`, joined by spaces.

| Field | Rule | Error message |
|---|---|---|
| Name | NFC, trimmed, whitespace collapsed; 1–120 characters; no `CONTROL` characters | `Name is required (up to 120 characters).` |
| App type | `doctor` or `market` | `Choose an app type: Doctor or Market.` |
| Phone | trimmed; matches the phone pattern in section 6.5 | `Enter a valid phone number (digits, spaces, +, - or brackets).` |
| Date | `YYYY-MM-DD`; a real calendar date that round-trips as UTC midnight | `Enter a valid date.` |
| Secret code | 4–256 characters; no `CONTROL` characters | `Secret code is required (4–256 characters).` |
| Motherboard serial | see below | see below |

**Motherboard serial**
1. Trim it.
2. If it contains a line break, keep it as it is, so it fails the next step. Otherwise collapse runs of spaces or tabs to one space.
3. If it is empty: `Motherboard serial number is required.`
4. If it contains any `CONTROL` character (for example, the user pasted the whole "SerialNumber / ------ / value" output): `Paste only the serial number itself (one line, without the "SerialNumber" heading).`
5. **Otherwise accept it.** There are no length, character-set or placeholder limits: `Default string`, `NONE`, `00000000`, `ab` and `A#12:34` are all accepted.

Export this serial check on its own as `serialProblem(serial)`, which returns the message or null.

**`generate(input, { now, id, keyPair })`** — `keyPair` is a test hook only.
1. Validate the input. Split off the secret code from the other fields.
2. Generate an Ed25519 pair. `publicKey` = base64 SPKI DER.
3. Build `details` = `{ id: random UUID, name, appType, phone, date, createdAt: now ISO, motherboardSerial }`.
4. Build the public license `{ format: v2, kind: 'public', ...details, publicKey }`, then add `signature`: the base64 Ed25519 signature over `signedBytes`.
5. Export the private key as PKCS#8 PEM encrypted with `aes-256-cbc`, passphrase = the secret code.
6. Public text = pretty JSON of the license (2-space indent) + newline.
7. Private text = pretty JSON of `{ format, kind: 'private', ...details, publicKey, privateKey }` + newline.
8. **The secret code is never written to either file.**
9. Self-check: verify the public text against its own key, and unlock the private text with the code.
10. Return `{ format, ...details, secretCode, publicText, privateText }`. This is the history entry.

**`unlockPrivateKey(privateText, secretCode)`**
1. The text must be JSON, otherwise throw `Private key file is not valid JSON.`
2. It must be a private file, otherwise throw `This is not a private key file.`
3. Decrypt the key. If that fails, throw `Wrong secret code, or the private key is damaged.`
4. The derived public key must match the recorded one, otherwise throw `Private key does not match its recorded public key.`
5. Return `{ privateKey, publicKey }`.

**`fileBase(entry)`**
1. Lower-case the name.
2. Replace every run of non-alphanumeric characters with `-`.
3. Trim dashes from both ends and cut to 40 characters. If nothing is left, use `customer`.
4. Return `<slug>-<appType>-<date>`.

**Exports:** `InputError`, `validate`, `generate`, `unlockPrivateKey`, `fileBase`, `serialProblem`.

---

## 8. History (`history.cjs`)

**`class History({ file, protector })`**
- `read()`
  - If the file does not exist, return `[]`.
  - Otherwise decrypt it with the protector; the result must be an array.
  - On any failure throw `History file is damaged or belongs to another Windows account: <file>`.
- `write(entries)`
  1. Create the folder if needed.
  2. Write `<file>.<uuid>.tmp`.
  3. Rename it over the real file. This makes the write atomic.
- `add(entry)` inserts the newest entry first, saves, and returns it.
- `get(id)` returns the entry or null.
- `list()` returns summaries only, and **never** secrets, keys or file text. Each summary has:
  - `id`, `name`, `appType`, `phone`, `date`, `createdAt`;
  - `motherboardSerial` (or null);
  - `format` (default `offline-license-v1`);
  - `kind`: `glic` for glic entries, otherwise `keypair`;
  - `appId`, `clientName`, `clinicName` (each or null).

**Protectors**
- `plainProtector`: unencrypted JSON, for tests only.
- `safeStorageProtector(safeStorage)`:
  - throws `Windows protected storage is unavailable.` when encryption is unavailable;
  - otherwise seals with `safeStorage.encryptString(JSON)` and opens with `decryptString`.
  - This is Windows DPAPI, so the history is bound to the Windows account.

**Location:** `%APPDATA%\License Key Generator\history.bin`

**A glic history entry has these fields:**

| Field | Value |
|---|---|
| `kind` | `glic` |
| `format` | `offline-license-glic-v1` |
| `id` | the license ID |
| `name` | the APP ID |
| `appType`, `phone` | from the license |
| `date` | first 10 characters of `dateCreated` |
| `createdAt` | `issuedAt` |
| `motherboardSerial`, `appId`, `clientName` | from the license |
| `clinicName` | from the license, or null |
| `dateCreated` | from the license |
| `fileName` | `license-<appType>.glic` |
| `glicText` | the license file text |

---

## 9. User interface

### 9.1 `ui/index.html`

**Document**
- English, UTF-8, viewport meta tag, title "License Key Generator".
- Links `style.css`; loads `app.js` at the end of `body`.
- Content Security Policy meta tag, exactly:
  `default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`

**Header (`.topbar`)**
- Heading: "License Key Generator".
- Muted subtitle: "Creates a matching public / private key pair for each customer. Works fully offline."
- Secondary button `#save-verifier`: "Save backend verifier (.cjs)".

**Notice bar:** `#message`, with class `notice`, `role="status"`, hidden.

**Main area:** `main.layout`, containing a left `.column` and a right history card.

#### Left card 1: license request (`section.card#lr-card`, `data-testid="lr-card"`)

**Header (`.result-head`):** "License request → license (.lr → .glic)", with a tag "Doctor POS · Market POS".

**Lead paragraph:** "Upload the encrypted **license-request.lr** the customer created. It is decrypted and authenticated here, then a signed **.glic** license is generated for exactly that computer and APP ID."

**Primary button `#upload-lr`:** "Upload License Request (.lr)".

**Hidden block `#lr-details`**
- A line: "Request file: `<#lr-file, monospace>` · decrypted and authenticated" (the last part in green).
- A wide details list:

  | Label | Value element | Notes |
  |---|---|---|
  | "Clinic Name / Doctor Name" (label `#lr-clinic-label`) | `#lr-clinicName` | `dir="auto"` |
  | "Client Name" | `#lr-clientName` | `dir="auto"` |
  | "Phone" | `#lr-phone` | `dir="ltr"` |
  | "APP ID" | `#lr-appId` | `dir="auto"` |
  | "Motherboard Serial Number" | `#lr-motherboardSerial` | monospace |
  | "App Type" | `#lr-appType` | |
  | "Date Created" | `#lr-dateCreated` | |

- A full-width primary button `#issue-glic`: "Generate License".

**Hidden block `#glic-result`**
- Header: `#glic-title` (`dir="auto"`) and a tag `#glic-type`.
- Details list:

  | Label | Value element |
  |---|---|
  | Clinic Name / Doctor Name (label `#g-clinic-label`) | `#g-clinicName` |
  | Client Name | `#g-clientName` |
  | Phone | `#g-phone` |
  | APP ID | `#g-appId` |
  | Motherboard Serial Number | `#g-serial` |
  | Date Created | `#g-dateCreated` |
  | Issued | `#g-issued` |
  | License ID | `#g-id` |

- Primary button `#save-glic`: "Save license file (.glic)".
- A label showing the file name in `#glic-file-label` (default "license.glic"), with the hint "Signed with the License Generator's private key and encrypted. Send this file to the customer."
- A read-only 4-row textarea `#glic-text`.

**Test IDs:** give `data-testid` attributes equal to their IDs to `upload-lr`, `lr-details`, every `lr-*` value, `issue-glic`, `glic-result`, `save-glic` and `glic-text`.

#### Left card 2: "New key pair" (with tag "previous format")

A form `#form` with `novalidate`; autocomplete is off on every input.

| Label | Element | Details |
|---|---|---|
| "Name" | `#name` | max length 120 |
| "App type" | select `#appType` | options `doctor` "Doctor" and `market` "Market" |
| "Phone number" | tel input `#phone` | max length 30 |
| "Date" | date input `#date` | |
| "Secret code" | password input `#secretCode` | max length 256 |
| "Motherboard Serial Number" | `#motherboardSerial` | max length 64, spellcheck off |

- Next to the secret code: a small secondary button with `data-toggle="secretCode"` and text "Show". Hint: "Encrypts the private key. The backend needs this same code to unlock it."
- Under the serial, the hint: "On the customer's PC run: `Get-CimInstance Win32_BaseBoard | Select-Object SerialNumber`".
- A full-width primary submit button `#generate`: "Generate keys".

#### Left card 3: key-pair result (`#result`, hidden)

- Header: `#result-title` and a tag `#result-type`.
- Details list:

  | Label | Value element |
  |---|---|
  | Name | `#r-name` |
  | Phone | `#r-phone` |
  | Date | `#r-date` |
  | Motherboard serial | `#r-serial` |
  | Created | `#r-created` |
  | Secret code | `#r-secret` (shows "••••••••"), with link-style button `#r-secret-toggle` "Show" |
  | License ID | `#r-id` |
  | Format | `#r-format` |

- Buttons:
  - `#save-public` "Save public key" (primary)
  - `#save-private` "Save private key"
  - `#save-both` "Save both to folder"
- Two read-only 7-row textareas:
  - `#r-public`, labelled "public-key.txt", hint "Give this to the customer / place it next to the app."
  - `#r-private`, labelled "private-key.txt", hint "Goes inside the app backend. Encrypted with the secret code."

#### Right column (`section.card.history`)

- Header "History", with a muted count `#count`.
- Search input `#search`, placeholder "Search name, phone, type, date, serial or license ID…".
- List `ul#history-list`.
- Paragraph `#history-empty`: "Nothing generated yet."

### 9.2 `ui/app.js` behaviour

**Shared rules**
- Notices: `show(text, kind)` sets the class to `notice ok` or `notice error`. It auto-hides after 5 s (ok) or 9 s (error); each new message resets the timer.
- Calls: `call(promise)` awaits the IPC result. On error it shows the error and returns `undefined`; otherwise it returns the value.
- Dates: "today" is the local date as `YYYY-MM-DD`. Timestamps are shown with `toLocaleString()`.
- Labels: short labels are "Doctor" and "Market"; long labels are "Doctor POS" and "Market POS".
- Always use `textContent`, **never `innerHTML`**.

**History list**
- Filter, case-insensitive, on a joined string of: name, phone, date, app type, its label, serial, ID, APP ID, client name, clinic name, and "glic license" or "key pair".
- Each item is a button with class `history-item` (plus `active` for the entry currently open). It contains:
  - a row with the name in bold (`dir="auto"`) and a tag `tag <appType>` with the label, plus " · .glic" for glic entries;
  - a muted line: "`<phone> · <date> · created <local time>`";
  - a muted monospace line: "Serial: `<serial or '— (older license)'>`".
- Clicking an item fetches the full entry and opens it in the license view (glic entries) or the key-pair view.
- The count reads "`N generated`", or is empty when there are no entries.
- The empty paragraph shows when nothing matches. It reads "No matches." when entries exist, otherwise "Nothing generated yet."

**Upload button**
1. Call `openRequest`.
2. If it returns `undefined` (rejected), hide the details block.
3. If it returns `null` (cancelled), do nothing.
4. Otherwise:
   - hide the license result and show the details;
   - fill in the fields; show the clinic label and value only for doctor;
   - show app type as "`doctor (Doctor POS)`" and date as "`<local time> (<ISO>)`";
   - enable the generate button;
   - show "License request decrypted and authenticated."

**Generate License button**
1. Disable the button and call `issueLicense`.
2. On failure, re-enable the button.
3. On success:
   - hide the details;
   - show "License generated, signed and added to history.";
   - reload the history;
   - show the license view: title = APP ID, the type tag, the fields, Date Created and Issued in local time, the ID, the file name and the license text;
   - smoothly scroll the license card into view.

**Save license button:** call `saveGlic` for the current glic entry, then show "Saved to `<path>`".

**Key-pair form submit**
1. Prevent the default action.
2. Disable the button and change its text to "Generating…".
3. Call `generate` with all six values.
4. On success:
   - show "Key pair generated and added to history.";
   - reset the form and set the date back to today;
   - reload the history and show the result card.
5. Always restore the button.

**Showing a key pair**
- Fill every field. A missing serial shows "— (older license, no serial)"; a missing format shows `offline-license-v1`.
- Reset the secret to dots with the button text "Show", and fill both textareas.
- Re-render the history so the active item is highlighted, then smoothly scroll to the card.

**Toggles**
- `[data-toggle]` buttons switch their input between password and text, and their own text between "Show" and "Hide".
- The result card's secret toggle shows the current entry's real secret code, or the dots again.

**Save buttons**
- `save(which)` works only for non-glic entries and shows "Saved to …".
- The verifier button shows "Verifier saved to …".

**On load:** set the date to today and load the history.

### 9.3 `ui/style.css`

**Base**
- Font "Segoe UI", Inter, sans-serif; 14px; text `#1f2a3d`; background `#f3f5f9`.
- `box-sizing: border-box` everywhere.
- Body padding: 24px 28px 40px.
- h1: 24px, letter-spacing -0.4px. h2: 16px.

**Text helpers**
- `.muted`: `#6f7b90`.
- `.small-text`: 12px.
- `.mono`: Consolas or "Cascadia Mono".
- Inline `code`: 11px on `#f1f3f8`, `user-select: all`.

**Buttons**
- Radius 8px, padding 10px 14px, weight 600.
- Disabled: opacity 0.5. Hover: slightly darker (brightness filter).
- `.primary`: `#263c67` with white text.
- `.secondary`: white with text `#2f4466` and border `#d5dce8`.
- `.small`, `.full` (100% width), and `.link` (text-style, `#3b5b91`).

**Labels**
- Block, 12px, weight 650.
- `small` inside a label is a hint: block, `#7b879b`.

**Inputs, selects and textareas**
- Full width, padding 10px 12px, border 1px `#d5dce8`, radius 7px.
- Focus: border `#7489bc` and a 3px `#eef1ff` ring.
- Textareas: monospace 11.5px on `#f8f9fc`, resizable vertically only.

**Layout**
- `.topbar`: flex, `space-between`.
- `.layout`: grid with columns `minmax(380px, 1fr)` and `minmax(320px, 420px)`, gap 20px.
- `.card`: white, border 1px `#e1e6ef`, radius 12px, padding 22px.

**Notices and tags**
- `.notice`: sticky at top 8px. `ok`: `#e7f6ee` background, `#18633d` text. `error`: `#fdecec` background, `#9b2222` text.
- Tags: pill shape, 11px, bold, `#eef1f6`.
  - Doctor: `#e6f0fd` / `#24589c`.
  - Market: `#fdf1e2` / `#94591a`.

**Details lists:** a grid with a 110px label column (190px for `.wide`); values break long words.

**History card**
- Sticky at top 20px, max height `100vh - 140px`; the list scrolls.
- Items: `#f8f9fc`. The active item: `#eef1ff` with border `#7489bc`.

**Responsive:** below 900px, use one column and make the history card non-sticky.

**Separators:** the details and license result blocks have a top border and spacing.

---

## 10. The POS applications (separate projects; context only)

Each POS app keeps an identical copy of `license-format.cjs`, plus a licensing module in its `electron` folder:
- `license.js` in Doctor Clinic;
- `license.cjs` in Market POS.

The module runs in the main process only and exports:

| Export | Purpose |
|---|---|
| `APP_TYPE` | Hardcoded `'doctor'` or `'market'`. |
| `AUTHORITY` | Frozen `{ signingPublicKey, encryptionPublicKey }`, copied from `license-authority-public.json`. |
| `readMotherboardSerials()` | Reads `Win32_BaseBoard.SerialNumber` fresh on every call: PowerShell (CIM, then WMI), then WMIC. Never cached. |
| `createRequest(details, serials, now)` | Builds the fields and returns `{ fields, text }`. The user supplies the text fields; the app sets the serial (the first `usableSerial`), the app type and the date. |
| `verifyLicense(text, { appId, serials, verificationKey })` | Calls `openLicense`. The verification key defaults to the embedded signing key. |

The POS app checks its license on every start. On any failure it shows only "Error, please contact the system owner."

The tests look for these projects at:
- `../clinic-management-system - Copy/clinic-management-system - Copy/electron`
- `../supermarket-pos/electron`

and **skip** the cross-project tests when they are missing. You do not build the POS apps.

---

## 11. Tests

### 11.1 `tests/keys.test.cjs`

Sample input:

| Field | Value |
|---|---|
| name | `drust` |
| appType | `market` |
| phone | `07703227250` |
| date | `2026-11-04` |
| secret | `market-secret-01` |
| serial | `240436933507176` |

The tests must prove:

1. **Exported files.** They contain every field and verify. The format is v2. The private file contains `BEGIN ENCRYPTED PRIVATE KEY`. The public key is the same in both files.
2. **Signed payload.** It is exactly the canonical JSON of all signed fields.
3. **Changed fields.** Changing any single signed field gives `SIGNATURE_INVALID`, with or without a trusted key. This includes changing only letter case or adding a trailing space.
4. **Format changes.**
   - v1 without a secret: `SECRET_REQUIRED`.
   - v1 with the secret: `SIGNATURE_INVALID`.
   - v3 or a missing format: `FORMAT_UNSUPPORTED`.
5. **Keys.**
   - A substituted public key gives `WRONG_KEY` with a trusted key and `SIGNATURE_INVALID` without one.
   - Garbage keys give `KEY_INVALID`.
6. **Bad input.**
   - A corrupted, short or missing signature: `SIGNATURE_INVALID`.
   - A missing, empty or non-string field: `FIELD_MISSING`.
   - An extra field (such as `expires`), `kind` = `private`, an empty file or bad JSON: `FILE_INVALID`.
7. **Serial validation.**
   - Rejected: `''`, `'   '`, `'serial\nnext'`, and the multi-line paste `'SerialNumber\r\n------------\r\n240436933507176'`. Each must fail with a message matching "motherboard serial" or "serial number itself".
   - Accepted unchanged: `To be filled by O.E.M.`, `Default string`, `NONE`, `N/A`, `00000000`, `12345678`, `ab`, `A#12:34`, and 65 × `a`.
   - `undefined` gives "Motherboard serial number is required".
   - `'   PF2ABC   12/34-5_6.7  '` becomes `PF2ABC 12/34-5_6.7`, both in the entry and in the public file.
8. **Other validation.** The remaining input rules still apply.
9. **Unicode names.** Unicode and special-character names sign and verify. Changing their normalisation (NFC to NFD) breaks the signature.
10. **Round trip.** Files written to disk and read back still verify. The history (using `plainProtector` in a temp folder) matches the exports.
11. **Secret code.** The right secret unlocks the private key; a wrong secret fails safely.
12. **Legacy v1.** It is handled explicitly: it needs the secret, and it is never treated as v2.

### 11.2 `tests/doctor-market-license.test.cjs`

The tests must prove:

1. **Authority file.** It has a consistent Ed25519 pair and X25519 pair, and its public keys match `license-authority-public.json`. Inconsistent or damaged files are refused.
2. **Build config.** It packages `license-format.cjs` and `authority.cjs`, and `extraResources` is exactly the single entry from section 13.
3. **Each POS app, if present.**
   - Its format module is byte-identical to this repo's.
   - `APP_TYPE` is correct, and the embedded keys equal the authority public keys.
   - A request created by the app with Kurdish data (clinic `کلینیکی شیفا`, client `ئاراس`, phone `07501234567`, serial `MB-TEST-240436`) decrypts in the generator to identical fields.
   - `clinicName` is present only for doctor.
   - The issued license verifies in the app, and fails with a different serial, APP ID or app type.
4. **Request rejection.** `decryptRequest` rejects:
   - requests with modified bytes (flip one bit every 7 bytes): `DECRYPT_FAILED` or `FILE_INVALID`;
   - truncated or malformed text: `''`, `'LR1.'`, a cut-off line, an `LR2.` prefix, an extra `=`, raw JSON;
   - requests encrypted to a foreign key: `DECRYPT_FAILED`.
5. **Invalid content cannot be encrypted.**
   - App type `other`: `FIELD_INVALID`.
   - Serials `''`, `'   '`, `'A\u0000B'`, `'A\u001fB'`, `'A\u007fB'` and 129 × `x`: `FIELD_INVALID`.
   - Serials `To be filled by O.E.M.`, `Default string`, `MB#12:34`, `4C4C4544-0042-3510-8051-B4C04F4E3132` and 128 × `x` round-trip unchanged.
6. **Placeholder serial `Default string`, end to end.**
   - The request decrypts and the license issues.
   - The license opens with `['Default string']`, and also with `['OTHER-SERIAL-1', '  Default   string ', 'MACHINE-GUID']`.
   - It fails with `DECRYPT_FAILED` for `['OTHER-SERIAL-1']`, `['default string']`, `['DefaultString']` and `['To be filled by O.E.M.']`.
   - `[]` gives `HARDWARE_UNAVAILABLE`.
   - A different APP ID gives `DECRYPT_FAILED`.
7. **Issued licenses.** They are a single line, contain no readable plaintext, and are stored in the history.

### 11.3 UI and end-to-end tests

**`tests/ui-driver.cjs`**
- Launches the generator with Playwright `_electron`, either from source (the electron binary with `apps/keygen` as argument) or from a packaged exe.
- Uses an isolated `LICENSE_GENERATOR_USER_DATA`, and removes `ELECTRON_RUN_AS_NODE` and `LICENSE_AUTHORITY_FILE` from the environment.
- Native dialogs cannot be clicked, so it answers them by replacing `dialog.showOpenDialog` and `dialog.showSaveDialog` in the main process with `app.evaluate`.
- Exports:
  - `launchGenerator(exe, userData)`: launches and waits for `#upload-lr`;
  - `uploadRequest`: returns the shown fields, or the error;
  - `generateAndSave`: returns the file text and the textarea text;
  - `answerOpen` and `answerSave`.

**`tests/ui-e2e.cjs [exe]`** drives the real window through valid and invalid requests and checks the output with `openLicense`.

**`tests/cross-app-e2e.cjs`**
- Drives the packaged apps: Doctor → Generator → Doctor, and Market → Generator → Market.
- The generator exe defaults to `release/keygen/win-unpacked/License Key Generator.exe` and can be overridden with `GENERATOR_EXE`.
- Prints a pass/fail list and sets the exit code.

---

## 12. Startup summary

1. Open the history.
2. Create the window.
3. Register the handlers.
4. Load the page.

The authority loads lazily, on the first `.lr`/`.glic` action or `authority()` call. Any error from that shows as a red notice, not a crash.

---

## 13. Manifests and build

### Root `package.json`

- name `offline-license-system`, version `2.1.0`, `private: true`
- description: "Offline license key pair generator with history, plus a backend verifier"
- engines: node `>=22.13`
- devDependencies: as in section 2
- scripts:

| Script | Command |
|---|---|
| `start` | `electron apps/keygen` |
| `test` | `node --test tests/keys.test.cjs tests/doctor-market-license.test.cjs` |
| `build` | `electron-builder --projectDir apps/keygen --win nsis --x64` |
| `authority:create` | `node scripts/create-authority-keys.cjs` |

### `apps/keygen/package.json`

- name `license-key-generator`, version `2.1.0`, main `main.cjs`, `private: true`
- description: "Offline license generator: .lr requests to signed .glic licenses, key pairs and history"
- author "Private Software", license `UNLICENSED`

**`build` section (electron-builder)**
- appId `tools.offline-licensing.keygen`
- productName `License Key Generator`
- output directory `../../release/keygen`
- files: `main.cjs`, `preload.cjs`, `window.cjs`, `keys.cjs`, `history.cjs`, `license-format.cjs`, `authority.cjs`, `verifier/**/*`, `ui/**/*`, `package.json`
- asar on; npm rebuild off
- win target `nsis`; artifact name `License-Key-Generator-Setup-${version}.${ext}`
- NSIS:
  - not one-click;
  - per-user (not per-machine);
  - the installation directory can be changed;
  - desktop and Start Menu shortcuts named "License Key Generator";
  - app data is kept on uninstall.
- `extraResources`: exactly one entry, from `../../authority/license-authority.json` to `authority/license-authority.json`.

---

## 14. Order of work

1. Create the layout, both manifests, `.npmrc`, `.gitignore` and the `.bat` file. Run `npm install`.
2. Write `license-format.cjs` and `verifier/verify-license.cjs`. They are pure and testable.
3. Write `keys.cjs`, `history.cjs` and `authority.cjs`.
4. Write the authority script and run `npm run authority:create` once. If the vendor gives you an existing `license-authority.json` instead, use that and skip this step; it keeps compatibility with the POS apps already deployed.
5. Write `window.cjs`, `preload.cjs` and `main.cjs`.
6. Write `ui/index.html`, `ui/style.css` and `ui/app.js`.
7. Write the unit tests and make `npm test` pass. The cross-project tests are skipped when the POS apps are absent.
8. Write the UI driver and the E2E tests, and run `node tests/ui-e2e.cjs`.
9. Write the README.
10. Check with `npm start`:
    - the window opens;
    - a key pair can be generated and saved;
    - a `.lr` made with `encryptRequest` and the authority public key can be uploaded;
    - a `.glic` can be generated, saved and verified.

**Before you finish, make sure:**
- no file contains leftover merge-conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`);
- every module loads with `require`.

---

## 15. README contents

1. The `.lr` → `.glic` workflow in three steps.
2. A table of the algorithms: request vs license, and where each private and public key lives.
3. What the POS apps check on every start.
4. A strong warning to back up `authority/license-authority.json`.
5. The run, test and build commands.
6. The key-pair form fields and the PowerShell command for reading the serial. Explain that any non-empty serial is accepted exactly as Windows reports it, placeholders included, and that only empty values or multi-line pastes are refused.
7. The two output files.
8. The list of v2 signed fields and how to use the verifier, with the advice to always pass a trusted public key.
9. Notes on legacy v1.
10. The history location and search.
11. A note that an older Manager/Studio/SDK system is kept in `legacy/` for reference only.

---

## 16. Non-negotiable rules

1. Private keys and secret codes never reach the renderer. The only exception is a key-pair entry's secret code that the user chooses to reveal.
2. Never verify a license with a public key read from inside that license. Always use the embedded or trusted key.
3. Everything signed or encrypted uses canonical JSON, and decrypted content must re-serialise to exactly the same bytes.
4. Unknown, extra, non-canonical or modified data is always rejected.
5. Serials have no placeholder filter. Any non-empty value without control characters is valid (at most 128 characters in the format module).
6. Every IPC handler checks that the sender is the trusted window.
7. No network, no runtime dependencies, no `innerHTML`.
8. Use the exact strings, constants, prefixes, byte layouts, file names and IDs given in this prompt.
