// Review operations. The trg_reviews_server_fields trigger used to derive
// `verified_purchase` and `reviewer_name` inside the database; the API derives
// them here instead, so a client can never award itself a "Verified purchase"
// badge or pick its own display name - the values sent in the request body are
// ignored.

const db = require('./db');
const accounts = require('./accounts');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Collapses the caller's orders for one product into the two states the product
// page needs: may they review it now, or is a purchase still on its way? Only a
// delivered order counts, matching the verified_purchase badge.
function summarizeReviewEligibility(orders) {
  const rows = Array.isArray(orders) ? orders.filter(Boolean) : [];
  const delivered = rows.some((order) => order.status === 'delivered');
  return { can_review: delivered, has_open_order: !delivered && rows.length > 0 };
}

// Orders that could make the caller eligible to review one product. Cancelled
// orders never count.
async function reviewEligibility(userId, productId) {
  const rows = await db.query(
    `select distinct o.status
       from public.orders o
       join public.order_items oi on oi.order_id = o.id
      where o.user_id = $1
        and oi.product_id = $2
        and o.status in ('pending', 'processing', 'shipped', 'delivered')`,
    [userId, productId]
  );
  return summarizeReviewEligibility(rows);
}

// Creates a review as the caller. Reviews are purchase-gated: only a customer
// whose order for this product has been delivered may review it.
async function createReview(actor, input = {}) {
  const { product_id: productId, rating, title, review_text: reviewText } = input || {};
  const parsedRating = parseInt(rating, 10);
  if (typeof productId !== 'string' || !UUID_PATTERN.test(productId)) {
    throw db.appError(400, 'product_id must be a product UUID');
  }
  if (!Number.isFinite(parsedRating) || parsedRating < 1 || parsedRating > 5) {
    throw db.appError(400, 'rating must be between 1 and 5');
  }
  // review_text is NOT NULL in the database; validate here so a missing body
  // is a 400 with a clear message instead of a 500 from Postgres.
  const bodyText = typeof reviewText === 'string' ? reviewText.trim() : '';
  if (!bodyText) throw db.appError(400, 'review_text is required');
  if (bodyText.length > 2000) {
    throw db.appError(400, 'review_text must be 2000 characters or fewer');
  }
  const cleanTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, 150) : null;

  const eligibility = await reviewEligibility(actor.id, productId);
  if (!eligibility.can_review) {
    throw db.appError(403, 'You can review this product once an order for it has been delivered.');
  }

  // The display name comes from the reviewer's own profile when they have one,
  // otherwise from their token metadata. Never from the email address.
  const profile = await accounts.getProfile(actor.id);
  const metadata = actor.metadata || {};
  const metadataName =
    [metadata.first_name, metadata.last_name].filter(Boolean).join(' ') ||
    metadata.full_name ||
    metadata.name ||
    'Customer';
  const reviewerName = String((profile && profile.full_name) || metadataName || 'Customer').slice(
    0,
    120
  );

  const rows = await db.query(
    `insert into public.reviews
       (product_id, user_id, rating, title, review_text, reviewer_name, verified_purchase)
     values ($1, $2, $3, $4, $5, $6, $7)
     returning *`,
    [productId, actor.id, parsedRating, cleanTitle, bodyText, reviewerName, eligibility.can_review]
  );
  return rows[0];
}

// Public review list for one product, newest first. Only the public columns are
// selected - never user_id - so the query can run without any caller identity.
async function listReviews(productId) {
  return db.query(
    `select id, product_id, rating, title, review_text, verified_purchase, reviewer_name, created_at
       from public.reviews
      where product_id = $1
      order by created_at desc`,
    [productId]
  );
}

module.exports = {
  summarizeReviewEligibility,
  reviewEligibility,
  createReview,
  listReviews
};
