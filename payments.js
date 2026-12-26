// Paystack hosted-checkout helpers.
//
// Every decision that answers "was this order really paid?" lives here so it
// can be unit-tested without a network or a database: amount conversion, the
// reference format, webhook signature verification, the mapping from Paystack's
// verify response to a settlement decision, and the two Paystack API calls.
// The database half of the flow (beginPayment / recordPaymentCheckout /
// settleOrderPaid / settleOrderFailed) lives in payment-ops.js.
//
// The rules that matter for security:
//   * the price always comes from the order row in the database, never from the
//     request body (the x100 conversion below is applied to that total);
//   * the reference is minted on the server with 96 random bits, so a payment
//     cannot be attributed to an order by guessing;
//   * a payment only counts when the gateway says `success` AND the amount and
//     currency match the order exactly (evaluatePayment);
//   * a webhook is only trusted after its HMAC-SHA512 signature matched the
//     exact bytes Paystack posted, and the transaction is then re-verified with
//     the gateway before anything is written.

const crypto = require('node:crypto');

const PAYSTACK_API_BASE = 'https://api.paystack.co';

// Minor-unit factor per currency. Paystack charges in the subunit: kobo for
// NGN, cents for USD. Both are 1/100 of the major unit.
const SUBUNIT_FACTOR = 100;

const DEFAULT_CURRENCIES = 'NGN';
const DEFAULT_CHANNELS = 'card,bank_transfer,ussd';
const SUPPORTED_CURRENCY_CODES = ['NGN', 'USD'];

// `SB-` (Shara Beddings) + the first 8 hex characters of the order id (so a
// support ticket can be traced back) + 24 hex characters (96 random bits).
const REFERENCE_PATTERN = /^SB-[0-9a-f]{8}-[0-9a-f]{24}$/;

// Paystack verify/webhook `data.status` values that mean "the customer did not
// pay and this attempt is over". Anything else that is not `success`
// (ongoing, pending, queued, ...) is treated as still in flight.
const FINAL_FAILURE_STATUSES = new Set(['failed', 'abandoned', 'reversed']);

// A reference is only ever 36 characters; anything longer in a request body is
// not one of ours and is rejected before the database is touched.
const MAX_REFERENCE_LENGTH = 64;

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

function paystackSecretKey(env = process.env) {
  const key = String((env && env.PAYSTACK_SECRET_KEY) || '').trim();
  return key || null;
}

// Without a secret key /api/orders/:id/pay answers 503 PAYMENTS_NOT_CONFIGURED
// and /api/payments/verify refuses to run, so no order can be paid online.
// Checkout never falls back to a manual/offline path.
function paystackConfigured(env = process.env) {
  return Boolean(paystackSecretKey(env));
}

// The currencies this Paystack account is allowed to charge. Paystack settles
// in the currency of the account's country, so a Nigerian account cannot
// charge USD; set PAYSTACK_CURRENCIES to the list the dashboard confirms.
function supportedCurrencies(env = process.env) {
  const raw = String((env && env.PAYSTACK_CURRENCIES) || DEFAULT_CURRENCIES);
  const list = raw
    .split(',')
    .map((code) => code.trim().toUpperCase())
    .filter((code) => SUPPORTED_CURRENCY_CODES.includes(code));
  const unique = Array.from(new Set(list));
  return unique.length > 0 ? unique : ['NGN'];
}

function paymentChannels(env = process.env) {
  const raw = String((env && env.PAYSTACK_CHANNELS) || DEFAULT_CHANNELS);
  const list = raw
    .split(',')
    .map((channel) => channel.trim().toLowerCase())
    .filter(Boolean);
  return list.length > 0 ? list : DEFAULT_CHANNELS.split(',');
}

// Where Paystack sends the customer back to. Mirrors the API's index link
// (NEXT_PUBLIC_APP_URL) so both point at the same storefront deployment.
function storefrontUrl(env = process.env) {
  const raw = String((env && env.NEXT_PUBLIC_APP_URL) || 'http://localhost:3000').trim();
  return raw.replace(/\/+$/, '') || 'http://localhost:3000';
}

// Paystack appends `?trxref=<ref>&reference=<ref>` to the callback URL itself when
// it redirects the customer back, so the URL we send stays bare: a pre-filled
// `?reference=` would come back duplicated (the storefront would read an array
// instead of the reference) or, if appended after our query string, malformed.
function paymentCallbackUrl(env = process.env) {
  return `${storefrontUrl(env)}/orders`;
}

// ---------------------------------------------------------------------------
// Amounts and references
// ---------------------------------------------------------------------------

// Converts a major-unit amount (what orders.total stores, e.g. 12500.50) into
// the integer subunit Paystack expects (1250050). Returns null for anything
// that is not a positive, finite amount so the caller refuses to charge it
// instead of charging a rounded guess.
function toMinorUnits(amount) {
  if (amount === null || amount === undefined || amount === '') return null;
  if (typeof amount === 'string' && !amount.trim()) return null;
  const value = typeof amount === 'number' ? amount : Number(String(amount).trim());
  if (!Number.isFinite(value) || value <= 0) return null;
  // orders.total is decimal(10,2), so this only ever cleans up binary
  // floating-point noise (19.99 * 100 = 1998.9999999999998).
  const minor = Math.round(value * SUBUNIT_FACTOR);
  if (!Number.isSafeInteger(minor) || minor <= 0) return null;
  return minor;
}

function newPaymentReference(orderId) {
  const prefix =
    String(orderId || '')
      .toLowerCase()
      .replace(/[^0-9a-f]/g, '')
      .slice(0, 8) || '00000000';
  return `SB-${prefix}-${crypto.randomBytes(12).toString('hex')}`;
}

function paymentReferenceIsValid(value) {
  return (
    typeof value === 'string' &&
    value.length <= MAX_REFERENCE_LENGTH &&
    REFERENCE_PATTERN.test(value)
  );
}

// ---------------------------------------------------------------------------
// Webhook signature
// ---------------------------------------------------------------------------

// Paystack signs the raw request body with HMAC-SHA512 keyed by the secret key
// and sends the hex digest in `x-paystack-signature`. The comparison is
// timing-safe: a mismatch returns false, never throws.
function signatureIsValid(rawBody, signature, secret) {
  if (!secret || typeof secret !== 'string') return false;
  if (typeof signature !== 'string' || !signature.trim()) return false;
  if (!rawBody || rawBody.length === 0) return false;

  const expected = crypto.createHmac('sha512', secret).update(rawBody).digest();
  const provided = Buffer.from(signature.trim().toLowerCase(), 'hex');
  if (provided.length !== expected.length) return false;
  return crypto.timingSafeEqual(expected, provided);
}

// ---------------------------------------------------------------------------
// Gateway responses
// ---------------------------------------------------------------------------

function normalizeGatewayData(data) {
  if (!data || typeof data !== 'object') return null;
  return {
    reference: typeof data.reference === 'string' ? data.reference : null,
    status: typeof data.status === 'string' ? data.status.toLowerCase() : 'unknown',
    amountCents: Number.isInteger(data.amount) ? data.amount : null,
    currency: typeof data.currency === 'string' ? data.currency.toUpperCase() : null,
    channel: typeof data.channel === 'string' ? data.channel : null,
    gatewayResponse: typeof data.gateway_response === 'string' ? data.gateway_response : null,
    paidAt: typeof data.paid_at === 'string' ? data.paid_at : null
  };
}

// GET /transaction/verify/:reference response. Returns null when the gateway
// itself did not answer successfully, which callers must treat as "unknown",
// never as paid.
function readVerifyResponse(body) {
  if (!body || typeof body !== 'object' || body.status !== true) return null;
  return normalizeGatewayData(body.data);
}

// Webhook envelope: { event: 'charge.success', data: { ... } }.
function parseWebhookEvent(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const event = typeof payload.event === 'string' ? payload.event : '';
  const data = normalizeGatewayData(payload.data);
  if (!event || !data) return null;
  return { event, ...data };
}

// The single place that decides whether a verified payment settles an order.
// `outcome` is one of:
//   paid     - gateway says success and the amount + currency match the order
//   mismatch - success, but for a different amount or currency (never settle)
//   failed   - the attempt is over without payment
//   pending  - not confirmed yet (in flight, or the gateway said nothing)
//
// `order` is the row the verify route read. The webhook has no order row in
// hand, so it passes no order and the same amount/currency comparison is made
// against the order row inside paymentOps.settleOrderPaid() before an order can
// become 'paid'.
function evaluatePayment(verified, order) {
  if (!verified) {
    return {
      outcome: 'pending',
      reason: 'The payment provider has not confirmed this payment yet.'
    };
  }

  if (verified.status !== 'success') {
    if (FINAL_FAILURE_STATUSES.has(verified.status)) {
      return {
        outcome: 'failed',
        reason: verified.gatewayResponse || `The payment was ${verified.status}.`
      };
    }
    return {
      outcome: 'pending',
      reason: verified.gatewayResponse || 'Waiting for the payment to complete.'
    };
  }

  if (!order) {
    return { outcome: 'paid', reason: verified.gatewayResponse || 'Payment successful.' };
  }

  const expectedCents = toMinorUnits(order.total);
  const expectedCurrency = String(order.currency || 'NGN').toUpperCase();
  if (
    expectedCents === null ||
    verified.amountCents !== expectedCents ||
    verified.currency !== expectedCurrency
  ) {
    return {
      outcome: 'mismatch',
      reason: 'The amount or currency received does not match this order.'
    };
  }

  return { outcome: 'paid', reason: verified.gatewayResponse || 'Payment successful.' };
}

// One-line audit note written to orders.payment_gateway_response when Paystack
// confirmed a payment that does not equal the order total (or its currency).
// The order is never settled on a mismatch, so without this note the money
// would be invisible to the shop: the admin sees the text on the order and can
// reconcile or refund it by hand. `expected` is either the settlement result
// from mark_order_paid() or { expected_amount, expected_currency } built from
// the order row, or null when neither is at hand.
function mismatchNote(verified, expected, reference) {
  const paidCurrency = (verified && verified.currency) || 'unknown currency';
  const paidCents =
    verified && Number.isInteger(verified.amountCents) ? verified.amountCents : null;
  const got = `${paidCurrency} ${
    paidCents === null ? 'an unknown amount' : (paidCents / SUBUNIT_FACTOR).toFixed(2)
  }`;
  const expectedCents =
    expected && Number.isInteger(expected.expected_amount) ? expected.expected_amount : null;
  const expectedCurrency = expected && expected.expected_currency
    ? String(expected.expected_currency).toUpperCase()
    : '';
  const want =
    expectedCents === null
      ? null
      : `${expectedCurrency} ${(expectedCents / SUBUNIT_FACTOR).toFixed(2)}`.trim();
  const tail = want ? `but the order total is ${want}` : 'but it does not match the order total';
  return `Gateway confirmed ${got} for ${reference}, ${tail} - the order was not marked paid. Reconcile or refund by hand.`.slice(
    0,
    500
  );
}

// ---------------------------------------------------------------------------
// Paystack API
// ---------------------------------------------------------------------------

async function paystackRequest(path, { method = 'GET', body, secret, fetchImpl } = {}) {
  const key = secret || paystackSecretKey();
  if (!key) throw new Error('PAYSTACK_SECRET_KEY is not configured');
  const doFetch = fetchImpl || fetch;

  const response = await doFetch(`${PAYSTACK_API_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  }).catch((error) => {
    // A transport failure means Paystack is unreachable - not that the payment
    // failed, and not that the store database is down. Callers tell the two
    // apart by `code`.
    throw gatewayError(
      `Could not reach Paystack: ${(error && error.message) || error}`,
      0,
      null
    );
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  return { ok: response.ok, status: response.status, payload };
}

// Every error raised by this module about the payment provider carries this
// code, so the API can answer 502 PAYMENT_GATEWAY_ERROR instead of mistaking a
// Paystack outage for a database outage or a failed payment.
function gatewayError(message, status, payload) {
  const error = new Error(message);
  error.code = 'PAYSTACK_ERROR';
  error.status = status;
  error.payload = payload;
  return error;
}

// POST /transaction/initialize -> { authorization_url, access_code, reference }.
// Throws on any non-2xx or a response without an https authorization_url, so a
// customer is never redirected to something that is not Paystack's checkout.
async function initializeTransaction({
  email,
  amountCents,
  currency,
  reference,
  callbackUrl,
  metadata,
  channels,
  secret,
  fetchImpl
}) {
  const { ok, status, payload } = await paystackRequest('/transaction/initialize', {
    method: 'POST',
    secret,
    fetchImpl,
    body: {
      email,
      amount: amountCents,
      currency,
      reference,
      callback_url: callbackUrl,
      metadata,
      channels
    }
  });

  const data = payload && payload.status === true ? payload.data : null;
  const authorizationUrl =
    data && typeof data.authorization_url === 'string' ? data.authorization_url : '';
  if (!ok || !/^https:\/\//i.test(authorizationUrl)) {
    throw gatewayError(
      (payload && payload.message) || `Paystack initialize failed (${status})`,
      status,
      payload
    );
  }

  return {
    authorizationUrl,
    accessCode: data.access_code || null,
    reference: data.reference || reference
  };
}

// GET /transaction/verify/:reference. Returns the normalized transaction, or
// null when the gateway says it does not know the reference (HTTP 4xx).
// Transport failures and 5xx throw, so an outage is never mistaken for a
// failed payment.
async function verifyTransaction(reference, { secret, fetchImpl } = {}) {
  const { ok, status, payload } = await paystackRequest(
    `/transaction/verify/${encodeURIComponent(reference)}`,
    { secret, fetchImpl }
  );
  if (!ok) {
    if (status >= 400 && status < 500) return null;
    throw gatewayError(
      (payload && payload.message) || `Paystack verify failed (${status})`,
      status,
      payload
    );
  }
  return readVerifyResponse(payload);
}

module.exports = {
  PAYSTACK_API_BASE,
  SUPPORTED_CURRENCY_CODES,
  REFERENCE_PATTERN,
  paystackSecretKey,
  paystackConfigured,
  supportedCurrencies,
  paymentChannels,
  storefrontUrl,
  paymentCallbackUrl,
  toMinorUnits,
  newPaymentReference,
  paymentReferenceIsValid,
  signatureIsValid,
  normalizeGatewayData,
  readVerifyResponse,
  parseWebhookEvent,
  evaluatePayment,
  mismatchNote,
  initializeTransaction,
  verifyTransaction
};
