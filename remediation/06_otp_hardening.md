# 06 — Delivery OTP hardening

Covers **SC-12**: 4-digit OTP (10,000 possibilities), stored in plaintext,
never expires, constant-time compare missing, and the admin unlock endpoint
clears the lock **without rotating the code**.

> Reference patch against Slice House `1bc746e`. Not applied to the target.
> This one changes a customer-visible feature (6-digit code, expiry, rotation),
> so coordinate it with the client UI and the confirmation email.

## 1. Choose the storage model

| Option | Customer can re-read the code on "My orders" | Database leak reveals live codes | Effort |
|---|---|---|---|
| **A. Encrypt at rest** (recommended for compatibility) | Yes | No (needs `OTP_KEY`, which lives in env, not the DB) | S |
| **B. Hash only** (`HMAC`), show once | No — only in the confirmation email / once at creation | No | M (client + UX change) |

Both options below raise entropy to **6 digits** (1,000,000 values) and add a
**12-hour expiry** (`otpExpiresAt`) plus **rotation on admin reset**.

## 2. `server/src/utils/otp.js` — new helper

```js
import crypto from "node:crypto";
import { env } from "../config/env.js";

const KEY = Buffer.from(env.otpKey || "", "hex"); // 32 bytes, from OTP_KEY (64 hex chars)

export function generateOtp() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

/** Constant-time string compare that never throws on length mismatch. */
export function safeEqual(a, b) {
  const ab = Buffer.from(String(a ?? ""));
  const bb = Buffer.from(String(b ?? ""));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

/* ---- Option A: AES-256-GCM encryption at rest ---- */
export function encryptOtp(otp) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const ct = Buffer.concat([cipher.update(String(otp), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, ct].map((b) => b.toString("base64")).join(".");
}

export function decryptOtp(blob) {
  if (!blob) return "";
  try {
    const [iv, tag, ct] = blob.split(".").map((s) => Buffer.from(s, "base64"));
    const decipher = crypto.createDecipheriv("aes-256-gcm", KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

/* ---- Option B: keyed hash ---- */
export function hashOtp(otp, salt) {
  return crypto.createHmac("sha256", KEY).update(`${salt}:${otp}`).digest("hex");
}
```

Add to `config/env.js` (production must require it; generate with
`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`):

```js
otpKey: process.env.OTP_KEY || "", // 64 hex chars = 32 bytes; required in production
```

and in the production guard of 01:

```js
if (!/^[0-9a-f]{64}$/i.test(process.env.OTP_KEY || "")) {
  problems.push("OTP_KEY must be 64 hex characters (32 random bytes)");
}
```

Add `OTP_KEY=` to `.env.example` and `scripts/setup.js` (auto-generate like
`JWT_SECRET`). Rotating `OTP_KEY` invalidates every in-flight OTP, so rotate
between deliveries (the customer/admin can regenerate).

## 3. `server/src/models/Order.js` — delivery fields (lines 87–91)

Replace:

```js
    // 6-digit delivery OTP. Option A keeps it encrypted at rest; Option B keeps
    // a keyed hash. The plaintext `otp` field is removed (migrate first).
    otpEnc: { type: String, default: "", select: false },
    // otpHash + otpSalt for Option B:
    otpHash: { type: String, default: "", select: false },
    otpSalt: { type: String, default: "", select: false },
    otpExpiresAt: Date,
    otpAttempts: { type: Number, default: 0 },
    otpLocked: { type: Boolean, default: false },
    otpVerifiedAt: Date,
```

Migration for existing demo data (run once, or simply reset the dev DB):
`delivery.otp` values are 4-digit codes that should be discarded —
`db.orders.updateMany({ "delivery.otp": { $exists: true } }, { $unset: { "delivery.otp": "" } })`.

Keep `select: false` on the secret fields, and make sure customer order
serialisation exposes the **decrypted** OTP in a virtual/response helper rather
than dumping `otpEnc` (add it in `toCustomerOrder()` — see §5).

## 4. `server/src/routes/orders.js` — creation (lines 59–61, 125, 141)

With Option A:

```js
import { generateOtp, encryptOtp, decryptOtp } from "../utils/otp.js";

const OTP_TTL_MS = 12 * 60 * 60 * 1000; // valid 12 hours after the order is placed

// in POST /orders:
const deliveryOtp = generateOtp();                 // 6 digits
const delivery = {
  otpEnc: encryptOtp(deliveryOtp),
  otpExpiresAt: new Date(Date.now() + OTP_TTL_MS)
};
// COD: delivery: { otpEnc, otpExpiresAt } passed to createOrderDocument
// Online: the same object is attached when the order document is created
// (line ~164 `delivery: { otp: deliveryOtp }`) — keep `deliveryOtp` in a local
// variable for the confirmation email.
```

`sendOrderConfirmationEmail` must receive the **plaintext** code (it is stored
nowhere else at this point, since `deliveryOtp` is local):

```js
sendOrderConfirmationEmail(customer, order, { otp: deliveryOtp }).catch(...)
```

Update `services/mailer.js` `sendOrderConfirmationEmail` and
`services/templates.js` `orderConfirmationEmail` to accept the optional `otp`
argument and print it in the email (escaped as today — it is digits only).

For Option B, replace `otpEnc` with `{ otpHash: hashOtp(deliveryOtp, otpSalt), otpSalt, otpExpiresAt }`
where `otpSalt = crypto.randomBytes(16).toString("hex")`, and put `deliveryOtp`
only in the email and the creation response (not stored).

## 5. Customer-facing reads — `toCustomerOrder()`

Currently customer routes return the raw Mongoose document, whose
`delivery.otp` was the code. With the field gone, add one serialiser used by
`GET /api/orders`, `GET /api/orders/:id`, create and cancel responses:

```js
function toCustomerOrder(order) {
  const obj = order.toObject ? order.toObject() : { ...order };
  if (obj.delivery) {
    // Option A: decrypt only for the owning customer while the code is live.
    const live = obj.delivery.otpExpiresAt && new Date(obj.delivery.otpExpiresAt) > new Date();
    obj.delivery.otp = obj.delivery.otpVerifiedAt || !live ? "" : decryptOtp(order.delivery.otpEnc);
    delete obj.delivery.otpEnc;
    delete obj.delivery.otpHash;
    delete obj.delivery.otpSalt;
  }
  return obj;
}
```

Because `otpEnc` is `select: false`, the customer order queries that feed this
serialiser need `.select("+delivery.otpEnc")` (e.g. `Order.findOne({...}).select("+delivery.otpEnc")`
in `GET /orders`, `GET /orders/:id` and the payment/cancel responses).

(Option B: set `delivery.otp` only in the **creation** response from the local
`deliveryOtp`, never on later reads; update `MyOrders` UI copy to say the code
is in the confirmation email.)

`routes/admin.js` `GET /orders/:id` may keep returning the order for the admin
UI; if the admin screen displays the OTP for support calls, decrypt it in that
route explicitly (Option A) — never in list responses. Rider code
(`toRiderOrder`) already strips `otp*`; extend it to strip `otpEnc`,
`otpHash`, `otpSalt`, `otpExpiresAt` as well:

```js
// routes/rider.js toRiderOrder
const { otpEnc, otpHash, otpSalt, otpExpiresAt, ...safeDelivery } = obj.delivery || {};
obj.delivery = safeDelivery;
```

## 6. `server/src/routes/rider.js` — deliver route (lines 335–411)

```js
    const otp = String(req.body?.otp || "").trim();
    if (!/^\d{6}$/.test(otp)) {
      throw badRequest("Enter the 6-digit OTP shown to the customer", "INVALID_OTP");
    }

    if (!order.delivery.otpExpiresAt || order.delivery.otpExpiresAt < new Date()) {
      throw badRequest(
        "This delivery code has expired. Ask the store to generate a new one.",
        "OTP_EXPIRED"
      );
    }

    // COD check stays as-is (cash collected before delivery) ...

    // Option A: compare in constant time against the decrypted code.
    const expected = decryptOtp(order.delivery.otpEnc);
    const matches = expected.length === 6 && safeEqual(expected, otp);
    // Option B:  const matches = safeEqual(hashOtp(otp, order.delivery.otpSalt), order.delivery.otpHash);

    if (!matches) {
      order.delivery.otpAttempts = (order.delivery.otpAttempts || 0) + 1;
      const remaining = Math.max(0, 5 - order.delivery.otpAttempts);
      if (remaining === 0) {
        order.delivery.otpLocked = true;
        await order.save();
        throw badRequest("Too many incorrect OTP attempts. Ask the admin to reset the code.", "OTP_LOCKED");
      }
      await order.save();
      throw badRequest(`Incorrect OTP. ${remaining} attempt${remaining === 1 ? "" : "s"} left.`, "INVALID_OTP");
    }

    order.status = "Delivered";
    order.delivery.deliveredAt = new Date();
    order.delivery.otpVerifiedAt = new Date();
    // Option B: burn the code so it can never be replayed.
    // order.delivery.otpHash = ""; order.delivery.otpSalt = "";
    order.statusHistory.push({ status: "Delivered", note: `Delivered by rider ${req.user.name}`, by: req.user.email });
    await order.save();
```

With 6 digits + 5 attempts the chance of guessing one delivery is 0.0005%
(1 in 200,000); combined with the lock, expiry and rotation below, this is
adequate for a low-value COD handover. A customer-side confirmation (customer
taps "Confirm delivery" in their own session) is even stronger but a larger
UX change.

## 7. `server/src/routes/admin.js` — reset rotates the code (lines 724–737)

```js
import crypto from "node:crypto";
import { generateOtp, encryptOtp } from "../utils/otp.js";

router.post(
  "/orders/:id/otp/reset",
  asyncHandler(async (req, res) => {
    const order = await Order.findById(req.params.id);
    if (!order) throw notFound("Order not found");
    if (order.status === "Delivered" || order.status === "Cancelled") {
      throw badRequest("This order is already closed", "ORDER_CLOSED");
    }

    if (!order.delivery) order.delivery = {};
    const newOtp = generateOtp();
    order.delivery.otpEnc = encryptOtp(newOtp);        // Option B: new salt+hash
    order.delivery.otpExpiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000);
    order.delivery.otpAttempts = 0;
    order.delivery.otpLocked = false;
    await order.save();

    // The new code goes to the customer (email), not to the rider.
    sendOtpRegeneratedEmail(order, newOtp).catch((error) =>
      console.warn("[mail] OTP regeneration email failed:", error.message)
    );

    res.json({ message: "A new delivery code was generated and emailed to the customer.", order: toAdminOrder(order) });
  })
);
```

(For Option B the response can include `newOtp` once if you want the admin to
read it to the customer; for Option A the admin order view shows the decrypted
code already.)

Add a test: after a reset, the old code fails (`INVALID_OTP`), the new code
delivers the order, and the customer receives the new code by email.

## Verification checklist for this group

- [ ] `OTP_KEY` missing/short in production → boot fails; in development a
      clear warning is printed (or `setup.js` generates it).
- [ ] New orders store no plaintext 4-digit code in MongoDB
      (`delivery.otp` field absent; `otpEnc`/`otpHash` present).
- [ ] Customer "My orders" still shows the current 6-digit code (Option A) or
      the code is shown once + emailed (Option B).
- [ ] Rider API responses never contain `otp`, `otpEnc`, `otpHash`, `otpSalt`,
      `otpExpiresAt`.
- [ ] 4-digit input → `400 INVALID_OTP` ("Enter the 6-digit OTP…").
- [ ] Expired code → `400 OTP_EXPIRED` even if the value is correct.
- [ ] 5 wrong codes → `OTP_LOCKED`; admin reset issues a **new** code, old
      code fails, new code succeeds, customer gets the new code by email.
- [ ] Code shape is 100% 6 digits, first digit may be 0 (padded).
