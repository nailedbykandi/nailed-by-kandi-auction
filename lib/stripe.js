'use strict';
/**
 * ============================================================================
 * Stripe Connect — TEST MODE ONLY. NO LIVE MONEY MOVES THROUGH HERE.
 * ============================================================================
 * Wired for real against the Stripe SANDBOX (Sat 2026-12-12): the platform
 * account is a Connect marketplace set to "You collect payments and pay
 * recipients" — destination charges, application fees, Express connected
 * accounts with Stripe-hosted onboarding. There is NO Connect client ID
 * (ca_...) in this setup, so seller onboarding uses API-created Express
 * accounts + account links — no OAuth flow.
 *
 * Safety rails (unchanged from the scaffold):
 *   - If STRIPE_SECRET_KEY is set and does NOT start with "sk_test_", every
 *     function throws. Live keys are refused until launch is approved.
 *   - With no key set, the app runs in DEMO MODE: card-on-file, charges and
 *     payouts are simulated and clearly labelled test/demo everywhere.
 *
 * Money flow (from the approved design):
 *   - Buyer adds a card on file BEFORE bidding (Customer + SetupIntent,
 *     usage off_session, so the winner can be charged without being present).
 *   - Winner is charged at close / Buy Now: a DESTINATION CHARGE —
 *     PaymentIntent off-session on the winner's saved card, with
 *     application_fee_amount = the seller's tier commission and
 *     transfer_data.destination = the seller's Connect account. Stripe
 *     moves (total - fee) into the seller's Connect balance automatically.
 *   - The seller's funds are HELD because every Express account is created
 *     with a MANUAL payout schedule: money sits in the seller's Stripe
 *     balance until releasePayout() creates the payout to their bank.
 *   - Seller ships with a prepaid label; the tracking delivery scan starts a
 *     3-day inspection window; after it, the order sweep calls
 *     releasePayout() (server.js sweepOrderRules).
 *   - No tracking scan within 3 days of the win = the sweep calls
 *     refundOrder(): a full refund that also reverses the transfer and
 *     refunds the application fee, so the seller's held balance is clawed
 *     back too.
 *   - Sellers must finish Stripe Connect onboarding (ID + bank verification)
 *     BEFORE they can list; the gate is charges_enabled && payouts_enabled
 *     on their Express account.
 * ============================================================================
 */

const SECRET = process.env.STRIPE_SECRET_KEY || '';
const PUBLISHABLE = process.env.STRIPE_PUBLISHABLE_KEY || '';
const CONNECT_CLIENT_ID = process.env.STRIPE_CONNECT_CLIENT_ID || ''; // unused: no ca_ in this Connect setup — onboarding is API account links
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';       // TODO(launch): set when the webhook endpoint is registered
const APP_BASE_URL = (process.env.APP_BASE_URL || 'https://auction.nailedbykandi.com').replace(/\/+$/, '');

const testMode = !SECRET || SECRET.startsWith('sk_test_');
const demoMode = !SECRET; // no key at all -> simulate everything

function assertTestMode() {
  if (SECRET && !SECRET.startsWith('sk_test_')) {
    throw new Error('REFUSED: a non-test Stripe key is configured. This build is TEST MODE ONLY until public launch is approved.');
  }
}

let _stripe = null;
function stripeClient() {
  assertTestMode();
  if (!_stripe) {
    const Stripe = require('stripe');
    _stripe = new Stripe(SECRET);
  }
  return _stripe;
}

const cents = (dollars) => Math.round(Number(dollars || 0) * 100);

/** Find the Stripe Customer for a bidder name (stored in metadata at create). */
async function findBidderCustomer(stripe, bidderName) {
  const safe = String(bidderName).replace(/['"\\]/g, '').trim();
  try {
    const found = await stripe.customers.search({
      query: `metadata['auction_bidder']:'${safe}'`,
      limit: 1,
    });
    if (found.data && found.data.length) return found.data[0];
  } catch (_) {
    // Search unavailable (or no match syntax issue) — fall through to a scan.
  }
  const list = await stripe.customers.list({ limit: 100 });
  return (list.data || []).find((c) => c.metadata && c.metadata.auction_bidder === bidderName) || null;
}

async function ensureBidderCard(bidder) {
  assertTestMode();
  if (demoMode) {
    return { ok: true, demo: true, cardOnFile: true, note: 'TEST MODE: card on file simulated.' };
  }
  const stripe = stripeClient();
  const bidderName = typeof bidder === 'string' ? bidder : String((bidder && bidder.name) || '');
  if (!bidderName) throw new Error('A bidder name is required to put a card on file.');

  let customer = await findBidderCustomer(stripe, bidderName);
  if (!customer) {
    customer = await stripe.customers.create({
      name: bidderName,
      metadata: { auction_bidder: bidderName },
    });
  }
  const methods = await stripe.paymentMethods.list({ customer: customer.id, type: 'card', limit: 1 });
  const cardOnFile = Boolean(methods.data && methods.data.length);
  let setupIntent = null;
  if (!cardOnFile) {
    // The client confirms this SetupIntent with Stripe.js (card details never
    // touch this server); usage off_session lets us charge the winner later.
    setupIntent = await stripe.setupIntents.create({
      customer: customer.id,
      payment_method_types: ['card'],
      usage: 'off_session',
      metadata: { auction_bidder: bidderName },
    });
  }
  return {
    ok: true,
    demo: false,
    cardOnFile,
    customerId: customer.id,
    setupIntentClientSecret: setupIntent ? setupIntent.client_secret : null,
    note: cardOnFile
      ? 'Card on file confirmed with Stripe (test mode).'
      : 'Stripe SetupIntent created (test mode) — card details are collected by Stripe.js in the browser, then the card is on file for bidding.',
  };
}

async function chargeWinner({ order, seller }) {
  assertTestMode();
  if (demoMode) {
    return { ok: true, demo: true, chargeId: `demo_charge_${order.id}`, note: 'TEST MODE: winner charge simulated.' };
  }
  const stripe = stripeClient();
  if (!seller.stripeAccountId) {
    throw new Error(`Seller "${seller.name}" has no Stripe Connect account yet — they must finish seller onboarding before their sales can be charged.`);
  }
  const customer = await findBidderCustomer(stripe, order.winner);
  if (!customer) {
    throw new Error(`Winner "${order.winner}" has no Stripe customer / card on file — a card must be on file before bidding.`);
  }
  const methods = await stripe.paymentMethods.list({ customer: customer.id, type: 'card', limit: 1 });
  if (!methods.data || !methods.data.length) {
    throw new Error(`Winner "${order.winner}" has no card on file — a card must be on file before bidding.`);
  }
  const total = cents(Number(order.winningBid || 0) + Number(order.shippingCharged || 0));
  const fee = cents(order.commission);
  const pi = await stripe.paymentIntents.create({
    amount: total,
    currency: 'usd',
    customer: customer.id,
    payment_method: methods.data[0].id,
    off_session: true,
    confirm: true,
    // Destination charge: Stripe keeps application_fee_amount for the
    // platform and transfers the rest into the seller's Connect balance,
    // where the account's manual payout schedule HOLDS it until
    // releasePayout() runs (after delivery + the 3-day inspection window).
    application_fee_amount: fee,
    transfer_data: { destination: seller.stripeAccountId },
    description: `Nailed by Kandi Auction — ${order.title} (order #${order.id})`,
    metadata: {
      auction_order_id: String(order.id),
      auction_listing_id: String(order.listingId),
      auction_seller: seller.name,
      commission_tier: order.commissionTier || '',
    },
  }, { idempotencyKey: `nbk_charge_order_${order.id}` });
  order.paymentIntentId = pi.id;
  order.chargeId = pi.latest_charge || null;
  return {
    ok: true,
    demo: false,
    chargeId: order.chargeId,
    paymentIntentId: pi.id,
    status: pi.status,
    note: `Winner charged in Stripe TEST MODE: $${(total / 100).toFixed(2)} total, $${(fee / 100).toFixed(2)} platform commission (${order.commissionTier || 'tier'}), remainder held in the seller's Connect balance pending delivery + inspection.`,
  };
}

async function refundOrder({ order }) {
  assertTestMode();
  if (demoMode) {
    return { ok: true, demo: true, refundId: `demo_refund_${order.id}`, note: 'TEST MODE: refund simulated.' };
  }
  const stripe = stripeClient();
  if (!order.paymentIntentId) {
    throw new Error(`Order #${order.id} has no Stripe PaymentIntent to refund.`);
  }
  // Full refund of the destination charge: reverse_transfer pulls the funds
  // back out of the seller's held Connect balance and refund_application_fee
  // returns the platform commission, so the winner is made completely whole.
  const refund = await stripe.refunds.create({
    payment_intent: order.paymentIntentId,
    reverse_transfer: true,
    refund_application_fee: true,
    metadata: { auction_order_id: String(order.id) },
  }, { idempotencyKey: `nbk_refund_order_${order.id}` });
  order.stripeRefundId = refund.id;
  return { ok: true, demo: false, refundId: refund.id, status: refund.status, note: 'Full refund issued in Stripe TEST MODE (transfer reversed, commission refunded).' };
}

async function releasePayout({ order, seller }) {
  assertTestMode();
  if (demoMode) {
    return { ok: true, demo: true, payoutId: `demo_payout_${order.id}`, note: 'TEST MODE: payout simulated.' };
  }
  const stripe = stripeClient();
  if (!seller.stripeAccountId) {
    throw new Error(`Seller "${seller.name}" has no Stripe Connect account — payout cannot be released.`);
  }
  // The destination charge already placed (winningBid - commission +
  // shippingCharged) into the seller's Connect balance, held there by the
  // account's manual payout schedule. Releasing = paying exactly that
  // order's amount out to the seller's bank.
  const amount = cents(Number(order.sellerPayout || 0) + Number(order.shippingCharged || 0));
  const payout = await stripe.payouts.create({
    amount,
    currency: 'usd',
    description: `Nailed by Kandi Auction — payout for order #${order.id} (${order.title})`,
    metadata: { auction_order_id: String(order.id) },
  }, { stripeAccount: seller.stripeAccountId, idempotencyKey: `nbk_payout_order_${order.id}` });
  order.stripePayoutId = payout.id;
  return { ok: true, demo: false, payoutId: payout.id, status: payout.status, note: `Payout of $${(amount / 100).toFixed(2)} released to the seller's bank in Stripe TEST MODE.` };
}

async function createSellerOnboardingLink(seller) {
  assertTestMode();
  if (demoMode) {
    return { ok: true, demo: true, url: null, note: 'TEST MODE: onboarding simulated — seller marked verified locally.' };
  }
  const stripe = stripeClient();
  if (!seller.stripeAccountId) {
    const account = await stripe.accounts.create({
      type: 'express',
      country: 'US',
      email: seller.email || undefined,
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
      // Manual payout schedule is the hold mechanism: destination-charge
      // funds wait in the seller's balance until releasePayout().
      settings: { payouts: { schedule: { interval: 'manual' } } },
      metadata: { auction_seller: seller.name, auction_username: seller.username || '' },
    });
    seller.stripeAccountId = account.id; // persisted by the caller's store.save()
  }
  const account = await stripe.accounts.retrieve(seller.stripeAccountId);
  const verified = Boolean(account.charges_enabled && account.payouts_enabled);
  const link = await stripe.accountLinks.create({
    account: seller.stripeAccountId,
    refresh_url: `${APP_BASE_URL}/sell.html?stripe=refresh`,
    return_url: `${APP_BASE_URL}/sell.html?stripe=return`,
    type: 'account_onboarding',
  });
  return {
    ok: true,
    demo: false,
    url: link.url,
    accountId: seller.stripeAccountId,
    chargesEnabled: Boolean(account.charges_enabled),
    payoutsEnabled: Boolean(account.payouts_enabled),
    verified,
    note: verified
      ? 'Stripe Connect onboarding complete (test mode): this seller can take real test payments.'
      : 'Stripe Connect onboarding link created (test mode): the seller finishes ID + bank verification on Stripe\'s hosted page; the listing gate opens when Stripe reports charges + payouts enabled.',
  };
}

module.exports = {
  testMode, demoMode,
  hasKeys: Boolean(SECRET),
  publishableKey: PUBLISHABLE,
  connectClientId: CONNECT_CLIENT_ID,
  webhookSecretConfigured: Boolean(WEBHOOK_SECRET),
  ensureBidderCard, chargeWinner, refundOrder, releasePayout, createSellerOnboardingLink,
};
