'use strict';
const $ = (id) => document.getElementById(id);
const out = (id, html, ok) => { $(id).innerHTML = `<div class="msg ${ok ? 'ok' : 'err'}">${html}</div>`; };

$('verify-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await fetch('/api/sellers/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seller: $('v-seller').value, email: $('v-email').value }) });
  const d = await r.json();
  if (!r.ok) return out('v-out', d.error || 'Verification failed.', false);
  $('s-seller').value = $('v-seller').value;
  $('m-seller').value = $('v-seller').value;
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
  $('m-seller').value = $('s-seller').value;
  out('s-out', `Live! "${d.listing.title}" is on the floor at a $${Number(d.listing.startBid).toFixed(2)} start, closing ${new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', hour: 'numeric' }).format(new Date(d.listing.endsAt))} ET (Sunday 8:00pm close). <a href="/">See it on the floor</a>`, true);
});

// ---- Step 3: your listings (view + delete your own) ----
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
    row.style.cssText = 'display:flex;gap:10px;align-items:center;justify-content:space-between;background:#fff;border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:8px';
    const info = document.createElement('div');
    const price = l.currentBid != null ? `current bid $${Number(l.currentBid).toFixed(2)}` : `starts $${Number(l.startBid).toFixed(2)}`;
    const bn = l.buyNowPrice != null ? ` · Buy Now $${Number(l.buyNowPrice).toFixed(2)}` : '';
    info.innerHTML = `<b></b><div class="meta" style="font-size:13px">${l.status} · ${price}${bn} · ${l.quantity === 1 ? 'Only 1 available' : l.quantity + ' available'}</div>`;
    info.querySelector('b').textContent = l.title;
    const btn = document.createElement('button');
    btn.className = 'btn bid';
    btn.type = 'button';
    btn.textContent = 'Delete listing';
    btn.onclick = async () => {
      if (!confirm(`Delete "${l.title}" from the floor? This can't be undone.`)) return;
      const dr = await fetch(`/api/listings/${l.id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seller: name }) });
      const dd = await dr.json();
      if (!dr.ok) return out('m-out', dd.error || 'Delete failed.', false);
      out('m-out', `Deleted "${l.title}".`, true);
      loadMine();
    };
    row.appendChild(info);
    row.appendChild(btn);
    box.appendChild(row);
  }
}

$('mine-form').addEventListener('submit', (e) => { e.preventDefault(); loadMine(); });
