'use strict';
/**
 * ============================================================================
 * Stripe Connect — runs in test mode with sk_test_ keys and live mode with
 * sk_live_ keys (live unlocked Sat 2026-12-12 at Kandace's approval).
 * ============================================================================
 * Wired for real against the Stripe SANDBOX (Sat 2026-12-12): the platform
 * account is a Connect marketplace set to "You collect payments and pay
 * recipients" — destination charges, application fees, connected accounts
 * with Stripe-hosted onboarding. There is NO Connect client ID
 * (ca_...) in this setup, so seller onboarding uses API-created accounts +
 * account links — no OAuth flow.
 *
 * Connected accounts are created with the ACCOUNTS V2 API
 * (stripe.v2.core.accounts): the sandbox sits on Stripe's NEW Connect
 * platform, which rejects v1 account creation outright ("Stripe no longer
 * recommends Accounts v1 for new Connect integrations"). The v2 shape is a
 * recipient-configuration account — contact_email (required whenever the
 * recipient configuration is applied), identity.country US, Express
 * dashboard, and defaults.responsibilities fees/losses collectors both
 * 'application', matching the saved platform profile (buyers purchase from
 * the platform; sellers are paid out individually; refunds/chargebacks
 * liability = Platform; Stripe fee collection = Platform; onboarding
 * hosted by Stripe).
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
 *   - The seller's funds are HELD because every connected account's payout
 *     schedule is set to MANUAL via the Balance Settings API (Accounts v2
 *     has no payout-schedule field — v1 used settings.payouts.schedule):
 *     money sits in the seller's Stripe balance until releasePayout()
 *     creates the payout to their bank.
 *   - Seller ships with a prepaid label; the tracking delivery scan starts a
 *     3-day inspection window; after it, the order sweep calls
 *     releasePayout() (server.js sweepOrderRules).
 *   - No tracking scan within 3 days of the win = the sweep calls
 *     refundOrder(): a full refund that also reverses the transfer and
 *     refunds the application fee, so the seller's held balance is clawed
 *     back too.
 *   - Sellers must finish Stripe Connect onboarding (ID + bank verification)
 *     BEFORE they can list; the gate is the v2 capability check: the
 *     recipient configuration's stripe_balance.stripe_transfers AND
 *     stripe_balance.payouts capabilities both 'active', with no past-due
 *     requirement (see createSellerOnboardingLink).
 * ============================================================================
 */

const SECRET = process.env.STRIPE_SECRET_KEY || '';
const PUBLISHABLE = process.env.STRIPE_PUBLISHABLE_KEY || '';
const CONNECT_CLIENT_ID = process.env.STRIPE_CONNECT_CLIENT_ID || ''; // unused: no ca_ in this Connect setup — onboarding is API account links
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || '';       // TODO(launch): set when the webhook endpoint is registered
const APP_BASE_URL = (process.env.APP_BASE_URL || 'https://auction.nailedbykandi.com').replace(/\/+$/, '');

const testMode = !SECRET || SECRET.startsWith('sk_test_');
const demoMode = !SECRET; // no key at all -> simulate everything
// Live mode unlocked Sat 2026-12-12 at Kandace's approval, after she
// completed live Stripe activation herself. Test keys still run in test
// mode; the labels below always follow the configured key.
const MODE = testMode ? 'TEST MODE' : 'LIVE MODE';
const modeWord = testMode ? 'test mode' : 'live mode';

function assertKeyShape() {
  if (SECRET && !SECRET.startsWith('sk_test_') && !SECRET.startsWith('sk_live_')) {
    throw new Error('REFUSED: the configured Stripe secret key is neither a test nor a live key.');
  }
}

let _stripe = null;
function stripeClient() {
  assertKeyShape();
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
    // API 2026-09-30.endive+ (the stripe-node v23 default) REMOVED the
    // writable `payment_method_types` parameter — passing it returns 400
    // `payment_method_types_no_longer_supported`. The documented replacement
    // for a fixed card-only set is `allowed_payment_method_types`, which
    // keeps this integration card-only regardless of the Dashboard's
    // payment-method settings (the rest of the flow — the saved-card lookup
    // and the off-session winner charge — only ever handles cards) and
    // silently filters incompatible types instead of erroring.
    setupIntent = await stripe.setupIntents.create({
      customer: customer.id,
      allowed_payment_method_types: ['card'],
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
      ? `Card on file confirmed with Stripe (${modeWord}).`
      : `Stripe SetupIntent created (${modeWord}) — card details are collected by Stripe.js in the browser, then the card is on file for bidding.`,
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
  // No payment-method-types parameter here, by design: this call charges a
  // SPECIFIC saved card (customer + payment_method, off_session + confirm),
  // so Stripe never has to offer/select a payment method and the Endive-era
  // removal of `payment_method_types` does not apply to it. (Stripe's
  // migration guidance: off-session payments don't need a return_url either.)
  const pi = await stripe.paymentIntents.create({
    amount: total,
    currency: 'usd',
    customer: customer.id,
    payment_method: methods.data[0].id,
    off_session: true,
    confirm: true,
    // Destination charge: Stripe keeps application_fee_amount for the
    // platform and transfers the rest into the seller's Connect balance
    // (the v2 recipient account's stripe_transfers capability is what
    // receives it), where the account's manual payout schedule — set via
    // the Balance Settings API at onboarding — HOLDS it until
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
    note: `Winner charged in Stripe ${MODE}: $${(total / 100).toFixed(2)} total, $${(fee / 100).toFixed(2)} platform commission (${order.commissionTier || 'tier'}), remainder held in the seller's Connect balance pending delivery + inspection.`,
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
  return { ok: true, demo: false, refundId: refund.id, status: refund.status, note: `Full refund issued in Stripe ${MODE} (transfer reversed, commission refunded).` };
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
  // account's manual payout schedule (Balance Settings API — see
  // createSellerOnboardingLink). Releasing = paying exactly that order's
  // amount out to the seller's bank via the Payouts API on their account
  // (the recipient configuration's stripe_balance.payouts capability).
  const amount = cents(Number(order.sellerPayout || 0) + Number(order.shippingCharged || 0));
  const payout = await stripe.payouts.create({
    amount,
    currency: 'usd',
    description: `Nailed by Kandi Auction — payout for order #${order.id} (${order.title})`,
    metadata: { auction_order_id: String(order.id) },
  }, { stripeAccount: seller.stripeAccountId, idempotencyKey: `nbk_payout_order_${order.id}` });
  order.stripePayoutId = payout.id;
  return { ok: true, demo: false, payoutId: payout.id, status: payout.status, note: `Payout of $${(amount / 100).toFixed(2)} released to the seller's bank in Stripe ${MODE}.` };
}

async function createSellerOnboardingLink(seller) {
  assertTestMode();
  if (demoMode) {
    return { ok: true, demo: true, url: null, note: 'TEST MODE: onboarding simulated — seller marked verified locally.' };
  }
  const stripe = stripeClient();
  if (!seller.stripeAccountId) {
    // Accounts v2 REQUIRES a contact email whenever the recipient
    // configuration is applied — fail here with a clear message instead of
    // surfacing Stripe's raw validation error.
    if (!seller.email) {
      throw new Error(`Seller "${seller.name}" has no email on their seller record — Stripe Accounts v2 requires a contact email (contact_email) to create a connected account. Add the seller's email first.`);
    }
    // Accounts v2 account creation (POST /v2/core/accounts via the SDK).
    // Shape notes, matched to this platform's saved Connect profile:
    //  - recipient configuration ONLY: sellers never charge buyers directly
    //    and are never merchant of record (the platform is), so no merchant
    //    configuration / card_payments capability is requested. The
    //    stripe_balance.stripe_transfers capability is what lets the
    //    destination charge in chargeWinner() land in their balance.
    //    Requesting it also makes Stripe auto-request the
    //    stripe_balance.payouts capability (funds out to their bank).
    //  - dashboard 'express' + BOTH responsibilities collectors set to
    //    'application' is the only combination Stripe allows for a
    //    recipient-only account, and it matches the profile exactly
    //    (fees collected by the platform, losses/refund/chargeback
    //    liability on the platform).
    const account = await stripe.v2.core.accounts.create({
      contact_email: seller.email,
      display_name: seller.name,
      dashboard: 'express',
      identity: { country: 'US' },
      defaults: {
        responsibilities: { fees_collector: 'application', losses_collector: 'application' },
      },
      configuration: {
        recipient: {
          capabilities: {
            stripe_balance: { stripe_transfers: { requested: true } },
          },
        },
      },
      metadata: { auction_seller: seller.name, auction_username: seller.username || '' },
      include: ['configuration.recipient', 'requirements'],
    });
    seller.stripeAccountId = account.id; // persisted by the caller's store.save()
  }
  // Payout HOLD. Accounts v2 has no payout-schedule field on the account
  // (v1 used settings.payouts.schedule at creation); the v2-era equivalent
  // is the Balance Settings API, applied here on every verify call so the
  // hold is (re)asserted even if account creation succeeded on an earlier
  // attempt. FAIL CLOSED: if the manual schedule cannot be set, onboarding
  // stops — otherwise Stripe's default DAILY automatic payouts would send
  // the seller their money before the delivery-scan + 3-day inspection
  // flow has run.
  await stripe.balanceSettings.update(
    { payments: { payouts: { schedule: { interval: 'manual' } } } },
    { stripeAccount: seller.stripeAccountId },
  );
  const account = await stripe.v2.core.accounts.retrieve(seller.stripeAccountId, {
    include: ['configuration.recipient', 'requirements'],
  });
  const balanceCaps = (account.configuration && account.configuration.recipient
    && account.configuration.recipient.capabilities
    && account.configuration.recipient.capabilities.stripe_balance) || {};
  const transfersStatus = balanceCaps.stripe_transfers ? balanceCaps.stripe_transfers.status : null;
  const payoutsStatus = balanceCaps.payouts ? balanceCaps.payouts.status : null;
  const deadlineStatus = (account.requirements && account.requirements.summary
    && account.requirements.summary.minimum_deadline)
    ? account.requirements.summary.minimum_deadline.status : null;
  // Listing-gate mapping (the v1 gate was charges_enabled && payouts_enabled;
  // v2 recipient accounts have neither field): a seller is ready when the
  // stripe_transfers capability is 'active' (they can receive destination-
  // charge transfers — the v2 stand-in for charges_enabled in this
  // recipient-only design), the payouts capability is 'active' (funds can
  // leave for their bank — payouts_enabled), and no requirement is past due.
  const chargesEnabled = transfersStatus === 'active';
  const payoutsEnabled = payoutsStatus === 'active';
  const verified = chargesEnabled && payoutsEnabled && deadlineStatus !== 'past_due';
  // Account Links v2 (POST /v2/core/account_links): the use_case hash
  // replaces v1's flat type/refresh_url/return_url parameters.
  const link = await stripe.v2.core.accountLinks.create({
    account: seller.stripeAccountId,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        refresh_url: `${APP_BASE_URL}/sell.html?stripe=refresh`,
        return_url: `${APP_BASE_URL}/sell.html?stripe=return`,
      },
    },
  });
  return {
    ok: true,
    demo: false,
    url: link.url,
    accountId: seller.stripeAccountId,
    chargesEnabled,
    payoutsEnabled,
    transfersStatus,
    payoutsStatus,
    verified,
    note: verified
      ? `Stripe Connect onboarding complete (${modeWord}, Accounts v2): stripe_transfers + payouts capabilities are active — this seller can receive transfers and be paid out.`
      : `Stripe Connect onboarding link created (${modeWord}, Accounts v2): the seller finishes ID + bank verification on Stripe's hosted page; the listing gate opens when Stripe reports the stripe_transfers and payouts capabilities active.`,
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
