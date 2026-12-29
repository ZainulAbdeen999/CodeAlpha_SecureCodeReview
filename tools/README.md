# Tools — reproducing the review

The review is read-only against the Slice House repository: nothing in the
target repo was modified. The commands below regenerate the evidence in
`../evidence/`.

## Tooling used

| Tool | Version | Purpose |
|---|---|---|
| Node.js | v26.13.1 | runtime for audit + lint |
| npm | 11.20.0 | `npm audit` (lockfile `package-lock.json`, 306 packages) |
| ESLint | 9.39.5 | static analysis |
| eslint-plugin-security | 3.x | security rules (`recommended` set + eval/script-url rules) |
| Python | 3.14.7 | helper scripts for summarising results |
| Git | 2.56.1 | snapshot pinning (`1bc746e214556181449255aef0ac2ff5f3f30959`) |

`semgrep` was not available in the environment, so `tools/eslint.config.mjs`
covers pattern-based static analysis, supplemented by manual review and
targeted `Select-String` pattern scans over `server/src` and `client/src`
(dangerous sinks: `eval`, `new Function`, `child_process`, `innerHTML`,
`dangerouslySetInnerHTML`, `document.write`, raw queries, `process.env`).

## 1. Dependency audit

```powershell
cd <path-to-slice-house>
npm.cmd audit --json            > dependency_audit_all.json
npm.cmd audit --omit=dev --json > dependency_audit_prod.json
npm.cmd audit fix --dry-run --json   # confirms no automatic fix reduces the 9 advisories
```

> On Windows use `npm.cmd`, not `npm`, if the PowerShell execution policy blocks `npm.ps1`.

## 2. ESLint security scan

`eslint.config.mjs` is in this folder. ESLint 9 only lints files under the
config's base path, so copy the two source trees into a scratch directory:

```powershell
$scratch = "$env:TEMP\eslint-audit"; New-Item -ItemType Directory -Force $scratch | Out-Null
Copy-Item tools\eslint.config.mjs $scratch\
cd $scratch
'{"name":"audit","private":true,"type":"module"}' | Set-Content package.json
npm.cmd install eslint@9 eslint-plugin-security@3 --no-audit --no-fund
New-Item -ItemType Directory src\server,src\client | Out-Null
Copy-Item -Recurse <path-to-slice-house>\server\src src\server\src
Copy-Item -Recurse <path-to-slice-house>\client\src src\client\src
npx.cmd eslint --no-config-lookup --config eslint.config.mjs src -f json -o eslint_security.json
```

Expected: 69 files linted, 17 messages in 10 files (all triaged as false
positives / safe-by-construction in `../evidence/eslint_security_summary.md`).

## 3. Manual review

Every server route, middleware, service, model and config file (32 files,
4,569 lines) was read line by line, together with the client API wrapper and a
sink scan of all 37 client files (7,002 lines). Findings are documented with
file and line references against snapshot `1bc746e`; line numbers may drift if
the target repo changes later.

## Evidence index

| File | What it contains |
|---|---|
| `../evidence/dependency_audit_all.json` | Raw `npm audit --json` output (all dependencies) |
| `../evidence/dependency_audit_prod.json` | Raw `npm audit --omit=dev --json` output |
| `../evidence/dependency_advisories.md` | Generated, readable advisory list + severity table |
| `../evidence/eslint_security.json` | Raw ESLint JSON output |
| `../evidence/eslint_security_summary.md` | Finding-by-finding triage table |
| `../evidence/review_environment.md` | Versions, snapshot hash, commands |
