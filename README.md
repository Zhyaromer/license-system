# License Key Generator

## Doctor POS / Market POS licenses: `.lr` → `.glic` (current workflow)

1. The customer's application (Doctor Clinic or Market POS, Real Database mode) creates an encrypted
   one-line **`license-request.lr`** and the customer sends it to you.
2. Here: **Upload License Request (.lr)**. It is decrypted and authenticated; a damaged or modified
   request is rejected. All fields are shown: Clinic Name / Doctor Name (Doctor only), Client Name,
   Phone, APP ID, Motherboard Serial Number, App Type, Date Created.
3. **Generate License** → **Save license file (.glic)** (`license-doctor.glic` / `license-market.glic`).
   Send it back; the customer imports it once. Issued licenses are kept in the encrypted history.

Formats: `apps/keygen/license-format.cjs` (byte-identical copy in both applications).

| | Algorithm | Private key | Public key |
|---|---|---|---|
| `.lr` request | ephemeral X25519 + HKDF-SHA256 + AES-256-GCM | License Generator only | embedded in both apps |
| `.glic` license | Ed25519 signature over every field, then AES-256-GCM (key from motherboard serial + APP ID) | License Generator only | embedded in both apps |

The applications check on **every start** (in the Electron main process): decryption, signature with the
embedded key, all fields, hardcoded app type (`doctor` / `market`), APP ID from their protected
configuration, and the motherboard serial read fresh from Windows. Any failure shows only
"Error, please contact the system owner."

### Authority keys — back them up

`authority/license-authority.json` holds the two **private** keys. It was created once with
`npm run authority:create` (which refuses to overwrite) and is packaged into this generator only.
`authority/license-authority-public.json` holds the public keys embedded in the applications.
Keep an offline backup of `license-authority.json`. If it is lost, no new licenses can be issued for the
existing application builds; if it leaks, anyone can issue licenses. Replacing it requires rebuilding
Doctor Clinic and Market POS with the new public keys.

Tests: `npm test`, `node tests/ui-e2e.cjs [exe]` (generator window), `node tests/cross-app-e2e.cjs`
(packaged Doctor → Generator → Doctor and Market → Generator → Market).

## Previous key-pair format (`offline-license-v2`)

The original key-pair generator below is unchanged and still available.

Offline tool that creates a signed license (public / private key pair) per customer,
plus a history of everything generated. It only generates and exports licenses;
activation and enforcement are implemented separately in each app (Market POS, Doctor POS).

## Run

```
START_KEY_GENERATOR.bat        (or: npm start)
npm test                       run the tests
npm run build                  portable .exe in release/keygen
```

## Generate

Fill in **Name, App type (Doctor / Market), Phone number, Date, Secret code, Motherboard Serial Number**
→ *Generate keys*.

Get the motherboard serial on the customer's PC with:

```powershell
Get-CimInstance Win32_BaseBoard | Select-Object SerialNumber
```

Paste only the value. Placeholders such as `To be filled by O.E.M.`, `Default string`, `0000…`
and multi-line pastes are rejected.

| File | Contains |
|---|---|
| `public-key.txt` | All license fields + Ed25519 public key + signature |
| `private-key.txt` | All license fields + public key + Ed25519 private key **encrypted with the secret code** (AES-256) |

The secret code is never written to either file.

## Format `offline-license-v2` (current)

The Ed25519 signature covers a **canonical JSON** payload (keys sorted, no whitespace) of:

```
format, id, name, appType, phone, date, createdAt, motherboardSerial, publicKey
```

Changing any of these, even letter case or a trailing space, invalidates the signature.
Unsigned extra fields are rejected. `kind` must be `"public"`.

Verify with `apps/keygen/verifier/verify-license.cjs` (no dependencies; also exported by the
*Save backend verifier* button):

```js
const { verifyLicense } = require('./verify-license.cjs');
const license = verifyLicense({ publicLicense: fs.readFileSync('public-key.txt'), trustedPublicKey });
// throws LicenseError (e.code: SIGNATURE_INVALID, WRONG_KEY, FIELD_MISSING, FILE_INVALID, FORMAT_UNSUPPORTED, KEY_INVALID ...)
```

Always pass `trustedPublicKey` (the key you expect, e.g. the `publicKey` from the matching private file).
Without it the check only proves the file is internally consistent, because anyone can re-sign
edited data with their own new key.

## Legacy `offline-license-v1`

Licenses made before this update keep their format and stay in history (serial shown as "—").
v1 signed a different message that included the secret code and had no serial, so it can only be
verified with `secretCode` passed to `verifyLicense`. It is never treated as v2.

## History

`%APPDATA%\License Key Generator\history.bin`, encrypted with Windows protected storage.
Search by name, phone, app type, date, motherboard serial or license ID. Click an entry to view
it and save its files again.

The previous Manager / Studio / SDK system is kept in `legacy/` for reference only.
