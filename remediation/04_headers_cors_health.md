# 04 — Proxy trust, headers, CORS & health endpoint

Covers **SC-09** (`trust proxy = 1`), **SC-13** (production CSP allows inline
event handlers/styles, disabled outside production), **SC-14** (localhost
origins in production CORS) and **SC-15** (verbose public health endpoint).
Requires `env.trustProxy`, `env.allowedOrigins` from
[`01_env_and_bootstrap.md`](01_env_and_bootstrap.md).

> Reference patch against Slice House `1bc746e`. Not applied to the target.

## 1. `server/src/app.js` — top of file (lines 21–38)

```js
import { env, isAllowedOrigin } from "./config/env.js";
// ...existing imports...
import { requireTrustedOrigin } from "./middleware/origin.js"; // from 02_auth_sessions.md §3.7

function corsOrigin(origin, callback) {
  if (!origin) return callback(null, true);           // curl / server-to-server
  if (isAllowedOrigin(origin)) return callback(null, true);
  const err = new Error("Origin not allowed by CORS");
  err.status = 403;
  err.code = "CORS_ORIGIN_DENIED";
  return callback(err);
}

export function createApp() {
  const app = express();

  // SC-09: false unless TRUST_PROXY is explicitly configured (01). Never a
  // hardcoded hop count — direct exposure would let clients spoof X-Forwarded-For
  // and bypass every IP-based rate limit.
  app.set("trust proxy", env.trustProxy);
  app.disable("x-powered-by");
```

Single source of truth for origins — add to `config/env.js` (near the bottom,
after the `env` object) so CORS and `requireTrustedOrigin` cannot drift apart:

```js
/**
 * Exact origins allowed to make credentialed browser requests. Production:
 * CLIENT_URL + ALLOWED_ORIGINS only. Development additionally allows the two
 * local Vite dev/preview hosts on loopback.
 */
export function isAllowedOrigin(origin) {
  if (!origin) return false;
  const origins = new Set([env.clientUrl, ...env.allowedOrigins]);
  if (!env.isProduction) {
    origins.add("http://localhost:5173");
    origins.add("http://127.0.0.1:5173");
    origins.add("http://localhost:4173");
    origins.add("http://127.0.0.1:4173");
  }
  return origins.has(origin);
}
```

## 2. Helmet / CSP (SC-13) — replace lines 41–73

```js
  const securityHeaders = helmet({
    // Keep the default same-origin resource policy; do not disable it.
    crossOriginResourcePolicy: { policy: "same-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://checkout.razorpay.com"],
        // No scriptSrcAttr: inline event handlers (onclick="…") are blocked.
        // React attaches listeners via addEventListener and does not need it.
        styleSrc: ["'self'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "https://images.unsplash.com"],
        connectSrc: ["'self'", "https://api.razorpay.com", "https://lumberjack.razorpay.com"],
        frameSrc: ["https://api.razorpay.com", "https://checkout.razorpay.com"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    hsts: env.isProduction ? { maxAge: 15552000, includeSubDomains: true } : false
  });

  // Enable everywhere except local development. Staging/preview deployments
  // get the same protection as production.
  app.use((req, res, next) => {
    if (env.nodeEnv === "development") return next();
    return securityHeaders(req, res, next);
  });
```

Notes on the two removals:

* **`scriptSrcAttr: ["'unsafe-inline'"]`** is the main fix. Removing it blocks
  `<script>` inline *and* inline event handler attributes. React 19 does not
  emit `onclick` attributes in its rendered DOM, so nothing in the client
  should break — verify in the browser console for CSP violations.
* **`styleSrc 'unsafe-inline'`** is removed as well. React `style={{…}}` props
  are applied through CSSOM and are **not** blocked by `style-src`; the Vite
  build emits its CSS as a same-origin file. If a third-party widget (Razorpay
  checkout renders in an iframe from its own origin, so it is unaffected)
  injects inline `<style>` tags, add a hash or nonce for that exact rule rather
  than re-enabling `'unsafe-inline'`. Roll this out in report-only mode first
  (`contentSecurityPolicyReportOnly`) and watch the console during a full
  checkout + admin tour.

If the admin area uses inline `style` attributes in statically served
`index.html` (it does not in the React source), those remain allowed because
`style-src-attr` falls back to `style-src`, which is now `'self'` only — any
future inline style attribute would need to move to a class.

## 3. CORS + Origin check (SC-14, SC-16)

Replace lines 75–80:

```js
  app.use(
    cors({
      origin: corsOrigin,
      credentials: true,
      methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"]
    })
  );

  // Explicit CSRF defence in depth for state-changing requests (SC-16).
  app.use(requireTrustedOrigin);
```

`requireTrustedOrigin` is defined in
[`02_auth_sessions.md`](02_auth_sessions.md) §3.7. Look up origins with the
shared helper (`isAllowedOrigin`) rather than rebuilding the set inside the
middleware.

Behaviour to expect:

| Request | Result |
|---|---|
| Browser `POST` from the configured production origin, cookie present | allowed (matches `CLIENT_URL`/`ALLOWED_ORIGINS`) |
| Browser `POST` from `http://localhost:5173` in production | CORS preflight lacks `Access-Control-Allow-Origin`; the Origin check returns `403 ORIGIN_DENIED` |
| `POST` from curl/Postman with a valid cookie and **no** Origin/Referer | rejected `403 ORIGIN_MISSING` — API clients must send a Bearer token (no cookie) or an allowed Origin |
| Bearer-token API client with no cookie and no Origin | allowed (no ambient credential, so no CSRF surface) |
| Any `GET`/`HEAD`/`OPTIONS` | allowed through this middleware |

Document the last two rows in the README so API consumers are not surprised.

## 4. Health endpoint (SC-15) — replace lines 86–94

```js
  // Public liveness probe: says nothing about the deployment's internals.
  app.get("/api/health", (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({ status: "ok" });
  });
```

Move deployment details behind authentication. The admin router already has
`requireAdmin`; add:

```js
// server/src/routes/admin.js — after router.use(requireAdmin)
router.get(
  "/health/details",
  asyncHandler(async (req, res) => {
    res.set("Cache-Control", "no-store");
    res.json({
      status: "ok",
      time: new Date().toISOString(),
      database: env.usingMemoryDb ? "in-memory" : "external",
      razorpay: env.razorpay.enabled ? "enabled" : "disabled",
      email: env.smtp.configured ? "smtp" : "outbox",
      demoPayments: env.demoPayments
    });
  })
);
```

Add a startup warning if `!env.isProduction && !env.demoPayments && !env.razorpay.enabled`
(online checkout will be unavailable by design) so the developer understands
why the Pay button does not complete in that configuration.

Also update `client/src/pages/AdminSettings.jsx` (or wherever the health card is
rendered) if it reads `/api/health` fields other than `status` — either show only
"operational" from the public endpoint or fetch `/api/admin/health/details` with
the admin session. Search the client for `"/health"` before changing.

Finally, mount `authLimiter` on `POST /api/auth/verify-email` (see 02 §6) and
return `Cache-Control: no-store` on auth responses containing links.

## Verification checklist for this group

- [ ] `TRUST_PROXY` unset: rotating `X-Forwarded-For` values do **not** reset
      the rate-limit bucket (41st login attempt from one socket → 429).
- [ ] `TRUST_PROXY=1` behind one proxy: the real client IP is used; a forged
      leading `X-Forwarded-For` entry does not bypass the limit.
- [ ] Production/staging response header CSP has no `script-src-attr` and no
      `unsafe-inline` in `script-src` or `style-src`; includes `object-src
      'none'`, `base-uri 'self'`, `frame-ancestors 'none'`.
- [ ] `NODE_ENV=development` still loads the Vite app without CSP noise;
      `NODE_ENV=staging|production` sends the policy.
- [ ] Full browser tour (menu, cart, register/login, demo or Razorpay test
      payment, orders, admin dashboard/inventory/riders/settings, rider
      dashboard) shows **zero** CSP violations in the console.
- [ ] Production CORS: `curl -i -H "Origin: http://localhost:5173" $API/api/menu`
      does **not** return `Access-Control-Allow-Origin: http://localhost:5173`;
      an allowed origin does.
- [ ] Denied CORS origin returns 403 JSON, not a 500 stack trace.
- [ ] Cross-origin `POST` with a session cookie and `Origin: https://evil.example`
      → `403 ORIGIN_DENIED`.
- [ ] `GET /api/health` returns exactly `{"status":"ok"}` with
      `Cache-Control: no-store`; `/api/admin/health/details` requires an admin
      session (401/403 otherwise).
