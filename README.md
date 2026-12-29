# CodeAlpha_SecureCodeReview

**Secure coding review of _Slice House_ — a full-stack MERN pizza ordering platform**

CodeAlpha Cyber Security Internship — **Task 3: Secure Coding Review**

A read-only security review of one of my own applications, combining manual
line-by-line code review, ESLint + `eslint-plugin-security` SAST, and an
`npm audit` software composition analysis — with 16 code/configuration
findings, 9 vulnerable dependency packages, and concrete reference fixes for
every issue.

> **The target repository was not modified.** Everything in this repo is the
> review output: the report, raw tool evidence, reproduction notes and
> reference remediation patches.

---

## What was reviewed

| | |
|---|---|
| **Target application** | _Slice House_ — pizza ordering, inventory, rider delivery & admin platform |
| **Target repo** | `https://github.com/ZainulAbdeen999/zainulabdeen-progect2` |
| **Stack** | Node.js 20+ · Express 4.22 · Mongoose 8.24 / MongoDB · React 19 · Vite 6 · Razorpay · Nodemailer · JWT cookies |
| **Snapshot** | `main` @ `1bc746e214556181449255aef0ac2ff5f3f30959` (clean working tree) |
| **Review date** | 29 December 2026 |
| **Reviewer** | Zain ul Abdeen — owner/developer of the target application (self-assessment) |
| **Size** | 32 server files (4,569 lines) + 37 client files (7,002 lines) read and mapped |

### Results at a glance

| Area | Result |
|---|---|
| **Code & configuration findings** | **16** — 3 High · 7 Medium · 5 Low · 1 Informational |
| **Dependency advisories (`npm audit`)** | **9 vulnerable packages** — 5 Critical · 1 High · 3 Moderate (6 remaining with `--omit=dev`) |
| **ESLint + `eslint-plugin-security`** | 17 messages in 10 files (of 69 linted) — **all triaged as false positives / safe by construction** |
| **Manual sink scan** | No `eval` / `new Function` / `child_process` / `innerHTML` / `dangerouslySetInnerHTML` / raw query sinks |
| **Exploitation performed?** | No. This is a static review of source + lockfile; no running instance was attacked |

### The three High findings

| ID | Finding | Why it matters |
|---|---|---|
| **SC-01** | Fallback `JWT_SECRET`, default admin password `Admin@12345`, known demo rider, admin password printed at boot | A quick-start deploy without `.env` lets anyone forge an admin JWT with the public fallback secret; even with `.env`, the default admin password is unchanged and logged to stdout |
| **SC-02** | `devResetUrl` / `devVerifyUrl` returned in API responses whenever `NODE_ENV !== "production"` and SMTP is unconfigured | `POST /api/auth/forgot-password` for an admin email returns a real 60-minute reset link → unauthenticated account takeover if `NODE_ENV` is unset in deployment |
| **SC-03** | Demo payment endpoint `POST /api/orders/:id/payment/demo` enabled whenever Razorpay keys are absent (not gated on production) | Missing/rotated payment keys turn into free orders: one authenticated request marks any own order paid, decrements stock and sends it to the kitchen |

…plus Medium-severity issues around session revocation (SC-05), raw tokens in
logs (SC-06), payment/cancellation races (SC-07), unverified email change
(SC-08), `trust proxy = 1` rate-limit bypass (SC-09), enumeration & brute force
(SC-10), and Low/Info hardening items (SC-11 … SC-16). Full details in the
[report](report/Secure_Coding_Review_Report.md).

### What the code already gets right

The review is balanced, not just a bug list. Verified controls include:
server-side price recomputation, order ownership filters (no IDOR found),
atomic stock decrements, bcrypt cost 12 with `select: false`, hashed single-use
reset tokens, `crypto.timingSafeEqual` for Razorpay signatures and OTP-safe
rider projections, `escapeHtml` on all email template values, admin/rider role
guards reading the role from the database, React text rendering (no XSS sinks),
and a clean `npm audit`-ready lockfile history with `.env` never committed.

---

## Repository layout

```text
CodeAlpha_SecureCodeReview/
├── README.md                              ← you are here
├── report/
│   └── Secure_Coding_Review_Report.md     ← full report (findings, evidence, OWASP/CWE, roadmap)
├── evidence/
│   ├── dependency_audit_all.json          ← raw `npm audit --json`
│   ├── dependency_audit_prod.json         ← raw `npm audit --omit=dev --json`
│   ├── dependency_advisories.md           ← generated readable advisory list (all GHSA ids)
│   ├── eslint_security.json               ← raw ESLint JSON (69 files)
│   ├── eslint_security_summary.md         ← per-hit triage table (17 → 0 confirmed)
│   └── review_environment.md              ← versions, commands, provenance
├── remediation/
│   ├── README.md                          ← index + order of application + ground rules
│   ├── 01_env_and_bootstrap.md            ← SC-01, SC-04: fail-fast env, create-only admin
│   ├── 02_auth_sessions.md                ← SC-02/05/06/08/10/11/16: auth & session fixes
│   ├── 03_payments_and_races.md           ← SC-03, SC-07: demo gate, atomic pay/cancel
│   ├── 04_headers_cors_health.md          ← SC-09/13/14/15: proxy, CSP, CORS, health
│   ├── 05_dependencies.md                 ← DEP-01…06: upgrade commands + migration notes
│   └── 06_otp_hardening.md                ← SC-12: 6-digit encrypted OTP, expiry, rotation
└── tools/
    ├── eslint.config.mjs                  ← exact ESLint 9 flat config used
    └── README.md                          ← how to reproduce every artifact
```

Start with the **[report](report/Secure_Coding_Review_Report.md)**. If you only
read one section, read §1 Executive summary and §9 Remediation roadmap.

---

## Methodology (in four passes)

1. **Threat model & context** — read the README to understand the intended
   (demo) mode, then mapped assets: accounts, admin console, rider portal,
   payment state, delivery OTP, reset/verify tokens, payroll data.
2. **Manual review** — every server file read in order (routes → middleware →
   services → models → utils → config), tracing each input from
   `body`/`params`/`query`/cookies to sinks (Mongo queries, `RegExp`,
   filesystem, HTML email, HTTP responses). Client review focused on the API
   wrapper and DOM/URL sinks.
3. **Automated analysis** — `npm audit` (all + `--omit=dev`), ESLint 9 with
   `eslint-plugin-security` 3.x over a read-only copy of both source trees, and
   a targeted pattern scan for dangerous APIs. Every hit was manually triaged.
4. **Remediation design** — reference patches per finding group, each with a
   verification checklist, ordered by risk reduction per effort.

### Severity scale used

| Rating | Meaning |
|---|---|
| **High** | Practical account takeover, privilege escalation or direct financial loss under a realistic misconfiguration (e.g. quick-start deploy, `NODE_ENV` unset) |
| **Medium** | Meaningful security weakening, or a realistic attack needing auth / timing / extra preconditions; or defence-in-depth gaps with clear impact |
| **Low / Info** | Limited impact, hardening, or documented residual risk |
| **Dependency Critical** | npm package-level rating; the report separately states the *reachability* in Slice House code |

---

## Evidence & reproducibility

Raw output lives in [`evidence/`](evidence/); exact commands and expected
results are in [`tools/README.md`](tools/README.md). Summary:

```powershell
# 1) dependency audit (run inside the Slice House checkout, clean tree)
npm.cmd audit --json            > dependency_audit_all.json
npm.cmd audit --omit=dev --json > dependency_audit_prod.json
npm.cmd audit fix --dry-run --json     # confirmed: no automatic reduction (9 remain)

# 2) ESLint security scan (scratch install — never installed into the target)
#    copy server/src + client/src into <scratch>/src, then:
npx.cmd eslint --no-config-lookup --config eslint.config.mjs src -f json -o eslint_security.json
```

* **17 ESLint messages → 0 confirmed** — 15 × `detect-object-injection` on
  validated keys or constant maps, 1 × `detect-non-literal-regexp` with
  `escapeRegex()` + 40-char cap, 1 × `detect-non-literal-fs-filename` in the
  dev outbox mailer with a slugified, traversal-proof path. Table:
  [`evidence/eslint_security_summary.md`](evidence/eslint_security_summary.md).
* **9 npm advisories → 6 production** — full advisory list with GHSA links:
  [`evidence/dependency_advisories.md`](evidence/dependency_advisories.md).
* **Tool gap:** Semgrep was not available in the environment; cross-file taint
  was traced manually. Stated in the report's limitations.

---

## Remediation quick reference

The full roadmap with effort/impact ordering is in report §9. In short:

| Phase | Fix | Closes |
|---|---|---|
| **Before any public deploy** | Validate secrets at startup and fail closed; stop logging the admin password; create-only admin seeding; remove known demo accounts from production boots | SC-01, SC-04 |
| | Make dev links an explicit `EXPOSE_DEV_LINKS=true` opt-in; remove tokens from logs | SC-02, SC-06 |
| | Gate demo payments behind `DEMO_PAYMENTS=true` (non-production only); require Razorpay keys in production | SC-03 |
| | Upgrade `mongoose` 9.13.7 (+ `mongodb` ≥ 7.9), `nodemailer` 11.4.1, `axios` 1.23, `node-cron` 4.7, `vite` 6.4.6/8.4.6, `mongodb-memory-server` 12.1 | DEP-01…06 |
| **Within two weeks** | `tokenVersion` revocation on logout/password/email change; pin JWT algorithm; cookie lifetime from `JWT_EXPIRES_IN` | SC-05, SC-11 |
| | Atomic payment claim + atomic cancel + unique Razorpay payment id | SC-07 |
| | Verified email change flow; explicit `trust proxy`; per-account login throttling; dummy-hash timing equalisation; stronger password policy | SC-08, SC-09, SC-10 |
| **Hardening** | Strict CSP (no `script-src-attr`, no `unsafe-inline` styles); production-only CORS; minimal `/api/health`; explicit Origin check; 6-digit encrypted OTP with expiry and rotation | SC-13…16, SC-12 |

All snippets are in [`remediation/`](remediation/) and are written to be dropped
into the Slice House codebase one finding group at a time, each with a
verification checklist.

---

## Notes & honest limitations

* **Static review only.** No running instance was exploited; timing
  (SC-10) and race windows (SC-07) are reasoned from code, not measured.
* **Point-in-time advisories.** `npm audit` data is from 2026-12-29; new CVEs
  may exist. Re-run it.
* **Misconfiguration-dependent findings.** SC-01/02/03/04/09 are code paths in
  the repo whose impact depends on deployment; they are rated on the realistic
  quick-start scenario because the README markets one-command setup and the
  app silently falls back to development behaviour.
* **Self-review.** The reviewer owns the target app; this was done for the
  CodeAlpha internship and learning. An independent review may prioritise
  differently.
* **No third-party systems** were tested or scanned. All work stayed within
  the reviewer's own repository and local tooling.
* Tools used: Node 26.13.1, npm 11.20.0, ESLint 9.39.5, `eslint-plugin-security`
  3.x, Python 3.14.7 (helper scripts), Git 2.56.1 on Windows.

---

## Author

**Zain ul Abdeen** — CodeAlpha Cyber Security Intern
GitHub: [@ZainulAbdeen999](https://github.com/ZainulAbdeen999)

Licensed under the [MIT License](LICENSE).
