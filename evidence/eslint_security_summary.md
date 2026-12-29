# ESLint + eslint-plugin-security - results and triage

- Tool: ESLint 9.39.5 with `eslint-plugin-security` 3.x (`recommended` rules plus `no-eval`, `no-implied-eval`, `no-new-func`, `no-script-url`).
- Target: read-only copy of `server/src` (32 files) and `client/src` (37 files) = 69 files, snapshot `1bc746e`.
- Result: **17 findings across 10 files**, from 3 rules: `security/detect-object-injection` (15), `security/detect-non-literal-regexp` (1), `security/detect-non-literal-fs-filename` (1). No `detect-eval`, `detect-child-process`, `detect-unsafe-regex`, `detect-pseudoRandomBytes` or `detect-possible-timing-attacks` hits.
- Verdict: **all 17 are false positives or safe-by-construction** after manual review; none is a confirmed vulnerability. The high false-positive rate is typical for `detect-object-injection` on ordinary lookup tables.

| Location | Rule | Verdict | Rationale |
|---|---|---|---|
| `client/src/components/PizzaCard.jsx:34:18` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/components/PizzaCard.jsx:67:18` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/components/PizzaCard.jsx:68:20` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/context/CartContext.jsx:47:7` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/context/CartContext.jsx:48:12` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/context/CartContext.jsx:49:32` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/pages/Builder.jsx:107:22` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/pages/Builder.jsx:412:24` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/pages/Builder.jsx:446:16` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/pages/admin/AdminDashboard.jsx:168:33` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `client/src/pages/admin/AdminInventory.jsx:158:23` | `security/detect-object-injection` | False positive (low risk) | Client-side bracket lookup on a fixed map or object built from constant keys (menu prices / ingredient codes). React escapes all rendered values; no DOM sink. |
| `server/src/middleware/auth.js:35:17` | `security/detect-object-injection` | False positive | Reads `req.cookies[AUTH_COOKIE]` with a constant key defined in the same file; no user-controlled key reaches the lookup. |
| `server/src/routes/admin.js:231:27` | `security/detect-non-literal-regexp` | False positive (safe) | `escapeRegex()` (admin.js:54-56) escapes every regex metacharacter before `new RegExp(...)`, and input is sliced to 40 chars. ReDoS is not possible and the regex is only used in a parameterised Mongo query. |
| `server/src/routes/admin.js:301:26` | `security/detect-object-injection` | False positive | `STATUS_RANK[target]` where `target` was validated against the `ADMIN_SETTABLE` allowlist at line 264. |
| `server/src/services/mailer.js:55:9` | `security/detect-non-literal-fs-filename` | False positive (safe by construction) | Path is built from a fixed `outboxDir`, an ISO timestamp with `:`/`.` replaced, and `slugify(subject)` (only `[a-z0-9-]`, 60 chars). No traversal sequence can survive. |
| `server/src/services/orderBuilder.js:17:8` | `security/detect-object-injection` | False positive | `SIZES[size]` after `size` is lower-cased and `!SIZES[size]` rejects anything not in the size map. |
| `server/src/utils/price.js:48:18` | `security/detect-object-injection` | False positive | `SIZES[size]?.multiplier` with `size` coming from validated order items / the fixed `SIZE_LIST`. |

Raw output (SARIF-like JSON): [`eslint_security.json`](eslint_security.json).

