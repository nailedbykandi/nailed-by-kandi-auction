'use strict';
/**
 * Automatic SEO title + "About this set" description generation.
 * Same generator style as the Muse-internal app: when a seller lists a set,
 * the Sell form auto-writes an SEO title and description from the details the
 * seller entered (design, style, shape, size, length, what's included), so no
 * seller has to write their own. Sellers can edit the result before posting.
 */

function seoTitle({ design, detail, shape, pieces }) {
  const parts = [];
  parts.push(`${design} Press-On Nails`);
  if (detail) parts.push(detail);
  parts.push(`Handmade ${shape}`);
  parts.push(`${pieces || 10}-Piece Set`);
  return parts.join(', ');
}

function seoDescription({ title, size, shape, length, startBid, buyNowPrice, quantity, seller }) {
  const lines = [];
  lines.push(`${title}.`);
  if (quantity === 1) {
    lines.push(`One-of-a-kind handmade press-on nails from ${seller} — only one set of this design exists.`);
  } else {
    lines.push(`Handmade press-on nails from ${seller} — ${quantity} available.`);
  }
  const specs = [];
  if (size) specs.push(`Size ${size}`);
  if (shape) specs.push(`${shape} shape`);
  if (length) specs.push(`${length} length`);
  specs.push('10-piece set');
  lines.push(`${specs.join(', ')}.`);
  lines.push("What's in the box: the 10 nails, a small file, a cuticle pusher, and adhesive tabs (glue not included).");
  let cta = `Win it in this week's auction from $${startBid}`;
  if (buyNowPrice) cta += `, or skip the bidding: Buy Now is $${buyNowPrice} with free shipping`;
  lines.push(`${cta}.`);
  lines.push("Once this set is gone, it's gone.");
  return lines.join(' ');
}

function generateSeoCopy(input) {
  const title = seoTitle(input);
  const description = seoDescription({ ...input, title });
  return { title, description };
}

module.exports = { generateSeoCopy, seoTitle, seoDescription };
