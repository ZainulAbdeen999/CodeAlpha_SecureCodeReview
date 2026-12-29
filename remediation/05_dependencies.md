# 05 — Dependency upgrades (SCA remediation)

Covers **DEP-01 … DEP-06** from [`../evidence/dependency_advisories.md`](../evidence/dependency_advisories.md):
9 vulnerable packages in `package-lock.json` (5 critical, 1 high, 3 moderate;
6 remain with `--omit=dev`: 2 critical, 1 high, 3 moderate).

> Reference plan only. Nothing was installed into Slice House during the
> review; `package-lock.json` and the manifests are unchanged at `1bc746e`.
> Versions below were checked against the npm registry on **2026-12-29** with
> `npm view <pkg> version`.

## 1. Target versions

| Package | Installed | Advisory range | First fixed | Upgrade to (2026-12-29) | Scope | Breaking? |
|---|---|---|---|---|---|---|
| `mongoose` | 8.24.8 | `5.7.6 – 9.11.4` | ≥ 9.11.5 | **9.13.7** | runtime (server) | **Major** (8 → 9) |
| `mongodb` (transitive) | 6.22.0 + nested | `< 7.9.0` (SRV, OIDC), `6.11–6.21` (timeout) | ≥ 7.9.0 | bundled with Mongoose 9 | runtime (transitive) | via Mongoose |
| `nodemailer` | 6.10.1 | `≤ 10.1.3` | ≥ 10.1.4 | **11.4.1** | runtime (server) | **Major** (6 → 11) |
| `vite` | 6.4.5 | `4.0.0 – 6.4.5` | ≥ 6.4.6 | **8.4.6** (or 6.4.6 minimal) | dev (client) | 6.4.6 = patch; 8.x = **Major** |
| `axios` | 1.21.0 | `1.0.0 – 1.21.1` | ≥ 1.22.0 | **1.23.0** | runtime (client) | Minor |
| `node-cron` | 3.0.3 | `3.0.2 – 3.0.3` (via `uuid`) | 4.7.0 | **4.7.0** | runtime (server) | **Major** (3 → 4) |
| `uuid` (transitive) | 8.3.2 | `< 11.1.1` | 11.1.1 | via `node-cron` 4.7.0 | runtime (transitive) | via node-cron |
| `mongodb-memory-server` | 10.4.3 | via `mongodb` | 12.1.0 | **12.1.0** | dev (server) | **Major** |

`npm audit fix --dry-run --json` reported **no reduction** (9 before, 9 after;
it only wanted to add one package and remove one). The fixes must be explicit.

## 2. Commands (run from the repository root — npm workspaces)

```powershell
cd <path-to-slice-house>            # package.json has "workspaces": ["server", "client"]

# runtime dependencies (server workspace is the default for installs without -w)
npm.cmd install -w server mongoose@^9.13.7
npm.cmd install -w server nodemailer@^11.4.1
npm.cmd install -w server node-cron@^4.7.0
npm.cmd install -w server -D mongodb-memory-server@^12.1.0

# client
npm.cmd install -w client axios@^1.23.0
npm.cmd install -w client -D vite@^8.4.6 @vitejs/plugin-react@latest
#   or minimal, staying on Vite 6:  npm.cmd install -w client -D vite@^6.4.6

# verify
npm.cmd audit
npm.cmd audit --omit=dev
npm.cmd ls mongoose mongodb nodemailer node-cron uuid vite axios mongodb-memory-server
```

If the workspace root layout differs, drop `-w server` / `-w client` and run the
install inside `server/` or `client/` respectively.

**Alternative (deferring the Mongoose 9 major):** the advisories against
`mongoose` 8.x have no fix in the 8.x line (range `5.7.6 – 9.11.4`), so the only
way to clear DEP-01 is the major upgrade. If Mongoose 9 cannot be adopted
immediately, keep 8.24.8 and document the compensating controls that already
hold today (no user-supplied filter objects, no `sanitizeFilter`/`sanitizeProjection`
usage, operator-controlled `MONGO_URI`) — but treat it as an open risk with an
owner and a date, not a closed item.

## 3. Migration notes & things to re-test

### Mongoose 9.13.7 / MongoDB driver 7.x (DEP-01, DEP-06)

* Requires Node ≥ 20 and MongoDB server ≥ 4.2 (check the provider's cluster
  version). The bundled driver is ≥ 7.9, which clears the `mongodb` advisories
  on both the runtime copy and the `mongodb-memory-server` copy (confirm with
  `npm ls mongodb`; every copy should be ≥ 7.9.0).
* Slice House code does not use removed callback APIs, `update()`/`remove()`,
  `Model.count()`, or `strictQuery` overrides — the codebase uses
  `findOne`, `findById`, `findOneAndUpdate`, `updateOne`, `countDocuments`,
  `deleteMany`, `save()` with `await`, so expected breakage is low.
* `findOneAndUpdate` defaults: the reference fix in
  [`03_payments_and_races.md`](03_payments_and_races.md) uses `{ new: true }`
  and `runValidators` explicitly — keep those explicit under Mongoose 9.
* Check `models/Order.js` `payment` nested defaults and `delivery` default
  `() => ({})` still behave the same; run the order lifecycle (COD and online).
* Seed script + `connectDB` memory server: `mongodb-memory-server` 12 downloads a
  newer MongoDB binary; delete `server/.mongo-binaries/` once so it re-downloads
  cleanly, and keep `MONGOMS_DOWNLOAD_DIR` pinned to that git-ignored folder.
  Never let the production boot path import `mongodb-memory-server` — in
  production `MONGO_URI` is required (01).

### Nodemailer 11.4.1 (DEP-02)

* `createTransport({ host, port, secure, auth })` and
  `sendMail({ from, to, subject, html, text })` are unchanged.
* `services/mailer.js` is only the caller; nothing uses `raw`, attachments,
  custom transport `name` or `disableFileAccess`/`disableUrlAccess`.
* Test both modes: `SMTP_SECURE=false` + STARTTLS on 587 and `SMTP_SECURE=true`
  on 465, plus the dev outbox path (no SMTP → file written, no message contains
  a raw token in logs after 02).
* Node engine: Nodemailer 11 requires a current Node LTS (≥ 20); the README
  already states Node 20+.

### Node-cron 4.7.0 (DEP-05)

* `cron.validate(expr)` and `cron.schedule(expr, fn)` keep the same signature
  and default timezone (system local). The low-stock job in `index.js:31-45`
  is compatible.
* v4 removed the legacy `scheduled` start-option semantics; Slice House does
  not pass options, so nothing to change. Confirm the startup log
  `[cron] Low-stock check scheduled (...)` and that the job fires once at boot
  (`runLowStockCheck()` is also called explicitly).
* Leftover `uuid`: `npm ls uuid` must show no `< 11.1.1` copy. If any other
  dependency still pulls an old `uuid`, add
  `"overrides": { "uuid": "^14.0.3" }` to the root `package.json` and re-install.

### Vite 6.4.6 / 8.4.6 (DEP-03)

* Minimal: `vite@^6.4.6` clears GHSA-p4f5-76q4-ffq7 while staying on the same
  major. `@vitejs/plugin-react` 4.x is compatible with Vite 6.
* Latest: Vite 8.x needs a matching `@vitejs/plugin-react` major — check its
  peer range with `npm view @vitejs/plugin-react peerDependencies` and upgrade
  together. Run `npm run build` and test the dev proxy (`/api` → :5000).
* In all cases keep the dev server bound to loopback (do not pass `--host
  0.0.0.0`) unless you understand the exposure.

### Axios 1.23.0 (DEP-04)

* Drop-in for `axios.create({ baseURL: "/api", withCredentials: true })` in
  `client/src/lib/api.js`. Keep request paths as literal templates with
  `encodeURIComponent(id)`; never pass a user-supplied URL to `api.get(url)` —
  that is the exact precondition of GHSA-26pv-57r2-4g6r (slash-only baseURL +
  absolute URL).

## 4. Guardrails so the tree does not drift again

* Add a CI job (GitHub Actions) on every push/PR:

  ```yaml
  - run: npm ci
  - run: npm audit --omit=dev --audit-level=high
  - run: npm audit --audit-level=critical   # dev tools too (vite/esbuild)
  - run: npm run build
  ```

  `npm audit` exits non-zero when an advisory at/above the level exists.
* Enable Dependabot (or Renovate) for npm in the repo: weekly grouped updates
  for the root workspace, separate groups for dev tooling.
* Keep `package-lock.json` committed (it is) and use `npm ci` in CI/deploys.
* Re-run `npm audit` as part of the release checklist after every dependency
  change; record the date of the last clean run in the README.

## Verification checklist for this group

- [ ] `npm audit` → `found 0 vulnerabilities`.
- [ ] `npm audit --omit=dev` → `found 0 vulnerabilities`.
- [ ] `npm ls mongodb` shows every copy ≥ 7.9.0; `npm ls uuid` shows every copy
      ≥ 11.1.1 (or none); `npm ls nodemailer vite node-cron` show the target
      versions.
- [ ] `npm run build` (root script → `vite build` in `client/`) succeeds; dev
      server proxy works.
- [ ] Smoke flow: register → verify (dev outbox or SMTP) → login → COD order →
      rider claim/accept/pickup/OTP deliver → admin marks delivered; online
      order (Razorpay test or demo with `DEMO_PAYMENTS=true`) → stock decrement
      → confirmation email; low-stock cron boots and schedules.
- [ ] In-memory MongoDB path (`MONGO_URI` empty, development) starts on a clean
      `server/.mongo-binaries/`; production boot with empty `MONGO_URI` fails.
- [ ] CI audit step fails on a deliberately reverted `axios@1.21.0` (test the
      guard once).
