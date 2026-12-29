# 03 — Payments & concurrency

Covers **SC-03** (demo checkout available whenever Razorpay keys are missing)
and **SC-07** (payment / cancellation races double-apply stock). Requires
`env.demoPayments` from [`01_env_and_bootstrap.md`](01_env_and_bootstrap.md).

> Reference patch against Slice House `1bc746e`. Not applied to the target.

## 1. `server/src/routes/orders.js` — gate the demo endpoint (SC-03)

### 1.1 Order creation response (lines 228–235)

Replace `demo: !env.razorpay.enabled` with the explicit capability flag:

```js
const isDemo = env.demoPayments && !env.razorpay.enabled;
// ...
res.status(201).json({
  message: isDemo
    ? "Order created. Complete the demo checkout to confirm it."
    : "Order created. Complete payment to confirm it.",
  order,
  razorpay: razorpayOrder ? { ... } : null,   // unchanged
  demo: isDemo
});
```

Also change the default `payment.provider` chosen at creation (line ~223) so
demo is recorded only when demo checkout was actually available:

```js
order.payment.provider = isDemo ? "demo" : "razorpay";
```

### 1.2 Demo endpoint (lines 241–263)

```js
router.post(
  "/:id/payment/demo",
  requireAuth,
  asyncHandler(async (req, res) => {
    // Explicit local opt-in only; never reachable in production (env.js refuses
    // to boot with DEMO_PAYMENTS=true in production) and never a fallback (SC-03).
    if (!env.demoPayments) {
      throw notFound("Demo checkout is disabled", "DEMO_DISABLED");
    }
    if (env.razorpay.enabled) {
      throw badRequest(
        "Demo checkout is disabled because Razorpay is configured",
        "DEMO_DISABLED"
      );
    }

    const order = await Order.findOne({ _id: req.params.id, user: req.user._id });
    if (!order) throw notFound("Order not found");

    const finalised = await finalisePayment(order, {}, "demo", req.user);
    res.json({ message: "Payment successful — order confirmed", order: finalised });
  })
);
```

### 1.3 Client (`client/src/pages/Checkout.jsx`)

The demo modal is driven by `data.demo` from the create-order response (and
`pending.razorpay`), so once the server returns `demo: false` the Pay button
falls through to the Razorpay path and production never displays the demo
modal. Update the copy at `Checkout.jsx:369` from "Demo checkout is active
because Razorpay keys are not configured" to "Demo checkout is enabled for this
local environment" so the reason is accurate.

## 2. `server/src/models/Order.js` — claim fields + unique payment id (SC-07)

Add inside the `payment` sub-object (after `paidAt`, line 165):

```js
      // Short-lived exclusive claim used to serialise finalisePayment() across
      // concurrent requests. Not exposed to clients (toOrderJSON strips payment
      // internals — extend that projection if needed).
      claimId: { type: String, select: false },
      claimedAt: { type: Date, select: false }
```

Add a partial unique index after line 183:

```js
// One Razorpay payment id can confirm at most one order (SC-07).
orderSchema.index(
  { "payment.razorpayPaymentId": 1 },
  {
    unique: true,
    partialFilterExpression: { "payment.razorpayPaymentId": { $type: "string" } }
  }
);
```

Existing duplicate values (if any) must be cleaned before the index builds;
none are expected in a young dataset. Keep `select: false` on the claim fields
and make sure any `.lean()` order sent to clients does not leak them — check
`toOrderJSON`/route serialisers for spread of `payment`; spread only explicit
fields (`method`, `provider`, `status`, `paidAt`).

## 3. `finalisePayment` — atomic claim, stock applied once (SC-07)

Replace lines 67–107:

```js
const PAYMENT_CLAIM_TTL_MS = 30_000;

/**
 * Mark an order paid, decrement stock and move it to "Order Received".
 * Exactly one concurrent caller can win the claim; retries after success are
 * idempotent. A claim stuck by a crash is reclaimable after PAYMENT_CLAIM_TTL_MS.
 */
async function finalisePayment(order, paymentFields, provider, customer) {
  const claimId = crypto.randomUUID();
  const now = new Date();

  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      status: "Pending Payment",
      "payment.status": "pending",
      $or: [
        { "payment.claimId": { $exists: false } },
        { "payment.claimedAt": { $lt: new Date(now.getTime() - PAYMENT_CLAIM_TTL_MS) } }
      ]
    },
    { $set: { "payment.claimId": claimId, "payment.claimedAt": now } },
    { new: true }
  );

  if (!claimed) {
    const current = await Order.findById(order._id);
    if (current?.payment.status === "paid") return current; // idempotent retry
    throw badRequest("This order is no longer waiting for payment", "ORDER_NOT_PAYABLE");
  }

  let applied = [];
  let updated;

  try {
    applied = await applyStockForOrder(claimed.items);

    const set = {
      "payment.provider": provider,
      "payment.status": "paid",
      "payment.paidAt": new Date(),
      stockApplied: true,
      status: "Order Received"
    };
    for (const key of ["razorpayOrderId", "razorpayPaymentId", "razorpaySignature"]) {
      if (paymentFields[key] !== undefined) set[`payment.${key}`] = paymentFields[key];
    }

    updated = await Order.findOneAndUpdate(
      { _id: claimed._id, "payment.claimId": claimId },
      {
        $set: set,
        $unset: { "payment.claimId": "", "payment.claimedAt": "" },
        $push: {
          statusHistory: {
            status: "Order Received",
            note: "Payment confirmed — order sent to the kitchen",
            by: "system"
          }
        }
      },
      { new: true, runValidators: true }
    );

    if (!updated) throw new Error("Payment claim was lost before commit");
  } catch (error) {
    if (applied.length) await rollbackStock(applied);
    await Order.updateOne(
      { _id: claimed._id, "payment.claimId": claimId },
      { $unset: { "payment.claimId": "", "payment.claimedAt": "" } }
    );
    throw error;
  }

  sendOrderConfirmationEmail(
    { name: customer?.name || updated.address.fullName, email: customer?.email },
    updated
  ).catch((error) => {
    console.warn("[mail] Order confirmation failed:", error.message);
  });

  return updated;
}
```

Why this is enough on a standalone MongoDB (as used by the demo):

* `findOneAndUpdate` is atomic per document, so only one request can move
  `payment.status` from `pending` and set its `claimId`.
* Stock is touched only by the claim winner; everyone else gets the paid order
  (if already done) or `ORDER_NOT_PAYABLE`.
* The final commit is guarded by `claimId`, so a request whose claim expired and
  was taken over cannot overwrite the winner's result.
* If the process crashes between stock decrement and the final write, the claim
  expires after 30 s; the customer retries and the order completes. Stock is
  decremented at most once because the crash happened after `applyStockForOrder`
  in only one claim holder — the retry re-runs only if the first never
  committed. (For strict exactly-once accounting, use the transaction option
  below.)

**Stronger option (MongoDB replica set / Atlas):** wrap `applyStockForOrder`,
the order update and the claim in `mongoose.startSession()` + `withTransaction`,
and make `applyStockForOrder`/`rollbackStock` accept a `session` and pass it to
`findOneAndUpdate`. MongoDB 4.0+ standalone servers also support
`session.withTransaction()` on a replica set only; the demo's in-memory server
is a single node, so the guarded-claim version above is the portable fix.

Update `routes/orders.js:315-326` so the response returns the object produced
by `finalisePayment` (already done in the demo route above):

```js
const finalised = await finalisePayment(order, { razorpayOrderId, razorpayPaymentId, razorpaySignature }, "razorpay", req.user);
res.json({ message: "Payment verified — order confirmed", order: finalised });
```

## 4. Customer cancellation — atomic, and not after a rider is assigned (SC-07)

Replace lines 363–396:

```js
router.post(
  "/:id/cancel",
  requireAuth,
  asyncHandler(async (req, res) => {
    // Atomic claim: only a still-cancellable, unassigned order can transition.
    // `new: false` returns the document BEFORE the update, so we know whether
    // stock had been applied without a second read.
    const before = await Order.findOneAndUpdate(
      {
        _id: req.params.id,
        user: req.user._id,
        status: { $in: ["Pending Payment", "Order Received"] },
        rider: null,
        "payment.status": { $ne: "paid" } // paid online orders: refund flow, not silent cancel
      },
      {
        $set: { status: "Cancelled", stockApplied: false },
        $push: {
          statusHistory: {
            status: "Cancelled",
            note: "Cancelled by the customer",
            by: "customer"
          }
        }
      },
      { new: false }
    );

    if (!before) {
      const current = await Order.findOne({ _id: req.params.id, user: req.user._id });
      if (!current) throw notFound("Order not found");
      throw badRequest(
        current.rider
          ? "A rider is already handling this order. Please call the store."
          : "This order can no longer be cancelled online. Please call the store.",
        "CANNOT_CANCEL"
      );
    }

    // Only the request whose update matched restores stock — and only if the
    // order had stock applied when we claimed it.
    if (before.stockApplied) {
      await restoreStockForOrder(before.items);
    }

    const order = await Order.findById(before._id);
    res.json({ message: "Order cancelled", order });
  })
);
```

Notes:

* Restricting cancellation to `rider: null` also closes a business-logic gap:
  previously a customer could cancel at "Order Received" after a rider had
  claimed the order (and, for COD, possibly while cash was being collected).
  If cancellation after assignment is a required feature, make it an admin-only
  action or a cancellation-request flow reviewed by the store.
* If `restoreStockForOrder` throws after the order was already marked
  cancelled, stock stays decremented. On a replica set, put claim + restore in
  one transaction. On standalone, make `restoreStockForOrder` idempotent with
  a `stockRestoredAt` marker and retry from a small job/log — or accept the
  narrow window (it only fails if MongoDB is unavailable, in which case the
  order's status write would likely have failed too).
* Cancelling a **paid online** order is now excluded (`payment.status !== "paid"`)
  so it cannot bypass the refund process. Adjust to your refund policy.

## 5. Tests to add (SC-07 regression)

With `node --test` + `supertest` and a running memory MongoDB (or any test DB):

```js
test("two concurrent demo payments decrement stock once", async () => {
  const order = await createOnlineOrder(customerToken, { /* one pizza with 1 unit each */ });
  const stockBefore = await stockOf("BASE-THIN");

  const [a, b] = await Promise.all([
    request(app).post(`/api/orders/${order._id}/payment/demo`).set("Cookie", customerToken),
    request(app).post(`/api/orders/${order._id}/payment/demo`).set("Cookie", customerToken)
  ]);

  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 400]);       // one winner, one ORDER_NOT_PAYABLE
  assert.equal(await stockOf("BASE-THIN"), stockBefore - 1);
  const final = await Order.findById(order._id);
  assert.equal(final.payment.status, "paid");
  assert.equal(final.status, "Order Received");
});

test("two concurrent cancels restore stock once", async () => {
  const order = await createPaidUnassignedOrder(customerToken);
  const stockBefore = await stockOf("BASE-THIN");
  const [a, b] = await Promise.all([
    request(app).post(`/api/orders/${order._id}/cancel`).set("Cookie", customerToken),
    request(app).post(`/api/orders/${order._id}/cancel`).set("Cookie", customerToken)
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 400]);
  assert.equal(await stockOf("BASE-THIN"), stockBefore + 1);
});

test("a second demo payment retry after success is idempotent", async () => {
  // first succeeds, second returns 200 with the same paid order and stock unchanged
});
```

`createPaidUnassignedOrder` needs a paid order with `rider: null`: either
create COD (stock applied, status "Order Received", payment pending) — cancel is
allowed for COD when `payment.status !== "paid"` — or relax the test to the
order type you support. For COD orders, `payment.status` is `"pending"` until
the rider collects cash, so the cancel guard above allows cancellation while
unassigned.

## Verification checklist for this group

- [ ] Production boot without Razorpay keys fails in `env.js` (01); with
      `NODE_ENV=development` and `DEMO_PAYMENTS` unset, `POST /payment/demo`
      returns `404 DEMO_DISABLED` and `POST /api/orders` returns `demo: false`.
- [ ] `NODE_ENV=development DEMO_PAYMENTS=true` (no Razorpay keys): demo flow
      works end-to-end as before.
- [ ] Two parallel demo/verify requests for one order: exactly one 200, stock
      decremented once, status paid, one confirmation email.
- [ ] Retrying verify after success returns the paid order (200) without
      touching stock.
- [ ] Two parallel cancels: one 200, one 400, stock restored once.
- [ ] Customer cancel on an order with a rider assigned → 400 `CANNOT_CANCEL`.
- [ ] Duplicate `payment.razorpayPaymentId` insert → E11000 duplicate key.
