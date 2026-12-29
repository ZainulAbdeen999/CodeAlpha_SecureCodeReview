# LinkedIn post — CodeAlpha Task 3

**Attach:** 3–4 screenshots — (1) the report's findings summary table,
(2) the `npm audit` evidence file, (3) an ESLint triage table, (4) a remediation
snippet. Or attach the 60–90 s screen-recorded video from `VIDEO_SCRIPT.md`.

---

## Main post (copy-paste)

🔐 **CodeAlpha Cyber Security Internship — Task 3: Secure Coding Review**

I just finished a secure code review of a full-stack application I built myself:
**Slice House** — a Node.js/Express + MongoDB + React pizza ordering platform with
customer, admin and rider portals, Razorpay payments and a delivery-OTP flow.

Reviewing my own code was harder than reviewing someone else's — and far more
eye-opening. Here's what I found and how.

🔎 **How I did it**
• Read every line: 32 server files (4,569 lines) + 37 client files (7,002 lines),
  tracing inputs from request → route → middleware → service → database/response
• Static analysis: ESLint + eslint-plugin-security (69 files, 17 alerts — all
  triaged as false positives after manual review)
• Software composition analysis: `npm audit` against the committed lockfile
• Mapped every finding to CWE + OWASP Top 10 2021 with concrete fixes

📊 **What I found**
• 16 code/configuration findings — 3 High, 7 Medium, 5 Low, 1 Info
• 9 vulnerable dependency packages — 5 Critical, 1 High, 3 Moderate (6 remain
  with `--omit=dev`; the biggest are in mongoose/mongodb, nodemailer and Vite)

The three High findings all share one root cause — **fail-open defaults**:
1️⃣ A fallback JWT secret + default admin password + known demo rider, with the
   admin password printed on every boot
2️⃣ Password-reset and verification links returned in API responses whenever
   `NODE_ENV` isn't `"production"` and SMTP isn't configured
3️⃣ A "demo" payment endpoint that stays enabled whenever Razorpay keys are
   missing — a one-request free-order path in production

Other interesting ones: logout didn't revoke the JWT, reset tokens were logged
to stdout, concurrent payment/cancel requests could double-apply stock, an
email change skipped re-verification, and `trust proxy = 1` let clients spoof
`X-Forwarded-For` to bypass rate limits.

✅ **What the app already got right**
Server-side price recalculation, no IDOR in order queries, atomic stock
decrements, bcrypt cost 12, hashed single-use tokens, `timingSafeEqual` for
Razorpay signatures, escaped email templates, React escaping with no dangerous
DOM sinks, and secrets never committed to git.

🛠️ **What I delivered**
A full report with evidence and line references, raw tool output, and
drop-in remediation patches (fail-fast env validation, `tokenVersion` session
revocation, atomic payment claims, strict CSP/CORS, dependency upgrade plan,
6-digit encrypted OTP) — every fix with a verification checklist.

💡 **My biggest takeaway**
Most of these bugs weren't "clever" exploits — they were safety features that
silently switched off when a config value was missing. Secure defaults matter
more than security features. Fail closed.

📁 Project: https://github.com/ZainulAbdeen999/CodeAlpha_SecureCodeReview

Thank you @CodeAlpha for this task — it changed how I write my own code. 🙏

#CodeAlpha #CyberSecurity #SecureCodeReview #AppSec #OWASP #NodeJS #React
#SCA #StaticAnalysis #SecureCoding #Internship

---

## Short version (if you prefer a compact post)

🔐 **CodeAlpha Cyber Security Internship — Task 3: Secure Coding Review**

I audited my own full-stack app (Node/Express + MongoDB + React) — 69 source
files, 4,569 server lines — with manual review, ESLint + eslint-plugin-security
and `npm audit`.

📊 16 code/config findings (3 High, 7 Medium, 5 Low, 1 Info) + 9 vulnerable
packages (5 Critical, 1 High, 3 Moderate).

Top 3 (all fail-open defaults):
• fallback JWT secret + default admin password logged at boot
• password-reset links leaked in API responses when `NODE_ENV` is unset
• "demo" payment endpoint enabled whenever Razorpay keys are missing

Also caught: no session revocation on logout, reset tokens in logs, stock
races on concurrent payment/cancel, unverified email change, and CSRF/rate-limit
gaps. Credited what was already solid: server-side pricing, no IDOR, atomic
stock, bcrypt 12, hashed tokens, timing-safe signature checks, escaped email
templates.

Delivered: full report (CWE + OWASP Top 10 mapping), raw tool evidence, and
drop-in remediation patches with verification checklists.

Biggest lesson: fail closed — a security control that disappears when a config
is missing is not a security control.

📁 https://github.com/ZainulAbdeen999/CodeAlpha_SecureCodeReview

Thank you @CodeAlpha! 🙏
#CodeAlpha #CyberSecurity #SecureCodeReview #OWASP #AppSec #NodeJS
