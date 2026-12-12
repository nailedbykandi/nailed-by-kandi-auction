'use strict';
/**
 * ============================================================================
 * Stripe Connect — TEST MODE SCAFFOLD ONLY. NO LIVE MONEY MOVES THROUGH HERE.
 * ============================================================================
 * There is NO real Stripe account for Nailed by Kandi Auction yet.
 * Do NOT create one from code, and do NOT paste a live key in here.
 *
 * How this is wired for launch (see LAUNCH-STEPS.md):
 *   1. Kandace personally creates/activates the Stripe account and completes
 *      Connect platform setup (her ID + bank steps — hers alone to do).
 *   2. Set the env vars below (TEST keys first: sk_test_... / pk_test_...).
 *   3. Replace each stub body with the real Stripe SDK call marked TODO.
 *      The npm package `stripe` is intentionally NOT a dependency yet;
 *      add it at activation time (`npm install stripe`).
 *
 * Safety rails in this scaffold:
 *   - If STRIPE_SECRET_KEY is set and does NOT start with "sk_test_", every
 *     function throws. Live keys are refused until launch is approved.
 *   - With no key set, the app runs in DEMO MODE: card-on-file, charges and
 *     payouts are simulated and clearly labelled test/demo everywhere.
 *
 * Money flow being scaffolded (from the approved design):
 *   - Buyer adds a card on file BEFORE bidding (SetupIntent).
 *   - Winner is charged automatically at close / Buy Now (PaymentIntent,
 *     off-session) on the platform, with application_fee_amount = the
 *     seller's tier commission, destination = the seller's Connect account,
 *     funds HELD until delivery.
 *   - Seller ships with a prepaid label; the tracking delivery scan starts a
 *     3-day inspection window; after it, the transfer/payout releases.
 *   - No tracking scan within 3 days of the win = auto-cancel + full refund.
 *   - Sellers must finish Stripe Connect onboarding (ID + bank verification)
 *     BEFORE they can list.
 * ============================================================================
 */

const SECRET = process.env.STRIPE_SECRET_KEY || '';
const PUBLISHABLE = process.env.STRIPE_PUBLISHABLE_KEY || '';
const CONNECT_CLIENT_ID = process.env.STRIPE_CONNECT_CLIENT_ID || ''; // TODO: set at activation
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';       // TODO: set at activation

const testMode = !SECRET || SECRET.startsWith('sk_test_');
const demoMode = !SECRET; // no key at all -> simulate everything

function assertTestMode() {
  if (SECRET && !SECRET.startsWith('sk_test_')) {
    throw new Error('REFUSED: a non-test Stripe key is configured. This build is TEST MODE ONLY until public launch is approved.');
  }
}

// let stripe = null;
// TODO(launch): const Stripe = require('stripe'); stripe = new Stripe(SECRET);

async function ensureBidderCard(_bidder) {
  assertTestMode();
  // TODO(launch): create/reuse a Stripe Customer for the bidder and a
  // SetupIntent so a card can be put on file before bidding is allowed.
  return { ok: true, demo: demoMode, cardOnFile: true, note: 'TEST MODE: card on file simulated.' };
}

async function chargeWinner({ order, seller }) {
  assertTestMode();
  // TODO(launch): PaymentIntent off-session against the winner's saved card:
  //   amount = (winningBid + shippingCharged) in cents
  //   application_fee_amount = commission in cents (seller's locked tier rate)
  //   transfer_data.destination = seller.stripeAccountId
  //   capture now, release transfer only after delivery + inspection window
  //   (use a separate transfer / delayed payout arrangement per Connect docs).
  return { ok: true, demo: demoMode, chargeId: `demo_charge_${order.id}`, note: 'TEST MODE: winner charge simulated.' };
}

async function refundOrder({ order }) {
  assertTestMode();
  // TODO(launch): full Refund of the winner's PaymentIntent (used by the
  // 3-day no-scan auto-cancel rule and by inspection-window disputes).
  return { ok: true, demo: demoMode, refundId: `demo_refund_${order.id}`, note: 'TEST MODE: refund simulated.' };
}

async function releasePayout({ order, seller }) {
  assertTestMode();
  // TODO(launch): release the held transfer to the seller's Connect account
  // minus nothing further — commission was taken as application_fee at charge.
  return { ok: true, demo: demoMode, payoutId: `demo_payout_${order.id}`, note: 'TEST MODE: payout simulated.' };
}

async function createSellerOnboardingLink(_seller) {
  assertTestMode();
  // TODO(launch): stripe.accounts.create({ type: 'express' }) for the seller,
  // then stripe.accountLinks.create(...) and return the onboarding URL.
  // Sellers cannot list until charges_enabled && payouts_enabled.
  return { ok: true, demo: demoMode, url: null, note: 'TEST MODE: onboarding simulated — seller marked verified locally.' };
}

module.exports = {
  testMode, demoMode,
  hasKeys: Boolean(SECRET),
  publishableKey: PUBLISHABLE,
  connectClientId: CONNECT_CLIENT_ID,
  webhookSecretConfigured: Boolean(WEBHOOK_SECRET),
  ensureBidderCard, chargeWinner, refundOrder, releasePayout, createSellerOnboardingLink,
};
