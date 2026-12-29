# Remediation patches — reference implementations

> **These changes were NOT applied to the target repository.**
> Slice House stayed untouched at commit `1bc746e` during the review. Everything
> in this folder is a *reference patch*: drop-in snippets written against that
> snapshot so the owner (or the reviewer, in a later PR) can apply them, one
> group at a time, with tests.

| File | Findings covered | What it changes |
|---|---|---|
| [`01_env_and_bootstrap.md`](01_env_and_bootstrap.md) | SC-01, SC-04, (SC-03 env flag) | Fail-fast env validation, no fallback secrets, no password logging, create-only admin seeding, demo seeding opt-in |
| [`02_auth_sessions.md`](02_auth_sessions.md) | SC-02, SC-05, SC-06, SC-08, SC-10, SC-11, SC-16 | Opt-in dev links, log redaction, `tokenVersion` revocation, JWT algorithm pinning, cookie lifetime from `JWT_EXPIRES_IN`, verified email-change flow, constant-time login, per-account throttle, stronger password policy, Origin check |
| [`03_payments_and_races.md`](03_payments_and_races.md) | SC-03, SC-07 | Demo payments opt-in only, atomic payment claim, atomic cancellation, unique Razorpay payment id |
| [`04_headers_cors_health.md`](04_headers_cors_health.md) | SC-09, SC-13, SC-14, SC-15 | Explicit `trust proxy`, tightened CSP, production-only CORS origins with 403, minimal health endpoint |
| [`05_dependencies.md`](05_dependencies.md) | DEP-01…DEP-06 | Dependency upgrade commands, expected results, migration notes, CI guard |
| [`06_otp_hardening.md`](06_otp_hardening.md) | SC-12 | 6-digit OTP, HMAC at rest, expiry, rotation on admin reset, constant-time compare |

## Suggested order of application

1. **01** (secrets/bootstrap) — smallest diff, largest risk reduction.
2. **02** (auth/session) — add `tokenVersion` to the User schema; existing users
   default to `0`, so no migration script is needed.
3. **03** (payments/races) — run the concurrency test described in the file.
4. **04** (headers/CORS/health) — check the Razorpay checkout and Google Fonts
   after the CSP change.
5. **05** (dependencies) — do this in its own commit; the Mongoose 9, Node-cron
   4, Nodemailer 11 and Vite 6.4+/8 bumps are semver-major.
6. **06** (OTP) — optional hardening; needs a customer-facing change (new code
   shown on the order page, admin reset rotation).

## Ground rules

* One finding group per commit, message referencing the finding id
  (e.g. `fix(auth): never return reset links unless EXPOSE_DEV_LINKS=true (SC-02)`).
* Add a regression test with each fix — suggestions are at the bottom of every
  file. Slice House has no test runner today; the smallest start is Node's
  built-in `node --test` with `supertest`, or vitest.
* After each step run the smoke flow: register → verify → login → place COD
  order → rider claim/pickup/OTP deliver → admin status change; place an online
  order (demo or Razorpay test) → confirm stock decremented; admin inventory /
  riders / staff pages; low-stock cron boot line.
* Keep `.env.example` and `README.md` in sync with every new variable.
