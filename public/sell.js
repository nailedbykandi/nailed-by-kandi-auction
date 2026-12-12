'use strict';
const $ = (id) => document.getElementById(id);
const out = (id, html, ok) => { $(id).innerHTML = `<div class="msg ${ok ? 'ok' : 'err'}">${html}</div>`; };

async function runVerify() {
  const seller = $('v-seller').value;
  const r = await fetch('/api/sellers/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seller, email: $('v-email').value }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return out('v-out', d.error || 'Verification failed.', false);
  $('s-seller').value = seller;
  $('m-seller').value = seller;
  const tier = `Current tier: <b>${d.seller.tierName}</b> at ${(d.seller.rate * 100).toFixed(0)}% commission · total sales $${Number(d.seller.totalSales).toFixed(2)}.`;
  if (d.verified) {
    // Demo mode (no Stripe keys) verifies locally/simulated; test mode only
    // reaches this line when Stripe itself reported the capabilities active.
    return out('v-out', `${d.demo ? 'Verified (demo mode — simulated).' : `Verified with Stripe (${d.testMode ? 'test mode' : 'live mode'}).`} ${tier} You can list now.`, true);
  }
  // Not verified yet: Stripe still needs ID + bank on its hosted page. The
  // onboarding URL is single-purpose — remember the seller name so the
  // return landing (?stripe=return) can re-check status automatically.
  try { sessionStorage.setItem('nbk-seller', seller); } catch (_) { /* storage unavailable — seller can re-run Verify manually */ }
  const link = d.onboardingUrl ? ` <a class="btn gold" href="${d.onboardingUrl}">Continue Stripe verification</a>` : '';
  out('v-out', `Almost there — Stripe still needs your ID + bank details to finish verification. ${tier}${link}<div class="note" style="margin-top:6px">After you finish on Stripe's page you'll land back here and we'll re-check your status automatically.</div>`, false);
}

$('verify-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  runVerify();
});

// Returning from Stripe-hosted onboarding (?stripe=return): refresh the
// status automatically. createSellerOnboardingLink re-retrieves the account
// on every verify call, so this reflects Stripe's live capability answer.
if (new URLSearchParams(location.search).get('stripe') === 'return') {
  let seller = '';
  try { seller = sessionStorage.getItem('nbk-seller') || ''; } catch (_) { /* ignore */ }
  if (seller) { $('v-seller').value = seller; runVerify(); }
}

function formDetails() {
  return {
    seller: $('s-seller').value, design: $('s-design').value, detail: $('s-detail').value,
    size: $('s-size').value, shape: $('s-shape').value, style: $('s-style').value, length: $('s-length').value,
    startBid: Number($('s-start').value), buyNowPrice: $('s-buynow').value === '' ? null : Number($('s-buynow').value),
    quantity: Number($('s-qty').value), image: $('s-image').value,
  };
}

$('seo-btn').onclick = async () => {
  const r = await fetch('/api/seo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(formDetails()) });
  const d = await r.json();
  $('s-title').value = d.title;
  $('s-desc').value = d.description;
  out('s-out', 'SEO title and description written — review or edit them, then put it on the floor.', true);
};

$('sell-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = { ...formDetails(), title: $('s-title').value, description: $('s-desc').value };
  const r = await fetch('/api/listings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) return out('s-out', d.error || 'Listing failed.', false);
  $('m-seller').value = $('s-seller').value;
  out('s-out', `Live! "${d.listing.title}" is on the floor at a $${Number(d.listing.startBid).toFixed(2)} start, closing ${new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', hour: 'numeric' }).format(new Date(d.listing.endsAt))} ET (Sunday 8:00pm close). <a href="/">See it on the floor</a>`, true);
});

// ---- Step 3: your listings (view + delete your own) ----
// Delete uses an INLINE two-step confirm on the row itself ("Delete listing"
// -> "Confirm delete?" / "Cancel"). window.confirm() is suppressed — it
// returns false without showing anything — in embedded/in-app webviews,
// which made the old button silently do nothing there. Clicks are handled
// by ONE delegated listener on #m-list, and any API error is rendered in
// the row itself so a failure can never vanish silently.
async function loadMine() {
  const name = $('m-seller').value.trim();
  const box = $('m-list');
  box.innerHTML = '';
  if (!name) return out('m-out', 'Enter your seller / shop name first.', false);
  const r = await fetch('/api/state');
  const d = await r.json();
  const mine = (d.listings || []).filter((l) => l.seller === name);
  if (!mine.length) return out('m-out', `No listings found under "${name}".`, true);
  out('m-out', `${mine.length} listing${mine.length === 1 ? '' : 's'} under "${name}".`, true);
  for (const l of mine) {
    const row = document.createElement('div');
    row.className = 'mine-row';
    row.dataset.listingId = l.id;
    row.style.cssText = 'display:flex;gap:10px;align-items:center;justify-content:space-between;background:#fff;border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:8px';
    const info = document.createElement('div');
    const price = l.currentBid != null ? `current bid $${Number(l.currentBid).toFixed(2)}` : `starts $${Number(l.startBid).toFixed(2)}`;
    const bn = l.buyNowPrice != null ? ` · Buy Now $${Number(l.buyNowPrice).toFixed(2)}` : '';
    const titleEl = document.createElement('b');
    titleEl.textContent = l.title;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.style.cssText = 'font-size:13px';
    meta.textContent = `${l.status} · ${price}${bn} · ${l.quantity === 1 ? 'Only 1 available' : l.quantity + ' available'}`;
    const errLine = document.createElement('div');
    errLine.className = 'mine-err';
    errLine.style.cssText = 'color:var(--rose);font-size:13px;margin-top:4px';
    info.append(titleEl, meta, errLine);
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap';
    const ask = document.createElement('button');
    ask.className = 'btn bid';
    ask.type = 'button';
    ask.textContent = 'Delete listing';
    ask.dataset.act = 'ask';
    const yes = document.createElement('button');
    yes.className = 'btn buy';
    yes.type = 'button';
    yes.textContent = 'Confirm delete?';
    yes.dataset.act = 'confirm';
    yes.hidden = true;
    const no = document.createElement('button');
    no.className = 'btn gold';
    no.type = 'button';
    no.textContent = 'Cancel';
    no.dataset.act = 'cancel';
    no.hidden = true;
    actions.append(ask, yes, no);
    row.appendChild(info);
    row.appendChild(actions);
    box.appendChild(row);
  }
}

$('m-list').addEventListener('click', async (e) => {
  const btn = e.target && e.target.closest ? e.target.closest('button[data-act]') : null;
  if (!btn) return;
  const row = btn.closest('.mine-row');
  if (!row) return;
  const ask = row.querySelector('[data-act="ask"]');
  const yes = row.querySelector('[data-act="confirm"]');
  const no = row.querySelector('[data-act="cancel"]');
  const errLine = row.querySelector('.mine-err');
  if (btn.dataset.act === 'ask') {
    ask.hidden = true; yes.hidden = false; no.hidden = false;
    errLine.textContent = '';
    return;
  }
  if (btn.dataset.act === 'cancel') {
    ask.hidden = false; yes.hidden = true; no.hidden = true;
    return;
  }
  // act === 'confirm': fire the DELETE. Errors (including non-JSON
  // responses) are shown in the row, never swallowed.
  const id = Number(row.dataset.listingId);
  const sellerName = $('m-seller').value.trim();
  yes.disabled = true;
  try {
    const dr = await fetch(`/api/listings/${id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seller: sellerName }) });
    const dd = await dr.json().catch(() => null);
    if (!dr.ok) {
      errLine.textContent = (dd && dd.error) || `Delete failed (HTTP ${dr.status}).`;
      yes.disabled = false;
      return;
    }
    out('m-out', 'Listing deleted.', true);
    loadMine();
  } catch (err) {
    errLine.textContent = `Delete failed: ${err.message}`;
    yes.disabled = false;
  }
});

$('mine-form').addEventListener('submit', (e) => { e.preventDefault(); loadMine(); });
