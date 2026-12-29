# npm audit - full advisory list (generated)

Command: `npm audit --json` run on Slice House snapshot `1bc746e` (2026-12-29, npm 11.20.0).

## Summary

| Severity | Count |
|---|---|
| critical | 5 |
| high | 1 |
| moderate | 3 |
| low | 0 |
| info | 0 |
| total | 9 |

Dependencies tree: 306 total (prod 139, dev 168, optional 53).

## mongodb - CRITICAL

- Vulnerable range: `3.3.3 - 7.9.0-dev.20261119.sha.37e6a04c`
- Direct dependency: no
- Affected install paths: node_modules/mongodb, node_modules/mongoose/node_modules/mongodb
- Fix available: upgrade to mongodb-memory-server@12.1.0 (semver-major)
- Advisories (3):
  - [critical] MongoDB Node.js driver SRV validation can redirect database traffic outside the expected domain - https://github.com/advisories/GHSA-qmhq-mh7j-xr7c (range `>=3.3.3 <7.8.0`)
  - [high] MongoDB Node.js driver timeout can expose other users’ database replies - https://github.com/advisories/GHSA-77w5-j825-v4qm (range `>=6.11.0 <6.22.0`)
  - [moderate] MongoDB Node.js Driver: OIDC ENVIRONMENT confusion bypasses ALLOWED_HOSTS and leaks human-callback bearer tokens - https://github.com/advisories/GHSA-c5cf-gf4q-92vj (range `>=6.7.0 <7.9.0`)

## mongodb-memory-server - CRITICAL

- Vulnerable range: `6.3.3 - 10.4.3 || 11.3.0-beta.1 - 11.6.0`
- Direct dependency: yes
- Affected install paths: node_modules/mongodb-memory-server
- Fix available: upgrade to mongodb-memory-server@12.1.0 (semver-major)
- Via: `mongodb-memory-server-core`

## mongodb-memory-server-core - CRITICAL

- Vulnerable range: `6.3.3 - 10.4.3 || 11.3.0-beta.1 - 11.6.0`
- Direct dependency: no
- Affected install paths: node_modules/mongodb-memory-server-core
- Fix available: upgrade to mongodb-memory-server@12.1.0 (semver-major)
- Via: `mongodb`

## mongoose - CRITICAL

- Vulnerable range: `0.0.3 - 0.0.6 || 5.7.6 - 9.11.4`
- Direct dependency: yes
- Affected install paths: node_modules/mongoose
- Fix available: yes (verify with npm audit fix --dry-run)
- Advisories (3):
  - [moderate] Mongoose: `sanitizeFilter` bypass via MongoDB internal top-level query operators such as `$_internalSchemaXor` - https://github.com/advisories/GHSA-25v4-hrwm-qj9f (range `>=8.0.0 <8.24.10`)
  - [high] Mongoose: sanitizeProjection can be bypassed to include fields deselected with `select: false` - https://github.com/advisories/GHSA-xfcm-rmv3-crmq (range `>=8.5.0 <8.24.10`)
  - [moderate] Mongoose: sanitizeProjection does not strip projection expressions, allowing field values to be read under other keys - https://github.com/advisories/GHSA-5554-xpxf-j3jr (range `>=8.0.0-rc0 <8.24.10`)

## vite - CRITICAL

- Vulnerable range: `4.0.0 - 6.4.5`
- Direct dependency: yes
- Affected install paths: node_modules/vite
- Fix available: yes (verify with npm audit fix --dry-run)
- Advisories (1):
  - [critical] Vite: Network-exposed development server permits remote code execution - https://github.com/advisories/GHSA-p4f5-76q4-ffq7 (range `>=4.0.0 <6.4.6`)

## nodemailer - HIGH

- Vulnerable range: `<=10.1.3`
- Direct dependency: yes
- Affected install paths: node_modules/nodemailer
- Fix available: upgrade to nodemailer@11.4.1 (semver-major)
- Advisories (22):
  - [moderate] Nodemailer: Email to an unintended domain can occur due to Interpretation Conflict - https://github.com/advisories/GHSA-mm7p-fcc7-pg87 (range `<7.0.7`)
  - [low] Nodemailer has SMTP command injection due to unsanitized `envelope.size` parameter - https://github.com/advisories/GHSA-c7w3-x93f-qmm8 (range `<8.0.4`)
  - [moderate] Nodemailer Vulnerable to SMTP Command Injection via CRLF in Transport name Option (EHLO/HELO)  - https://github.com/advisories/GHSA-vvjj-xcjg-gr5g (range `<=8.0.4`)
  - [moderate] Nodemailer: CRLF injection in Nodemailer List-* header comments allows arbitrary message header injection - https://github.com/advisories/GHSA-268h-hp4c-crq3 (range `<=8.0.8`)
  - [moderate] Nodemailer jsonTransport bypasses disableFileAccess and disableUrlAccess during message normalization - https://github.com/advisories/GHSA-wqvq-jvpq-h66f (range `<=8.0.8`)
  - [high] Nodemailer’s addressparser is vulnerable to DoS caused by recursive calls - https://github.com/advisories/GHSA-rcmh-qjqh-p98v (range `>=3.0.0 <=7.0.10`)
  - [high] Nodemailer: Message-level raw option bypasses disableFileAccess/disableUrlAccess, enabling arbitrary file read and full-response SSRF in the delivered message - https://github.com/advisories/GHSA-p6gq-j5cr-w38f (range `<=9.0.0`)
  - [moderate] Nodemailer: resolveContent() on a MailMessage bypasses disableFileAccess/disableUrlAccess when called with the legacy signature - https://github.com/advisories/GHSA-8m3c-c648-2xjj (range `<=9.1.0`)
  - [moderate] Nodemailer: IDN/Punycode domain allow-list bypass leads to email delivery to an attacker-controlled domain - https://github.com/advisories/GHSA-wmmp-3585-3rmp (range `<9.1.0`)
  - [high] Nodemailer: Quadratic (O(n²)) time complexity in addressparser allows remote denial of service via a crafted address list - https://github.com/advisories/GHSA-2x7j-588g-ccc2 (range `<9.1.0`)
  - [moderate] Nodemailer: Recipient-domain validation bypass via RFC 5322 comment mis-parsing leads to email delivery to an attacker-controlled domain - https://github.com/advisories/GHSA-cc9r-2j5m-2m83 (range `>=6.9.16 <9.1.0`)
  - [moderate] Nodemailer: Process-global DNS cache reuses TLS `servername` across transports, enabling cross-tenant SMTP credential disclosure - https://github.com/advisories/GHSA-6vj9-mwq6-2f5v (range `>=5.0.0 <10.0.2`)
  - [moderate] Nodemailer: Nested structured recipient arrays bypass the parser depth limit and cause stack exhaustion DoS - https://github.com/advisories/GHSA-8vvx-rff5-p5rq (range `<10.0.2`)
  - [high] Nodemailer: Quadratic backtracking in the addressparser free-text fallback allows remote denial of service - https://github.com/advisories/GHSA-v53p-9fqp-m79j (range `<=10.0.5`)
  - [high] Nodemailer: Improper TLS Certificate Validation in OAuth2 Token Fetch Enables Credential Interception - https://github.com/advisories/GHSA-r7g4-qg5f-qqm2 (range `<=8.0.7`)
  - [moderate] Nodemailer: Quadratic (O(n^2)) DKIM header unfolding lets a large folded header cause remote denial of service during signing - https://github.com/advisories/GHSA-39m8-27wv-hr27 (range `>=3.0.0 <=10.0.9`)
  - [moderate] Nodemailer: A nested comment ends early in addressparser, releasing the rest of the comment as a recipient - https://github.com/advisories/GHSA-8c8m-p3m8-cjg8 (range `>=3.0.0 <10.1.4`)
  - [moderate] Nodemailer: A ";" inside a quoted string or comment ends an address group early in addressparser, turning display text into a recipient - https://github.com/advisories/GHSA-m943-m63m-w62w (range `>=3.0.0 <10.1.4`)
  - [moderate] Nodemailer: A ">" inside a quoted local part ends an angle-addr early in addressparser, delivering to a domain the header does not name - https://github.com/advisories/GHSA-85x2-q946-cp5h (range `>=3.0.0 <10.1.4`)
  - [moderate] Nodemailer: Quadratic backtracking in SMTP AUTH mechanism detection regexes allows pre-auth remote denial of service - https://github.com/advisories/GHSA-4ffr-jq9g-5ffx (range `>=3.0.0 <=10.0.12`)
  - [moderate] Nodemailer: RFC 5322 comment inside an angle-bracket address is never stripped - https://github.com/advisories/GHSA-g73g-hqqh-jr95 (range `>=3.0.0 <=10.0.12`)
  - [moderate] Nodemailer: Quadratic (O(n^2)) SMTP client reply parsing lets a malicious server or MITM cause a pre-auth remote denial of service - https://github.com/advisories/GHSA-4g23-2xm8-66gc (range `>=3.0.0 <=10.0.9`)

## axios - MODERATE

- Vulnerable range: `1.0.0 - 1.21.1`
- Direct dependency: yes
- Affected install paths: node_modules/axios
- Fix available: yes (verify with npm audit fix --dry-run)
- Advisories (1):
  - [moderate] Axios: allowAbsoluteUrls bypass can redirect requests from a slash-only baseURL - https://github.com/advisories/GHSA-26pv-57r2-4g6r (range `>=1.0.0 <1.22.0`)

## node-cron - MODERATE

- Vulnerable range: `3.0.2 - 3.0.3`
- Direct dependency: yes
- Affected install paths: node_modules/node-cron
- Fix available: upgrade to node-cron@4.7.0 (semver-major)
- Via: `uuid`

## uuid - MODERATE

- Vulnerable range: `<11.1.1`
- Direct dependency: no
- Affected install paths: node_modules/uuid
- Fix available: upgrade to node-cron@4.7.0 (semver-major)
- Advisories (1):
  - [moderate] uuid: Missing buffer bounds check in v3/v5/v6 when buf is provided - https://github.com/advisories/GHSA-w5hq-g745-h8pq (range `<11.1.1`)

## Production-only run (`npm audit --omit=dev --json`)

| Severity | Count |
|---|---|
| critical | 2 |
| high | 1 |
| moderate | 3 |
| low | 0 |
| total | 6 |

- **axios** (moderate) - range `1.0.0 - 1.21.1`, fix: yes
- **mongodb** (critical) - range `3.3.3 - 7.9.0-dev.20261119.sha.37e6a04c`, fix: yes
- **mongoose** (critical) - range `0.0.3 - 0.0.6 || 5.7.6 - 9.11.4`, fix: yes
- **node-cron** (moderate) - range `3.0.2 - 3.0.3`, fix: node-cron@4.7.0
- **nodemailer** (high) - range `<=10.1.3`, fix: nodemailer@11.4.1
- **uuid** (moderate) - range `<11.1.1`, fix: node-cron@4.7.0

> Note: `npm audit fix --dry-run --json` reported no net reduction in advisories (9 remain); the fixes require explicit version bumps, including semver-major upgrades of `nodemailer`, `node-cron` and `mongoose`.
