# Nailed by Kandi Auction — Public Launch Steps

Status as of Sat 2026-12-12 (afternoon): the public version is **built and
verified locally** (67 Kandi Deals sets live on the floor in test mode).
Kandace created the **Render account** and the **GitHub account
`nailedbykandi`** (repo `nailed-by-kandi-auction`); code push waits on her
fine-grained access token. Domain decided: **auction.nailedbykandi.com** —
a free subdomain of the domain she already owns; the Shopify store keeps
nailedbykandi.com untouched. Nothing is deployed yet and no money has been
spent. Monday Dec 14's bidding opening stays a **private test inside Muse**
— do not announce the auction publicly until the steps below are done and
buyers can actually get in and pay.

**Who does what:** 🟣 = Kandace personally (only she can) · 🤖 = Muse can do it ·
🤝 = together / Kandace approves, Muse executes.

---

## Step 1 — Host: Render (account created Sat 2026-12-12) 🤖 (deploy)
- `render.yaml` in this repo is the Blueprint: one **free** Node web service
  (`plan: free` is explicit — a Blueprint without a plan defaults to paid),
  `npm start`, `/health` check. Deploy from the GitHub repo, then verify the
  floor loads at the `*.onrender.com` URL before connecting the subdomain.
- ⚠️ Render free services **spin down after 15 idle minutes** (~1 minute to
  wake). Fine for testing; the Sunday 8pm close needs traffic or a wake-up
  ping near close time. A paid tier is a later, separate decision.
  **Nothing paid without Kandace's yes.**
- ⚠️⚠️ **DATA PERSISTENCE — must fix before real buyers:** Render's free
  filesystem is ephemeral and free services cannot attach a persistent disk,
  so the JSON file store (`data/db.json`) is **wiped on every redeploy,
  restart, or spin-down** — bids, orders, and seller records would vanish
  and the floor would re-seed to the original 67. Deploying to test the
  floor is fine; before announcing, swap `lib/store.js` to an external
  free database (e.g. Neon Postgres free tier — one more free signup for
  Kandace, Muse wires `DATABASE_URL`). Do NOT take real bids/orders on the
  JSON store.

## Step 2 — Stripe Connect activation 🟣 (Kandace only — ID + bank)
This is the step only Kandace can do, on Stripe's own pages:
1. Create the Stripe account for Nailed by Kandi (or sign in if one exists) and
   complete business details.
2. Complete identity verification (government ID) and add the bank account
   payouts should land in.
3. In the Stripe dashboard, enable **Connect** for the platform.
4. Create restricted API keys. Start with **TEST keys** (`sk_test_…`).
- 🤖 Muse then: sets `STRIPE_SECRET_KEY` / `STRIPE_PUBLISHABLE_KEY` /
  `STRIPE_CONNECT_CLIENT_ID` / `STRIPE_WEBHOOK_SECRET` in the host's env
  settings, runs `npm install stripe`, and replaces the TODO stubs in
  `lib/stripe.js` (card-on-file SetupIntent, winner charge with the tier
  commission as `application_fee_amount`, Connect Express onboarding links,
  refunds, payout release).
- 🟣 Kandace completes one real seller onboarding herself (her own Connect
  account) so her 67 sets can take real payments.
- 🤖 Muse runs a full test-mode rehearsal: test bid → test win → test charge →
  simulated scan/inspection → payout math checked against the tier table.
- **Going live with real keys (`sk_live_…`) is a separate, explicit Kandace
  decision after the rehearsal.** This build refuses live keys until then.

## Step 3 — Shipping labels 🤝
- Pick the label provider (e.g. USPS via a label API) for the prepaid $4.95
  labels and tracking-scan feed that drives the 3-day no-scan auto-cancel and
  the delivery-scan → 3-day inspection → payout flow.
- 🤖 Muse wires label creation into the win flow and the scan webhooks into
  the order sweep (stubs and rules already in `server.js`).

## Step 4 — Domain: auction.nailedbykandi.com (decided Sat 2026-12-12, free)
- Kandace asked to use her existing domain: the store keeps
  nailedbykandi.com, the auction gets the **auction** subdomain at no extra
  cost — no $17 decision anymore.
- 🤖 After the Render deploy verifies, add the CNAME record Render specifies
  in the Shopify domain DNS settings for nailedbykandi.com (host `auction`),
  add the custom domain in Render, and verify HTTPS. Touch nothing else in
  DNS — the store's records stay exactly as they are.

## Step 5 — Pre-launch checks 🤖
- Terms / Buyer Rules / Seller Rules pages are drafted in the app
  (`/terms.html`, `/buyer-rules.html`, `/seller-rules.html`) — Kandace reads
  them once before launch; Muse adjusts wording on her word.
- Swap the JSON file store (`lib/store.js`) for an external free database —
  REQUIRED on Render free (ephemeral filesystem, no persistent disk; see
  Step 1). Verify a test bid/order survives a manual service restart before
  announcing.
- Test the full buyer + seller journeys on the deployed test-mode site.

## Step 6 — Announce 🤝
- Only after real payments work end-to-end: seed the first Sunday close by
  inviting buyers/sellers from the nail Facebook groups, per Kandace's word.
- Nothing is announced while the auction is Muse-only or test-mode.

---

### Already done (Sat 2026-12-12) 🤖
- Standalone public app built in this repo and verified running locally:
  67 sets with real photos, SEO titles/descriptions, filters + search,
  Buy-Now-before-bidding state, Sunday 8:00pm ET closes, quantity,
  commission tiers, seller Sell form with auto-SEO, Stripe TEST-MODE scaffold
  with TODO markers, and draft Terms/Buyer/Seller rules.
