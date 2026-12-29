# 01 — Environment & bootstrap hardening

Covers **SC-01** (fallback secrets, default admin password, known demo rider,
password in logs), **SC-04** (auto-promotion of an existing account to admin),
and introduces the flags used by 02/03/04 (`EXPOSE_DEV_LINKS`, `DEMO_PAYMENTS`,
`TRUST_PROXY`, `JWT_EXPIRES_IN` → ms).

> Reference patch against Slice House `1bc746e`. Not applied to the target.

## 1. `server/src/config/env.js` — fail fast instead of falling back

Replace lines 18–86 with the following (or cherry-pick the marked blocks):

```js
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../.env") });

function bool(value, fallback = false) {
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function num(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Parse "7d" / "12h" / "30m" / "900" (seconds) into milliseconds. */
export function durationMs(value, fallbackMs) {
  if (value === undefined || value === "") return fallbackMs;
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/i.exec(String(value).trim());
  if (!match) return fallbackMs;
  const amount = Number(match[1]);
  const unit = (match[2] || "s").toLowerCase();
  const factor = { ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit];
  return amount * factor;
}

const nodeEnv = process.env.NODE_ENV || "development";
const isProduction = nodeEnv === "production";
const razorpayKeyId = (process.env.RAZORPAY_KEY_ID || "").trim();
const razorpayKeySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
const razorpayEnabled = Boolean(razorpayKeyId && razorpayKeySecret);
const smtpConfigured = Boolean(
  process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS
);

const INSECURE_JWT_FALLBACK = "dev-only-insecure-secret-change-me";
const INSECURE_ADMIN_PASSWORD = "Admin@12345";

// ---------------------------------------------------------------------------
// Fail closed in production. Better to refuse to boot than to run with a
// public default secret/password (SC-01).
// ---------------------------------------------------------------------------
if (isProduction) {
  const problems = [];
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    problems.push("JWT_SECRET must be set to at least 32 characters");
  }
  if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD === INSECURE_ADMIN_PASSWORD) {
    problems.push("ADMIN_PASSWORD must be set to a strong, non-default value");
  }
  if (!process.env.MONGO_URI) {
    problems.push("MONGO_URI is required in production (in-memory MongoDB is dev-only)");
  }
  // SC-03: either a real payment provider is configured, or demo payments are
  // explicitly disabled and online checkout is not offered.
  if (!razorpayEnabled && !process.env.DEMO_PAYMENTS) {
    problems.push("RAZORPAY_KEY_ID/RAZORPAY_KEY_SECRET are required in production");
  }
  if (process.env.SMTP_HOST && !smtpConfigured) {
    problems.push("SMTP_HOST is set but SMTP_USER/SMTP_PASS are missing");
  }
  if (process.env.EXPOSE_DEV_LINKS === "true") {
    problems.push("EXPOSE_DEV_LINKS must not be enabled in production");
  }
  if (problems.length) {
    throw new Error(
      "[env] Refusing to start in production:\n  - " + problems.join("\n  - ")
    );
  }
}

const jwtSecret = process.env.JWT_SECRET || INSECURE_JWT_FALLBACK;
const adminPassword = process.env.ADMIN_PASSWORD || INSECURE_ADMIN_PASSWORD;
const jwtExpiresIn = process.env.JWT_EXPIRES_IN || "7d";

export const env = {
  nodeEnv,
  isProduction,
  port: num(process.env.PORT, 5000),
  clientUrl: (process.env.CLIENT_URL || "http://localhost:5173").replace(/\/$/, ""),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  mongoUri: (process.env.MONGO_URI || "").trim(),
  jwtSecret,
  jwtExpiresIn,
  jwtExpiresInMs: durationMs(jwtExpiresIn, 7 * 86_400_000),
  cookieSecure: bool(process.env.COOKIE_SECURE, isProduction),

  // SC-09: false unless the operator confirms a reverse proxy is in front.
  trustProxy: (() => {
    const raw = process.env.TRUST_PROXY;
    if (raw === undefined || raw === "" || raw === "false") return false;
    if (raw === "true") return 1;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : false;
  })(),

  // SC-02: dev links are an explicit local opt-in, never a fallback.
  exposeDevLinks: !isProduction && process.env.EXPOSE_DEV_LINKS === "true",

  // SC-03: demo checkout only when explicitly enabled outside production.
  demoPayments: !isProduction && process.env.DEMO_PAYMENTS === "true",

  // SC-01: demo rider/staff seeding only when explicitly enabled outside prod.
  seedDemoData:
    !isProduction &&
    (process.env.SEED_DEMO_DATA === undefined ? !isProduction : bool(process.env.SEED_DEMO_DATA, true)),

  usingMemoryDb: false,

  admin: {
    name: process.env.ADMIN_NAME || "Slice House Admin",
    email: (process.env.ADMIN_EMAIL || "admin@slicehouse.test").toLowerCase(),
    password: adminPassword
  },

  razorpay: {
    keyId: razorpayKeyId,
    keySecret: razorpayKeySecret,
    enabled: razorpayEnabled
  },

  smtp: {
    host: process.env.SMTP_HOST || "",
    port: num(process.env.SMTP_PORT, 587),
    secure: bool(process.env.SMTP_SECURE, false),
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    get configured() {
      return smtpConfigured;
    }
  },

  mailFrom: process.env.MAIL_FROM || "Slice House <no-reply@slicehouse.test>",

  lowStockThreshold: num(process.env.LOW_STOCK_THRESHOLD, 20),
  lowStockCron: process.env.LOW_STOCK_CRON || "*/5 * * * *",
  lowStockAlertHours: num(process.env.LOW_STOCK_ALERT_HOURS, 24),

  currency: process.env.CURRENCY || "INR",
  deliveryFee: num(process.env.DELIVERY_FEE, 49),
  freeDeliveryOver: num(process.env.FREE_DELIVERY_OVER, 799),
  taxPercent: num(process.env.TAX_PERCENT, 5)
};

if (!process.env.JWT_SECRET && !isProduction) {
  console.warn("[env] JWT_SECRET is not set — using a development-only fallback.");
}
if (!env.razorpay.enabled && !isProduction) {
  console.warn("[env] Razorpay keys are not set — demo checkout requires DEMO_PAYMENTS=true.");
}
if (!env.smtp.configured && !isProduction) {
  console.warn("[env] SMTP is not configured — emails go to server/dev-outbox/.");
}
```

Notes:

* `durationMs` is also used by the cookie fix in `middleware/auth.js` (02).
* `allowedOrigins` is consumed by the CORS fix in 04.
* The `seedDemoData` expression defaults to *on* in development (so the
  quick-start experience is unchanged) and **off** in production.

Update `server/.env.example` with:

```ini
# Production: NODE_ENV=production and these must be set (the server refuses to boot otherwise)
JWT_SECRET=
ADMIN_EMAIL=admin@slicehouse.test
ADMIN_PASSWORD=
TRUST_PROXY=false          # set to 1 only behind exactly one reverse proxy
ALLOWED_ORIGINS=           # optional comma-separated production origins
EXPOSE_DEV_LINKS=false     # local development only: return verify/reset links in API responses
DEMO_PAYMENTS=false        # local demo only: enable /payment/demo (never in production)
SEED_DEMO_DATA=true        # non-production only: seed demo rider, staff and catalogue
```

## 2. `server/src/seed.js` — create-only admin, opt-in demo data (SC-01, SC-04)

`ensureAdmin` must never mutate an existing account into an admin. If the
configured `ADMIN_EMAIL` already exists with another role, abort and let the
operator decide:

```js
async function ensureAdmin() {
  const email = env.admin.email;
  const existing = await User.findOne({ email });

  if (existing) {
    if (existing.role !== "admin") {
      throw new Error(
        `[seed] ADMIN_EMAIL ${email} already belongs to a "${existing.role}" account. ` +
          "Refusing to auto-promote it. Promote explicitly with `npm run admin:promote -- --email ...` " +
          "or set a different ADMIN_EMAIL."
      );
    }
    // Existing admin: never touch role, password or name on boot.
    return;
  }

  if (env.isProduction && env.admin.password === "Admin@12345") {
    throw new Error("[seed] Set a strong ADMIN_PASSWORD before creating the production admin.");
  }

  const passwordHash = await bcrypt.hash(env.admin.password, 12);
  await User.create({
    name: env.admin.name,
    email,
    passwordHash,
    role: "admin",
    emailVerified: true,
    emailVerifiedAt: new Date()
  });
  console.log(`[seed] Admin account created: ${email}`);
}
```

And in `seedIfEmpty()`:

```js
export async function seedIfEmpty() {
  const [users, items, pizzas] = await Promise.all([
    User.countDocuments({}),
    InventoryItem.countDocuments({}),
    MenuPizza.countDocuments({})
  ]);

  const empty = users === 0 || items === 0 || pizzas === 0;

  if (empty) {
    if (!env.seedDemoData) {
      console.log("[seed] Empty database — seeding admin only (demo data disabled)");
      await ensureAdmin();
      return;
    }
    console.log("[seed] Empty database detected — loading the demo catalogue");
    await seedDatabase({ force: false });
    return;
  }

  await ensureAdmin(); // create-only; throws if ADMIN_EMAIL belongs to a non-admin
  if (env.seedDemoData) {
    await ensureRider({ force: false });
    await ensureStaff({ force: false });
  }
}
```

`seedDatabase({ force: true })` (the CLI `--force` reset) should stay a manual,
non-production-only command: add a guard at the top of the CLI entrypoint
`if (env.isProduction) throw new Error("seed --force is disabled in production")`.

Add an explicit promotion command instead of boot-time promotion
(`server/src/scripts/promoteAdmin.js`, wired as `npm run admin:promote` in
`server/package.json`):

```js
import { connectDB, disconnectDB } from "../config/db.js";
import { User } from "../models/User.js";

const email = (process.argv[process.argv.indexOf("--email") + 1] || "").toLowerCase();
if (!email) throw new Error("Usage: npm run admin:promote -- --email user@example.com");

await connectDB();
const user = await User.findOne({ email });
if (!user) throw new Error(`No account found for ${email}`);
user.role = "admin";
user.tokenVersion = (user.tokenVersion ?? 0) + 1; // sign out existing sessions (SC-05)
await user.save();
console.log(`Promoted ${email} to admin; existing sessions were signed out.`);
await disconnectDB();
```

## 3. `server/src/index.js` — never print the admin password (SC-01)

```js
// old line 19
// console.log(`  → Admin: ${env.admin.email} / ${env.admin.password}`);
console.log(`  → Admin: ${env.admin.email} (password is configured, not shown)`);
```

Also:

* If `seedIfEmpty()` throws, let the process exit non-zero — do not catch and
  continue with a half-seeded database.
* Log the effective security posture once at boot, without secrets:
  `NODE_ENV`, `trustProxy`, `demoPayments`, `exposeDevLinks`, `razorpay on/off`.

## 4. `scripts/setup.js` — stop advertising the default password

`setup.js` already generates a random `JWT_SECRET`. Extend it to also generate a
random `ADMIN_PASSWORD` when it is still the default, and print the generated
password **once** to the operator's terminal (not to any log file):

```js
if (contents.includes("ADMIN_PASSWORD=Admin@12345")) {
  const generated = crypto.randomBytes(12).toString("base64url"); // ~16 chars
  contents = contents.replace("ADMIN_PASSWORD=Admin@12345", `ADMIN_PASSWORD=${generated}`);
  console.log("[setup] Generated a random ADMIN_PASSWORD for server/.env:");
  console.log("        " + generated + "   (save it now — it is not stored in plaintext anywhere else)");
}
```

And remove the placeholder `ADMIN_PASSWORD=Admin@12345` from `.env.example`
(replace with `ADMIN_PASSWORD=`), so the example no longer advertises the
password that `env.js` used to fall back to.

## 5. `.env.example` / `README.md`

* Replace `JWT_SECRET=replace-with-a-long-random-string` handling in
  `setup.js` (keep it) and document that production **requires** the real value.
* README §Environment variables: change "JWT_EXPIRES_IN — Cookie lifetime" to
  "JWT lifetime; the session cookie `Max-Age` is derived from it" (SC-11).
* README §Limitations already says the project is a demo — add a short
  "Deployment checklist" pointing to these guards.

## Verification checklist for this group

- [ ] `NODE_ENV=production` with no `JWT_SECRET` → process exits with
      `Refusing to start in production: JWT_SECRET…`.
- [ ] `NODE_ENV=production` with default `ADMIN_PASSWORD=Admin@12345` → exits.
- [ ] `NODE_ENV=production` with no `MONGO_URI` → exits (no in-memory DB).
- [ ] `NODE_ENV=production` with no Razorpay keys → exits.
- [ ] Boot with an existing `role: "user"` account whose email equals
      `ADMIN_EMAIL` → exits with the auto-promotion error; the user row is
      unchanged in the database.
- [ ] `grep -rn "Admin@12345\|dev-only-insecure" server/src scripts server/.env.example`
      returns nothing except the `INSECURE_*` constants used for the rejection checks.
- [ ] Boot logs contain neither the admin password nor any token.
- [ ] `npm run setup` on a fresh clone produces `server/.env` with a random
      `JWT_SECRET` and a random `ADMIN_PASSWORD`, and prints the latter once.
- [ ] Development boot with an empty DB still creates admin + rider + staff +
      catalogue (familiar quick-start is preserved).
