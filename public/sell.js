'use strict';
const $ = (id) => document.getElementById(id);
const out = (id, html, ok) => { $(id).innerHTML = `<div class="msg ${ok ? 'ok' : 'err'}">${html}</div>`; };

$('verify-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await fetch('/api/sellers/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seller: $('v-seller').value }) });
  const d = await r.json();
  if (!r.ok) return out('v-out', d.error || 'Verification failed.', false);
  $('s-seller').value = $('v-seller').value;
  out('v-out', `Verified (test mode). Current tier: <b>${d.seller.tierName}</b> at ${(d.seller.rate * 100).toFixed(0)}% commission · total sales $${Number(d.seller.totalSales).toFixed(2)}. You can list now.`, true);
});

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
  out('s-out', `Live! "${d.listing.title}" is on the floor at a $${Number(d.listing.startBid).toFixed(2)} start, closing ${new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', hour: 'numeric' }).format(new Date(d.listing.endsAt))} ET (Sunday 8:00pm close). <a href="/">See it on the floor</a>`, true);
});
