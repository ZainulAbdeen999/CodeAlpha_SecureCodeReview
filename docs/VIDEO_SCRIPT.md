# Video script — CodeAlpha Task 3 (60–90 seconds)

**Recording setup (optional):** open the report on GitHub (rendered), the
`evidence/dependency_advisories.md` file, `evidence/eslint_security_summary.md`,
and one remediation file (`remediation/03_payments_and_races.md`) in tabs.
Record at 1080p, 30 fps. Talk calmly; total 60–90 seconds is plenty.

---

## Script

**[0:00–0:10] Hook — face cam or title slide**
"Hi, this is Zain ul Abdeen for the CodeAlpha Cyber Security internship.
Task 3 is a Secure Coding Review — and I reviewed my own full-stack app,
Slice House: Node.js, Express, MongoDB and React."

**[0:10–0:26] Scope — show the README / report summary table**
"I read all 32 server files and 37 client files line by line, traced every
request from route to database, then ran ESLint with eslint-plugin-security
and an npm audit against the committed lockfile. I found 16 code findings —
3 High, 7 Medium, 5 Low — and 9 vulnerable dependency packages."

**[0:26–0:50] The interesting findings — scroll the findings table**
"The three High findings share one root cause: fail-open defaults.
One — if no .env is loaded, the server falls back to a public JWT secret and a
default admin password that it prints on every boot.
Two — when NODE_ENV isn't set to production, the forgot-password endpoint
returns the real reset link in the API response.
Three — the demo payment endpoint stays enabled whenever Razorpay keys are
missing, which means free orders in production."

**[0:50–1:05] Automation results — show ESLint + audit evidence**
"ESLint gave 17 alerts, and I triaged every one as a false positive — for
example, regex input that's escaped and length-capped, or lookups on
validated keys. npm audit found critical advisories in mongoose and mongodb,
high in nodemailer, and a Vite dev-server issue."

**[1:05–1:20] What was already good + remediation — show remediation file**
"It wasn't all bad: prices are recalculated server-side, order queries are
scoped to the owner, stock is decremented atomically, and email templates
escape everything. For each finding I wrote a reference fix with a
verification checklist — fail-fast config, token-version logout, atomic
payment claims, and a dependency upgrade plan."

**[1:20–1:30] Closing**
"The target repo was never modified — report, evidence and patches are all in
CodeAlpha_SecureCodeReview. My biggest lesson: fail closed. Thanks to
CodeAlpha for this task."

---

## Shot list

| Time | Visual |
|---|---|
| 0:00 | Title card: "CodeAlpha — Task 3: Secure Coding Review — Slice House" |
| 0:10 | Report §4 findings table (show counts) |
| 0:26 | SC-01 / SC-02 / SC-03 snippets in the report (or the evidence files) |
| 0:50 | `eslint_security_summary.md` table + `dependency_advisories.md` summary |
| 1:05 | `remediation/03_payments_and_races.md` atomic-claim code block |
| 1:20 | GitHub repo page + closing card |

## Caption / description to paste under the video

> Task 3 of the CodeAlpha Cyber Security internship: a secure code review of my
> own full-stack app, Slice House (Node.js/Express + MongoDB + React). Manual
> review of 69 files + ESLint security rules + npm audit → 16 code findings
> (3 High) and 9 vulnerable packages, with CWE/OWASP mapping and reference
> remediation patches. Full report: https://github.com/ZainulAbdeen999/CodeAlpha_SecureCodeReview
> #CodeAlpha #CyberSecurity #SecureCodeReview #OWASP #AppSec
