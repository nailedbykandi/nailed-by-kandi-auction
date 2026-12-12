# Nailed by Kandi Auction — Public Launch Build

Standalone, deployable mirror of the Muse-internal Nailed by Kandi Auction
app (artifact `gavel-gloss`), built Sat 2026-12-12 for the public launch.
The Muse app stays a private test; this is the version that can go public
once the steps in [LAUNCH-STEPS.md](LAUNCH-STEPS.md) are done.

## Run it

```bash
npm start          # or: node server.js
# -> http://localhost:3000  (PORT env var overrides)
```

Zero dependencies — plain Node 18+. Data persists to `data/db.json`
(seeded on first boot from `data/listings.json`; delete `db.json` to reset).

## What's inside

- **Floor** (`/`) — the 67 Kandi Deals sets with their real nailedbykandi.com
  product photos, SEO titles and "About this set" descriptions, product links,
  quantity ("Only 1 available"), size/style/shape/length filter + search.
- **Rules baked in** — $5 starting bids on Kandace's sets; $25 Buy Now with
  FREE shipping on nail sets; sellers set their own starting bid (min $1);
  buyer-paid $4.95 shipping on auction wins; every auction ends Sunday
  8:00pm ET; the launch batch is Buy-Now-live with bidding held until
  Mon Dec 14, 2026 9:00am ET, closing Sun Dec 20, 2026 8:00pm ET.
- **Commission tiers** (`lib/tiers.js`) — by seller lifetime sales:
  $1–$2,500 → 10%, $2,500+ → 9%, $5,000+ → 8%, $10,000+ → 7%, $20,000+ → 6%,
  $40,000+ → 5%, $80,000+ → 4%, $150,000+ → 3%. The rate is locked from the
  seller's total before each sale.
- **Sell form** (`/sell.html`) — Stripe-verification gate (simulated in test
  mode), quantity field, and automatic SEO title/description generation
  (`lib/seo.js`) from the seller's entered details.
- **Order flow** — winner charged (simulated) → seller ships → no tracking
  scan in 3 days = auto-cancel + full refund → delivery scan starts a 3-day
  inspection window → payout released minus tier commission.
- **Payments** (`lib/stripe.js`) — Stripe Connect scaffolded in **TEST MODE
  ONLY**, keys from env vars, TODO markers at every real call. Live keys are
  actively refused. No real Stripe account exists yet.
- **Trust pages** — draft Terms (`/terms.html`), Buyer Rules
  (`/buyer-rules.html`), Seller Rules (`/seller-rules.html`).

## Environment

Copy `.env.example` values into your host's env settings (or export them):

| Var | Purpose |
| --- | --- |
| `PORT` | Server port (default 3000) |
| `STRIPE_SECRET_KEY` | Test key only (`sk_test_…`) until launch approval |
| `STRIPE_PUBLISHABLE_KEY` | Test publishable key |
| `STRIPE_CONNECT_CLIENT_ID` | Connect platform client id (at activation) |
| `STRIPE_WEBHOOK_SECRET` | Webhook signing secret (at activation) |
