# Nailed by Kandi Auction — Public Launch Steps

Status as of Sat 2026-12-12 (afternoon): the public version is **built and
verified locally** (67 Kandi Deals sets live on the floor in test mode).
Kandace created the **Render account** and the **GitHub account
`nailedbykandi`** (repo `nailed-by-kandi-auction`); code push waits on her
fine-grained access token. Domain decided: **auction.nailedbykandi.com** —
a free subdomain of the domain she already owns; the Shopify store keeps
nailedbykandi.com untouched. The app is deployed on Render's free plan at
auction.nailedbykandi.com in TEST MODE and no money has been spent.
Monday Dec 14's bidding opening stays a **private test inside Muse**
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
- ✅ 🤖 **External database (Neon Postgres)** — wired Sat 2026-12-12:
  `lib/store.js` is now a dual-backend store switched by one env var.
  **Design:** one table, `app_state` (id = 1, `doc` JSONB), holding the
  entire store document (listings / orders / sellers / id counters) —
  the same shape the JSON file used. On boot with `DATABASE_URL` set the
  app connects, creates the table if missing, and loads the row into
  memory; if no row exists it seeds from `data/listings.json` (the same
  67 sets + house seller the file store seeds) and inserts it. Requests
  work on deep clones of the in-memory document (identical semantics to
  the file store's load-per-request), and every existing `store.save()`
  call site persists the whole document through a serialized write queue,
  so writes land in call order. **The switch:** `DATABASE_URL` set →
  Postgres; unset → the original `data/db.json` behavior, byte-for-byte
  (local/demo unchanged; `pg` is required lazily only in Postgres mode).
  **Fail closed:** if `DATABASE_URL` is set but Postgres is unreachable
  at boot, the app logs a clear FATAL error and exits non-zero rather
  than silently running on local files that Render would wipe. A write
  failing after boot is logged loudly and the in-memory state stays
  authoritative while the process runs. Neon needs TLS: if the URL has
  no `sslmode`, the pool defaults to TLS (an explicit `sslmode` in the
  URL is respected). `render.yaml` + `.env.example` document the var
  (`sync: false` — value lives only in the Render dashboard).
  Verified locally: demo mode without `DATABASE_URL` unchanged (floor
  67; demo Buy Now $25.00 / $2.50 / $22.50; delete 403/200 flow);
  unreachable `DATABASE_URL` → exit 1 with the FATAL message; and a full
  round-trip against a real local Postgres (embedded binaries, test-only
  rig, since removed): seeded 67 → created a listing (68) → app restart
  → listing AND the seller's verified status survived, `data/db.json`
  untouched. **LIVE + SMOKE-TESTED Sat 2026-12-12 ~17:20 ET:** Neon project
  created (free), `DATABASE_URL` set in Render, code pushed to GitHub
  (22 files), redeployed — boot log "Storage: Postgres via DATABASE_URL
  (app_state) — state loaded." A test seller completed Stripe test-mode
  onboarding and created a listing (floor 67 → 68); after a second full
  redeploy/restart the floor still showed 68 — listings now survive
  restarts. The "SMOKE TEST" listing was deleted the same evening —
  floor verified back to exactly 67 of 67 sets.

## Step 2 — Stripe Connect (sandbox TEST mode: account done, wiring done — rehearsal is next)
- ✅ 🟣 Kandace's part (sandbox): Stripe account created; Connect configured
  as a marketplace — "You collect payments and pay recipients" (destination
  charges, application fees, Express accounts with Stripe-hosted
  onboarding). A test secret key ("Render - nailed-by-kandi-auction") and
  the test publishable key are set in the Render env, and the deploy log
  prints "Payments: Stripe TEST MODE". There is **no Connect client ID**
  (`ca_…`) in this setup — seller onboarding uses API-created Express
  accounts + account links, no OAuth flow. `STRIPE_WEBHOOK_SECRET` is still
  unset (for when the webhook endpoint is registered).
- ✅ 🤖 Muse's wiring (Sat 2026-12-12): `stripe` npm package added and
  every stub in `lib/stripe.js` implemented for real —
  (a) card-on-file: bidder Customer (metadata-matched) + SetupIntent with
  `usage: off_session` (card details are collected by Stripe.js in the
  browser; they never touch this server);
  (b) winner charge: off-session **destination charge** —
  `application_fee_amount` = the seller's locked tier commission,
  `transfer_data.destination` = the seller's Connect account; the order
  records the PaymentIntent/charge IDs;
  (c) seller gate: connected account created via the **Accounts v2 API**
  (`stripe.v2.core.accounts.create` — the new Connect platform rejects v1
  account creation; fixed during the rehearsal Sat 2026-12-12) as a
  recipient-configuration account: `contact_email` from the seller record
  (REQUIRED with the recipient configuration — a seller record with no
  email now fails verification with a clear message), `identity.country`
  US, Express dashboard, `defaults.responsibilities` fees + losses
  collectors both `application` (matching the saved platform profile), and
  the `stripe_balance.stripe_transfers` capability requested (which also
  auto-requests `stripe_balance.payouts`). Onboarding link via Account
  Links v2 (`use_case` hash). The payout HOLD is the Balance Settings API:
  payout schedule set to `manual` on the seller's account at verify time
  (Accounts v2 has no payout-schedule field; if the hold can't be set,
  onboarding fails closed rather than letting Stripe's default daily
  payouts run). Verification (the listing gate) = v2 capability check:
  `stripe_transfers` AND `payouts` statuses both `active` and no past-due
  requirement — v2 accounts have no `charges_enabled`/`payouts_enabled`;
  (d) no-scan auto-cancel: full refund with `reverse_transfer` +
  `refund_application_fee`, so the held transfer and the commission are
  clawed back too;
  (e) payout release: after delivery scan + the 3-day inspection window,
  the sweep creates a payout on the seller's Connect account for exactly
  that order's (payout + shipping) amount. All charge/refund/payout calls
  carry per-order idempotency keys so sweep retries are safe.
  Verified locally: live keys are refused, demo mode (no keys) is
  unchanged, floor/filters/Buy Now demo path pass, and with a dummy
  `sk_test_` key the app boots in Stripe TEST MODE and the onboarding call
  reaches the Stripe SDK (this sandbox cannot open a direct connection to
  api.stripe.com, so the end-to-end proof is the rehearsal below, from
  Render, which can).
- ✅ 🤖 Rehearsal fixes, second pass (Sat 2026-12-12): three issues the live
  test-mode rehearsal surfaced, all fixed + locally verified —
  (1) **Seller email**: the Sell form's verify step now collects a required
  Email (basic format check) and stores it on the seller record, so Accounts
  v2 always has its `contact_email`; sellers with an email already on file
  (the seeded house seller) keep working without resubmitting.
  (2) **`payment_method_types` removed**: stripe-node v23 pins API
  2026-09-30.endive+, which rejects the writable `payment_method_types`
  parameter (400 `payment_method_types_no_longer_supported`). The SetupIntent
  now passes `allowed_payment_method_types: ['card']` — Stripe's documented
  replacement for a fixed card-only set — keeping the card-on-file flow
  card-only regardless of Dashboard payment-method settings. The winner
  charge needed no change: it charges a specific saved card
  (customer + payment_method, off_session + confirm), so no payment-method
  selection ever happens on that call.
  (3) **Listing delete**: Sell page Step 3 ("Your listings") lists a seller's
  own sets by their seller/shop name (the app's seller identity) with a
  Delete button per listing; `DELETE /api/listings/:id` removes it from the
  floor + store and refuses (403) when the name doesn't match the listing's
  seller, and refuses sold listings so order history stays intact.
- ✅ 🤖 Rehearsal fixes, third pass (Sat 2026-12-12): three more defects the
  live rehearsal exposed, all fixed + locally verified —
  (1) **Seller verification is real in test mode now**: the verify endpoint
  used to ignore the Accounts v2 result and mark every seller verified
  ("simulated"). It now sets `stripeVerified` from Stripe's actual
  capability check (`link.verified` — forced-true is gone), returns the
  hosted onboarding URL (`onboardingUrl`), and the Sell page renders a
  "Continue Stripe verification" link when Stripe still needs ID + bank,
  then auto-re-checks status on the return landing
  (`sell.html?stripe=return` — the lib re-retrieves the account on every
  verify call). The listing gate therefore opens only when Stripe reports
  the `stripe_transfers` + `payouts` capabilities active. Demo mode (no
  keys) still simulates verification, unchanged.
  (2) **Buyer card-on-file flow built**: `/api/state` now sends the Stripe
  publishable key; new `POST /api/buyers/card-setup` returns
  `{ cardOnFile, setupIntentClientSecret, demo }` from `ensureBidderCard`;
  `/api/bids` and `/api/buy-now` both require `cardOnFile` in non-demo
  mode BEFORE proceeding and answer `402 { needsCard: true }` when it's
  missing (bids previously sailed through because `ensureBidderCard`
  returned `ok` with no card on file, and Buy Now only failed late inside
  `chargeWinner` with a bare 500). The floor's listing dialog loads
  Stripe.js and, on `needsCard`, reveals an inline card form (Elements),
  confirms the SetupIntent, then automatically retries the original bid /
  Buy Now. Demo mode unchanged (card simulated on file; the form never
  appears).
  (3) **Step 3 delete works in webviews**: the delete handler opened with
  `window.confirm()`, which embedded/in-app browsers suppress (it returns
  false without showing anything), so the click silently did nothing and
  the DELETE never fired. Replaced with an inline two-step confirm on the
  row ("Delete listing" → "Confirm delete?" / "Cancel") bound by event
  delegation on the list, and API errors — including non-JSON responses —
  now render as visible text in the row itself.
  Verified locally: demo boot (floor 67; demo verify; demo Buy Now
  $25.00 / $2.50 commission / $22.50 payout; delete 403-for-other-seller
  and 200-for-owner with the floor returning to 67); a stubbed-SDK harness
  proving the test-mode verify path trusts Stripe's capability answer
  (pending → `verified:false` + onboarding URL passthrough, gate closed;
  active → verified, gate opens) and the card gates (cardless bid and Buy
  Now → 402 `needsCard`; with a card, bid + Buy Now succeed and the order
  records the PaymentIntent with the $25.00 / $2.50 / $22.50 split); DOM
  harnesses driving the real `sell.js` for the inline-confirm delete flow
  (with `window.confirm` rigged to throw if ever called) and the verify
  link / `?stripe=return` auto-recheck; live keys still refused.
- ⏭️ NEXT — test-mode rehearsal 🤖/🟣: redeploy (Render → Manual Deploy,
  since GitHub auto-deploy is not connected), then run the full rehearsal
  on the live test site: test bid → test win → test charge → simulated
  scan/inspection → payout math checked against the tier table. Kandace
  completes one test seller onboarding herself (her own Express account)
  so her 67 sets can take test payments.
- **Going live with real keys (`sk_live_…`) is a separate, explicit Kandace
  decision after the rehearsal.** This build refuses live keys until then.

## Step 3 — Shipping labels 🤝
- ✅ **Pirate Ship account LIVE Sat 2026-12-12 ~17:46 ET** (free plan, no
  monthly fees, NO payment method added — labels are paid per label when
  printed). Account under NailedbyKandiLLC@gmail.com (login saved), email
  verified, ship-from/return address saved as Kandace's Easley SC address
  (entered and approved by Kandace herself). The ship-from Company field
  was set to "Nailed by Kandi" Sat evening at her request (verified on
  the saved entry); Account Settings has no company field at all. Pirate Ship has no live API
  for automatic label creation (CSV/manual in their dashboard), so the
  win-flow wiring below stays manual-assist for launch.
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
  (`/terms.html`, `/buyer-rules.html`, `/seller-rules.html`) — ✅ READ by
  Kandace Sat 2026-12-12 ~17:52 ET; no wording changes requested. Muse
  adjusts wording on her word if she asks later.
- ~~Swap the JSON file store (`lib/store.js`) for an external free database~~
  — DONE Sat 2026-12-12 (see "External database (Neon Postgres)" in
  Step 1). Still to verify on the live service: a test bid/order surviving
  a manual Render restart once `DATABASE_URL` is set there.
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
- Stripe wiring finished (see Step 2): `stripe` package added, all
  `lib/stripe.js` stubs replaced with real test-mode Connect calls
  (SetupIntent card-on-file, destination-charge winner charge with tier
  commission, seller onboarding via Accounts v2 + Account Links v2 with a
  Balance-Settings manual-payout hold, full refund with transfer
  reversal, payout release), locally verified in demo mode and with a
  dummy test key.
