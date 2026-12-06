# Prompt: Build the "License Key Generator" (offline license system)

You are going to build a complete, working project from scratch. Read this entire prompt before writing anything. Follow every rule exactly: names, file paths, constants, byte layouts, error messages, UI labels and behaviours are all part of the requirements, not suggestions. Where this prompt gives an exact string, use it character for character. When something is not specified, pick the simplest secure option and stay consistent with the rest of the design.

---

## 1. What you are building

Build an **offline Windows desktop application** using **Electron**. Its product name is **License Key Generator**, version **2.1.0**. A software vendor (the "license administrator") uses it to issue licenses for two of the vendor's own point-of-sale products:

- **Doctor POS / Doctor Clinic**, identified everywhere by the app type string `doctor`
- **Market POS**, identified everywhere by the app type string `market`

The application never uses the network. It has three jobs:

1. **Main workflow: license request (`.lr`) to license (`.glic`).** The customer's POS application creates an encrypted one-line file called `license-request.lr` and the customer sends it to the vendor. The vendor opens it in this tool, which decrypts it, authenticates it and shows its fields. The vendor clicks "Generate License" and the tool produces an encrypted, digitally signed one-line file (`license-doctor.glic` or `license-market.glic`). That file only works on that customer's computer (motherboard serial number) and with that customer's APP ID. The customer imports it into their POS app once.
2. **Older workflow: per-customer key pairs (format `offline-license-v2`).** The vendor fills in a form and the tool creates a new Ed25519 key pair for that customer, producing a signed `public-key.txt` and a `private-key.txt` whose private key is encrypted with a secret code. This is kept for backwards compatibility.
3. **History.** Everything the tool generates is stored in an encrypted history file. The history is searchable, and any entry can be reopened and saved again.

The tool also offers a **"backend verifier"**: a standalone JavaScript file the vendor can export, which verifies the older key-pair licenses.

License enforcement does **not** happen in this tool. It happens inside the POS applications, which are separate projects. They share exactly one module with this tool, the license format module (section 6), which must be **byte-identical** in all three projects.

---

## 2. Technology rules

- Node.js **22.13 or newer**. Electron **42.11.3**, electron-builder **26.15.3**, playwright-core **1.63.0**. All three are **devDependencies** with exact versions (no `^`). The project has **no runtime dependencies at all**.
- All cryptography uses only Node's built-in `node:crypto`: Ed25519, X25519, HKDF-SHA256, AES-256-GCM, and PKCS#8 export encrypted with AES-256-CBC. Do not add any crypto library.
- Use **CommonJS**. Every source file uses the `.cjs` extension and starts with `'use strict'`. The one exception is the browser UI script, `ui/app.js`, which is a plain script tag (still `'use strict'`).
- The UI is plain HTML, CSS and vanilla JavaScript: no framework, no bundler, no external fonts or assets.
- Tests use `node:test` and `node:assert/strict`. UI and end-to-end tests use `playwright-core`'s `_electron` launcher.
- Code style is compact and readable: small modules, short functions, comments only where the reason is not obvious.

---

## 3. Folder layout

Create exactly this structure. The project root folder is `offline-license-system`.

- `package.json`: the root manifest (section 13)
- `.npmrc`: one line, `cache=.npm-cache`
- `.gitignore`: ignores `node_modules/`, `.npm-cache/`, `.electron-cache/`, `.builder-cache/`, `release/`, `apps/*/runtime/`, `test-results/`, `*.tmp`, `*.log`, `*.pem`, `*.vault`
- `START_KEY_GENERATOR.bat`: a Windows launcher that switches to its own folder, runs `npm.cmd start`, and pauses only if that fails
- `README.md`: user documentation (section 15)
- `apps/keygen/`: the Electron application itself
  - `package.json`: the app manifest and electron-builder configuration
  - `main.cjs`: the Electron main process
  - `window.cjs`: a factory for a hardened window
  - `preload.cjs`: the bridge that exposes the API to the page
  - `keys.cjs`: key-pair (v2) generation and input validation
  - `history.cjs`: the encrypted history store
  - `authority.cjs`: loads the vendor's private authority keys
  - `license-format.cjs`: the `.lr` and `.glic` formats (shared with the POS apps)
  - `verifier/verify-license.cjs`: the standalone verifier for v1 and v2 key-pair licenses
  - `ui/index.html`, `ui/app.js`, `ui/style.css`
- `authority/`
  - `license-authority.json`: the PRIVATE authority keys (created by the script, never written by hand)
  - `license-authority-public.json`: the public keys that the POS apps embed
- `scripts/create-authority-keys.cjs`: creates the authority keys once
- `tests/`
  - `keys.test.cjs`
  - `doctor-market-license.test.cjs`
  - `ui-driver.cjs`
  - `ui-e2e.cjs`
  - `cross-app-e2e.cjs`

---

## 4. Architecture and security model

There are two processes.

**Renderer (the page).** It runs sandboxed: `contextIsolation` on, `nodeIntegration` off, `sandbox` on, `webSecurity` on, spellcheck off. It can only call the functions the preload exposes as `window.keys`. It never sees private keys, the authority file, or anything it doesn't need to display.

**Main process.** It does all file access, all native dialogs, all cryptography and all history access. The authority private keys are loaded only here and never leave it.

### 4.1 Window hardening (`window.cjs`)

Export one function, `secureWindow({ entry, preload, title })`. It returns `{ window, trusted, load }`.

- Convert `entry` (the absolute path of `ui/index.html`) to a `file://` URL.
- On the default session:
  - deny every permission request and every permission check
  - cancel every web request whose protocol is not `file:`, `data:` or `devtools:`
- Create the BrowserWindow with these settings:
  - width 1320, height 920, minimum width 980, minimum height 720
  - the given title, `show: false`, background colour `#f3f5f9`, `autoHideMenuBar: true`
  - the security web preferences listed above, with the given preload
- Remove the menu. Deny every `window.open`. Prevent every navigation (`will-navigate`) and every webview attach (`will-attach-webview`).
- Show the window on `ready-to-show`.
- `trusted(event)` returns true only when all three hold: the IPC sender is this window's webContents, the sender frame is the main frame, and the frame URL equals the exact entry URL.
- `load()` loads the entry URL.

### 4.2 Main process (`main.cjs`)

- Call `app.setName('License Key Generator')`.
- If the environment variable `LICENSE_GENERATOR_USER_DATA` is set, set Electron's `userData` path to its resolved value. The tests use this to get an isolated profile.
- Take the single-instance lock. If it fails, quit. When a second instance starts, show and focus the existing window.
- When the app is ready:
  - create the History with file `<userData>/history.bin` and the safeStorage protector
  - read the history once, so the app fails early if it can't be opened
  - create the secure window titled "License Key Generator"
  - register the IPC handlers, then load the window
- If anything during startup throws, show an error box titled `License Key Generator could not start` with the error message, then quit.
- Quit when all windows are closed.

**IPC wrapper.** Every handler is registered on the channel `keys:<name>`. Each one first checks `trusted(event)` and throws `Untrusted window.` if that fails. It returns `{ ok: true, value }` on success and `{ ok: false, error }` on failure. The error is the message of an `InputError`, otherwise the error's own message, or `Unexpected error.` if there is none.

**Helpers.**
- `find(id)` returns the history entry with that ID, or throws `Key not found in history.`
- `saveFile(defaultName, content)` opens a save dialog (filter "Text", extension `txt`), writes the file and returns the path. If the dialog is cancelled it returns `null`.

**Handlers:**

| Channel | Behaviour |
|---|---|
| `keys:generate(input)` | Generate a v2 key pair from the form input (section 7), add it to history, return the full entry. |
| `keys:history()` | Return the history summary list (section 8). |
| `keys:get(id)` | Return the full entry. |
| `keys:save(id, which)` | `which` is `public`, `private` or `both`; anything else throws `Unknown file.` For `public` and `private`, open a save dialog with default name `<fileBase>-public-key.txt` or `<fileBase>-private-key.txt`. For `both`, open a folder picker titled `Choose a folder for both key files` (open directory, create directory allowed) and write `public-key.txt` and `private-key.txt` into it. If either file already exists, first show a warning box `This folder already has key files. Replace them?` with buttons Replace and Cancel (Cancel is the default and the cancel button); the detail text lists the existing paths. Return the path or folder, or `null` if cancelled. |
| `keys:saveVerifier()` | Save the contents of `verifier/verify-license.cjs` with default name `verify-license.cjs`. |
| `keys:openRequest()` | Load the authority lazily. Open a file dialog titled `Upload License Request (.lr)` with filters "License request" (`lr`) and "All files" (`*`). If cancelled, return `null`. Otherwise clear the pending request. The file must be a regular file of 1 to 16,384 bytes, or throw InputError `This file is not a license request (empty or too large).` Decrypt it with the authority's X25519 private key. On any decryption failure throw InputError `Rejected: this license request cannot be decrypted or authenticated. It is damaged, was modified, or was not created for this License Generator.` On success keep the decrypted request in memory as the "pending request" and return `{ fileName, request }`. |
| `keys:issueLicense()` | If there is no pending request, throw InputError `Upload a license request (.lr) first.` Otherwise issue a `.glic` with the authority's Ed25519 private key. Then **self-check it** by opening and verifying it exactly the way the customer's app will: with the authority public signing key, the request's app type, its APP ID, and its serial as the only serial. Clear the pending request, add a glic history entry (section 8) and return it. |
| `keys:saveGlic(id)` | The entry must be of kind `glic`, otherwise throw `This history entry is not a .glic license.` Open a save dialog titled `Save license` with the entry's file name as default name and filter "License" (`glic`). Write the license text followed by one newline, in UTF-8. Return the path or `null`. |
| `keys:authority()` | Return `{ signingPublicKey, encryptionPublicKey, createdAt }`. |

### 4.3 Preload (`preload.cjs`)

Expose a **frozen** object on `window.keys`. Each method simply invokes the matching channel: `generate(input)`, `history()`, `get(id)`, `save(id, which)`, `saveVerifier()`, `openRequest()`, `issueLicense()`, `saveGlic(id)`, `authority()`.

---

## 5. Authority keys

### 5.1 Creation script (`scripts/create-authority-keys.cjs`)

- Usage: `node scripts/create-authority-keys.cjs [output directory]`. The default output directory is `<repo>/authority`.
- If `license-authority.json` already exists there, print `Refusing to overwrite existing authority keys: <path>` and exit with code 1.
- Generate one **Ed25519** key pair (for signing) and one **X25519** key pair (for encryption). In each pair, store the public key as base64 of its SPKI DER encoding and the private key as an **unencrypted** PKCS#8 PEM string.
- Write `license-authority.json` as pretty JSON (2-space indent, trailing newline) with these fields: `format` = `offline-license-authority-v1`, `createdAt` (ISO time), `signing` (`publicKey` and `privateKey`), and `encryption` (`publicKey` and `privateKey`).
- Write `license-authority-public.json` with `format` = `offline-license-authority-public-v1`, `createdAt`, `signingPublicKey` and `encryptionPublicKey`.
- Open both files in exclusive-create mode so they can never be overwritten. Print the created paths and both public keys.

### 5.2 Loader (`authority.cjs`)

Export `candidates`, `loadAuthority` and `findAuthority`.

- **Search order:**
  1. the path in environment variable `LICENSE_AUTHORITY_FILE`, if set
  2. when the app is packaged, `<process.resourcesPath>/authority/license-authority.json`
  3. `<repo>/authority/license-authority.json` (two folders up from `apps/keygen`)
- `loadAuthority(file)` does the following, in order:
  - Parse the JSON. If that fails, throw `The license authority key file is missing or damaged: <file>`.
  - Require `format` to be `offline-license-authority-v1` and both `signing` and `encryption` to be present. Otherwise throw `Unsupported license authority key file: <file>`.
  - Load both private keys and derive each public key. If either derived key differs from the stored one, throw `The license authority key file is inconsistent: <file>`.
  - Return a frozen object with `file`, `createdAt`, `signingPrivateKey`, `encryptionPrivateKey`, `signingPublicKey` and `encryptionPublicKey`.
- `findAuthority(options)` loads the first candidate that exists. If none exists, it throws `The license authority key file (license-authority.json) was not found. Run scripts/create-authority-keys.cjs once, then rebuild.`

The private file is packaged into the installer only through electron-builder's `extraResources` (section 13). Losing it means no new licenses can ever be issued for existing POS builds. Leaking it means anyone can issue licenses. Replacing it requires rebuilding both POS apps with the new public keys.

---

## 6. The license format module (`license-format.cjs`) — the heart of the system

The top of this file must have a comment block stating that the file must be byte-identical in three places: this repo's `apps/keygen/license-format.cjs`, Doctor Clinic's `electron/license-format.cjs`, and Market POS's `electron/license-format.cjs`. The comment also summarises both formats.

### 6.1 Constants

- `VERSION` = 1
- `REQUEST_PREFIX` = `LR1.` and `LICENSE_PREFIX` = `GL1.`
- Request kind = `offline-license-request`. License kind = `offline-license`.
- HKDF info for requests = `offline-license/request/v1`. HKDF info for licenses = `offline-license/license/v1`.
- Signature context = `offline-license/signature/v1` followed by one newline character.
- Maximum line length = 16 × 1024 characters.
- `APP_TYPES` = frozen `['doctor', 'market']`. `MAX_NAME` = 120 (counted in Unicode code points).

### 6.2 Fields

- `COMMON_FIELDS`, in this order: `clientName`, `phone`, `appId`, `motherboardSerial`, `appType`, `dateCreated`.
- Request fields: for `doctor`, `clinicName` followed by the common fields; for `market`, just the common fields.
- License fields: `licenseId`, then the request fields, then `issuedAt`. A license object additionally carries `kind` and `v`.

### 6.3 Error type

`LicenseFormatError` extends Error. Its `name` is `LicenseFormatError`, it has a `code`, and for field errors it has a `fields` map of per-field messages.

### 6.4 Canonical JSON

`canonicalJson(value)` handles:
- null, strings and booleans the way `JSON.stringify` does
- numbers, which must be finite (otherwise throw)
- arrays, recursively
- objects, recursively, with keys sorted by code point and **no whitespace anywhere**

Any other type throws. Everything that is signed or encrypted is serialised this way.

### 6.5 Field rules

- **Banned code points**, which must never appear in text fields:
  - U+0000 to U+001F and U+007F to U+009F
  - U+2028 and U+2029
  - U+202A to U+202E and U+2066 to U+2069 (bidi controls)
  - U+FEFF

  Kurdish, Arabic and Latin letters, and the LRM/RLM marks, are allowed.
- **Names** (`cleanName`): apply NFC normalisation, trim, and collapse every run of whitespace to one space. The result must be 1 to 120 code points with no banned code points. Otherwise the value is invalid.
- **Phone** (`cleanPhone`): apply NFC normalisation and convert Arabic-Indic digits (U+0660 to U+0669) and Extended Arabic-Indic digits (U+06F0 to U+06F9) to 0–9. Trim and collapse whitespace. The result must match: optional `+`, a digit, then 4 to 29 characters each a digit, space, `(`, `)` or `-`.
- **Serial normalisation** (`normalizeSerial`): trim, then collapse runs of spaces or tabs to one space. A non-string becomes the empty string.
- **Placeholder serials** (compare in upper case): NONE, N/A, NA, NULL, NIL, UNKNOWN, DEFAULT, DEFAULT STRING, OEM, O.E.M., INVALID, EMPTY, TBD, TO BE FILLED BY O.E.M., TO BE FILLED BY OEM, NOT APPLICABLE, NOT SPECIFIED, NOT AVAILABLE, NOT DEFINED, SYSTEM SERIAL NUMBER, BASE BOARD SERIAL NUMBER, BASEBOARD SERIAL NUMBER, SERIAL NUMBER, SERIALNUMBER, CHASSIS SERIAL NUMBER, MB SERIAL NUMBER, 123456789, 0123456789, 1234567890, 12345678.
- **`usableSerial`** (the strict rule the POS apps use to prefer a good serial): the value has no line breaks, and it is a letter or digit followed by 2 to 63 characters from letters, digits, space, `.`, `_`, `-`, `/`. It must not be a placeholder. After removing whitespace and `. _ - /` it must be at least 3 characters and must not be one character repeated.
- **`acceptableSerial`** (the rule actually used for validation): any string of 1 to 128 characters with no control characters (U+0000 to U+001F and U+007F). This is deliberately loose, because some motherboards only report values like "Default string" and licensing must still work on them.
- **Timestamps** (`validTime`): exactly the pattern `YYYY-MM-DDTHH:mm:ss.sssZ`, and the value must round-trip unchanged through `new Date(value).toISOString()`.
- **License ID**: a lowercase UUID matching `8-4-4-4-12` hex, with version digit 1 to 8 and variant digit 8, 9, a or b.

**Per-field error messages:**

| Field | Message |
|---|---|
| clinicName | `Clinic name / doctor name is required (1-120 characters).` |
| clientName | `Client name is required (1-120 characters).` |
| phone | `Enter a valid phone number (digits, spaces, +, - or brackets).` |
| appId | `APP ID is required (1-120 characters).` |
| motherboardSerial | `The motherboard serial number of this computer could not be read.` |
| appType | `Unknown application type.` |
| dateCreated | `The creation date is not valid.` |

**`validateRequest(input)`** works through these steps:
1. Determine the app type.
2. Clean each field. `clinicName` is cleaned only for doctor; `appId` uses the name rules.
3. Collect the errors for any invalid fields.
4. If there are errors, throw code `FIELD_INVALID`. The message is all the field messages joined by spaces, and `fields` is the map.
5. Otherwise return a new object with the fields in the official order.

### 6.6 Key helpers

- `publicKeyOf(key, type)` accepts a base64 SPKI DER string, a public KeyObject, or a private KeyObject (whose public key is derived). The result must be a public key of the given type (`ed25519` or `x25519`), otherwise throw `KEY_INVALID` with `A <type> public key is required.`
- `privateKeyOf(key, type)` accepts a PEM string or a private KeyObject of the right type. Otherwise throw `KEY_INVALID` with `A <type> private key is required.`
- The raw 32-byte public key is the SPKI DER encoding with its first 12 bytes removed. For X25519 those 12 bytes are, in hex, `302a300506032b656e032100`. To rebuild an X25519 public key from raw bytes, put that prefix back.
- `spkiBase64(key)` returns base64 of the SPKI DER encoding.

### 6.7 Line decoding and AES-GCM

**Decoding a file line:**
- Accept a Buffer or a string.
- Strip a leading BOM and trim whitespace.
- Require the expected prefix and a length of at most 16 KB, otherwise throw `FILE_INVALID` `The file is not in the expected format.`
- After the prefix, the body must be only base64url characters (`A–Z a–z 0–9 _ -`). It must decode, and re-encoding the decoded bytes must reproduce exactly the same text. Otherwise throw `FILE_INVALID` `The file is damaged.`

**AES-GCM:**
- Sealing uses AES-256-GCM with a random 12-byte nonce and the given additional authenticated data (AAD). The output is nonce, then ciphertext, then the 16-byte tag.
- Opening returns null on any failure, and also when the input is shorter than 12 + 16 + 2 bytes.

**Parsing decrypted content:** the decrypted bytes must parse as a plain JSON object. Otherwise throw `FILE_INVALID` `The decrypted content is damaged.`

### 6.8 License request `.lr` (customer app to generator)

**`encryptRequest(fields, generatorEncryptionPublicKey)`:**
1. Validate the fields.
2. Generate a fresh ephemeral X25519 key pair and compute the X25519 shared secret with the generator's public key. If the shared secret is all zero bytes, throw `DECRYPT_FAILED`.
3. Derive the key: HKDF-SHA256 with input key material = the shared secret, salt = ephemeral raw public key followed by generator raw public key, info = the request info string, length 32.
4. The header is the single byte `0x01`.
5. AAD = the ASCII bytes of `LR1.`, then the header, then the ephemeral raw public key.
6. The plaintext is the UTF-8 canonical JSON of the request kind, `v: 1`, and all the fields.
7. The output is `LR1.` followed by base64url of: header, ephemeral raw public key (32 bytes), nonce (12), ciphertext, tag (16).

**`decryptRequest(text, generatorEncryptionPrivateKey)`:**
1. Decode the line.
2. Require at least 1 + 32 + 12 + 16 + 2 bytes and first byte = 1, otherwise throw `FILE_INVALID` `The file is not a supported license request.`
3. Rebuild the ephemeral public key and redo the key exchange. Failures throw `DECRYPT_FAILED` `The request cannot be decrypted.`
4. Open the GCM box with the same AAD. If that fails, throw `DECRYPT_FAILED` `The request cannot be decrypted or was modified.`
5. Parse the object. Require the right kind and `v`, otherwise throw `FILE_INVALID`.
6. Remove `kind` and `v` and validate the rest.
7. Re-serialise the validated fields canonically. The result must equal the decrypted plaintext byte for byte, otherwise throw `FIELD_INVALID` `The request contains unexpected or non-canonical fields.`
8. Return the fields as a frozen object.

### 6.9 License `.glic` (generator to customer app)

- **License encryption key:** HKDF-SHA256 with input key material = the UTF-8 canonical JSON of the two-element array `[motherboardSerial, appId]`, salt = a random 16-byte salt, info = the license info string, length 32. The file is therefore unreadable on any other computer or with any other APP ID.
- **Signed message:** the signature context string followed by the canonical JSON of the license object, in UTF-8.
- **`validateLicense(license)`:**
  - It must be an object with the license kind and `v` = 1, and a known app type.
  - It must have **exactly** the keys `kind`, `v` and the license fields: nothing missing, nothing extra.
  - It needs a valid license ID and `issuedAt`.
  - Its request fields must pass `validateRequest` **and already be in normalised form**.
  - Any failure throws `FIELD_INVALID`.
- **`issueLicense(request, signingPrivateKey, { now, licenseId })`** (the defaults are the current time and a random UUID):
  1. Validate the request.
  2. Build the license: kind, `v`, `licenseId`, the fields, and `issuedAt` = `now` as an ISO string. Validate it.
  3. Sign it with Ed25519; the signature is base64.
  4. The plaintext is the canonical JSON of `{ license, signature }`.
  5. The header is `0x01`. AAD = `GL1.`, then the header, then the salt.
  6. The output text is `GL1.` followed by base64url of: header, salt (16), nonce (12), ciphertext, tag (16).
  7. Return the text and the frozen license.
- **`openLicense(text, { verificationKey, appType, appId, serials })`:** the customer apps run this on every start, and the generator runs it as its self-check.
  1. The verification key must be Ed25519.
  2. Decode the line. Require the minimum size and version byte, otherwise throw `FILE_INVALID`.
  3. Normalise the candidate serials, keep the acceptable ones, and remove duplicates. If none are left, throw `HARDWARE_UNAVAILABLE`.
  4. If `appId` is missing, throw `APP_ID_MISMATCH`.
  5. Try to decrypt with each candidate serial in turn. If none works, throw `DECRYPT_FAILED` `The license cannot be decrypted (other computer, other APP ID, damaged or modified).`
  6. Parse the content. It must have exactly the keys `license` and `signature`.
  7. The signature must be standard base64 decoding to exactly 64 bytes, otherwise throw `SIGNATURE_INVALID`.
  8. Validate the license.
  9. Verify the Ed25519 signature with the **given verification key** (never a key from inside a file). Failure throws `SIGNATURE_INVALID`.
  10. The whole object must re-serialise canonically to exactly the plaintext.
  11. Then check the app type (`APP_TYPE_MISMATCH`), the APP ID (`APP_ID_MISMATCH`) and that the license serial is one of the candidates (`HARDWARE_MISMATCH`).
  12. Return a frozen copy of the license.

**Exports:** `VERSION`, `REQUEST_PREFIX`, `LICENSE_PREFIX`, `APP_TYPES`, `MAX_NAME`, `COMMON_FIELDS`, `FIELD_MESSAGES`, `LicenseFormatError`, `canonicalJson`, `requestFields`, `licenseFields`, `cleanName`, `cleanPhone`, `normalizeSerial`, `usableSerial`, `acceptableSerial`, `validTime`, `validateRequest`, `encryptRequest`, `decryptRequest`, `issueLicense`, `openLicense`, `publicKeyOf`, `privateKeyOf`, `spkiBase64`.

---

## 7. The older key-pair format (`keys.cjs` and `verifier/verify-license.cjs`)

### 7.1 Verifier (`verifier/verify-license.cjs`)

This file must be standalone, using only Node built-ins, because users export it and drop it into their backends. Its header comment explains both formats and warns that without a trusted public key, verification only proves the file is internally consistent.

- **Constants:**
  - `FORMAT_V1` = `offline-license-v1` and `FORMAT_V2` = `offline-license-v2`; `FORMAT` = v2.
  - `APP_TYPES` = doctor and market.
  - `DETAILS` = `id`, `name`, `appType`, `phone`, `date`, `createdAt`, `motherboardSerial`.
  - `SIGNED_FIELDS` = `format`, then the details, then `publicKey`.
  - The maximum file size is 64 KB.
- **`LicenseError`** has a `code`. Its `name` is `LicenseError`.
- It has its own `canonicalJson`, identical in behaviour to the one in section 6.4.
- **`signedPayload(license)`** picks out the signed fields. Each must be a non-empty string, otherwise throw `FIELD_MISSING` `License field "<field>" is missing or empty.` The format must be v2, otherwise throw `FORMAT_UNSUPPORTED`. **`signedBytes`** is the UTF-8 canonical JSON of that payload.
- **The legacy v1 message** is the UTF-8 `JSON.stringify` of the array: format, id, name, appType, phone, date, createdAt, publicKey, secretCode.
- **Public key input** accepts a KeyObject, a PEM string, a base64 SPKI DER string, or a Buffer. Anything else throws `KEY_INVALID` `The <label> is not a valid public key.`
- **Parsing:** an object is accepted as is. Text must be non-empty and within the size limit; a leading BOM is removed and the text must be valid JSON. Failures throw `FILE_INVALID`.
- **`verifyLicense({ publicLicense, trustedPublicKey, secretCode })`** works through these steps:
  1. Parse the file. It must be an object with `kind` = `public`, and its format must be v1 or v2 (otherwise `FORMAT_UNSUPPORTED` `Unknown license format: …`).
  2. The signature must be base64 decoding to 64 bytes, otherwise `SIGNATURE_INVALID` `The signature is missing or damaged.`
  3. A `publicKey` must be present. The embedded key must be Ed25519, otherwise `KEY_INVALID` `Only Ed25519 licenses are supported.`
  4. If a trusted key is given, it must equal the embedded key, otherwise `WRONG_KEY` `This license was not signed by the expected key.`
  5. For v2, any key other than the signed fields, `kind` and `signature` throws `FILE_INVALID` `The license contains unsigned fields: …`.
  6. For v1, the six basic details are required, and the secret code is required (`SECRET_REQUIRED` `Legacy v1 licenses can only be verified with their secret code.`).
  7. Verify the signature. Failure throws `SIGNATURE_INVALID` `Invalid signature: the license was modified or signed by a different key.`
  8. An unknown app type throws `FILE_INVALID`.
  9. Return a frozen object: the format, each detail (or null), and the public key.
- **Exports:** `FORMAT`, `FORMAT_V1`, `FORMAT_V2`, `APP_TYPES`, `DETAILS`, `SIGNED_FIELDS`, `LicenseError`, `canonicalJson`, `signedPayload`, `signedBytes`, `verifyLicense`.

### 7.2 Generation (`keys.cjs`)

`InputError` is a plain subclass of Error.

**Input validation** (`validate`). Every problem found is collected, and all the messages are thrown together, joined by spaces, as one `InputError`.

| Field | Rule | Error message |
|---|---|---|
| Name | NFC normalisation, trimmed, whitespace collapsed; 1–120 characters, no control characters | `Name is required (up to 120 characters).` |
| App type | doctor or market | `Choose an app type: Doctor or Market.` |
| Phone | trimmed; matches the phone pattern from section 6.5 | `Enter a valid phone number (digits, spaces, +, - or brackets).` |
| Date | `YYYY-MM-DD`, a real calendar date (it must round-trip as UTC midnight) | `Enter a valid date.` |
| Secret code | 4–256 characters, no control characters | `Secret code is required (4–256 characters).` |
| Motherboard serial | see the steps below | see the steps below |

The motherboard serial is processed like this:
1. Trim it. If it contains line breaks, keep it as it is so that it fails; otherwise collapse spaces and tabs.
2. If it is empty: `Motherboard serial number is required.`
3. If it doesn't match the strict pattern from `usableSerial`: `Motherboard serial number must be 3–64 characters: letters, digits, spaces, . _ - /`
4. If it is a placeholder, too short after removing separators, or one repeated character: `"<serial>" is a placeholder, not a real motherboard serial number.`

Export the serial check on its own as `serialProblem(serial)`, which returns the message or null.

**`generate(input, { now, id, keyPair })`** (`keyPair` exists only as a test hook):
1. Validate the input, then separate the secret code from the other fields.
2. Generate an Ed25519 key pair. The public key in base64 SPKI DER form is called `publicKey` below.
3. Build `details`: `id` (a random UUID), `name`, `appType`, `phone`, `date`, `createdAt` (now as ISO), `motherboardSerial`.
4. The public license is: `format` = v2, `kind` = `public`, the details, and `publicKey`. Add `signature`: the Ed25519 signature over `signedBytes`, in base64.
5. The private key is exported as PKCS#8 PEM, encrypted with `aes-256-cbc` using the secret code as passphrase.
6. The public text is the license as pretty JSON (2-space indent) plus a newline. The private text is pretty JSON of `format`, `kind` = `private`, the details, `publicKey` and `privateKey`, plus a newline. **The secret code is never written to either file.**
7. Self-check: verify the public text against its own key, and unlock the private text with the secret code.
8. Return `format`, the details, `secretCode`, `publicText` and `privateText`. This is the full history entry.

**`unlockPrivateKey(privateText, secretCode)`:**
- The text must be JSON (otherwise `Private key file is not valid JSON.`) and must be a private file (otherwise `This is not a private key file.`).
- Decrypting the key with the code may fail; then throw `Wrong secret code, or the private key is damaged.`
- The derived public key must match the recorded one, otherwise throw `Private key does not match its recorded public key.`
- Return the private key and the public key.

**`fileBase(entry)`:** lower-case the name, replace every run of non-alphanumeric characters with `-`, trim leading and trailing dashes, and cut to 40 characters. If nothing is left, use `customer`. Return `<slug>-<appType>-<date>`.

**Exports:** `InputError`, `validate`, `generate`, `unlockPrivateKey`, `fileBase`, `serialProblem`.

---

## 8. History (`history.cjs`)

- `class History({ file, protector })`.
  - `read()` returns an empty list if the file doesn't exist. Otherwise it decrypts the file with the protector and requires an array. On any failure it throws `History file is damaged or belongs to another Windows account: <file>`.
  - `write(entries)` creates the folder if needed, writes to a temporary file named `<file>.<uuid>.tmp`, then renames it over the real file (an atomic write).
  - `add(entry)` puts the newest entry first, saves, and returns the entry. `get(id)` returns the entry or null.
  - `list()` returns only summary fields: `id`, `name`, `appType`, `phone`, `date`, `createdAt`, `motherboardSerial` (or null), `format` (default `offline-license-v1`), `kind` (`glic` if the entry is a glic license, otherwise `keypair`), `appId`, `clientName` and `clinicName` (each or null). It **never** returns secrets, keys or file text.
- `plainProtector` stores unencrypted JSON. It is for tests only.
- `safeStorageProtector(safeStorage)` throws `Windows protected storage is unavailable.` when encryption is unavailable. Otherwise it seals with `safeStorage.encryptString(JSON)` and opens with `decryptString`. This is Windows DPAPI, so the file is bound to the Windows user account.
- The file location is `%APPDATA%\License Key Generator\history.bin`.
- **A glic history entry** contains:
  - `kind` = `glic`, `format` = `offline-license-glic-v1`
  - `id` = the license ID, `name` = the APP ID, `appType`, `phone`
  - `date` = the first 10 characters of `dateCreated`, `createdAt` = `issuedAt`
  - `motherboardSerial`, `appId`, `clientName`, `clinicName` (or null), `dateCreated`
  - `fileName` = `license-<appType>.glic`
  - `glicText`

---

## 9. User interface

### 9.1 `ui/index.html`

- An English document with UTF-8 charset, a viewport meta tag, and the title "License Key Generator". It links `style.css` and loads `app.js` at the end of the body.
- **Content Security Policy meta tag**, exactly: `default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'`
- **Header** (`.topbar`):
  - heading "License Key Generator"
  - muted subtitle "Creates a matching public / private key pair for each customer. Works fully offline."
  - secondary button `#save-verifier` with the text "Save backend verifier (.cjs)"
- **Notice bar** `#message`: class `notice`, `role="status"`, hidden at first.
- **Main area** `main.layout`, made of a left `.column` and a right history card.

**Left column, card 1** (`section.card#lr-card`, with `data-testid="lr-card"`):
- A header row (`.result-head`) with the title "License request → license (.lr → .glic)" and a tag "Doctor POS · Market POS".
- A lead paragraph: "Upload the encrypted **license-request.lr** the customer created. It is decrypted and authenticated here, then a signed **.glic** license is generated for exactly that computer and APP ID."
- Primary button `#upload-lr` with the text "Upload License Request (.lr)".
- Hidden block `#lr-details`:
  - a line "Request file: `<#lr-file, monospace>` · decrypted and authenticated" (the last part in green)
  - a wide details list with these labels and value IDs:

    | Label | Value ID | Notes |
    |---|---|---|
    | "Clinic Name / Doctor Name" (label ID `lr-clinic-label`) | `#lr-clinicName` | `dir="auto"` |
    | "Client Name" | `#lr-clientName` | `dir="auto"` |
    | "Phone" | `#lr-phone` | `dir="ltr"` |
    | "APP ID" | `#lr-appId` | `dir="auto"` |
    | "Motherboard Serial Number" | `#lr-motherboardSerial` | monospace |
    | "App Type" | `#lr-appType` | |
    | "Date Created" | `#lr-dateCreated` | |

  - a full-width primary button `#issue-glic` with the text "Generate License"
- Hidden block `#glic-result`:
  - a header with `#glic-title` (`dir="auto"`) and the tag `#glic-type`
  - a details list: Clinic Name / Doctor Name (`#g-clinic-label`, `#g-clinicName`), Client Name (`#g-clientName`), Phone (`#g-phone`), APP ID (`#g-appId`), Motherboard Serial Number (`#g-serial`), Date Created (`#g-dateCreated`), Issued (`#g-issued`), License ID (`#g-id`)
  - primary button `#save-glic` with the text "Save license file (.glic)"
  - a label showing the file name (`#glic-file-label`, default "license.glic") with the hint "Signed with the License Generator's private key and encrypted. Send this file to the customer.", and a read-only 4-row textarea `#glic-text`
- Give these elements `data-testid` attributes equal to their IDs: `upload-lr`, `lr-details`, every `lr-*` value field, `issue-glic`, `glic-result`, `save-glic`, `glic-text`.

**Left column, card 2** ("New key pair", with a tag "previous format"): a form `#form` with `novalidate`, containing:
- "Name": input `#name`, max length 120
- "App type": select `#appType` with options doctor ("Doctor") and market ("Market")
- "Phone number": tel input `#phone`, max length 30
- "Date": date input `#date`
- "Secret code": password input `#secretCode`, max length 256, next to a small secondary button marked `data-toggle="secretCode"` with the text "Show". Hint: "Encrypts the private key. The backend needs this same code to unlock it."
- "Motherboard Serial Number": input `#motherboardSerial`, max length 64, spellcheck off. Hint: "On the customer's PC run: `Get-CimInstance Win32_BaseBoard | Select-Object SerialNumber`"
- a full-width primary submit button `#generate` with the text "Generate keys"

All inputs have autocomplete off.

**Left column, card 3** (`#result`, hidden): the key-pair result.
- A header with `#result-title` and the tag `#result-type`.
- A details list: Name (`#r-name`), Phone (`#r-phone`), Date (`#r-date`), Motherboard serial (`#r-serial`), Created (`#r-created`), Secret code (`#r-secret` showing "••••••••", with a link-style button `#r-secret-toggle` reading "Show"), License ID (`#r-id`), Format (`#r-format`).
- Buttons `#save-public` "Save public key" (primary), `#save-private` "Save private key", `#save-both` "Save both to folder".
- Two read-only 7-row textareas:
  - `#r-public`, labelled "public-key.txt", hint "Give this to the customer / place it next to the app."
  - `#r-private`, labelled "private-key.txt", hint "Goes inside the app backend. Encrypted with the secret code."

**Right column** (`section.card.history`):
- A header "History" with a muted count `#count`.
- Search input `#search` with placeholder "Search name, phone, type, date, serial or license ID…".
- List `ul#history-list`.
- Paragraph `#history-empty` with the text "Nothing generated yet."

### 9.2 `ui/app.js` behaviour

- **Notices:** `show(text, kind)` displays the message with class `notice ok` or `notice error` and hides it after 5 seconds (ok) or 9 seconds (error). Each new message resets the timer.
- **API calls:** `call(promise)` awaits the IPC result. On error it shows the error and returns `undefined`; otherwise it returns the value.
- **Dates:** "today" is the local date as YYYY-MM-DD. Timestamps are shown with `toLocaleString()`. App type labels are "Doctor" and "Market"; long labels are "Doctor POS" and "Market POS".
- **All text goes into the page with `textContent`, never `innerHTML`.**
- **History list:**
  - The search box filters (case-insensitive) on a combined string of: name, phone, date, app type and its label, serial, ID, APP ID, client name, clinic name, and "glic license" or "key pair".
  - Each item is a button with class `history-item`, plus `active` when it is the entry currently open. The button contains:
    - a row with the name in bold (`dir="auto"`) and a tag with class `tag <appType>` showing the label, plus " · .glic" for glic entries
    - a muted line "`<phone> · <date> · created <local time>`"
    - a muted monospace line "Serial: `<serial or '— (older license)'>`"
  - Clicking an item fetches the full entry and opens the matching view: glic entries in the license card, key pairs in the result card.
  - The count reads "`N generated`", or nothing when the history is empty. The empty paragraph is shown when no items match; it reads "No matches." if the history has entries, otherwise "Nothing generated yet."
- **Upload:** clicking upload calls `openRequest`.
  - If the request was rejected (undefined), hide the details block.
  - If the dialog was cancelled (null), do nothing.
  - Otherwise: hide the license result, show the details, and fill them in. The clinic label and value are shown only for doctor. App type is shown as "`doctor (Doctor POS)`". Date is shown as "`<local time> (<ISO>)`". Enable the generate button and show "License request decrypted and authenticated."
- **Generate License:** disable the button and call `issueLicense`. On failure, re-enable it. On success: hide the details, show "License generated, signed and added to history.", reload the history, and show the license view with:
  - title = APP ID, and the type tag
  - the fields
  - Date Created and Issued in local time
  - the license ID, the file name label, and the license text in the textarea

  Then scroll the license card into view smoothly.
- **Save license:** call `saveGlic` for the current glic entry and show "Saved to `<path>`".
- **Form submit:**
  1. Prevent the default action. Disable the button and change its text to "Generating…".
  2. Call `generate` with all six values.
  3. On success: show "Key pair generated and added to history.", reset the form, set the date back to today, reload the history, and show the result card.
  4. Always restore the button afterwards.
- **Showing a key pair:**
  - Fill every field. If there is no serial, show "— (older license, no serial)". If there is no format, show `offline-license-v1`.
  - Reset the secret display to dots with "Show". Fill both textareas.
  - Re-render the history so the active item is highlighted, and scroll smoothly to the card.
- **Toggles:**
  - Every `[data-toggle]` button switches its input between password and text, and its own text between "Show" and "Hide".
  - The secret toggle in the result card shows the real secret code from the current entry, or dots again.
- **Save buttons:** `save(which)` works only for non-glic entries and shows "Saved to …". The verifier button shows "Verifier saved to …".
- **On load:** set the date field to today and load the history.

### 9.3 `ui/style.css` (the look)

- **Base:** font family "Segoe UI", Inter, sans-serif; 14px; text colour `#1f2a3d`; background `#f3f5f9`. Use `box-sizing: border-box` everywhere. The body has padding 24px 28px 40px.
- **Headings:** h1 24px with letter spacing -0.4px; h2 16px.
- **Shared classes:**
  - `.muted`: `#6f7b90`
  - `.small-text`: 12px
  - `.mono`: Consolas or "Cascadia Mono"
  - inline `code`: 11px on `#f1f3f8`, with `user-select: all`
- **Buttons:** radius 8px, padding 10px 14px, weight 600. Disabled buttons have opacity 0.5; hovering darkens slightly with a brightness filter.
  - `.primary`: `#263c67` with white text
  - `.secondary`: white with text `#2f4466` and a 1px border `#d5dce8`
  - `.small`, `.full` (100% width) and `.link` (text-style button in `#3b5b91`) variants
- **Labels:** block, 12px, weight 650. A `small` inside a label is the hint text: block, colour `#7b879b`.
- **Inputs, selects and textareas:** full width, padding 10px 12px, 1px border `#d5dce8`, radius 7px. On focus the border becomes `#7489bc` with a 3px `#eef1ff` ring. Textareas are monospace at 11.5px on `#f8f9fc`, resizable vertically.
- **Layout:**
  - `.topbar` is a flex row with the content spread apart.
  - `.layout` is a grid with columns `minmax(380px, 1fr)` and `minmax(320px, 420px)` and a 20px gap.
  - `.card` is white with a 1px border `#e1e6ef`, radius 12px and padding 22px.
- **Notice:** sticky at the top (8px). The `ok` variant is `#e7f6ee` with text `#18633d`; the `error` variant is `#fdecec` with text `#9b2222`.
- **Tags:** pill shape, 11px, bold, on `#eef1f6`. Doctor tags are `#e6f0fd` with text `#24589c`; market tags are `#fdf1e2` with text `#94591a`.
- **Details lists:** a grid with a 110px label column, or 190px for the `.wide` variant. Values break long words.
- **History card:** sticky at the top (20px), with a maximum height of the viewport minus 140px. The list scrolls. Items are on `#f8f9fc`; the active item is on `#eef1ff` with border `#7489bc`.
- **Narrow windows:** below 900px the layout becomes one column and the history card stops being sticky.
- The details and license result blocks have a top border and spacing to separate them from the content above.

---

## 10. The POS applications (separate projects — context, and what the tests expect)

Each POS app keeps an identical copy of `license-format.cjs` plus a licensing module in its `electron` folder: `license.js` for Doctor Clinic and `license.cjs` for Market POS. That module runs only in the Electron main process and exports:

- **`APP_TYPE`:** the hardcoded `'doctor'` or `'market'`.
- **`AUTHORITY`:** a frozen object with `signingPublicKey` and `encryptionPublicKey`, copied from `license-authority-public.json`.
- **`readMotherboardSerials()`:** reads `Win32_BaseBoard.SerialNumber` fresh on every call, through PowerShell (CIM, falling back to WMI) and then WMIC as a last resort. Results are never cached.
- **`createRequest(details, serials, now)`:** builds the request fields (the user supplies the text fields; the app sets the serial, app type and creation date itself) and returns `{ fields, text }`, where `text` is the encrypted `.lr`.
- **`verifyLicense(text, { appId, serials, verificationKey })`:** calls `openLicense`. The verification key defaults to the embedded signing key.

The app checks its license on every start. On any failure it shows only "Error, please contact the system owner." The tests in this repo look for those projects next to this repo, at `../clinic-management-system - Copy/clinic-management-system - Copy/electron` and `../supermarket-pos/electron`, and **skip** the cross-project tests when they are missing. You do not need to build the POS apps.

---

## 11. Tests

### 11.1 `tests/keys.test.cjs` (unit tests for key pairs)

Use sample input with name `drust`, app type market, phone `07703227250`, date `2026-11-04`, secret `market-secret-01` and serial `240436933507176`. The tests must prove that:

- The exported files contain every field, verify correctly, use format v2, and contain an encrypted PEM (`BEGIN ENCRYPTED PRIVATE KEY`). The public key is the same in both files.
- The signed payload is exactly the canonical JSON of all signed fields.
- Changing any single signed field, even only letter case or adding a trailing space, gives `SIGNATURE_INVALID`. This holds both with and without a trusted key.
- Changing the format gives `SECRET_REQUIRED` for v1 without a secret, `SIGNATURE_INVALID` for v1 with the secret, and `FORMAT_UNSUPPORTED` for v3 or a missing format.
- A substituted public key gives `WRONG_KEY` with a trusted key and `SIGNATURE_INVALID` without one; garbage keys give `KEY_INVALID`.
- A corrupted, short or missing signature gives `SIGNATURE_INVALID`. Missing, empty or non-string fields give `FIELD_MISSING`. An extra field (for example `expires`) gives `FILE_INVALID`, and so does `kind` = `private`. Empty or invalid JSON also gives `FILE_INVALID`.
- Serial validation rejects placeholders, multi-line pastes, repeated characters and bad characters, and accepts real serials.
- The other input validation rules still apply.
- Unicode and special-character names sign and verify, and changing their normalisation (NFC to NFD) breaks the signature.
- Files written to disk and read back still verify, and the history (using the plain protector in a temp folder) matches the exported files.
- The right secret unlocks the private key and a wrong secret fails safely.
- Legacy v1 licenses are handled explicitly: they need the secret code and are never treated as v2.

### 11.2 `tests/doctor-market-license.test.cjs` (`.lr` / `.glic`)

The tests must prove that:

- The authority file has a consistent Ed25519 pair and X25519 pair, and its public keys match `license-authority-public.json`. An inconsistent or damaged authority file is refused.
- The build configuration packages the format module and the authority loader, and its `extraResources` is exactly the one entry from section 13.
- For each POS app, when present: its format module is byte-identical to this repo's, its `APP_TYPE` is correct, and its embedded keys equal the authority public keys. A request created by the app (with Kurdish sample data such as clinic `کلینیکی شیفا`, client `ئاراس`, phone `07501234567`, serial `MB-TEST-240436`) decrypts in the generator to exactly the same fields; `clinicName` is present only for doctor; the issued license verifies in the app; and it fails with another serial, another APP ID or another app type.
- `decryptRequest` rejects modified, truncated, foreign-key and malformed requests.
- A placeholder serial "Default string" still works end to end, but the license only opens with that exact serial.
- Issued licenses are a single line, contain no readable plaintext, and are stored in the history.

### 11.3 UI and end-to-end tests

- **`tests/ui-driver.cjs`** launches the generator with Playwright's `_electron`, either from source (the electron binary with `apps/keygen` as argument) or from a packaged exe. It uses an isolated `LICENSE_GENERATOR_USER_DATA` and removes `ELECTRON_RUN_AS_NODE` and `LICENSE_AUTHORITY_FILE` from the environment. Native dialogs can't be clicked, so it answers them by replacing `dialog.showOpenDialog` and `dialog.showSaveDialog` inside the main process using `app.evaluate`. It exports:
  - `launchGenerator(exe, userData)`, which waits for `#upload-lr`
  - `uploadRequest`, which returns the shown fields or the error notice
  - `generateAndSave`, which clicks generate, saves, and returns the file text and the textarea text
  - `answerOpen` and `answerSave`
- **`tests/ui-e2e.cjs [exe]`** drives the real window through valid and invalid requests and checks the output with `openLicense`.
- **`tests/cross-app-e2e.cjs`** drives packaged Doctor → Generator → Doctor and Market → Generator → Market. The generator exe defaults to `release/keygen/win-unpacked/License Key Generator.exe` and can be overridden with `GENERATOR_EXE`. It prints a pass/fail list and sets the exit code.

---

## 12. Startup flow summary

When the app starts:
1. Open the history.
2. Create the window.
3. Register the IPC handlers.
4. Load the page.

The authority keys are loaded lazily, the first time a `.lr`/`.glic` action or `authority()` is used. Errors from that appear as red notices, not crashes.

---

## 13. Manifests and build

**Root `package.json`:**
- name `offline-license-system`, version `2.1.0`, private
- description "Offline license key pair generator with history, plus a backend verifier"
- engines: node `>=22.13`
- devDependencies as in section 2
- scripts:

| Script | Command |
|---|---|
| `start` | `electron apps/keygen` |
| `test` | `node --test tests/keys.test.cjs tests/doctor-market-license.test.cjs` |
| `build` | `electron-builder --projectDir apps/keygen --win nsis --x64` |
| `authority:create` | `node scripts/create-authority-keys.cjs` |

**`apps/keygen/package.json`:**
- name `license-key-generator`, version `2.1.0`, main `main.cjs`, private
- description "Offline license generator: .lr requests to signed .glic licenses, key pairs and history"
- author "Private Software", license `UNLICENSED`
- `build` (electron-builder) settings:
  - appId `tools.offline-licensing.keygen`, productName `License Key Generator`, output folder `../../release/keygen`
  - files: `main.cjs`, `preload.cjs`, `window.cjs`, `keys.cjs`, `history.cjs`, `license-format.cjs`, `authority.cjs`, `verifier/**/*`, `ui/**/*`, `package.json`
  - asar on, npm rebuild off
  - Windows target `nsis`, artifact name `License-Key-Generator-Setup-${version}.${ext}`
  - NSIS options: not one-click, per user (not per machine), installation folder can be changed, desktop shortcut and Start menu shortcut named "License Key Generator", app data kept on uninstall
  - `extraResources`: exactly one entry, from `../../authority/license-authority.json` to `authority/license-authority.json`

---

## 14. Step-by-step order of work

1. Create the folder layout, both manifests, `.npmrc`, `.gitignore` and the `.bat` launcher. Run `npm install`.
2. Write `license-format.cjs` and `verifier/verify-license.cjs` first. They are pure and testable.
3. Write `keys.cjs`, `history.cjs` and `authority.cjs`.
4. Write the authority key script and run `npm run authority:create` once.
5. Write `window.cjs`, `preload.cjs` and `main.cjs`.
6. Write `ui/index.html`, `ui/style.css` and `ui/app.js`.
7. Write the unit tests and make `npm test` pass. The cross-project tests are skipped when the POS apps are absent.
8. Write the UI driver and the end-to-end tests, and run `node tests/ui-e2e.cjs`.
9. Write the README.
10. Check with `npm start` that the window opens, a key pair can be generated and saved, a `.lr` made with `encryptRequest` and the authority public key can be uploaded, and a `.glic` can be generated, saved and verified.

## 15. README contents

Write a README covering:
- the `.lr` → `.glic` workflow in 3 steps
- the algorithm table (request vs license: algorithm, where the private key lives, where the public key lives)
- what the POS apps check on every start
- a strong warning to back up `authority/license-authority.json`
- the run, test and build commands
- the key-pair form fields and how to get the serial with PowerShell
- the two output files
- the v2 signed field list and verifier usage, including the advice to always pass a trusted public key
- legacy v1 notes
- the history location and search
- a note that an older Manager/Studio/SDK system lives in `legacy/` for reference only

## 16. Non-negotiable rules (re-read before finishing)

- Private keys and secret codes never reach the renderer, except the secret code of a key-pair history entry that the user chooses to reveal.
- Never trust a public key that was read from inside a license file to verify that file. Always use the embedded or trusted key.
- Everything signed or encrypted uses canonical JSON. Decrypted content must re-serialise to exactly the same bytes.
- Unknown fields, extra fields, non-canonical fields and modified bytes must all be rejected.
- Every handler checks that the sender is the trusted window.
- Use no network, no runtime dependencies, and no `innerHTML`.
- Use the exact strings, constants, prefixes, byte layouts, file names and IDs given in this prompt.
