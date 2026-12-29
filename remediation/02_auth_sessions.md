# 02 — Authentication, sessions & account lifecycle

Covers **SC-02** (dev links in responses), **SC-05** (no session revocation),
**SC-06** (tokens in logs), **SC-08** (unverified email change), **SC-10**
(enumeration / brute force / weak passwords), **SC-11** (cookie lifetime and
hardening) and **SC-16** (explicit Origin check). Depends on `env.exposeDevLinks`,
`env.jwtExpiresInMs`, `env.allowedOrigins` and `env.trustProxy` from
[`01_env_and_bootstrap.md`](01_env_and_bootstrap.md).

> Reference patch against Slice House `1bc746e`. Not applied to the target.

## 1. `server/src/models/User.js` — add session version and pending email

Add to `userSchema` (after `passwordChangedAt` at line 51):

```js
    // Session revocation: every JWT carries `ver`. Logout / password change /
    // email change increments this value, invalidating all older tokens (SC-05).
    tokenVersion: { type: Number, default: 0 },
    // Two-step email change (SC-08): the new address is only promoted after
    // the token sent to it is redeemed.
    pendingEmail: { type: String, lowercase: true, trim: true, default: undefined }
```

Add `"email-change"` to the `type` enum in `server/src/models/Token.js:17`:

```js
enum: ["verify", "reset", "email-change"],
```

## 2. `server/src/middleware/auth.js` — sign/verify hardening (SC-05, SC-11)

Replace `signToken`, `cookieOptions` and `attachUser` (lines 9–60):

```js
export function signToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
      ver: user.tokenVersion ?? 0
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn, algorithm: "HS256" }
  );
}

/** Cookie lifetime is derived from JWT_EXPIRES_IN — one source of truth. */
export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: env.cookieSecure,
    maxAge: env.jwtExpiresInMs,
    path: "/"
  };
}

/** Options for res.clearCookie() — everything except maxAge. */
export function clearCookieOptions() {
  const { maxAge, ...rest } = cookieOptions();
  return rest;
}

export const attachUser = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const token = req.cookies?.[AUTH_COOKIE] || bearer;
  if (!token) return next();

  try {
    // Pin the algorithm: never let a token choose "none" or an asymmetric alg.
    const payload = jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });
    const user = await User.findById(payload.sub);
    if (!user) return next();

    // Explicit logout / password change / email change bumps tokenVersion.
    if ((payload.ver ?? 0) !== (user.tokenVersion ?? 0)) return next();

    // Defence in depth: tokens issued before the last password change are dead.
    if (
      user.passwordChangedAt &&
      payload.iat <= Math.floor(user.passwordChangedAt.getTime() / 1000)
    ) {
      return next();
    }

    req.user = user;
    req.tokenPayload = payload;
    return next();
  } catch {
    return next();
  }
});
```

**Cookie prefix (optional but recommended):** to switch `AUTH_COOKIE` to
`"__Host-slicehouse_token"` the site must be served over HTTPS in *every*
environment where the cookie is set (`secure: true`, `path: "/"`, no `Domain`).
If local development stays on plain HTTP, keep the plain name and note it as an
accepted residual risk; the `__Host-` prefix prevents a sibling subdomain from
"cookie tossing" a same-named cookie.

## 3. `server/src/routes/auth.js` — dev links, logs, revocation, enumeration

### 3.1 Dev links are opt-in (SC-02)

Replace lines 37–38:

```js
const devLink = (url) => (env.exposeDevLinks ? url : undefined);
```

`EXPOSE_DEV_LINKS=true` is only honoured when `NODE_ENV !== "production"`
(enforced again in `env.js`). All three call sites (`devVerifyUrl` in
`/register`, `/resend-verification`, `devResetUrl` in `/forgot-password`) stay
unchanged. Update the client (`ForgotPassword.jsx`, `Register.jsx`,
`VerifyEmail.jsx`, `Login.jsx`) to show the link only when the field is present
— already the case — and add a development banner in the UI when it is shown.

### 3.2 No raw tokens in logs (SC-06)

Replace lines 52–66:

```js
async function issueVerification(user) {
  const raw = await issueToken(user, "verify", VERIFY_TTL_MS);
  const url = `${env.clientUrl}/verify-email?token=${raw}`;
  console.info("[auth] Verification email issued", { userId: String(user._id) });
  await sendVerificationEmail(user, url);
  return url;
}

async function issuePasswordReset(user) {
  const raw = await issueToken(user, "reset", RESET_TTL_MS);
  const url = `${env.clientUrl}/reset-password?token=${raw}`;
  console.info("[auth] Password reset email issued", { userId: String(user._id) });
  await sendPasswordResetEmail(user, url);
  return url;
}
```

In development the link is still available in `server/dev-outbox/*.html`.
Add `token=` to any log-pipeline redaction rules as a safety net.

### 3.3 Uniform registration response (SC-10)

Replace lines 85–103 so a duplicate registration is indistinguishable from a new
one. If the address already exists, email the existing account a short notice
instead of replying `409`:

```js
const existing = await User.findOne({ email });

if (existing) {
  // Same status and body as a fresh registration; notify the real owner.
  sendExistingAccountNotice(existing).catch((error) =>
    console.warn("[mail] account-exists notice failed:", error.message)
  );
  return res.status(201).json({
    message: "Check your inbox for the next step.",
    devVerifyUrl: undefined
  });
}

const passwordHash = await bcrypt.hash(String(req.body.password), 12);
const user = await User.create({ name, email, passwordHash });
const verifyUrl = await issueVerification(user);

return res.status(201).json({
  message: "Check your inbox for the next step.",
  email: user.email,
  devVerifyUrl: devLink(verifyUrl)
});
```

Note: the `email` echo is still a small difference between existing and new
accounts — return the same shape by echoing `email` in both branches (the
caller already typed it) or echoing it in neither. `sendExistingAccountNotice`
is a small new template ("someone tried to register with your address — sign
in or reset your password") and does not include the entered password.

### 3.4 Constant-time login + generic errors (SC-10)

Replace lines 182–189:

```js
// A real bcrypt hash computed once at startup (cost 12) so unknown emails cost
// the same time as known ones — no timing oracle for account enumeration.
const DUMMY_HASH = await bcrypt.hash("slicehouse-dummy-password", 12); // module scope (top-level await, ESM)

const user = await User.findOne({ email }).select("+passwordHash");
const matches = await bcrypt.compare(password, user?.passwordHash || DUMMY_HASH);
if (!user || !matches) {
  throw unauthorized("Email or password is incorrect", "INVALID_CREDENTIALS");
}
```

Keep the `EMAIL_NOT_VERIFIED` branch only **after** the password matched — that
is fine (it reveals only that the *correct* password was supplied).

Apply the same dummy-hash pattern to `POST /api/admin/login` and
`POST /api/rider/login` (`routes/admin.js` and `routes/rider.js`).

### 3.5 Logout revokes every session (SC-05)

Replace lines 203–206:

```js
router.post(
  "/logout",
  asyncHandler(async (req, res) => {
    // attachUser ran globally, so req.user is set when the cookie was valid.
    if (req.user) {
      await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
    }
    res.clearCookie(AUTH_COOKIE, clearCookieOptions());
    res.json({ message: "Signed out" });
  })
);
```

`clearCookie` must receive the same `path`/`sameSite`/`secure` options as
`cookieOptions()` (without `maxAge`) or some browsers will keep the cookie.

If per-device logout is preferred over "sign out everywhere", add a `Session`
collection keyed by a random `jti` claim and delete the row on logout (TTL =
remaining token lifetime); `tokenVersion` is simpler and covers the lost-device
case as well.

### 3.6 Change-password / reset-password bump the version (SC-05)

In `POST /reset-password` (lines 305–311) and `POST /change-password` (lines
342–348):

```js
// reset-password
user.passwordHash = await bcrypt.hash(String(req.body.password), 12);
user.passwordChangedAt = new Date();
user.tokenVersion = (user.tokenVersion ?? 0) + 1; // kills every existing session
await user.save();
// ... mark token used + delete other reset tokens ...

// change-password (keep the current device signed in with the NEW version)
user.passwordHash = await bcrypt.hash(newPassword, 12);
user.passwordChangedAt = new Date();
user.tokenVersion = (user.tokenVersion ?? 0) + 1;
await user.save();
res.cookie(AUTH_COOKIE, signToken(user), cookieOptions());
```

### 3.7 Explicit Origin check for state-changing requests (SC-16)

Add a small middleware in `server/src/middleware/origin.js` and mount it in
`app.js` after CORS (see also 04_headers_cors_health.md, which defines the
shared `isAllowedOrigin()` helper and `AUTH_COOKIE` is imported from
`middleware/auth.js` in the real file):

```js
import { env, isAllowedOrigin } from "../config/env.js";
import { forbidden } from "../utils/ApiError.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function requireTrustedOrigin(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();

  const origin = req.headers.origin;

  // Same-origin requests from non-browser clients (curl, server-to-server,
  // tests) may omit Origin; browsers always send it on cross-site POST/PATCH.
  if (!origin) {
    const referer = req.headers.referer;
    if (referer) {
      try {
        if (isAllowedOrigin(new URL(referer).origin)) return next();
      } catch { /* malformed Referer — fall through */ }
      return next(forbidden("Request origin is not allowed", "ORIGIN_DENIED"));
    }
    // A cookie-bearing state-changing request without Origin/Referer is not
    // something a browser produces; reject it as a CSRF attempt.
    if (req.cookies?.[AUTH_COOKIE] || req.cookies?.["__Host-slicehouse_token"]) {
      return next(forbidden("Missing Origin header", "ORIGIN_MISSING"));
    }
    return next();
  }

  if (isAllowedOrigin(origin)) return next();
  return next(forbidden("Request origin is not allowed", "ORIGIN_DENIED"));
}
```

Add tests: cross-site `Origin: https://evil.example` + a valid session cookie on
`POST /api/orders` → `403 ORIGIN_DENIED`.

## 4. Verified email change (SC-08)

Replace `PATCH /api/auth/profile` (lines 219–255) so it edits **only the name**:

```js
router.patch(
  "/profile",
  requireAuth,
  asyncHandler(async (req, res) => {
    if (req.body?.email !== undefined && req.body.email !== req.user.email) {
      throw badRequest(
        "Use the email change flow to change your sign-in address",
        "EMAIL_CHANGE_REQUIRES_VERIFICATION"
      );
    }
    const name = requireString(req.body?.name, "Name", { min: 2, max: 80 });
    const user = await User.findById(req.user._id);
    if (!user) throw unauthorized("Please sign in to continue", "UNAUTHORIZED");
    user.name = name;
    await user.save();
    res.json({ message: "Profile updated", user: user.toSafeJSON() });
  })
);
```

Add the two-step flow (new endpoints; adapt the client Settings page):

```js
const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000;

// Step 1: confirm the current password, reserve the new address, mail both.
router.post(
  "/email/change-request",
  authLimiter,
  requireAuth,
  asyncHandler(async (req, res) => {
    const newEmail = normalizeEmail(req.body?.newEmail);
    const currentPassword = String(req.body?.currentPassword || "");
    if (!isValidEmail(newEmail)) throw badRequest("Enter a valid email address", "INVALID_EMAIL");

    const user = await User.findById(req.user._id).select("+passwordHash");
    const ok = user ? await bcrypt.compare(currentPassword, user.passwordHash) : false;
    if (!ok) throw unauthorized("Your password is incorrect", "INVALID_CREDENTIALS");

    if (newEmail !== user.email) {
      const taken = await User.exists({ email: newEmail, _id: { $ne: user._id } });
      if (taken) throw conflict("That email is already used by another account", "EMAIL_IN_USE");
    }

    user.pendingEmail = newEmail;
    await user.save();

    const raw = await issueToken(user, "email-change", EMAIL_CHANGE_TTL_MS);
    const confirmUrl = `${env.clientUrl}/confirm-email-change?token=${raw}`;

    // Confirm link goes to the NEW address; a warning notice goes to the OLD one.
    await sendEmailChangeConfirmEmail(user, newEmail, confirmUrl);
    await sendEmailChangeWarning(user, newEmail);
    res.json({ message: "Check the new address for a confirmation link." });
  })
);

// Step 2: redeem the token mailed to the new address.
router.post(
  "/email/change-confirm",
  authLimiter,
  asyncHandler(async (req, res) => {
    const raw = requireString(req.body?.token, "Token");
    const token = await Token.findOne({
      tokenHash: hashToken(raw),
      type: "email-change",
      usedAt: null,
      expiresAt: { $gt: new Date() }
    });
    if (!token) throw badRequest("This link is invalid or has expired", "INVALID_TOKEN");

    const user = await User.findById(token.user);
    if (!user || !user.pendingEmail) throw badRequest("This link is invalid or has expired", "INVALID_TOKEN");

    const oldEmail = user.email;
    user.email = user.pendingEmail;
    user.pendingEmail = undefined;
    user.emailVerified = true;
    user.emailVerifiedAt = new Date();
    user.tokenVersion = (user.tokenVersion ?? 0) + 1; // sign out other sessions
    await user.save();

    token.usedAt = new Date();
    await token.save();
    await sendEmailChangedNotice(oldEmail, user.email);
    res.json({ message: "Email updated. Please sign in again." });
  })
);
```

Add templates (`emailChangeConfirmEmail`, `emailChangeWarningEmail`,
`emailChangedNoticeEmail`) to `services/templates.js` and wrapper functions to
`services/mailer.js`; use `escapeHtml` on every dynamic value as the existing
templates do.

## 5. Brute-force resistance & password policy (SC-10)

`server/src/middleware/rateLimit.js` — keep the existing IP limiters and add a
per-account login limiter (express-rate-limit 7.5.x exports
`ipKeyGenerator` for IPv6-safe keys):

```js
import rateLimit, { ipKeyGenerator } from "express-rate-limit";

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,                       // per (IP, account) pair
  skipSuccessfulRequests: true,    // only failures count
  standardHeaders: "draft-7",
  legacyHeaders: false,
  keyGenerator: (req) =>
    `${ipKeyGenerator(req.ip)}:${String(req.body?.email || "").trim().toLowerCase()}`,
  message: { error: { message: "Too many attempts. Please wait and try again.", code: "RATE_LIMITED" } }
});
```

Mount `loginLimiter` in front of `authLimiter` on `/login`, `/admin/login` and
`/rider/login`. For a shared store or multi-instance deployment swap the memory
store for Redis/Mongo (`rate-limit-redis` / `rate-limit-mongo`).

For durable account lockout + alerting, a small `LoginAttempt` collection keyed
by normalized email works on any single Mongo instance:

```js
// On failed login (after the dummy-hash compare says "no"):
const key = email;
const now = new Date();
// ... findOneAndUpdate({ key }, { $inc: { fails: 1 }, $set: { lastFailAt: now } }, { upsert: true }) ...
// if fails >= 20 → set lockedUntil = now + 15 min, email the account owner
// On successful login: deleteOne({ key })
```

Password policy — `server/src/utils/validation.js:37-44`:

```js
import { createHash } from "node:crypto";

export function validatePassword(value, { email = "", name = "" } = {}) {
  const password = String(value ?? "");
  if (password.length < 12) return "Password must be at least 12 characters long";
  if (password.length > 72) return "Password must be 72 characters or fewer";
  if (!/[a-zA-Z]/.test(password)) return "Password must include at least one letter";
  if (!/[0-9]/.test(password)) return "Password must include at least one number";
  const lower = password.toLowerCase();
  if (email && lower.includes(email.split("@")[0].toLowerCase())) {
    return "Password must not contain your email address";
  }
  if (name && lower.includes(name.toLowerCase())) {
    return "Password must not contain your name";
  }
  const common = new Set(["password1234", "admin@12345", "qwerty123456", "welcome12345"]);
  if (common.has(lower)) return "That password is too common — choose another";
  return null;
}

/** Optional: k-anonymity check against Have I Been Pwned (no full hash leaves the server). */
export async function isBreachedPassword(password) {
  const sha1 = createHash("sha1").update(password).digest("hex").toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
    headers: { "Add-Password-Mode": "true", "User-Agent": "slicehouse-auth" }
  });
  if (!res.ok) return false; // fail open, never block signup on HIBP downtime
  const body = await res.text();
  return body.split("\n").some((line) => {
    const [hashSuffix, count] = line.trim().split(":");
    return hashSuffix === suffix && Number(count) > 0;
  });
}
```

Call the policy with the email/name on register, reset and change-password, and
await `isBreachedPassword` (wrapped in try/catch) in the same routes. Document
the new 12-character rule in the UI copy.

## 6. Smaller consistency fixes

* Add `authLimiter` to `POST /verify-email` (`routes/auth.js:110-112`) — SC-15.
* In `POST /resend-verification`, use a uniform message even when the email is
  unknown (already done — keep it).

## Verification checklist for this group

- [ ] `NODE_ENV` unset and `EXPOSE_DEV_LINKS` unset: `POST /api/auth/forgot-password`
      and `/register` responses contain neither `devResetUrl`/`devVerifyUrl` nor
      any token; with `EXPOSE_DEV_LINKS=true` in development they do.
- [ ] stdout after register/forgot-password contains no `token=` URL.
- [ ] Login as user A, copy the cookie, call `/logout`, replay the cookie →
      `401`. Another device's cookie for A is also rejected.
- [ ] Change password → old cookie (including one issued in the same second) →
      `401`; the response sets a new working cookie.
- [ ] A JWT signed with `alg: none` or an RS256 key is rejected.
- [ ] `JWT_EXPIRES_IN=15m` → `Set-Cookie` has `Max-Age=900`.
- [ ] Median login latency for an unknown email ≈ known email (dummy hash).
- [ ] Registering an existing email returns `201` with the same body shape as
      a new registration; the existing owner receives a notice email.
- [ ] `PATCH /api/auth/profile` with an `email` field → `400
      EMAIL_CHANGE_REQUIRES_VERIFICATION`; the full email change flow requires
      the password, a token sent to the new address, and notifies the old one.
- [ ] 11 failed logins for one account from one IP → `429`; from a second IP
      the same account is still throttled by the per-account counter.
- [ ] Password `Password1` → rejected; `correct-horse-battery-9` → accepted.
- [ ] Cross-origin `POST /api/orders` with `Origin: https://evil.example` and a
      valid cookie → `403 ORIGIN_DENIED`.
