'use strict';
/**
 * Nailed by Kandi Auction — public launch build (standalone, deployable).
 * Zero-dependency Node server: static frontend + JSON API.
 * Run:  npm start        (or: node server.js)   ->  http://localhost:3000
 * Env:  PORT (default 3000), STRIPE_SECRET_KEY / STRIPE_PUBLISHABLE_KEY
 *       (TEST keys only — see lib/stripe.js; live keys are refused),
 *       DATABASE_URL (optional — when set, state persists in Postgres
 *       instead of data/db.json; see lib/store.js).
 *
 * Rules baked in (Kandace, Sat 2026-12-12):
 *  - Kandace's sets: $5 starting bids, $25 Buy Now with FREE shipping.
 *  - Other sellers set their own starting bid, minimum $1.
 *  - Auction wins carry buyer-paid $4.95 shipping; Buy Now on nail sets ships free.
 *  - Every auction ends Sunday 8:00pm ET (weekly cycle).
 *  - A card must be on file before bidding (Stripe scaffold, test mode).
 *  - Winner flow: charged at win -> seller ships with prepaid label ->
 *    no tracking scan in 3 days = auto-cancel + full refund ->
 *    delivery scan starts a 3-day inspection window -> payout (minus the
 *    seller's tier commission) releases after the window.
 *  - Sellers must complete Stripe verification before listing.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { COMMISSION_TIERS, tierFor, commissionFor } = require('./lib/tiers');
const { nextSundayClose, phaseOf } = require('./lib/time');
const { generateSeoCopy } = require('./lib/seo');
const stripe = require('./lib/stripe');
const store = require('./lib/store');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const BUY_NOW_PRICE = 25;          // nail sets
const KANDI_START_BID = 5;         // Kandace's own sets
const MIN_SELLER_START_BID = 1;    // other sellers
const AUCTION_SHIPPING = 4.95;     // buyer-paid on auction wins
const DAY = 24 * 3600 * 1000;

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}

function publicListing(db, l, now) {
  const seller = store.getSeller(db, l.seller);
  const tier = tierFor(seller.totalSales);
  return {
    ...l,
    phase: phaseOf(l, now),
    biddingOpen: phaseOf(l, now) === 'open',
    sellerTier: { name: tier.tierName, rate: tier.rate },
  };
}

/**
 * Order lifecycle rules sweep. Runs on every API call in this build;
 * at launch move it to a scheduled job (see LAUNCH-STEPS.md).
 *  - paid order with no tracking scan 3 days after the win -> auto-cancel + refund
 *  - delivered order whose 3-day inspection window has passed -> release payout
 */
async function sweepOrderRules(db, now = new Date()) {
  let changed = false;
  for (const o of db.orders) {
    if (o.status === 'paid' && !o.trackingNumber && now - new Date(o.createdAt) > 3 * DAY) {
      await stripe.refundOrder({ order: o });
      o.status = 'cancelled_no_scan';
      o.note = 'Auto-cancelled: no tracking scan within 3 days of the win. Winner refunded in full.';
      changed = true;
    }
    if (o.status === 'delivered' && o.deliveredAt && now - new Date(o.deliveredAt) > 3 * DAY) {
      const seller = store.getSeller(db, o.seller);
      await stripe.releasePayout({ order: o, seller });
      o.status = 'completed';
      o.payoutReleasedAt = now.toISOString();
      changed = true;
    }
  }
  if (changed) store.save(db);
}

async function createOrder(db, { listing, buyer, amount, purchaseType }) {
  const seller = store.getSeller(db, listing.seller);
  const { rate, tierName, commission, sellerPayout } = commissionFor(seller.totalSales, amount);
  const shippingCharged = purchaseType === 'buy_now' ? 0 : AUCTION_SHIPPING; // Buy Now on nail sets = free shipping
  const order = {
    id: db.nextOrderId++,
    listingId: listing.id,
    title: listing.title,
    seller: listing.seller,
    winner: buyer,
    winningBid: amount,
    purchaseType,
    shippingCharged,
    commissionRate: rate,
    commissionTier: tierName,
    commission,
    sellerPayout,
    status: 'paid', // paid -> (seller ships) shipped -> delivered -> completed | cancelled_no_scan
    trackingNumber: null,
    labelCreated: false,
    createdAt: new Date().toISOString(),
    deliveredAt: null,
    payoutReleasedAt: null,
  };
  await stripe.chargeWinner({ order, seller });
  seller.totalSales = Math.round((seller.totalSales + amount) * 100) / 100;
  seller.salesCount += 1;
  db.orders.push(order);
  return order;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  // Health check for the host (Render) — must not touch the data store.
  if (url.pathname === '/health' && req.method === 'GET') {
    return json(res, 200, { ok: true, service: 'nailed-by-kandi-auction' });
  }
  const db = await store.load();
  const now = new Date();

  try {
    // ---------------- API ----------------
    if (url.pathname === '/api/state' && req.method === 'GET') {
      await sweepOrderRules(db, now);
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const size = url.searchParams.get('size') || '';
      const style = url.searchParams.get('style') || '';
      const shape = url.searchParams.get('shape') || '';
      const length = url.searchParams.get('length') || '';
      let listings = db.listings.map((l) => publicListing(db, l, now));
      const total = listings.length;
      if (q) listings = listings.filter((l) => (l.title + ' ' + l.seller).toLowerCase().includes(q));
      if (size) listings = listings.filter((l) => l.size === size);
      if (style) listings = listings.filter((l) => l.style === style);
      if (shape) listings = listings.filter((l) => l.shape === shape);
      if (length) listings = listings.filter((l) => l.length === length);
      const facets = { size: {}, style: {}, shape: {}, length: {} };
      for (const l of db.listings) for (const k of Object.keys(facets)) if (l[k]) facets[k][l[k]] = (facets[k][l[k]] || 0) + 1;
      return json(res, 200, {
        listings, total, showing: listings.length, facets,
        commissionTiers: COMMISSION_TIERS,
        payments: { testMode: stripe.testMode, demoMode: stripe.demoMode, publishableKey: stripe.publishableKey },
        rules: { buyNowPrice: BUY_NOW_PRICE, kandiStartBid: KANDI_START_BID, minSellerStartBid: MIN_SELLER_START_BID, auctionShipping: AUCTION_SHIPPING },
      });
    }

    if (url.pathname === '/api/seo' && req.method === 'POST') {
      const b = await readBody(req);
      return json(res, 200, generateSeoCopy({
        design: String(b.design || 'Handmade'), detail: String(b.detail || ''),
        shape: String(b.shape || 'Almond'), pieces: 10, size: String(b.size || ''),
        length: String(b.length || ''), startBid: Number(b.startBid) || MIN_SELLER_START_BID,
        buyNowPrice: b.buyNowPrice === '' || b.buyNowPrice == null ? null : Number(b.buyNowPrice),
        quantity: Number(b.quantity) || 1, seller: String(b.seller || 'Seller'),
      }));
    }

    if (url.pathname === '/api/admin/rewrite-media' && req.method === 'POST') {
      // One-time media migration (2026-12-13): re-point listing photos from
      // Shopify product-media URLs to standalone Shopify Files URLs, blank
      // the store productUrl (the frontend hides the store link line when
      // empty), and swap the store cross-promo sentence in descriptions.
      // The mapping is committed at data/media-rewrite-map.json. DISABLED
      // unless ADMIN_TOKEN is set in the environment AND the caller sends
      // it back in the x-admin-token header — remove the env var after use.
      const adminToken = process.env.ADMIN_TOKEN;
      if (!adminToken || req.headers['x-admin-token'] !== adminToken) {
        return json(res, 401, { error: 'Unauthorized.' });
      }
      let mediaMap;
      try {
        mediaMap = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'media-rewrite-map.json'), 'utf8'));
      } catch (err) {
        return json(res, 500, { error: `media-rewrite-map.json unreadable: ${err && err.message || err}` });
      }
      const OLD_SENTENCE = 'Also listed at nailedbykandi.com while it lasts — once this set is gone, it\'s gone.';
      const NEW_SENTENCE = 'One of a kind — when it\'s gone, it\'s gone.';
      let listingsUpdated = 0;
      let fieldsChanged = 0;
      for (const l of db.listings) {
        const m = mediaMap[String(l.id)];
        if (!m) continue;
        let touched = false;
        if (m.image && l.image !== m.image) { l.image = m.image; fieldsChanged++; touched = true; }
        if (Array.isArray(m.images) && JSON.stringify(l.images || []) !== JSON.stringify(m.images)) { l.images = m.images.slice(); fieldsChanged++; touched = true; }
        if (l.productUrl) { l.productUrl = ''; fieldsChanged++; touched = true; }
        if (l.description && l.description.includes(OLD_SENTENCE)) { l.description = l.description.split(OLD_SENTENCE).join(NEW_SENTENCE); fieldsChanged++; touched = true; }
        if (touched) listingsUpdated++;
      }
      store.save(db);
      return json(res, 200, { ok: true, listingsUpdated, fieldsChanged });
    }

    if (url.pathname === '/api/buyers/card-setup' && req.method === 'POST') {
      // Buyer card-on-file setup: returns whether this buyer already has a
      // card with Stripe, plus the SetupIntent client secret the browser
      // confirms with Stripe.js (card details never touch this server).
      // Demo mode returns cardOnFile:true (simulated) and no secret.
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      if (!name) return json(res, 400, { error: 'Enter your name first — your card on file is tied to it.' });
      const card = await stripe.ensureBidderCard(name);
      return json(res, 200, {
        ok: true,
        cardOnFile: Boolean(card.cardOnFile),
        setupIntentClientSecret: card.setupIntentClientSecret || null,
        demo: Boolean(card.demo),
        testMode: stripe.testMode,
        note: card.note,
      });
    }

    if (url.pathname === '/api/bids' && req.method === 'POST') {
      const b = await readBody(req);
      const listing = db.listings.find((l) => l.id === Number(b.listingId));
      if (!listing) return json(res, 404, { error: 'Listing not found.' });
      const phase = phaseOf(listing, now);
      if (phase === 'buy-now-only') return json(res, 400, { error: `Bidding hasn't opened on this set yet — it opens Monday, Dec 14 at 9:00am ET. Buy Now is live right now for $${listing.buyNowPrice} with free shipping.` });
      if (phase === 'ended') return json(res, 400, { error: 'This auction has ended.' });
      const bidder = String(b.bidder || '').trim();
      if (!bidder) return json(res, 400, { error: 'Enter your name to bid.' });
      // Card on file is required BEFORE bidding. In demo mode ensureBidderCard
      // returns cardOnFile:true (simulated), so demo behavior is unchanged; in
      // test mode a cardless bidder gets 402 + needsCard so the browser can
      // run the Stripe.js card-setup flow and retry (public/app.js).
      const card = await stripe.ensureBidderCard(bidder);
      if (!card.ok || !card.cardOnFile) return json(res, 402, { error: 'Add a card on file first — a card must be on file before bidding.', needsCard: true });
      const amount = Number(b.amount);
      const floor = listing.currentBid != null ? listing.currentBid : listing.startBid;
      if (!amount || amount <= floor) return json(res, 400, { error: `Your bid must be more than $${floor.toFixed(2)}.` });
      listing.bids = listing.bids || [];
      listing.bids.push({ bidder, amount, at: now.toISOString() });
      listing.currentBid = amount;
      listing.highBidder = bidder;
      listing.bidCount = listing.bids.length;
      store.save(db);
      return json(res, 200, { ok: true, listing: publicListing(db, listing, now), testMode: stripe.testMode });
    }

    if (url.pathname === '/api/buy-now' && req.method === 'POST') {
      const b = await readBody(req);
      const listing = db.listings.find((l) => l.id === Number(b.listingId));
      if (!listing) return json(res, 404, { error: 'Listing not found.' });
      if (phaseOf(listing, now) === 'ended') return json(res, 400, { error: 'This set is no longer available.' });
      const buyer = String(b.buyer || '').trim();
      if (!buyer) return json(res, 400, { error: 'Enter your name to buy.' });
      // Same card-on-file gate as bidding, checked BEFORE the order is
      // created — previously Buy Now only failed late inside chargeWinner
      // with a bare 500 and no way for the buyer to fix it. Demo mode:
      // ensureBidderCard returns cardOnFile:true (simulated), unchanged.
      const card = await stripe.ensureBidderCard(buyer);
      if (!card.ok || !card.cardOnFile) return json(res, 402, { error: 'Add a card on file first — a card must be on file before buying.', needsCard: true });
      const order = await createOrder(db, { listing, buyer, amount: listing.buyNowPrice, purchaseType: 'buy_now' });
      listing.status = 'sold';
      listing.quantity = Math.max(0, (listing.quantity || 1) - 1);
      store.save(db);
      return json(res, 200, { ok: true, order, testMode: stripe.testMode });
    }

    if (url.pathname === '/api/close-auctions' && req.method === 'POST') {
      // Manual/scheduled close pass: any open listing past endsAt with bids sells to the high bidder.
      const closed = [];
      for (const l of db.listings) {
        if (phaseOf(l, now) === 'ended' && l.status === 'live') {
          l.status = 'ended';
          if (l.highBidder && l.currentBid != null) {
            const order = await createOrder(db, { listing: l, buyer: l.highBidder, amount: l.currentBid, purchaseType: 'auction' });
            l.status = 'sold';
            closed.push(order);
          }
        }
      }
      store.save(db);
      return json(res, 200, { ok: true, closed });
    }

    if (url.pathname === '/api/listings' && req.method === 'POST') {
      const b = await readBody(req);
      const sellerName = String(b.seller || '').trim();
      if (!sellerName) return json(res, 400, { error: 'Seller name is required.' });
      const seller = store.getSeller(db, sellerName);
      if (!seller.stripeVerified) {
        return json(res, 403, { error: 'Seller verification required: complete Stripe verification (ID + bank) before listing. Use the "Verify as a seller" step first.' });
      }
      const startBid = Number(b.startBid);
      if (!startBid || startBid < MIN_SELLER_START_BID) return json(res, 400, { error: `Starting bid must be at least $${MIN_SELLER_START_BID}.` });
      const quantity = Math.max(1, parseInt(b.quantity, 10) || 1);
      const seo = generateSeoCopy({
        design: String(b.design || ''), detail: String(b.detail || ''), shape: String(b.shape || 'Almond'),
        pieces: 10, size: String(b.size || ''), length: String(b.length || ''),
        startBid, buyNowPrice: b.buyNowPrice === '' || b.buyNowPrice == null ? null : Number(b.buyNowPrice),
        quantity, seller: sellerName,
      });
      const listing = {
        id: db.nextListingId++,
        title: String(b.title || '').trim() || seo.title,
        description: String(b.description || '').trim() || seo.description,
        seller: sellerName,
        size: String(b.size || ''), shape: String(b.shape || ''), style: String(b.style || ''), length: String(b.length || ''),
        image: String(b.image || ''), images: [],
        productUrl: '',
        startBid,
        buyNowPrice: b.buyNowPrice === '' || b.buyNowPrice == null ? null : Number(b.buyNowPrice),
        quantity,
        startsAt: now.toISOString(),
        endsAt: nextSundayClose(now).toISOString(), // weekly cycle: Sunday 8:00pm ET
        status: 'live', currentBid: null, highBidder: null, bids: [], bidCount: 0,
      };
      db.listings.push(listing);
      store.save(db);
      return json(res, 200, { ok: true, listing: publicListing(db, listing, now) });
    }

    if (url.pathname.startsWith('/api/listings/') && req.method === 'DELETE') {
      // Seller deletes one of their OWN listings (Sell page, Step 3). The
      // app's seller identity is the seller/shop name — the same name the
      // verify + listing flows use — so the name in the request body must
      // match the listing's seller exactly.
      const id = Number(url.pathname.slice('/api/listings/'.length));
      const b = await readBody(req);
      const sellerName = String(b.seller || '').trim();
      const idx = db.listings.findIndex((l) => l.id === id);
      if (idx === -1) return json(res, 404, { error: 'Listing not found.' });
      const listing = db.listings[idx];
      if (!sellerName || listing.seller !== sellerName) {
        return json(res, 403, { error: 'You can only delete your own listings — the seller name must match the listing\'s seller exactly.' });
      }
      if (listing.status === 'sold') {
        return json(res, 400, { error: 'This listing has sold — it stays on the record for the order history.' });
      }
      db.listings.splice(idx, 1);
      store.save(db);
      return json(res, 200, { ok: true, deleted: id });
    }

    if (url.pathname === '/api/sellers/verify' && req.method === 'POST') {
      const b = await readBody(req);
      const sellerName = String(b.seller || '').trim();
      if (!sellerName) return json(res, 400, { error: 'Seller name is required.' });
      const seller = store.getSeller(db, sellerName);
      // Email is REQUIRED for new sellers: Stripe Accounts v2 needs a
      // contact_email on the seller record to create the connected account
      // (lib/stripe.js createSellerOnboardingLink). Sellers who already have
      // an email on file (e.g. the seeded house seller) keep working without
      // resubmitting it.
      const email = String(b.email || '').trim();
      if (email) {
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return json(res, 400, { error: 'That email doesn\'t look right — enter the email Stripe should use for your seller verification and payouts.' });
        }
        seller.email = email;
      } else if (!seller.email) {
        return json(res, 400, { error: 'Email is required — Stripe needs a contact email on your seller record to verify you (ID + bank) and pay you.' });
      }
      const link = await stripe.createSellerOnboardingLink(seller);
      // Verification status comes from Stripe, never from us. DEMO mode (no
      // keys): onboarding is simulated, so the seller is marked verified
      // locally. TEST mode: createSellerOnboardingLink ran the real Accounts
      // v2 path, and the seller is verified ONLY when Stripe's capability
      // check reports stripe_transfers + payouts active (link.verified).
      // Otherwise the response carries link.url so the seller can finish
      // Stripe's hosted onboarding (ID + bank) and re-run this call — the
      // lib re-retrieves the account on every call, so status stays live.
      // (The account-ID mutation inside createSellerOnboardingLink is
      // persisted by this store.save.)
      seller.stripeVerified = link.demo ? true : Boolean(link.verified);
      store.save(db);
      return json(res, 200, { ok: true, testMode: stripe.testMode, demo: Boolean(link.demo), verified: seller.stripeVerified, onboardingUrl: link.url || null, note: link.note, seller: { name: seller.name, email: seller.email, stripeVerified: seller.stripeVerified, ...tierFor(seller.totalSales), totalSales: seller.totalSales } });
    }

    if (url.pathname === '/api/orders' && req.method === 'GET') {
      await sweepOrderRules(db, now);
      return json(res, 200, { orders: db.orders, testMode: stripe.testMode });
    }

    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'Unknown API route.' });

    // ---------------- static ----------------
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    file = path.normalize(path.join(PUBLIC, file));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    return json(res, 500, { error: String(err && err.message || err) });
  }
});

async function start() {
  if (process.env.DATABASE_URL) {
    // Fail closed: with DATABASE_URL set, local files are NOT a fallback —
    // Render wipes them on restart, so booting on them would silently lose
    // bids/orders. Refuse to start if Postgres can't be reached.
    try {
      await store.init();
      console.log('Storage: Postgres via DATABASE_URL (app_state) — state loaded.');
    } catch (err) {
      console.error(`FATAL: DATABASE_URL is set but Postgres is unreachable — refusing to start on local files (bids/orders would be lost on restart). ${err && err.message || err}`);
      process.exit(1);
    }
  }
  server.listen(PORT, () => {
    console.log(`Nailed by Kandi Auction (public build) listening on http://localhost:${PORT}`);
    console.log(`Payments: ${stripe.demoMode ? 'DEMO MODE (no Stripe keys — simulated)' : (stripe.testMode ? 'Stripe TEST MODE' : 'Stripe LIVE MODE')}`);
  });
}
start();
