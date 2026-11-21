# Revert of the initial supermarket-pos licensing work

The first inspection of `C:/Users/PC/Documents/supermarket-pos` showed a clean Git
working tree. On the user's correction, implementation there stopped immediately.
The complete pending diff was inspected before reverting. It contained only this
licensing task's changes in these seven tracked files:

- client/src/main.jsx
- client/src/pages/Login.jsx
- electron/main.cjs
- electron/preload.cjs
- server/app.js
- tests/helpers.js
- tests/backup-integrity.test.js

`supermarket-licensing-only.patch` records those exact changes. The safe procedure used:

```powershell
# Review the saved patch before reversing. Run these in supermarket-pos ONLY if
# this exact licensing patch has been reapplied; the revert is already complete.
git apply --reverse --check ../offline-license-system/audit/supermarket-licensing-only.patch
git apply --reverse ../offline-license-system/audit/supermarket-licensing-only.patch
git diff --exit-code
git status --short
```

The reverse check succeeded. Only eight newly created task-owned files were removed:
the two React licensing pages/modules and the six files in the new `licensing/` folder.
No recursive repository deletion, `git reset --hard`, or broad `git clean` was used.
The empty task-owned folder was removed. Original LF endings were restored in two
files after Git's reverse patch converted them to CRLF. Final `git status --short`
was empty. No databases, existing project assets, dependencies or untracked unrelated
files were deleted or modified. No FreshMart tests or application launches were run
while the temporary licensing changes were present.

The standalone project uses general crypto code copied out before the revert. Its
source and packaging have no dependency on the supermarket-pos project.
