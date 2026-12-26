// Online-payment operations - the database half of the Paystack flow, moved out
// of the SQL functions (begin_payment, record_payment_checkout,
// mark_order_paid, mark_payment_failed) into API-owned transactions.
//
// The decisions that answer "was this order really paid?" stay in payments.js
// (pure functions). This module only writes their result, one transaction per
// outcome, re-checking the reference, the amount and the currency against the
// order row itself so nothing is taken on trust from a caller. An order already
// paid is never touched again, and a cancelled order is never revived.

const db = require('./db');
const payments = require('./payments');

// How long the newest checkout counts as "the live one" for an order. Inside
// this window a second tab is sent back to the same Paystack page instead of
// being given a second payable reference.
const OPEN_CHECKOUT_WINDOW_MINUTES = 30;
// Every reference ever minted stays settleable, newest last, but only this
// many are kept so the array cannot grow without bound.
const MAX_PAYMENT_REFERENCES = 20;
// The only URL a checkout reference is ever recorded or handed back with.
const CHECKOUT_URL_PATTERN = /^https:\/\/checkout\.paystack\.com\/[A-Za-z0-9]{1,200}$/;

function toCents(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : NaN;
}

// Mints a fresh Paystack reference for one of the caller's own orders (or any
// order, for an admin) and hands back the amount to charge - straight from the
// order row, so the checkout request never carries a price the client chose.
// Returns a status instead of throwing for the states the route turns into
// 409s: not_found, already_paid, cancelled, refunded, in_progress.
//
// The order row is locked for update, so two parallel clicks cannot mint
// interleaved references.
async function beginPayment(actor, orderId) {
  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `select *,
              (payment_started_at is not null
               and payment_started_at > now() - interval '30 minutes') as checkout_is_open
         from public.orders
        where id = $1 and (user_id = $2 or $3::boolean)
        for update`,
      [orderId, actor.id, Boolean(actor.isAdmin)]
    );
    const order = rows[0];
    if (!order) return { status: 'not_found' };

    if (order.payment_status === 'paid') return { status: 'already_paid', order_id: order.id };
    if (order.status === 'cancelled') return { status: 'cancelled', order_id: order.id };
    if (order.payment_status === 'refunded') return { status: 'refunded', order_id: order.id };

    // A checkout opened in the last 30 minutes is still the live one for this
    // order: hand it back rather than minting a second payable reference.
    if (order.payment_status === 'pending' && order.payment_reference && order.checkout_is_open) {
      return {
        status: 'in_progress',
        order_id: order.id,
        reference: order.payment_reference,
        checkout_url: order.payment_checkout_url,
        amount_cents: toCents(order.total),
        total: order.total,
        currency: order.currency,
        email: order.email
      };
    }

    // SB- (Shara Beddings) + the first 8 hex characters of the order id (so a
    // support ticket can be traced back) + 24 hex characters of randomness,
    // matching REFERENCE_PATTERN in payments.js.
    const reference = payments.newPaymentReference(order.id);
    const current = Array.isArray(order.payment_references) ? order.payment_references : [];
    let references = [...current, reference];
    if (references.length > MAX_PAYMENT_REFERENCES) {
      references = references.slice(references.length - MAX_PAYMENT_REFERENCES);
    }

    await client.query(
      `update public.orders
          set payment_references = $2,
              payment_reference = $3,
              payment_started_at = now(),
              -- A fresh reference means a fresh Paystack page: the old URL is dead.
              payment_checkout_url = null,
              -- A customer retrying after a failed attempt starts again from pending.
              payment_status = 'pending',
              updated_at = now()
        where id = $1`,
      [order.id, references, reference]
    );

    return {
      status: 'ok',
      order_id: order.id,
      reference,
      amount_cents: toCents(order.total),
      total: order.total,
      currency: order.currency,
      email: order.email
    };
  });
}

// Remembers the Paystack page a reference points at, so a second tab (or a
// returning shopper) is sent back to the same checkout beginPayment() handed
// out instead of opening a second payable transaction for one order. Only the
// order's owner (or an admin) may record it, only for the reference that is
// currently open on that order, and only for an https Paystack checkout URL.
async function recordPaymentCheckout(actor, orderId, reference, checkoutUrl) {
  if (typeof checkoutUrl !== 'string' || !CHECKOUT_URL_PATTERN.test(checkoutUrl)) {
    return { status: 'invalid_url' };
  }

  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `select * from public.orders
        where id = $1 and (user_id = $2 or $3::boolean)
        for update`,
      [orderId, actor.id, Boolean(actor.isAdmin)]
    );
    const order = rows[0];
    if (!order) return { status: 'not_found' };

    if (
      order.payment_status !== 'pending' ||
      !order.payment_reference ||
      order.payment_reference !== reference
    ) {
      return { status: 'not_current', order_id: order.id };
    }

    await client.query(
      'update public.orders set payment_checkout_url = $2, updated_at = now() where id = $1',
      [order.id, checkoutUrl]
    );
    return { status: 'ok', order_id: order.id, reference };
  });
}

// ---------------------------------------------------------------------------
// Settlement
// ---------------------------------------------------------------------------
// The only way an order becomes 'paid'. Everything is re-checked against the
// order row inside the transaction:
//   * the reference must have been minted by beginPayment() for an order
//     (payment_references is server-written, so a made-up reference finds
//     nothing);
//   * the amount must equal orders.total x 100 exactly - the price comes from
//     the order row, never from the caller;
//   * the currency must match the order's currency;
//   * a cancelled order is reported, not revived;
//   * an order already paid is reported as already_paid and left untouched, so
//     a webhook retry or a second tab paying twice cannot move paid_at again.
// paidAt is the gateway's paid_at timestamp (ISO string) and defaults to now().
//
// Returns the same status objects the SQL function returned: not_found,
// already_paid, cancelled, amount_mismatch, currency_mismatch, paid.
async function settleOrderPaid({
  reference,
  amountCents,
  currency,
  channel,
  gatewayResponse,
  paidAt
} = {}) {
  const referenceValue = typeof reference === 'string' ? reference : '';
  if (!referenceValue.trim()) return { status: 'not_found' };

  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `select * from public.orders
        where payment_references @> array[$1::text]
        for update`,
      [referenceValue]
    );
    const order = rows[0];
    if (!order) return { status: 'not_found', reference: referenceValue };

    if (order.payment_status === 'paid') {
      return { status: 'already_paid', order_id: order.id, paid_at: order.paid_at };
    }
    if (order.status === 'cancelled') return { status: 'cancelled', order_id: order.id };

    const expected = toCents(order.total);
    const received = Number.isInteger(amountCents) ? amountCents : null;
    if (received === null || received !== expected) {
      return {
        status: 'amount_mismatch',
        order_id: order.id,
        expected_amount: expected,
        received_amount: amountCents === undefined ? null : amountCents
      };
    }

    const receivedCurrency = String(currency || '').trim() || order.currency;
    if (receivedCurrency.toUpperCase() !== String(order.currency).trim().toUpperCase()) {
      return {
        status: 'currency_mismatch',
        order_id: order.id,
        expected_currency: order.currency,
        received_currency: currency
      };
    }

    const { rows: updated } = await client.query(
      `update public.orders
          set payment_status = 'paid',
              -- A paid order is being prepared. Anything already past 'pending'
              -- (processing, shipped, delivered) keeps the status the admin set.
              status = case when status = 'pending' then 'processing' else status end,
              payment_amount = total,
              payment_channel = coalesce(nullif(trim($2), ''), payment_channel),
              payment_gateway_response =
                coalesce(nullif(trim($3), ''), payment_gateway_response),
              paid_at = coalesce($4::timestamptz, now()),
              -- The checkout is finished: nothing is open any more.
              payment_reference = null,
              payment_started_at = null,
              payment_checkout_url = null,
              updated_at = now()
        where id = $1
        returning *`,
      [
        order.id,
        typeof channel === 'string' ? channel : null,
        typeof gatewayResponse === 'string' ? gatewayResponse : null,
        paidAt || null
      ]
    );
    const paid = updated[0];
    return {
      status: 'paid',
      order_id: paid.id,
      paid_at: paid.paid_at,
      payment_status: paid.payment_status
    };
  });
}

// Records a failed/abandoned attempt (or a payment whose amount did not match
// the order) so the customer and the admin can see it. Never undoes a settled
// payment: only an order still 'pending' can move to 'failed', which is what
// beginPayment() lets the customer retry from.
async function settleOrderFailed({ reference, status, gatewayResponse } = {}) {
  const referenceValue = typeof reference === 'string' ? reference : '';

  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `select * from public.orders
        where payment_references @> array[$1::text]
        for update`,
      [referenceValue]
    );
    const order = rows[0];
    if (!order) return { status: 'not_found', reference: referenceValue };

    if (order.payment_status !== 'pending') {
      return { status: order.payment_status, order_id: order.id };
    }

    await client.query(
      `update public.orders
          set payment_status = 'failed',
              -- This attempt is over, so the order has no open checkout: the
              -- next "Pay now" mints a fresh reference and a fresh Paystack page.
              payment_reference = null,
              payment_started_at = null,
              payment_checkout_url = null,
              payment_gateway_response = coalesce(
                nullif(trim($2), ''),
                nullif(trim($3), ''),
                payment_gateway_response
              ),
              updated_at = now()
        where id = $1`,
      [
        order.id,
        typeof gatewayResponse === 'string' ? gatewayResponse : null,
        typeof status === 'string' ? status : null
      ]
    );

    return { status: 'failed', order_id: order.id };
  });
}

module.exports = {
  OPEN_CHECKOUT_WINDOW_MINUTES,
  MAX_PAYMENT_REFERENCES,
  CHECKOUT_URL_PATTERN,
  beginPayment,
  recordPaymentCheckout,
  settleOrderPaid,
  settleOrderFailed
};
