# Secure Coding Review Report — Slice House

**CodeAlpha Cyber Security Internship — Task 3**

| | |
|---|---|
| **Target** | Slice House — full-stack pizza ordering platform |
| **Stack** | Node.js 20+, Express 4.22, Mongoose 8.24 / MongoDB, React 19, Vite 6, Razorpay, Nodemailer |
| **Repository** | `https://github.com/ZainulAbdeen999/zainulabdeen-progect2` |
| **Snapshot reviewed** | `main` @ `1bc746e214556181449255aef0ac2ff5f3f30959` (2026-11-09), clean working tree |
| **Review date** | 29 December 2026 |
| **Reviewer** | Zain ul Abdeen — owner/developer of the target application |
| **Review type** | Static secure code review + software composition analysis (SCA) + lint-based SAST |
| **Authorization** | Self-assessment of my own project for the internship. The target repository was **not modified**; all changes live in this review repo. |
| **Files reviewed** | 32 server files (4,569 lines) + 37 client files (7,002 lines); 69 files passed through ESLint |
| **Result** | **16 code/configuration findings** (3 High, 7 Medium, 5 Low, 1 Informational) and **9 vulnerable packages** in the lockfile (5 Critical, 1 High, 3 Moderate; 6 remaining when dev dependencies are excluded) |

---

## 1. Executive summary

Slice House is a well-structured teaching/demo storefront. The core money and
access paths are better than average for a project of this size: prices are
recomputed on the server, order reads are scoped to the owning user, rider
responses strip the delivery OTP, Razorpay signatures are checked with
`crypto.timingSafeEqual`, passwords are hashed with bcrypt (cost 12), tokens are
stored hashed and single-use, email templates escape every dynamic value, and
stock is decremented with conditional atomic updates. No SQL/NoSQL injection,
XSS or IDOR was found in the reviewed code.

The risk sits in **how the project behaves outside its intended local demo**.
Several safety rails are *fail-open*: when a setting is missing, the app falls
back to a known JWT secret, a default admin password, a known demo rider, a
"demo" payment endpoint that marks any order paid, and — whenever `NODE_ENV` is
not exactly `production` — API responses that contain raw password-reset links
and verification links. Deployed with a typical quick-start configuration, these
defaults amount to account takeover and free-order fraud. In addition, the
dependency tree is stale: `npm audit` reports 9 vulnerable packages, including
critical advisories against `mongoose`, `mongodb` and (dev-only) `vite`, and a
high-severity cluster against `nodemailer` 6.10.1.

### Top priorities

| # | Do this first | Why |
|---|---|---|
| 1 | Remove fail-open defaults: fail fast at startup when `JWT_SECRET` / `ADMIN_PASSWORD` are missing or default in production; never auto-seed known accounts; stop logging the admin password | Closes **SC-01**, the single largest path to admin takeover |
| 2 | Gate `devLink` behind an explicit opt-in and never return raw tokens in responses | Closes **SC-02** (unauthenticated password-reset takeover if `NODE_ENV` is unset) |
| 3 | Disable the demo-payment endpoint unless an explicit non-production flag is set; require Razorpay keys in production | Closes **SC-03** (free-food business-logic bypass) |
| 4 | Upgrade `mongoose`/`mongodb`, `nodemailer`, `axios`, `node-cron`, `vite`, `mongodb-memory-server` and re-run tests | Clears the 9 open advisories (Section 6) |
| 5 | Stop putting raw reset/verify URLs in logs; add server-side session revocation and make payment/cancel transitions atomic | Closes **SC-05**, **SC-06**, **SC-07** |

The detailed remediation roadmap is in Section 9; drop-in remediation snippets
are in [`../remediation/`](../remediation/).

---

## 2. Scope and methodology

### 2.1 In scope

* Everything under `server/src/` — `app.js`, `index.js`, `seed.js`, `config/`,
  `middleware/`, `routes/`, `services/`, `models/`, `utils/`.
* Everything under `client/src/` — API wrapper, contexts, all customer, admin
  and rider pages and components.
* Configuration and supply chain: `package.json` files, root `package-lock.json`,
  `server/.env.example`, `scripts/setup.js`, `.gitignore`, `client/vite.config.js`.
* Public documentation (`README.md`) where it makes security claims that the
  code contradicts.

### 2.2 Out of scope / not performed

* **No live exploitation** of a running instance, no load testing, no scanning
  of any third-party service. The app was not booted during this review
  (`node_modules` were not installed); findings are proven from source.
* Deployment infrastructure (hosting, TLS termination, MongoDB Atlas
  networking, SMTP relay hardening, CDN/WAF) — not present in the repository.
* Razorpay's own checkout/SDK internals, beyond how the app integrates with them.
* `scripts/setup.js` runtime test (reviewed by reading; behaviour is simple).
* Re-auditing the reviewer's own threat model: this is a **code review**, not a
  formal penetration test or certification.

### 2.3 Methodology

1. **Context & threat model** — read `README.md` (the project explicitly calls
   itself a demo storefront), mapped assets: customer accounts, admin console
   (orders, inventory, riders, staff/payroll), rider portal, payment status,
   delivery OTP, verification/reset tokens, and the health endpoint.
2. **Manual code review** — every server file read line by line (routes →
   middleware → services → models → utils → config), tracing each input from
   `req.body` / `req.params` / `req.query` / cookies / headers to sinks
   (database queries, RegExp, filesystem, HTML email, HTTP responses).
   Client review focused on the API layer and DOM/URL sinks.
3. **Automated SAST** — ESLint 9 + `eslint-plugin-security` 3.x over a
   read-only copy of the two source trees, plus a targeted regex scan for
   dangerous APIs (`eval`, `new Function`, `child_process`, `innerHTML`,
   `dangerouslySetInnerHTML`, `document.write`, raw `find($...)` etc.).
4. **SCA** — `npm audit --json` and `npm audit --omit=dev --json` against the
   committed `package-lock.json`, plus `npm audit fix --dry-run` to see whether
   automatic fixes exist.
5. **Manual triage** — each tool hit was checked against the surrounding code.
   All 17 lint hits were false positives or safe-by-construction; the
   dependency advisories and 16 manual findings are real and documented below.
6. **Remediation design** — concrete fixes with code sketches, verification
   steps and an ordering by risk reduction per effort.

### 2.4 Evidence handling

Raw tool output lives in [`../evidence/`](../evidence/); environment and exact
commands are recorded in `evidence/review_environment.md` and `tools/README.md`.
All line numbers refer to snapshot `1bc746e`.

---

## 3. Severity rating

| Rating | Meaning in this report |
|---|---|
| **Critical** | Direct, unauthenticated compromise of accounts or host; used only for dependency advisories rated critical by npm where exploit conditions exist in the library code |
| **High** | Practical account takeover, privilege escalation or direct financial loss with a realistic misconfiguration (e.g. quick-start deploy, `NODE_ENV` unset) |
| **Medium** | Meaningful security weakening or a realistic attack that needs an authenticated user, a session, timing/race conditions, or extra preconditions; or defence-in-depth gaps with clear impact |
| **Low** | Limited impact, hardening opportunities, or issues that matter mainly in combination with another finding |
| **Info** | Observations and documented residual risks that are accepted or compensated |

Confidence is stated per finding. Severity is **not** based on `npm audit`
severity alone; each dependency advisory was mapped to how Slice House actually
uses the package.

**CWE / OWASP mapping** uses the CWE list and OWASP Top 10 (2021).

---

## 4. Findings summary

### 4.1 Code and configuration findings

| ID | Sev. | Finding | CWE | OWASP 2021 | Location |
|---|---|---|---|---|---|
| [SC-01](#sc-01--insecure-fallback-secrets-and-seeded-demo-credentials) | **High** | Insecure fallback secrets and seeded demo credentials | CWE-1188, CWE-798, CWE-1392 | A05, A07 | `server/src/config/env.js:28-36`, `server/src/seed.js:17-123,290-310`, `server/src/index.js:19`, `scripts/setup.js:40` |
| [SC-02](#sc-02--dev-resetverify-token-links-returned-in-api-responses-when-node_env--production) | **High** | Dev reset/verify token links returned in API responses when `NODE_ENV !== "production"` | CWE-489, CWE-640 | A05, A07 | `server/src/routes/auth.js:37-38,102,163,275`, `server/src/config/env.js:18,68-73` |
| [SC-03](#sc-03--demo-payment-endpoint-marks-orders-paid-whenever-razorpay-keys-are-absent) | **High** | Demo payment endpoint marks orders paid whenever Razorpay keys are absent | CWE-602, CWE-489, CWE-840 | A04 | `server/src/routes/orders.js:241-263`, `server/src/config/env.js:39-43,75-79` |
| [SC-04](#sc-04--existing-account-auto-promoted-to-admin-at-boot) | **Medium** | Existing account auto-promoted to admin at boot | CWE-266, CWE-269 | A01, A05 | `server/src/seed.js:17-56` (called by `seedIfEmpty` line 305) |
| [SC-05](#sc-05--no-server-side-session-revocation-on-logout) | **Medium** | No server-side session revocation on logout (stateless JWT valid until expiry) | CWE-613 | A07 | `server/src/routes/auth.js:203-206`, `server/src/middleware/auth.js:9-60` |
| [SC-06](#sc-06--reset-and-verification-links-with-raw-tokens-written-to-logs) | **Medium** | Reset and verification links with raw tokens written to logs | CWE-532 | A09, A02 | `server/src/routes/auth.js:55,63` |
| [SC-07](#sc-07--payment-and-cancellation-races-can-double-apply-stock) | **Medium** | Payment and cancellation races can double-apply stock | CWE-362, CWE-367 | A04 | `server/src/routes/orders.js:67-107,259,363-396` |
| [SC-08](#sc-08--profile-email-change-without-re-authentication-or-verification) | **Medium** | Profile email change without re-authentication or verification | CWE-620, CWE-304 | A07 | `server/src/routes/auth.js:219-255` |
| [SC-09](#sc-09--hardcoded-trust-proxy-1-enables-rate-limit-bypass-and-ip-spoofing-when-directly-exposed) | **Medium** | Hardcoded `trust proxy = 1` enables rate-limit bypass and IP spoofing when directly exposed | CWE-346, CWE-348, CWE-770 | A05, A04 | `server/src/app.js:38`, `server/src/middleware/rateLimit.js:11-26` |
| [SC-10](#sc-10--weak-brute-force-resistance-and-account-enumeration-on-auth-endpoints) | **Medium** | Weak brute-force resistance and account enumeration on auth endpoints | CWE-307, CWE-204, CWE-208, CWE-521 | A07 | `server/src/routes/auth.js:85-91,182-188`, `admin.js:96-103`, `rider.js:87-93`, `validation.js:37-44`, `rateLimit.js` |
| [SC-11](#sc-11--cookie-lifetime-ignores-jwt_expires_in-and-lacks-__host--hardening) | Low | Cookie lifetime ignores `JWT_EXPIRES_IN` and lacks `__Host-` hardening | CWE-613, CWE-1004 | A07, A05 | `server/src/middleware/auth.js:17-25`, `server/src/config/env.js:29` |
| [SC-12](#sc-12--weak-4-digit-delivery-otp) | Low | Weak 4-digit delivery OTP (plaintext at rest, long-lived, no rotation on admin reset) | CWE-521, CWE-312, CWE-307 | A07, A02 | `server/src/models/Order.js:87-91`, `orders.js:59-61`, `rider.js:335-410`, `admin.js:724-737` |
| [SC-13](#sc-13--production-csp-allows-inline-event-handlers-and-inline-styles) | Low | Production CSP allows inline event handlers and inline styles; CSP off in development | CWE-1021, CWE-693 | A05 | `server/src/app.js:41-73` |
| [SC-14](#sc-14--localhost-origins-allowed-in-production-cors) | Low | Localhost origins allowed in production CORS allowlist | CWE-942, CWE-346 | A05 | `server/src/app.js:21-33,75-80` |
| [SC-15](#sc-15--minor-information-exposure-and-inconsistent-rate-limiting) | Low | Minor information exposure (`/api/health`) and unthrottled token endpoints | CWE-200, CWE-770 | A05 | `server/src/app.js:86-94`, `auth.js:110,148,280` |
| [SC-16](#sc-16--csrf-protection-relies-entirely-on-samesite-and-json) | Info | CSRF protection relies entirely on `SameSite=Lax` + JSON bodies + CORS | CWE-352 | A01 | `server/src/middleware/auth.js:17-25`, `server/src/app.js:75-84` |

### 4.2 Dependency advisories (SCA)

| ID | Sev. | Package | Installed | Advisories | Minimal fixed line | Scope |
|---|---|---|---|---|---|---|
| [DEP-01](#dep-01--mongoose-mongodb-driver-and-mongodb-memory-server) | **Critical** | `mongoose` | 8.24.8 | 3 (critical+ others) | ≥ 9.11.5 (latest 9.13.7) | runtime |
| DEP-01 | **Critical** | `mongodb` (transitive) | 6.22.0 + nested | 3 (1 critical, 1 high, 1 moderate) | ≥ 7.9.x via mongoose upgrade | runtime |
| [DEP-02](#dep-02--nodemailer) | **High** | `nodemailer` | 6.10.1 | 22 (high) | ≥ 11.4.1 (latest) | runtime |
| [DEP-03](#dep-03--vite) | **Critical** | `vite` | 6.4.5 | 1 (critical) | ≥ 6.4.6 (latest 8.4.6) | dev only |
| [DEP-04](#dep-04--axios) | **Moderate** | `axios` | 1.21.0 | 1 (moderate) | ≥ 1.22.0 (latest 1.23.0) | client runtime |
| [DEP-05](#dep-05--node-cron--uuid) | **Moderate** | `node-cron` → `uuid` | 3.0.3 → 8.3.2 | 1 (moderate) | node-cron ≥ 4.7.0 (major) | runtime |
| [DEP-06](#dep-06--mongodb-memory-server) | **Critical** | `mongodb-memory-server` / `-core` | 10.4.3 | via `mongodb` | ≥ 12.1.0 | dev only |

> `npm audit` counts **9 vulnerable packages** (5 critical, 1 high, 3 moderate).
> With `--omit=dev` it counts **6** (2 critical, 1 high, 3 moderate). See
> Section 6 for the full advisory list and reachability analysis.

### 4.3 Static analysis triage (summary)

| Tool | Files | Raw findings | Confirmed | Triage evidence |
|---|---|---|---|---|
| ESLint + `eslint-plugin-security` | 69 | 17 messages in 10 files | **0** | [`evidence/eslint_security_summary.md`](../evidence/eslint_security_summary.md) |
| Pattern scan (eval/child_process/HTML sinks/raw queries) | 69 | 0 dangerous sinks | 0 | `tools/README.md`, Section 5 |

---

## 5. Detailed findings

> Each finding lists: location, evidence excerpt, why it matters (with a
> concrete attack path), and the recommended fix. Full drop-in code sketches for
> the grouped fixes are in [`../remediation/`](../remediation/).

### SC-01 — Insecure fallback secrets and seeded demo credentials

| | |
|---|---|
| **Severity** | High |
| **Confidence** | High |
| **CWE** | CWE-1188 (insecure default), CWE-798 (hard-coded credentials), CWE-1392 (default credentials), CWE-532 (password in log) |
| **OWASP** | A05 Security Misconfiguration, A07 Identification & Authentication Failures |
| **Location** | `server/src/config/env.js:28,36`; `server/src/seed.js:63-69,290-310`; `server/src/index.js:19`; `scripts/setup.js:40`; `server/src/routes/auth.js:203-206` (logout design, see SC-05) |

**Evidence**

```js
// server/src/config/env.js:28-36
jwtSecret: process.env.JWT_SECRET || "dev-only-insecure-secret-change-me",
...
admin: {
  name: process.env.ADMIN_NAME || "Slice House Admin",
  email: (process.env.ADMIN_EMAIL || "admin@slicehouse.test").toLowerCase(),
  password: process.env.ADMIN_PASSWORD || "Admin@12345"
},

// server/src/seed.js:63-69
const DEMO_RIDER = {
  name: "Ali Raza",
  email: "rider@slicehouse.test",
  password: "Rider@12345", ...
};

// server/src/index.js:19
console.log(`  → Admin: ${env.admin.email} / ${env.admin.password}`);
```

`seedIfEmpty()` (lines 290–310) runs on **every** server start and always calls
`ensureAdmin({ force: false })` and `ensureRider({ force: false })`. `ensureAdmin`
creates the admin account if it is missing (lines 21–32) and `setup.js` only
randomises `JWT_SECRET` — the `ADMIN_PASSWORD` stays `Admin@12345` in `.env`
and is printed by `setup.js:40` and again on every boot by `index.js:19`.

**Why it matters**

* If Slice House is started without `server/.env` (container, PaaS, forgotten
  setup step), env.js silently falls back to `dev-only-insecure-secret-change-me`
  and `Admin@12345`. The only signal is a `console.warn`. Anyone who has seen
  this public repository can forge an HS256 JWT with `{ sub: <any user id>, role: "admin" }` and sign in as admin without a password (signature is valid
  under the default secret).
* Even with `.env` present, the admin password stays `Admin@12345` unless the
  operator edits it, and it is written to stdout at startup — stdout ends up
  in platform log viewers, CI logs and support screenshots.
* The known rider account `rider@slicehouse.test / Rider@12345` is created on
  every boot, including production. Any rider with that login sees the
  unassigned-order queue and can claim deliveries.
* Combined with SC-02/SC-03, a default deployment lets an attacker reset the
  admin password, log in, and place "paid" orders.

**Remediation**

1. Fail closed in production. Validate secrets at startup and refuse to boot
   (see [`../remediation/01_env_and_bootstrap.md`](../remediation/01_env_and_bootstrap.md)):

   ```js
   if (env.isProduction) {
     if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
       throw new Error("JWT_SECRET must be set to at least 32 random bytes in production");
     }
     if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12 ||
         process.env.ADMIN_PASSWORD === "Admin@12345") {
       throw new Error("Set a strong ADMIN_PASSWORD (or create the admin via a one-off script) in production");
     }
   }
   ```

2. Stop auto-seeding known accounts. Seed the demo rider and demo staff only
   when `NODE_ENV !== "production"` **and** `SEED_DEMO_DATA=true`; in
   production create the admin only if no admin exists and take the password
   from a one-off CLI invocation (never a default).
3. Never print passwords or raw tokens at startup (`index.js:19`, `setup.js:40`).
4. Rotate `JWT_SECRET` and the admin password wherever the old defaults may
   have been used (rotating the secret invalidates all existing sessions).

**Verification** — start with `NODE_ENV=production` and no `JWT_SECRET`: the
process must exit with a clear error. Confirm `grep -r "Admin@12345\|dev-only-insecure" server/src` returns nothing.

---

### SC-02 — Dev reset/verify token links returned in API responses when `NODE_ENV !== "production"`

| | |
|---|---|
| **Severity** | High |
| **Confidence** | High |
| **CWE** | CWE-489 (active debug code), CWE-640 (weak password-recovery), CWE-1188 |
| **OWASP** | A05 Security Misconfiguration, A07 Identification & Authentication Failures |
| **Location** | `server/src/routes/auth.js:37-38,102,163,275`; `server/src/config/env.js:18,68-73`; client consumers `ForgotPassword.jsx:70-77`, `Register.jsx:96-104` |

**Evidence**

```js
// server/src/routes/auth.js:37-38
const devLink = (url) =>
  !env.isProduction && !env.smtp.configured ? url : undefined;

// auth.js:267-276 (POST /api/auth/forgot-password)
if (user) {
  resetUrl = await issuePasswordReset(user);   // creates a real, valid 60-min reset token
}
res.json({
  message: "If an account exists for that email, a password reset link has been sent.",
  devResetUrl: resetUrl ? devLink(resetUrl) : undefined
});
```

The same pattern returns `devVerifyUrl` from `/register` (line 102) and
`/resend-verification` (line 163).

**Why it matters**

`NODE_ENV` defaults to `"development"` when unset (`env.js:18`). A very common
deployment mistake is to start the server with `node src/index.js` and a
`MONGO_URI`, without `NODE_ENV=production` and without SMTP credentials (the
app even prints a friendly warning that emails go to the outbox). In that
state, `POST /api/auth/forgot-password` with `{ "email": "admin@slicehouse.test" }`
returns a real reset URL in `devResetUrl`. The attacker opens it, sets a new
password, and owns the admin account. No brute force, no email access, no
authentication needed. `/resend-verification` exposes a real verification link
for any unverified account the same way.

The uniform human-readable message ("If an account exists…") is good, but the
`devResetUrl` field defeats it entirely whenever the condition matches.

**Remediation**

* Make link exposure an explicit, loud, non-production opt-in instead of a
  fallback — and never enable it in production:

  ```js
  // Only when an operator explicitly asked for it in local development
  const exposeDevLinks =
    process.env.EXPOSE_DEV_LINKS === "true" && !env.isProduction;

  const devLink = (url) => (exposeDevLinks ? url : undefined);
  ```

* Better still, delete the field from API responses and read the link from the
  dev outbox file (`server/dev-outbox/`) in local development.
* Add a startup guard: if `NODE_ENV !== "production"` and the server is bound
  to a non-loopback interface, refuse to start (or force production mode).
* Document the production launch command (`NODE_ENV=production npm start`) in
  the README and a `Dockerfile`/process manager config.

**Verification** — with `NODE_ENV` unset and `EXPOSE_DEV_LINKS` unset,
`POST /api/auth/forgot-password` must not contain `devResetUrl` or the token.
With `NODE_ENV=production` it must never appear regardless of other flags.

---

### SC-03 — Demo payment endpoint marks orders paid whenever Razorpay keys are absent

| | |
|---|---|
| **Severity** | High |
| **Confidence** | High |
| **CWE** | CWE-602 (client-side enforcement of server-side security), CWE-489, CWE-840 (business logic) |
| **OWASP** | A04 Insecure Design |
| **Location** | `server/src/routes/orders.js:241-263`; `server/src/config/env.js:39-43,75-79` |

**Evidence**

```js
// server/src/routes/orders.js:241-250
router.post(
  "/:id/payment/demo",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (env.razorpay.enabled) {
      throw badRequest("Demo checkout is disabled because Razorpay is configured", "DEMO_DISABLED");
    }
    ...
    await finalisePayment(order, {}, "demo", req.user);
    res.json({ message: "Payment successful — order confirmed", order });
```

**Why it matters**

`env.razorpay.enabled` is true only when both keys are present. If a Razorpay
key is missing, expired, rotated or simply not configured for a staging/
production deployment, the demo checkout stays enabled for **every signed-in
customer**. The flow becomes: `POST /api/orders` (COD or online) → `POST
/api/orders/:id/payment/demo` → `finalisePayment` marks `payment.status =
"paid"`, decrements stock, moves the order to "Order Received". The kitchen
and rider then fulfil a free order. This is a direct revenue and inventory
loss with a single authenticated request, and there is no UI hint that a
production customer should not see the demo button.

**Remediation**

* Gate the route with an explicit opt-in flag that cannot be set in production,
  and require production to have a real payment provider:

  ```js
  // env.js
  demoPayments: !isProduction && process.env.DEMO_PAYMENTS === "true",
  // and in production: if (!razorpay.enabled) throw new Error("Razorpay keys are required in production");

  // orders.js
  if (!env.demoPayments) throw notFound("Demo checkout is disabled", "DEMO_DISABLED");
  ```

* In the client, hide the "Pay (demo)" button based on a server-provided
  capability flag (`GET /api/menu` pricing / config), never on
  `!razorpay.enabled` alone if that state can occur in production.
* Add an integration test asserting `POST /payment/demo` returns 404 when
  `demoPayments` is false, including when Razorpay keys are missing.

**Verification** — start with `NODE_ENV=production` and no Razorpay keys:
either startup fails, or `/payment/demo` returns 404/403 and no order can move
to "Order Received" without a verified Razorpay signature.

---

### SC-04 — Existing account auto-promoted to admin at boot

| | |
|---|---|
| **Severity** | Medium |
| **Confidence** | Medium (depends on how `ADMIN_EMAIL` is configured) |
| **CWE** | CWE-266 (incorrect privilege assignment), CWE-269 (improper privilege management) |
| **OWASP** | A01 Broken Access Control, A05 Security Misconfiguration |
| **Location** | `server/src/seed.js:17-56` (invoked from `seedIfEmpty` line 305 on every start) |

**Evidence**

```js
// server/src/seed.js:35-45
if (existing.role !== "admin") {
  existing.role = "admin";
  changed = true;
}
if (!existing.emailVerified) {
  existing.emailVerified = true;
  existing.emailVerifiedAt = new Date();
  changed = true;
}
// passwordHash is NOT changed unless force === true
```

**Why it matters**

`ensureAdmin` runs on every server start whenever the database is non-empty
(`seedIfEmpty` line 305). If the operator sets `ADMIN_EMAIL` to an address that
is already registered as an ordinary customer account — for example, the
owner's real email address registered through the storefront first, or an
address an attacker pre-registered on a shared domain before launch — the next
restart silently promotes that account to `admin` **without rotating its
password**. The attacker keeps the password they chose at registration and now
controls the admin console (orders, customer PII, inventory, staff, riders).

**Remediation**

* Never auto-promote an existing account at boot. Create the admin only if the
  email does not exist; if it exists with another role, abort startup with an
  explicit error instead of mutating it.
* Use an explicit operator command for promotions:
  `npm run admin:promote -- --email owner@example.com`, run once with access to
  the server, which also invalidates existing sessions (SC-05) and logs the
  action.

**Verification** — with an existing `role: "user"` account matching
`ADMIN_EMAIL`, starting the server must fail with a clear message and leave the
user's role unchanged.

---

### SC-05 — No server-side session revocation on logout

| | |
|---|---|
| **Severity** | Medium |
| **Confidence** | High |
| **CWE** | CWE-613 (insufficient session expiration) |
| **OWASP** | A07 Identification & Authentication Failures |
| **Location** | `server/src/routes/auth.js:203-206`; `server/src/middleware/auth.js:9-60` |

**Evidence**

```js
// server/src/routes/auth.js:203-206
router.post("/logout", (req, res) => {
  res.clearCookie(AUTH_COOKIE, { ...cookieOptions(), maxAge: undefined });
  res.json({ message: "Signed out" });
});

// server/src/middleware/auth.js:40-55
const payload = jwt.verify(token, env.jwtSecret);
const user = await User.findById(payload.sub);
...
if (user.passwordChangedAt && payload.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
  return next(); // only old tokens are rejected
}
req.user = user;
```

**Why it matters**

Tokens are stateless JWTs with a 7-day default lifetime. Logout only deletes
the browser cookie; it does not invalidate the token. Anyone holding a copy
(XSS in another app on the same origin, an intercepting proxy log, malware on
a device, or a leaked `Authorization: Bearer` header from an API client) can
keep calling the API after the victim clicks "Sign out". Password
reset/change is the only revocation mechanism, and it has a one-second gap:
tokens issued in the same whole second as `passwordChangedAt` stay valid
because of the `<` comparison at line 49 — so an attacker who races a reset
(or receives the same-second re-issued cookie from `change-password`, line
347) is not logged out. Riders removed from the team keep working until the
token expires unless the admin also sets `riderProfile.active = false`, which
`requireRider` does check (good), but customers/admins have no equivalent.

**Remediation**

* Add a `tokenVersion` (integer, default 0) or a `sessions` collection:

  ```js
  // models/User.js
  tokenVersion: { type: Number, default: 0 }

  // middleware/auth.js — signToken
  jwt.sign({ sub, role, ver: user.tokenVersion }, secret, { expiresIn, algorithm: "HS256" })

  // middleware/auth.js — attachUser
  if (payload.ver !== (user.tokenVersion ?? 0)) return next();
  ```

* Increment `tokenVersion` on `POST /api/auth/logout` (logs out all devices),
  on password reset/change and on "sign out everywhere". For per-device logout,
  store a `jti` session id in a `Session` collection with TTL and delete that
  record on logout.
* Keep the `passwordChangedAt` check as defence in depth, and make it `<=`
  with `iat` compared in milliseconds, or rely solely on `tokenVersion`.
* Restrict verification to the expected algorithm:
  `jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] })`.

**Verification** — capture a cookie, call `/logout`, replay the cookie: the API
must answer `401`. After `change-password`/`reset-password`, every previously
issued cookie must be rejected immediately (including one issued in the same
second).

---

### SC-06 — Reset and verification links with raw tokens written to logs

| | |
|---|---|
| **Severity** | Medium |
| **Confidence** | High |
| **CWE** | CWE-532 (insertion of sensitive information into log files) |
| **OWASP** | A09 Security Logging & Monitoring Failures, A02 Cryptographic Failures |
| **Location** | `server/src/routes/auth.js:55,63` (also responses when linked to SC-02) |

**Evidence**

```js
// server/src/routes/auth.js:52-65
async function issueVerification(user) {
  const raw = await issueToken(user, "verify", VERIFY_TTL_MS);
  const url = `${env.clientUrl}/verify-email?token=${raw}`;
  console.log(`[auth] Verification link for ${user.email}: ${url}`);
  await sendVerificationEmail(user, url);
  return url;
}

async function issuePasswordReset(user) {
  const raw = await issueToken(user, "reset", RESET_TTL_MS);
  const url = `${env.clientUrl}/reset-password?token=${raw}`;
  console.log(`[auth] Password reset link for ${user.email}: ${url}`);
  await sendPasswordResetEmail(user, url);
  return url;
}
```

**Why it matters**

The console.log calls are unconditional — they run in production too, even
when SMTP is configured. Every registration and every "forgot password" writes
a **valid, single-use reset token** (60-minute TTL) to stdout. Logs are copied
to hosted log platforms, CI artifacts, monitoring tools and support tickets,
and are often readable by more staff than the database. Anyone with log access
can request a reset for an admin, read the token from the log, and take over
the account; the same applies to verification links (which bypass email
ownership).

**Remediation**

* Remove the raw URL from logs. Log only a non-sensitive correlation record:

  ```js
  console.info("[auth] Verification email issued", { userId: String(user._id), emailDomain: user.email.split("@")[1] });
  ```

* If local development needs the link, write it only to the dev outbox file
  (already done by the mailer) and read it from there.
* Add a log-redaction rule in the logging pipeline for `token=` query strings
  as a safety net.

**Verification** — register and request a password reset with SMTP configured;
stdout must contain neither the raw token nor a URL with `token=`.

---

### SC-07 — Payment and cancellation races can double-apply stock

| | |
|---|---|
| **Severity** | Medium |
| **Confidence** | Medium (race requires concurrent requests; realistic on retries/double clicks) |
| **CWE** | CWE-362 (race condition), CWE-367 (TOCTOU) |
| **OWASP** | A04 Insecure Design |
| **Location** | `server/src/routes/orders.js:67-107`, `259`, `363-396` |

**Evidence**

```js
// orders.js:67-97 (finalisePayment)
async function finalisePayment(order, paymentFields, provider, customer) {
  if (order.payment.status === "paid") return order;
  if (order.status !== "Pending Payment") throw badRequest(...);
  let applied = [];
  try {
    applied = await applyStockForOrder(order.items);   // atomic per ingredient…
    order.payment.status = "paid";                      // …but order transition is not
    ...
    await order.save();
  } catch (error) { ... }
}

// orders.js:381-392 (customer cancel)
if (order.stockApplied) {
  await restoreStockForOrder(order.items);   // read-then-write, no atomic guard
  order.stockApplied = false;
}
order.status = "Cancelled";
await order.save();
```

**Why it matters**

Two concurrent requests both pass the `payment.status === "paid"` check (it is
a plain document read, then several `await`s happen before `save()`). Both call
`applyStockForOrder`, so ingredient stock is decremented **twice** for one
order; the second save overwrites the first. Razorpay retries and impatient
double clicks on the demo button both trigger this. The same TOCTOU exists on
cancellation: two concurrent `POST /:id/cancel` calls both see `stockApplied:
true` and both add the stock back, inflating inventory; and the customer cancel
can race with the admin status change. A related subtlety: `order.save()` does
not use optimistic concurrency on plain fields (no `versionKey` check unless
`optimisticConcurrency` is enabled), so nothing rejects the second write.

**Remediation**

* Claim the transition atomically before touching stock. Only the request that
  wins the conditional update proceeds:

  ```js
  const claimed = await Order.findOneAndUpdate(
    { _id: order._id, status: "Pending Payment", "payment.status": "pending" },
    { $set: { "payment.status": "processing" } },
    { new: true }
  );
  if (!claimed) {
    const current = await Order.findById(order._id);
    if (current?.payment.status === "paid") return current; // idempotent retry
    throw badRequest("This order is no longer waiting for payment", "ORDER_NOT_PAYABLE");
  }
  ```

  Then apply stock; on failure reset `payment.status` to `"pending"`; on
  success set `paid`. On a MongoDB replica set, wrap stock + order update in a
  session transaction and add a partial unique index on
  `payment.razorpayPaymentId`.

* For cancellation, make it one atomic guarded update that only restores stock
  when the update actually matched:

  ```js
  const cancelled = await Order.findOneAndUpdate(
    { _id: req.params.id, user: req.user._id, status: { $in: ["Pending Payment", "Order Received"] }, stockApplied: true },
    { $set: { status: "Cancelled", stockApplied: false }, $push: { statusHistory: { status: "Cancelled", note: "Cancelled by the customer", by: "customer" } } },
    { new: true }
  );
  if (cancelled) await restoreStockForOrder(cancelled.items);
  ```

  (Handle the `stockApplied: false` case in a second branch, or unify with a
  transaction.)

* Restrict customer cancellation to orders with no rider assigned (`rider:
  null`). Today the route accepts cancellation at "Order Received" even after
  a rider has claimed or picked up the order (and, on COD, is collecting cash),
  which leaves the rider and the kitchen out of sync — a related business-rule
  issue in the same handler (reference fix in
  [`../remediation/03_payments_and_races.md`](../remediation/03_payments_and_races.md)).

* Add tests firing two parallel `Promise.all([verify, verify])` and
  `Promise.all([cancel, cancel])` calls and asserting stock changes once.

**Verification** — with a seeded stock of 10, fire two concurrent payment
requests for one order: stock must be 9 (minus other ingredients), not 8; two
concurrent cancels must restore stock once.

---

### SC-08 — Profile email change without re-authentication or verification

| | |
|---|---|
| **Severity** | Medium |
| **Confidence** | High |
| **CWE** | CWE-620 (unverified password change / account change), CWE-304 (missing critical step) |
| **OWASP** | A07 Identification & Authentication Failures |
| **Location** | `server/src/routes/auth.js:219-255` |

**Evidence**

```js
// PATCH /api/auth/profile — authenticated, no password required
const name = requireString(req.body?.name, "Name", { min: 2, max: 80 });
const email = normalizeEmail(req.body?.email);
...
if (email !== user.email) {
  ...
  user.email = email;       // emailVerified stays true, no notice sent, no proof of ownership
}
user.name = name;
await user.save();
```

**Why it matters**

A hijacked session (or an admin leaving a session open on a shared laptop) can
change the login email to an attacker-controlled address with one PATCH and no
password. From there: `POST /api/auth/forgot-password` sends a reset link to
the attacker's address (when SMTP is configured), the attacker resets the
password, and the account is permanently taken over — the victim's own
password change no longer helps because the login identifier moved. The
original address receives no notification, and `emailVerified` remains `true`
for an address that was never verified. This is a classic post-compromise
persistence and account-recovery subversion gap.

**Remediation**

* Split profile updates: keep `PATCH /api/auth/profile` for `name` only.
* Email change becomes a two-step, verified flow requiring the current
  password:
  1. `POST /api/auth/email/change` with `{ newEmail, currentPassword }` —
     verify bcrypt first, store `pendingEmail` + hashed verification token,
     and send a confirmation link to **both** the current address (warning)
     and the new address (confirm).
  2. `POST /api/auth/email/verify` with the token — only then set `email =
     pendingEmail`, `emailVerified = true`, clear `pendingEmail`, and increment
     `tokenVersion` to sign out other sessions.
* Apply the same rule when an admin edits their own email; admin edits of
  riders (admin.js:576-594) are fine because the admin is already privileged.

**Verification** — a PATCH containing `email` must either be ignored or
rejected until a verification token issued to the new address is redeemed;
the old address must receive a notification on request and on completion.

### SC-09 — Hardcoded `trust proxy = 1` enables rate-limit bypass and IP spoofing when directly exposed

| | |
|---|---|
| **Severity** | Medium |
| **Confidence** | High (when the API is reachable without a trusted reverse proxy) |
| **CWE** | CWE-346 (origin validation error), CWE-348 (use of less trusted source), CWE-770 (resource exhaustion) |
| **OWASP** | A05 Security Misconfiguration, A04 Insecure Design |
| **Location** | `server/src/app.js:38`; `server/src/middleware/rateLimit.js:11-26` |

**Evidence**

```js
// server/src/app.js:38
app.set("trust proxy", 1);

// server/src/middleware/rateLimit.js
export const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, ... });
export const apiLimiter  = rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, ... });
```

**Why it matters**

With `trust proxy = 1`, Express takes `req.ip` from the **last-but-one** entry
of the client-supplied `X-Forwarded-For` header whenever the connection comes
from an untrusted peer. That is correct behind one proxy (Nginx, Render,
Railway, Fly), but wrong when the Node server is exposed directly (a VPS with
`node src/index.js`, a PaaS port-forward, a Docker `-p 5000:5000`).

In the direct-exposure case an attacker simply sends a different
`X-Forwarded-For` value on every request, so each request lands in a fresh
rate-limit bucket:

* `authLimiter` (40 per 15 min) becomes unlimited password guessing against
  `/api/auth/login`, `/api/admin/login`, `/api/rider/login` and
  `/api/auth/change-password`.
* `apiLimiter` (600 per 15 min) becomes unlimited — each such request costs a
  MongoDB lookup (and bcrypt for login), making resource-exhaustion cheap.
* Any future IP-based audit/alerting or allow-listing is poisoned with forged
  addresses.

The limits are also in-memory per process (reset on restart, not shared across
instances) — acceptable for a demo, a gap for multi-instance production.

**Remediation**

```js
// config/env.js
trustProxy: process.env.TRUST_PROXY === "true" ? 1 :
            Number.isInteger(Number(process.env.TRUST_PROXY)) ? Number(process.env.TRUST_PROXY) : false,

// app.js
app.set("trust proxy", env.trustProxy);   // false by default; set to 1 (or hop count) only behind a known proxy
```

* Document `TRUST_PROXY=1` in `.env.example` for proxy deployments, default
  `false`.
* Key `authLimiter` by a stable identifier in addition to IP, e.g.
  `keyGenerator: (req) => `${req.ip}:${normalizeEmail(req.body?.email)}`` for
  login routes (remember the `validate` option if you customise it), and add a
  per-account failure counter (SC-10).
* For multi-instance deployments use a shared store (`rate-limit-mongo` or
  Redis) instead of the default memory store.
* Add a startup log of the effective `trust proxy` setting.

**Verification** — without `TRUST_PROXY`, sending rotating `X-Forwarded-For`
values must still hit the 429 limit after 40 auth requests. Behind a proxy with
`TRUST_PROXY=1`, the real client IP must be used.

---

### SC-10 — Weak brute-force resistance and account enumeration on auth endpoints

| | |
|---|---|
| **Severity** | Medium |
| **Confidence** | High |
| **CWE** | CWE-307 (improper restriction of excessive auth attempts), CWE-204 (observable response discrepancy), CWE-208 (observable timing discrepancy), CWE-521 (weak password requirements) |
| **OWASP** | A07 Identification & Authentication Failures |
| **Location** | `server/src/routes/auth.js:85-91,182-188`, `admin.js:96-103`, `rider.js:87-93`; `server/src/utils/validation.js:37-44`; `server/src/middleware/rateLimit.js:11-17` |

**Evidence**

```js
// register — explicit account enumeration
const existing = await User.findOne({ email });
if (existing) throw conflict("An account with this email already exists. Try signing in instead.", "EMAIL_IN_USE");

// login — bcrypt only runs when the user exists → timing oracle + same error
const user = await User.findOne({ email }).select("+passwordHash");
const matches = user ? await bcrypt.compare(password, user.passwordHash) : false;
if (!user || !matches) throw unauthorized("Email or password is incorrect", "INVALID_CREDENTIALS");

// validation.js:37-44 — "Password1" passes: 8+, one letter, one digit
if (password.length < 8) return "Password must be at least 8 characters long";
```

**Why it matters**

* **Account enumeration:** `/register` and `/admin/riders` (admin-only) return
  `409 EMAIL_IN_USE` for existing addresses. On login, an unknown email
  answers in a few milliseconds (no hash), while a known email answers after a
  bcrypt cost-12 comparison (typically 150–400 ms). An attacker can submit any
  address through `/api/auth/login` and distinguish registered accounts by
  response time, then target them.
* **No per-account throttling:** the only protection is `authLimiter` — 40
  requests / 15 minutes **per IP** across all auth routes, with a shared bucket
  (login + register + forgot-password + reset + resend + change-password +
  admin login + rider login). A distributed attacker (a handful of IPs, or
  XFF spoofing per SC-09) can make thousands of guesses per hour against one
  account; there is no lockout, exponential backoff or CAPTCHA. Conversely, one
  noisy client behind a shared NAT exhausts the bucket for everyone on that IP.
* **Weak password policy:** `Password1`, `abc12345` and the demo
  `Admin@12345` are all accepted; there is no breached-password check.

**Remediation**

1. **Uniform responses:** make registration always return the same 201-style
   message ("If that address can be registered, check your inbox for a
   verification link") and handle the duplicate case by emailing the existing
   account instead of returning `409`. Keep the internal check.
2. **Constant-time login:** always run a bcrypt comparison against a dummy
   hash when the user is missing:

   ```js
   const DUMMY_HASH = "$2a$12$.....................................................";
   const hash = user?.passwordHash || DUMMY_HASH;
   const matches = await bcrypt.compare(password, hash);
   if (!user || !matches) throw unauthorized("Email or password is incorrect", "INVALID_CREDENTIALS");
   ```

   (Generate a real dummy hash once with `bcrypt.hashSync("dummy", 12)`.)
3. **Per-account throttling** on failed logins (e.g. 5 failures → 1 min, 10 →
   15 min, 20 → lock + email alert), keyed by normalized email + IP, stored in
   Mongo/Redis so it survives restarts and scales across instances; alert on
   distributed failures.
4. **Password policy:** minimum 12 characters (or passphrase), allow up to 72
   bytes, reject known-breached passwords (HIBP range API with k-anonymity) and
   common patterns (`Admin@12345`, `Password1`). Add optional TOTP/WebAuthn MFA
   for admin accounts — the highest-value control here.
5. Apply the account throttle to `/api/admin/login` and `/api/rider/login` too
   (separate buckets per role).

**Verification** — time 20 logins with unknown vs known emails: medians should
be within noise after the dummy hash is added. Registering an existing email
must not return a distinguishable status/body. The 6th failed login for one
account must be delayed/locked regardless of source IP.

---

### SC-11 — Cookie lifetime ignores `JWT_EXPIRES_IN` and lacks `__Host-` hardening

| | |
|---|---|
| **Severity** | Low |
| **Confidence** | High |
| **CWE** | CWE-613 (insufficient session expiration), CWE-1004 (sensitive cookie without HttpOnly — HttpOnly *is* set; gap is prefix/scope hardening) |
| **OWASP** | A07 Identification & Authentication Failures, A05 Security Misconfiguration |
| **Location** | `server/src/middleware/auth.js:7,17-25`; `server/src/config/env.js:29`; `README.md:399` |

**Evidence**

```js
// middleware/auth.js:17-25
export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: env.cookieSecure,
    maxAge: 7 * 24 * 60 * 60 * 1000,   // hardcoded 7 days
    path: "/"
  };
}
// JWT is signed with { expiresIn: env.jwtExpiresIn } (default "7d")
```

**Why it matters**

The browser cookie and the signed token have **independent lifetimes**. Setting
`JWT_EXPIRES_IN=1h` leaves a 7-day cookie holding an expired token (requests
fail with 401 while the browser keeps sending the dead cookie); setting
`JWT_EXPIRES_IN=30d` drops the cookie after 7 days and signs users out early.
The README documents `JWT_EXPIRES_IN` as "Cookie lifetime" (`README.md:399`),
which is not what the code does. The cookie name `slicehouse_token` also lacks
the `__Host-` prefix, so a sibling subdomain can set a cookie named
`slicehouse_token` with `Domain=.example.com` (cookie tossing / session
fixation) — browsers refuse `__Host-` cookies with a Domain attribute.

**Remediation**

* Derive both from one value. A tiny duration parser is enough (`"7d"`,
  `"12h"`, `"30m"`, seconds):

  ```js
  // utils/duration.js — parse "7d" / "12h" / "30m" / "900" → milliseconds
  export function durationMs(value, fallbackMs = 7 * 864e5) { ... }

  // env.js
  jwtExpiresInMs: durationMs(process.env.JWT_EXPIRES_IN, 7 * 864e5),

  // middleware/auth.js
  export const AUTH_COOKIE = "__Host-slicehouse_token";
  export function cookieOptions() {
    return { httpOnly: true, sameSite: "lax", secure: true, maxAge: env.jwtExpiresInMs, path: "/" };
  }
  ```

  `__Host-` requires `Secure`, `Path=/` and no `Domain` — which means HTTPS in
  every environment where the cookie is set; keep `secure: env.isProduction`
  while the name is plain `slicehouse_token`, or always use HTTPS locally via a
  dev TLS proxy / mkcert once you switch names.
* Update `README.md:399` and `.env.example` to describe cookie lifetime as
  derived from `JWT_EXPIRES_IN`.
* Add a `clearCookie` call with the same name/options on logout.

**Verification** — set `JWT_EXPIRES_IN=15m`, log in, inspect the `Set-Cookie`
header: `Max-Age=900` must match `exp - iat` of the JWT (minus clock skew).

---

### SC-12 — Weak 4-digit delivery OTP

| | |
|---|---|
| **Severity** | Low |
| **Confidence** | High |
| **CWE** | CWE-521 (weak password/OTP requirements), CWE-312 (cleartext storage), CWE-307 |
| **OWASP** | A07 Identification & Authentication Failures, A02 Cryptographic Failures |
| **Location** | `server/src/models/Order.js:87-91`; `server/src/routes/orders.js:59-61`; `server/src/routes/rider.js:32-42,335-410`; `server/src/routes/admin.js:724-737` |

**Evidence**

```js
// orders.js:59-61
function generateOtp() {
  return String(crypto.randomInt(0, 10000)).padStart(4, "0");   // 10,000 possibilities
}

// rider.js:379-397 — plain !== compare; 5 attempts then lock
if (order.delivery.otp !== otp) {
  order.delivery.otpAttempts = (order.delivery.otpAttempts || 0) + 1;
  const remaining = Math.max(0, 5 - order.delivery.otpAttempts);
  ...
}
```

The OTP is stored in plaintext (`delivery.otp`), never expires, and is
returned to the customer in every order response (intended) and to admins;
`toRiderOrder` correctly strips `otp`, `otpAttempts` and `otpLocked` from
rider responses. The admin reset endpoint (`admin.js:724-737`) clears
`otpAttempts`/`otpLocked` **without rotating the code**, and nothing marks the
OTP as consumed after delivery (the order status closes the flow).

**Why it matters**

A dishonest rider (or anyone with rider credentials — see the known demo rider
in SC-01) can attempt delivery without the customer's code. Five guesses out of
10,000 is a 0.05% chance per order; over hundreds of orders, and with an admin
willing to reset locks (or social-engineered to), the probability accumulates.
If the rider is also the one collecting cash (COD), guessing the OTP lets them
close the order without the customer's confirmation. The plaintext OTP in the
database is also exposed by any read-only database leak or backup, and the
non-constant-time compare is a (very minor) side channel. The 5-attempt lockout
is good; the remaining weaknesses are entropy, lifetime, storage and rotation.

**Remediation**

* Use 6 digits (1,000,000 possibilities) or an 8-character base32 code; show
  it as a one-time code valid for, say, 30 minutes after pickup.
* Store only a keyed hash: `otpHash = HMAC-SHA256(OTP_PEPPER, orderId + otp)`,
  compare with `crypto.timingSafeEqual`.
* Rotate the OTP when the admin resets attempts, and expire it after
  `otpExpiresAt`; add an attempts lock at 3–5 and email the customer on lock.
* Better UX: let the customer confirm delivery from their own order page
  (push/link) instead of reading a code to the rider — the strongest version of
  this control.
* Zero out the hash after successful delivery.

**Verification** — after delivery the order must no longer accept the OTP;
after admin reset the previous OTP must fail and the customer must see a new
one; database fields must not contain the plaintext code.

---

### SC-13 — Production CSP allows inline event handlers and inline styles

| | |
|---|---|
| **Severity** | Low |
| **Confidence** | High |
| **CWE** | CWE-1021 (improper restriction of rendered UI layers/frames), CWE-693 (protection mechanism failure) |
| **OWASP** | A05 Security Misconfiguration |
| **Location** | `server/src/app.js:41-73` |

**Evidence**

```js
// app.js:44-53
contentSecurityPolicy: env.isProduction
  ? { directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://checkout.razorpay.com"],
        scriptSrcAttr: ["'unsafe-inline'"],   // ← allows onclick="..." attributes
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        ...
      } }
  : false
```

**Why it matters**

The production CSP is otherwise strong (`default-src 'self'`, no
`unsafe-inline` in `script-src`, Razorpay and fonts allowlisted). But
`script-src-attr 'unsafe-inline'` explicitly re-allows **inline event handler
attributes**; that is the exact sink a CSP is meant to block when an HTML
injection is ever found. React does not need it — React attaches listeners
programmatically and JSX `onClick` compiles to `addEventListener`, not to
`onclick=` attributes. `style-src 'unsafe-inline'` is broader than needed for a
Vite build that emits CSS files (though inline `style={{}}` props on elements
are set via CSSOM and are not blocked by `style-src`; verify after removal).
The CSP is also completely disabled when `NODE_ENV !== "production"`, so
staging/preview deployments get no protection. `crossOriginResourcePolicy:
false` removes the default `same-origin` isolation unnecessarily.

**Remediation**

```js
contentSecurityPolicy: {
  directives: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "https://checkout.razorpay.com"],
    // remove scriptSrcAttr entirely
    styleSrc: ["'self'", "https://fonts.googleapis.com"],  // add hashes/nonces only if a third-party injects inline styles
    fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
    imgSrc: ["'self'", "data:", "https://images.unsplash.com"],
    connectSrc: ["'self'", "https://api.razorpay.com", "https://lumberjack.razorpay.com"],
    frameSrc: ["https://api.razorpay.com", "https://checkout.razorpay.com"],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'none'"]
  }
}
```

* Enable the policy in staging/preview too (drop the `env.isProduction ? … :
  false` branch, or gate on `NODE_ENV !== "development"`).
* Keep `crossOriginResourcePolicy` at its default (`same-origin`) unless a
  concrete cross-origin image use case requires otherwise.
* Test the Razorpay checkout flow and Google Fonts rendering in a staging build
  with the tightened policy and report CSP violations (`Content-Security-Policy-
  Report-Only` first).

**Verification** — in a production build, `document.querySelector('[onclick]')`
must not exist; CSP response header must not contain `script-src-attr` or
`unsafe-inline` in script directives; the browser console must show no CSP
violations while browsing menu, checkout and admin pages.

---

### SC-14 — Localhost origins allowed in production CORS

| | |
|---|---|
| **Severity** | Low |
| **Confidence** | High |
| **CWE** | CWE-942 (permissive cross-domain policy with untrusted domains), CWE-346 |
| **OWASP** | A05 Security Misconfiguration |
| **Location** | `server/src/app.js:21-33,75-80` |

**Evidence**

```js
// app.js:21-33
const allowedOrigins = new Set([
  env.clientUrl,
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:4173",
  "http://127.0.0.1:4173"
]);
function corsOrigin(origin, callback) {
  if (!origin) return callback(null, true);
  if (allowedOrigins.has(origin)) return callback(null, true);
  return callback(new Error(`Origin ${origin} is not allowed by CORS`));
}
app.use(cors({ origin: corsOrigin, credentials: true }));
```

**Why it matters**

The four local development origins are allowlisted in every environment,
including production, with `credentials: true`. `SameSite=Lax` currently stops
cross-site `fetch()` from `localhost` to the production API from carrying the
session cookie (they are different sites), which keeps the practical impact low
today. But the allowlist grants "trusted origin" status to anything that can
bind port 5173/4173 on a user's machine (another dev server, a malicious local
process, a localhost tunnel), and it becomes directly exploitable the moment
cookies are set `SameSite=None` for a separate API domain, bearer tokens are
used from browser JS, or a browser treats the endpoints as same-site. It also
makes the production CORS policy depend on dev tooling ports that do not exist
there. Separately, rejected origins throw a plain `Error`, so the global error
handler logs it as a 500 (or returns a confusing error) instead of a clean
403.

**Remediation**

```js
const allowedOrigins = new Set([
  env.clientUrl,
  ...(env.isProduction ? [] : [
    "http://localhost:5173", "http://127.0.0.1:5173",
    "http://localhost:4173", "http://127.0.0.1:4173"
  ])
]);
function corsOrigin(origin, callback) {
  if (!origin || allowedOrigins.has(origin)) return callback(null, true);
  const err = new Error("Origin not allowed by CORS");
  err.status = 403; err.code = "CORS_ORIGIN_DENIED";
  callback(err);   // 403 handled by errorHandler, not 500
}
```

Better: use an explicit `ALLOWED_ORIGINS` environment variable (comma-separated)
in production instead of deriving from `CLIENT_URL` alone, and log denied
origins for monitoring.

**Verification** — in production mode, `curl -H "Origin: http://localhost:5173"
-i https://api…/api/menu` must not return
`Access-Control-Allow-Origin: http://localhost:5173`; with an allowed origin it
must.

---

### SC-15 — Minor information exposure and inconsistent rate limiting

| | |
|---|---|
| **Severity** | Low |
| **Confidence** | High |
| **CWE** | CWE-200 (information exposure), CWE-770 (resource exhaustion) |
| **OWASP** | A05 Security Misconfiguration |
| **Location** | `server/src/app.js:86-94`; `server/src/routes/auth.js:110-146` (verify-email); `server/src/middleware/rateLimit.js:11-17,30-38` |

**Evidence**

```js
// app.js:86-94 — unauthenticated, mounted before apiLimiter
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    time: new Date().toISOString(),
    database: env.usingMemoryDb ? "in-memory" : "external",
    razorpay: env.razorpay.enabled ? "test-mode" : "demo-checkout",
    email: env.smtp.configured ? "smtp" : "dev-outbox"
  });
});
```

**Why it matters**

`/api/health` is public and, in particular, `razorpay: "demo-checkout"`
advertises exactly the condition that makes SC-03 exploitable — an attacker
doing reconnaissance learns whether free "demo" payments are available before
even creating an account. It also reveals whether e-mails are delivered for
real (`dev-outbox` means SC-02 may be in effect) and whether an in-memory demo
DB is in use. Separately, `POST /api/auth/verify-email` (`auth.js:110-112`) is
not wrapped in `authLimiter` (only the global 600 requests / 15 minutes per
IP); every other auth endpoint — login, register, forgot-password,
reset-password, resend-verification and change-password — has the tighter
limiter. The 256-bit tokens make guessing infeasible, so this is a consistency
gap rather than an urgent brute-force risk.

**Remediation**

* Public health check returns only `{ status: "ok" }` (plus maybe a commit
  version). Move deployment details to an admin-authenticated endpoint
  (`GET /api/admin/health`) or require a secret header
  (`X-Health-Token`) for the verbose version.
* Mount `authLimiter` on `/verify-email` as well, for consistency with the
  other auth endpoints.
* Return `Cache-Control: no-store` on health and auth responses.

**Verification** — unauthenticated `GET /api/health` body contains only
status/version; the verbose variant requires an admin session or token.

---

### SC-16 — CSRF protection relies entirely on SameSite and JSON

| | |
|---|---|
| **Severity** | Informational |
| **Confidence** | High |
| **CWE** | CWE-352 (cross-site request forgery) |
| **OWASP** | A01 Broken Access Control |
| **Location** | `server/src/middleware/auth.js:17-25`; `server/src/app.js:75-84` |

**Evidence**

No anti-CSRF token is issued or checked anywhere in `server/src/`. Every
state-changing endpoint is a `POST`, `PATCH` or `DELETE` handled by JSON
routes, authenticated by an `httpOnly`, `SameSite=Lax` cookie.

**Why it matters (and why it is rated informational)**

This is a **defence-in-depth gap, not a confirmed vulnerability**. Three
existing properties combine to block classic CSRF today:

1. `SameSite=Lax` cookies are **not sent on cross-site POST/PATCH/DELETE**
   requests (only on top-level GET navigations), and no GET route mutates data.
2. `express.json()` only parses `application/json`. An HTML form or
   `navigator.sendBeacon` cannot send that content type, and cross-origin
   `fetch` with `Content-Type: application/json` triggers a CORS preflight that
   the allowlist rejects (SC-14 is about localhost only).
3. No mutation accepts `GET` query parameters.

The residual risk: cookie is not `__Host-` prefixed (SC-11), so a sibling
subdomain could set a cookie; future acceptance of form/multipart bodies or
`text/plain` would remove the content-type barrier; browsers/extensions with
loose SameSite handling exist; and the protection is implicit rather than
specified and tested. A JSON-CSRF bypass via legacy plugins is not applicable
to modern browsers.

**Remediation**

* Add an explicit `Origin` / `Referer` check for every non-GET request
  (reject if `Origin` is absent or not in the allowlist) — cheap and testable.
* Adopt the `__Host-` cookie prefix (SC-11) so only the exact origin can set the
  session cookie.
* Keep mutation endpoints JSON-only; if a form endpoint is ever added, issue
  and verify a double-submit CSRF token (or use `SameSite=Strict` for it).
* Add an automated test that a cross-origin POST with an `Origin` header from an
  untrusted site is rejected.

**Verification** — a `POST /api/orders` with `Origin: https://evil.example`
must be rejected (403) by the Origin check even though browsers would already
withhold the cookie.

---

## 6. Dependency vulnerabilities (SCA)

**Command:** `npm.cmd audit --json` and `npm.cmd audit --omit=dev --json`
against the committed `package-lock.json` (lockfileVersion 3, 306 packages:
139 prod, 168 dev, 53 optional). Full advisory list (with every GHSA id and
range) generated in [`../evidence/dependency_advisories.md`](../evidence/dependency_advisories.md);
raw JSON in `dependency_audit_all.json` / `dependency_audit_prod.json`.

| Scope | Critical | High | Moderate | Low | Total |
|---|---|---|---|---|---|
| All dependencies | 5 | 1 | 3 | 0 | **9** |
| Production only (`--omit=dev`) | 2 | 1 | 3 | 0 | **6** |

`npm audit fix --dry-run --json` did not reduce the count (9 remain): the fixes
need explicit version bumps, including three semver-major upgrades
(`mongoose`, `nodemailer`, `node-cron`).

### DEP-01 — `mongoose`, `mongodb` driver and `mongodb-memory-server`

| | |
|---|---|
| **Installed** | `mongoose` 8.24.8 (runtime), `mongodb` 6.22.0 (root + nested), `mongodb-memory-server` 10.4.3 (dev) |
| **Advisories** | `mongoose`: 3 (fix available); `mongodb`: 3; `mongodb-memory-server` / `-core`: inherited from `mongodb` |
| **Severity** | Critical per npm audit (package level) |

Key advisories:

* `mongoose` — **sanitizeFilter bypass** via MongoDB internal top-level query
  operators such as `$_internalSchemaXor` ([GHSA-25v4-hrwm-qj9f](https://github.com/advisories/GHSA-25v4-hrwm-qj9f));
  **sanitizeProjection bypasses** allowing fields marked `select: false` to be
  returned ([GHSA-xfcm-rmv3-crmq](https://github.com/advisories/GHSA-xfcm-rmv3-crmq)),
  and projection-expression bypass ([GHSA-5554-xpxf-j3jr](https://github.com/advisories/GHSA-5554-xpxf-j3jr)).
  Vulnerable range: `5.7.6 – 9.11.4`.
* `mongodb` — **SRV validation can redirect database traffic** outside the
  expected domain ([GHSA-qmhq-mh7j-xr7c](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c),
  critical, fixed in 7.8.0); **OIDC environment confusion** leaking
  human-callback bearer tokens ([GHSA-c5cf-gf4q-92vj](https://github.com/advisories/GHSA-c5cf-gf4q-92vj),
  fixed in 7.9.0); driver timeout exposing other users' replies
  ([GHSA-77w5-j825-v4qm](https://github.com/advisories/GHSA-77w5-j825-v4qm),
  high, `6.11.0 – 6.21.x`; the installed 6.22.0 is outside this range).

**Reachability in Slice House:** limited *today* — the app never calls
`sanitizeFilter()`/`sanitizeProjection()`, no raw user-supplied filter objects
reach Mongoose (every query value is normalised to a string or validated
against an allowlist; see Section 8), and `MONGO_URI` is operator-controlled.
The Mongoose advisories matter if a future route passes a request object into a
query filter. The package-level **critical** rating is what npm assigns; the
review's own code-level risk is Low, but this is still the highest-value
upgrade because the driver powers everything.

**Remediation:** upgrade `mongoose` to **9.13.7** (latest; ≥ 9.11.5 is the
first fixed line) and confirm the bundled `mongodb` is ≥ 7.9.x; check the
Mongoose 9 migration notes (Node ≥ 20, driver 7). Re-run `npm audit` — the
`mongodb` and `mongodb-memory-server-core` entries should clear. Upgrade
`mongodb-memory-server` to **12.1.0** (dev only) or drop it in CI/favour a
real MongoDB service container. Most importantly, never let the production
boot path import `mongodb-memory-server` (`config/db.js:21-38`): require
`MONGO_URI` when `NODE_ENV=production`.

```bash
npm.cmd install mongoose@^9.13.7
npm.cmd install -D mongodb-memory-server@^12.1.0
npm.cmd audit --omit=dev
```

### DEP-02 — `nodemailer`

| | |
|---|---|
| **Installed** | 6.10.1 (runtime) |
| **Advisories** | 22 (high package rating) |
| **First fixed line** | ≥ 10.1.4; recommended **11.4.1** (latest) |

GHSA entries include: recipient-domain validation / IDN allow-list bypasses
(GHSA-mm7p-fcc7-pg87, GHSA-wmmp-3585-3rmp, GHSA-cc9r-2j5m-2m83, GHSA-m943-m63m-w62w,
GHSA-85x2-q946-cp5h, GHSA-g73g-hqqh-jr95, GHSA-8vvx-rff5-p5rq, GHSA-8c8m-p3m8-cjg8);
SMTP command injection via CRLF in transport `name` (GHSA-vvjj-xcjg-gr5g) and
List-* headers (GHSA-268h-hp4c-crq3); `raw` message option bypassing
`disableFileAccess` / `disableUrlAccess` → arbitrary file read / SSRF
(GHSA-p6gq-j5cr-w38f, GHSA-wqvq-jvpq-h66f, GHSA-8m3c-c648-2xjj); addressparser DoS
(GHSA-rcmh-qjqh-p98v, GHSA-2x7j-588g-ccc2, GHSA-v53p-9fqp-m79j) and TLS
certificate validation on OAuth2 token fetch (GHSA-r7g4-qg5f-qqm2). See the
generated evidence file for the complete list with links.

**Reachability:** low in the current code — `mailer.js` calls
`transporter.sendMail({ from, to, subject, html, text })` only; `to` comes from
validated user emails (regex forbids whitespace, so no CRLF), `subject` is
static or contains a generated order number, no attachments, no `raw`, no
user-controlled transport name, and `http`/`https` transport options are not
used. Still, `nodemailer` is a runtime dependency parsing untrusted SMTP server
replies; upgrade is low effort (the sendMail API is unchanged in v7+ / v11).

**Remediation:** `npm.cmd install nodemailer@^11.4.1` (check Node engine ≥ 20
and run a real send test against your SMTP provider, including STARTTLS on
587 and implicit TLS on 465).

### DEP-03 — `vite` (dev only)

* Installed: 6.4.5 (direct devDependency of `client`).
* Advisory: **Vite network-exposed development server permits remote code
  execution** — [GHSA-p4f5-76q4-ffq7](https://github.com/advisories/GHSA-p4f5-76q4-ffq7),
  range `4.0.0 – 6.4.5`, fixed in 6.4.6 (latest 8.4.6). npm rates it critical.
* Reachability: only if the Vite dev server is exposed beyond localhost
  (`vite --host 0.0.0.0` or a tunnelled dev port). `vite.config.js` does not set
  `host`, so the default is localhost — not reachable in normal use and not
  part of the production bundle. Development machines and CI can still be
  attacked if someone follows a malicious link to a dev server or uses a
  container that publishes port 5173.
* **Remediation:** upgrade to `vite@^6.4.6` (minimal) or latest 8.x; keep the
  dev server bound to loopback.

### DEP-04 — `axios`

* Installed: 1.21.0 (`client` runtime). Advisory:
  **allowAbsoluteUrls bypass can redirect requests from a slash-only baseURL**
  — [GHSA-26pv-57r2-4g6r](https://github.com/advisories/GHSA-26pv-57r2-4g6r),
  moderate, range `>=1.0.0 <1.22.0`. Fixed in ≥ 1.22.0 (latest 1.23.0).
* Reachability: interesting because `client/src/lib/api.js` uses a slash-only
  baseURL (`baseURL: "/api"`), the exact precondition. However the app never
  passes a user-controlled absolute URL to `api.get/post` — every path is a
  hard-coded template string — so there is no current input that turns this
  into SSRF/exfiltration; it is a latent trap for future code.
* **Remediation:** `npm.cmd install axios@^1.23.0` and keep a rule that request
  paths are literals or `encodeURIComponent`-escaped ids, never raw user input.

### DEP-05 — `node-cron` → `uuid`

* Installed: `node-cron` 3.0.3 (runtime) → `uuid` 8.3.2. Advisory:
  uuid missing buffer bounds check in v3/v5/v6 when `buf` is provided
  ([GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq)),
  moderate; fixed in `uuid` ≥ 11.1.1. `node-cron` 3.0.3 pins the old uuid;
  fixed by **node-cron 4.7.0** (semver-major).
* Reachability: not reachable — Slice House only calls `cron.validate()` and
  `cron.schedule()` with the operator-set `LOW_STOCK_CRON`, never uuid. Low
  practical risk; upgrade window is flexible.
* **Remediation:** `npm.cmd install node-cron@^4.7.0`; confirm the low-stock
  schedule still starts (API `cron.schedule(expr, fn)` is unchanged; test
  `LOW_STOCK_CRON` validation and the boot-time log line).

### DEP-06 — `mongodb-memory-server` (dev only)

Covered with DEP-01. It is the source of 2 of the 5 critical package entries
because it pulls its own `mongodb` and `mongodb-memory-server-core` copies.
Upgrade to 12.1.0 and keep it out of production startup.

### 6.1 Suggested dependency upgrade order

| Step | Command | Expected result |
|---|---|---|
| 1 | `npm.cmd install axios@^1.23.0` | clears axios (client) |
| 2 | `npm.cmd install -w client -D vite@^6.4.6` (or latest 8.x) | clears vite |
| 3 | `npm.cmd install nodemailer@^11.4.1` | clears 22 nodemailer advisories |
| 4 | `npm.cmd install node-cron@^4.7.0` | clears node-cron + uuid |
| 5 | `npm.cmd install mongoose@^9.13.7` | clears mongoose, mongodb, mongodb-memory-server-core (shared driver) |
| 6 | `npm.cmd install -D mongodb-memory-server@^12.1.0` | clears the remaining dev-only copy |
| 7 | `npm.cmd audit` + build + smoke tests | 0 known vulnerabilities |

> After each step run `npm test`/the app's smoke flow (register → verify →
> login → place COD order → rider claim/pickup/OTP deliver; admin status, stock
> low alerts; Razorpay sandbox payment verify). The Mongoose 9 and Node-cron 4
> bumps are the ones most likely to need small code changes.

---

## 7. Static analysis results

* **ESLint 9.39.5 + eslint-plugin-security 3.x** over 69 files (server + client)
  produced **17 messages in 10 files**, all triaged as false positives or
  safe-by-construction:
  * 15 × `security/detect-object-injection` — bracket lookups on validated keys
    or constant-key maps (e.g. `STATUS_RANK[target]` after allowlist check,
    `SIZES[size]` after validation, client price maps).
  * 1 × `security/detect-non-literal-regexp` — `new RegExp(escapeRegex(q).slice(0, 40), "i")`
    in `admin.js:231`; input is regex-escaped at `admin.js:54-56` and length-capped,
    so no ReDoS or regex-injection is possible.
  * 1 × `security/detect-non-literal-fs-filename` — `fs.writeFile` in the dev
    outbox mailer (`mailer.js:55`); filename is built from a fixed directory, a
    timestamp and `slugify(subject)` (only `[a-z0-9-]`), so traversal cannot survive.
* Rules that produced **no hits**: `detect-eval`, `detect-implied-eval`,
  `detect-new-func`, `detect-child-process`, `detect-unsafe-regex`,
  `detect-pseudoRandomBytes`, `detect-possible-timing-attacks`.
* **Manual pattern scan** over `server/src` and `client/src` for `eval(`,
  `new Function`, `child_process`, `innerHTML`, `dangerouslySetInnerHTML`,
  `document.write`, `res.send(<html>)`, raw `find(req…` and similar returned no
  dangerous sinks. React escapes rendered output; `templates.js` escapes all
  interpolated values with `escapeHtml` (including `title` and `name` through
  `layout()`), and the only raw-HTML interpolations are static template
  fragments.
* Full triage table: [`../evidence/eslint_security_summary.md`](../evidence/eslint_security_summary.md);
  raw JSON: `evidence/eslint_security.json`.

**Tool gap:** Semgrep was not installed in the review environment, so
cross-file taint tracking (source → sanitizer → sink) was done manually rather
than by a dedicated SAST engine. The manual traces are summarised per finding
in Section 5 and per control in Section 8.

---

## 8. Controls verified (what is already good)

These controls were checked and found to work as intended. They are worth
preserving during refactoring and adding regression tests for.

| Control | Where | What was verified |
|---|---|---|
| Server-side price calculation | `services/orderBuilder.js`, `utils/price.js` | Client sends only ingredient **codes**, size and quantity; names, prices, `unitPrice`, `lineTotal`, subtotal, delivery fee, tax and total are rebuilt from the database. Quantity is an integer 1–20, ≤ 20 pizzas per order, ≤ 8 vegetables, size and category checked against allowlists. Price tampering is not possible. |
| Order ownership (no IDOR) | `routes/orders.js:252-255,286-289,333-358,367-371` | Every customer order read/payment/cancel query filters `{ _id, user: req.user._id }`; another user's order returns 404. |
| Admin authorisation | `middleware/auth.js:67-73`, `routes/admin.js:121` | `router.use(requireAdmin)` covers every route after `/login`; role is read from the database user (`attachUser` loads `User.findById`), not trusted from the JWT claim; admin edit endpoints validate every field. |
| Rider scoping & data minimisation | `routes/rider.js:32-71,112,127-222` | `router.use(requireRider)` after `/login`; assigned orders queried with `rider: req.user._id`; unassigned queue strips address/name/phone to city + PIN; `toRiderOrder` removes `otp`, `otpAttempts`, `otpLocked` from all rider responses; claim is atomic (`findOneAndUpdate` with `rider: null`); inactive riders rejected. |
| OTP attempt lockout | `routes/rider.js:356-397` | Five wrong OTPs lock the order; Cash-on-Delivery orders must be marked paid before delivery; delivery requires `Sent to Delivery` status. (Entropy weaknesses are SC-12.) |
| Payment signature verification | `routes/orders.js:47-51,303-313` | HMAC-SHA256 over `razorpayOrderId|razorpayPaymentId` with the server secret, compared using `crypto.timingSafeEqual`; the Razorpay order id must match the one stored on this order; demo endpoint disabled when Razorpay is enabled (but see SC-03 for the reverse). |
| Atomic stock decrement | `services/inventory.js:32-57` | Each ingredient is decremented with `findOneAndUpdate({ code, available: true, stock: { $gte: qty } }, { $inc: { stock: -qty } })`; partial application is rolled back on failure. Prevents overselling across concurrent orders (order-level save races are SC-07). |
| Password storage | `routes/auth.js:93,305,342`, `models/User.js:33-37` | bcrypt cost 12; `passwordHash` has `select: false`; `toSafeJSON()` never returns it; passwords limited to 72 chars (bcrypt input limit) and never logged. |
| Reset/verify token handling | `utils/tokens.js`, `models/Token.js`, `routes/auth.js:40-50,288-311` | 256-bit random token from `crypto.randomBytes(32)`; only SHA-256 hash stored; single-use (`usedAt`), TTL index, previous unused tokens deleted on re-issue; reset token 60 min, verify 24 h. Uniform "if an account exists" responses (except for SC-02's dev field). |
| Session invalidation on password change | `middleware/auth.js:44-52`, `routes/auth.js:306,343` | Tokens issued before `passwordChangedAt` are rejected (one-second edge case noted in SC-05). |
| `httpOnly` / `SameSite` cookies | `middleware/auth.js:17-25` | `httpOnly: true`, `sameSite: "lax"`, `secure` defaults to `true` in production; cookie cleared on logout. |
| Security headers | `server/src/app.js:41-73` | Helmet defaults (X-Content-Type-Options, X-Frame-Options/frame-ancestors, Referrer-Policy, HSTS, no X-Powered-By) + a restrictive production CSP with an explicit allowlist (weaknesses in SC-13). |
| Body size limits | `server/src/app.js:82` | `express.json({ limit: "200kb" })`; no urlencoded/multipart parser, no file uploads. |
| Input validation | `utils/validation.js` | Central `requireString` (trim, collapse whitespace, length bounds), email normalisation, password policy function, strict address validation (phone digits 10–15, pincode regex, lengths), ISO date validation for attendance, month regex, allowlists for statuses/roles/sizes/categories. Rejects objects/arrays where strings are expected (`String(value)` after `cleanValue`). |
| NoSQL injection | all routes | Every filter value is a normalised scalar or allowlisted; `admin.js` escapes user search before `new RegExp`; `$expr`/aggregation pipelines use constants. No `$where`, no user-controlled operators. |
| XSS safety | `services/templates.js`, `client/src` | `escapeHtml()` applied to every interpolated name, address, city, item, pincode, phone, OTP and URL in email HTML; React JSX renders text safely; no `dangerouslySetInnerHTML`/`innerHTML` in the client; client-side redirect URLs come from `env.clientUrl`. |
| Error handling | `middleware/error.js` | Unknown routes → 404 JSON; Mongo `ValidationError`/`CastError`/duplicate key and JWT errors mapped to safe 4xx codes; 500 details replaced with a generic message in production; stack traces logged server-side only. |
| Transactional email hygiene | `services/mailer.js` | SMTP credentials read from env, never logged; dev outbox path is git-ignored; mailer failures on order confirmation are caught and logged without breaking the request. |
| Secret hygiene in git | `.gitignore`, `git ls-files` | `.env`, `server/dev-outbox/`, `server/.mongo-binaries/`, `client/dist/`, `node_modules/` are ignored and not tracked; only `.env.example` is committed; single commit in history, no secret files. `scripts/setup.js` generates a 48-byte random `JWT_SECRET` into the new `.env`. |
| Body-parser DoS baseline | `app.js:82` | 200 kB JSON limit plus global 600 req/15 min limit (subject to SC-09). |

---

## 9. Prioritised remediation roadmap

### Phase 1 — before any public deployment (0–3 days)

| Order | Action | Closes | Effort |
|---|---|---|---|
| 1 | Remove fail-open defaults: validate `JWT_SECRET` and `ADMIN_PASSWORD` at startup in production (fail fast); stop logging the admin password; never seed the known rider/staff in production | SC-01 | S |
| 2 | Gate dev links behind `EXPOSE_DEV_LINKS=true` and remove them from responses by default; add a non-loopback + non-production startup guard | SC-02 | S |
| 3 | Disable `/payment/demo` unless `DEMO_PAYMENTS=true` in non-production; require Razorpay keys in production | SC-03 | S |
| 4 | Delete raw reset/verify URL logging | SC-06 | XS |
| 5 | Upgrade dependencies (`mongoose`, `mongodb-memory-server`, `nodemailer`, `axios`, `node-cron`, `vite`) and re-run `npm audit` + smoke tests | DEP-01…06 | M |
| 6 | Replace `ensureAdmin` auto-promotion with create-only + explicit promote command | SC-04 | S |

### Phase 2 — within 2 weeks

| Order | Action | Closes | Effort |
|---|---|---|---|
| 7 | Add `tokenVersion`/session revocation, increment on logout + password change; pin `algorithms: ["HS256"]` | SC-05 | S–M |
| 8 | Make payment finalisation and cancellation atomic (conditional `findOneAndUpdate`, transaction on replica set, unique `razorpayPaymentId`); add concurrency tests | SC-07 | M |
| 9 | Introduce verified, password-confirmed email change flow with `pendingEmail`; `PATCH /profile` = name only | SC-08 | M |
| 10 | Make `trust proxy` an explicit env setting (default off); add per-account login throttling and dummy-hash timing equalisation; uniform registration response; stronger password policy | SC-09, SC-10 | S–M |
| 11 | Derive cookie `maxAge` from `JWT_EXPIRES_IN`; fix README; consider `__Host-` prefix | SC-11 | S |

### Phase 3 — hardening (30–60 days)

| Order | Action | Closes | Effort |
|---|---|---|---|
| 12 | Tighten CSP (`script-src-attr` removal, `style-src` cleanup, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`); enable in staging; keep `crossOriginResourcePolicy` default | SC-13 | S |
| 13 | Restrict CORS to `CLIENT_URL`/`ALLOWED_ORIGINS` in production; return 403 for denied origins | SC-14 | S |
| 14 | Minimise `/api/health`; add `authLimiter` to `/verify-email` | SC-15 | XS |
| 15 | Add Origin/Referer verification middleware for non-GET requests | SC-16 | S |
| 16 | Upgrade delivery OTP: 6 digits, expiry, HMAC at rest, rotate on admin reset, optional customer-side confirmation | SC-12 | M |
| 17 | Add MFA/WebAuthn for admins; automate `npm audit` and ESLint security in CI; add regression tests for each fixed finding | SC-10, DEP | M |

**Sizing:** XS < 1 hour, S = half a day or less, M = 1–3 days including tests.

---

## 10. Secure-coding checklist for future changes

Use this as a PR checklist for Slice House (and as a teaching checklist in
general):

**Secrets & configuration**
- [ ] No fallback value for `JWT_SECRET`, `ADMIN_PASSWORD`, payment keys or SMTP credentials; fail fast in production.
- [ ] No credentials, tokens or reset links in logs, error responses, analytics or client bundles.
- [ ] New safety features are opt-in (`FLAG=true`), never opt-out based on an unset variable.
- [ ] `NODE_ENV=production` and `TRUST_PROXY` are documented and verified by a deploy smoke test.

**Authentication & sessions**
- [ ] Login responses/timing are identical for unknown users and wrong passwords (dummy hash).
- [ ] Registration cannot be used to enumerate accounts.
- [ ] Password change and logout invalidate other sessions (token version / session id).
- [ ] Email and password changes require the current password + verification of the new address, with notification to the old one.
- [ ] Per-account + per-IP throttling on all credential and token endpoints.
- [ ] Cookies: `httpOnly`, `secure`, `SameSite=Lax/Strict`, `__Host-` prefix, lifetime derived from the token.

**Authorisation & business logic**
- [ ] Every query that touches user-owned data includes the owner filter.
- [ ] State transitions (pay/cancel/assign/deliver) are atomic conditional updates or transactions; idempotent on retry.
- [ ] Money, prices, totals and payment status are computed/verified server-side only.
- [ ] Demo/test paths are compiled out or explicitly gated out of production.
- [ ] Admin/rider creation and role changes are explicit operator actions with audit trail.

**Input, output & injection**
- [ ] Validate type, length and allowlist at the edge; reject objects/nulls where strings are expected.
- [ ] Always `escapeHtml` values going into email templates; never build HTML by string concatenation with raw input.
- [ ] Escape user input before building `RegExp`; bound its length.
- [ ] No `eval`, `new Function`, `child_process` with request data, or dynamic `require`.
- [ ] Use `crypto.randomBytes`/`randomInt` for tokens/OTPs; store only hashes; compare secrets with `timingSafeEqual`.

**Headers, CORS & dependencies**
- [ ] CSP has no `unsafe-inline` in script directives and is enabled outside local dev; HSTS + nosniff + frame-ancestors set.
- [ ] CORS allowlist contains only the exact production origins; never `localhost`, `*`, or regex reflection with credentials.
- [ ] `npm audit --omit=dev` is clean in CI; Dependabot/Renovate enabled; lockfile committed.
- [ ] Automated tests cover authentication, IDOR, role boundaries, payment verification and concurrency-sensitive transitions.

---

## 11. Limitations & disclaimer

* This is a **static review** of a fixed snapshot (`1bc746e`) using source
  inspection, `npm audit` and ESLint. No running instance was attacked, so
  timing claims (SC-10) and race windows (SC-07) are derived from code, not
  measured.
* Line numbers and snippets correspond to that snapshot. Later changes may
  shift them or already fix some findings.
* Dependency advisory data is a point-in-time view (29 December 2026) of the
  npm advisory database; new CVEs may exist now. Re-run `npm audit`.
* Several findings are **misconfiguration-dependent** (SC-01, SC-02, SC-03,
  SC-04, SC-09): the code path exists in the repository, but impact depends on
  how it is configured/deployed. They were rated on the realistic
  quick-start/production scenario. README §"Not production-hardened"
  acknowledges the project is a demo — that does not remove the risk if it is
  published or reused, and the fixes are cheap.
* The reviewer is the author of the target application. This is a
  self-assessment performed for learning; an independent review may prioritise
  differently or find issues missed here.
* No exploit code was run against any system; no third-party systems were
  tested. All testing stayed within the reviewer's own repository and local
  tooling.



