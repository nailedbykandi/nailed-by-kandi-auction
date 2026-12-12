'use strict';
const state = { q: '', size: '', style: '', shape: '', length: '', current: null };
const $ = (id) => document.getElementById(id);

function fmtET(iso) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

async function load() {
  const params = new URLSearchParams();
  if (state.q) params.set('q', state.q);
  for (const k of ['size', 'style', 'shape', 'length']) if (state[k]) params.set(k, state[k]);
  const r = await fetch('/api/state?' + params.toString());
  const data = await r.json();
  if (data.payments && (data.payments.testMode || data.payments.demoMode)) $('testmode-banner').hidden = false;
  renderFacets(data.facets);
  renderGrid(data);
}

function renderFacets(facets) {
  const box = $('facets');
  box.innerHTML = '';
  for (const key of ['size', 'style', 'shape', 'length']) {
    const entries = Object.entries(facets[key] || {});
    const row = document.createElement('div');
    row.className = 'facet';
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = key[0].toUpperCase() + key.slice(1) + ':';
    row.appendChild(label);
    if (!entries.length) {
      const note = document.createElement('span');
      note.className = 'note';
      note.textContent = key === 'length'
        ? "The Kandi Deals sets are sold by size and don't list a nail length — this pick appears when a set that carries a length is on the floor."
        : '—';
      row.appendChild(note);
    }
    for (const [val, n] of entries) {
      const c = document.createElement('button');
      c.className = 'chip' + (state[key] === val ? ' on' : '');
      c.innerHTML = `${val} <span class="n">(${n})</span>`;
      c.onclick = () => { state[key] = state[key] === val ? '' : val; load(); };
      row.appendChild(c);
    }
    box.appendChild(row);
  }
}

function cardFor(l) {
  const el = document.createElement('article');
  el.className = 'card';
  const phaseBadge = l.phase === 'buy-now-only'
    ? `<span class="badge held">Buy Now live — bidding opens Mon Dec 14, 9:00am ET</span>`
    : l.phase === 'ended' ? `<span class="badge">Ended</span>` : `<span class="badge">Bidding open</span>`;
  const qty = l.quantity === 1 ? 'Only 1 available' : `${l.quantity} available`;
  const priceLine = l.currentBid != null
    ? `Current bid <b>$${Number(l.currentBid).toFixed(2)}</b> (${l.bidCount} bids)`
    : `Bidding starts at <b>$${Number(l.startBid).toFixed(2)}</b>`;
  el.innerHTML = `
    <img src="${l.image || ''}" alt="${l.title.replace(/"/g, '&quot;')}" loading="lazy">
    <div class="body">
      <h3>${l.title}</h3>
      <div class="meta">${[l.size && 'Size ' + l.size, l.shape, l.style, l.length].filter(Boolean).join(' · ')}</div>
      <div>${phaseBadge} <span class="badge">${qty}</span></div>
      <div class="price">${priceLine}<br>Buy Now <b>$${Number(l.buyNowPrice).toFixed(2)}</b> — free shipping</div>
      <div class="meta">Closes ${fmtET(l.endsAt)} ET · Seller: ${l.seller}</div>
      <div class="actions"><button class="btn buy">View / Buy Now</button></div>
    </div>`;
  el.querySelector('button').onclick = () => openDetail(l);
  return el;
}

function renderGrid(data) {
  const grid = $('grid');
  grid.innerHTML = '';
  for (const l of data.listings) grid.appendChild(cardFor(l));
  $('showing').textContent = `Showing ${data.showing} of ${data.total} sets`;
  $('empty').hidden = data.showing !== 0;
}

function openDetail(l) {
  state.current = l;
  $('d-img').src = l.image || '';
  $('d-title').textContent = l.title;
  $('d-meta').textContent = `${[l.size && 'Size ' + l.size, l.shape && l.shape + ' shape', l.style, l.length && l.length + ' length'].filter(Boolean).join(' · ')} · Seller: ${l.seller} (${l.sellerTier.name} tier) · ${l.quantity === 1 ? 'Only 1 available' : l.quantity + ' available'}`;
  $('d-desc').textContent = l.description || '';
  $('d-link').innerHTML = l.productUrl ? `Also at Nailed by Kandi: <a href="${l.productUrl}" target="_blank" rel="noopener">view this set on nailedbykandi.com</a>` : '';
  $('d-price').innerHTML = (l.currentBid != null ? `Current bid <b>$${Number(l.currentBid).toFixed(2)}</b> · ` : `Starts at <b>$${Number(l.startBid).toFixed(2)}</b> · `) + `Buy Now <b>$${Number(l.buyNowPrice).toFixed(2)}</b> with free shipping`;
  $('d-countdown').textContent = l.phase === 'buy-now-only'
    ? `Bidding opens ${fmtET(l.startsAt)} ET · Closes ${fmtET(l.endsAt)} ET`
    : `Closes ${fmtET(l.endsAt)} ET`;
  $('d-bidbtn').disabled = l.phase !== 'open';
  $('d-buybtn').disabled = l.phase === 'ended';
  $('d-msg').innerHTML = '';
  $('detail').showModal();
}

function msg(html, ok) {
  $('d-msg').innerHTML = `<div class="msg ${ok ? 'ok' : 'err'}">${html}</div>`;
}

$('d-close').onclick = () => $('detail').close();
$('d-bidbtn').onclick = async () => {
  const l = state.current;
  const r = await fetch('/api/bids', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingId: l.id, bidder: $('d-name').value, amount: Number($('d-bid').value) }) });
  const d = await r.json();
  if (!r.ok) return msg(d.error || 'Bid failed.', false);
  msg(`Bid placed at $${Number($('d-bid').value).toFixed(2)}! You're the high bidder. (Test mode — no card was charged.)`, true);
  load();
};
$('d-buybtn').onclick = async () => {
  const l = state.current;
  const r = await fetch('/api/buy-now', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listingId: l.id, buyer: $('d-name').value }) });
  const d = await r.json();
  if (!r.ok) return msg(d.error || 'Buy Now failed.', false);
  msg(`You got it! Order #${d.order.id}: $${Number(d.order.winningBid).toFixed(2)} with FREE shipping. (Test mode — no card was charged.) The seller ships with a prepaid label; your money is held until delivery, then a 3-day inspection window runs before payout.`, true);
  load();
};
$('q').addEventListener('input', (e) => { state.q = e.target.value; load(); });
$('clear').onclick = (e) => { e.preventDefault(); Object.assign(state, { q: '', size: '', style: '', shape: '', length: '' }); $('q').value = ''; load(); };

load();
