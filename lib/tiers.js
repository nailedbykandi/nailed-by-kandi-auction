'use strict';
/**
 * Seller commission tiers — set by Kandace Sat 2026-12-12.
 * Commission on a sale is charged at the seller's tier, based on the seller's
 * LIFETIME total sales volume on Nailed by Kandi Auction BEFORE that sale
 * (the rate is locked in from the total before the sale; crossing a line
 * drops the rate on every sale after it).
 *
 *   $1–$2,500 total sales  -> 10%
 *   $2,500+                ->  9%
 *   $5,000+                ->  8%
 *   $10,000+               ->  7%
 *   $20,000+               ->  6%
 *   $40,000+               ->  5%
 *   $80,000+               ->  4%
 *   $150,000+              ->  3%
 */
const COMMISSION_TIERS = [
  { name: 'Starter',  threshold: 0,      rate: 0.10 },
  { name: 'Bronze',   threshold: 2500,   rate: 0.09 },
  { name: 'Silver',   threshold: 5000,   rate: 0.08 },
  { name: 'Gold',     threshold: 10000,  rate: 0.07 },
  { name: 'Platinum', threshold: 20000,  rate: 0.06 },
  { name: 'Diamond',  threshold: 40000,  rate: 0.05 },
  { name: 'Elite',    threshold: 80000,  rate: 0.04 },
  { name: 'Royal',    threshold: 150000, rate: 0.03 },
];

function tierFor(totalSales) {
  let current = COMMISSION_TIERS[0];
  for (const t of COMMISSION_TIERS) {
    if (totalSales >= t.threshold) current = t;
  }
  const idx = COMMISSION_TIERS.indexOf(current);
  const next = COMMISSION_TIERS[idx + 1] || null;
  return {
    tierName: current.name,
    rate: current.rate,
    threshold: current.threshold,
    nextTierName: next ? next.name : null,
    nextRate: next ? next.rate : null,
    nextThreshold: next ? next.threshold : null,
    amountToNext: next ? Math.max(0, next.threshold - totalSales) : 0,
  };
}

/** Commission for a sale, locked from the seller's total BEFORE this sale. */
function commissionFor(sellerTotalBefore, saleAmount) {
  const { rate, tierName } = tierFor(sellerTotalBefore);
  const commission = Math.round(saleAmount * rate * 100) / 100;
  return { rate, tierName, commission, sellerPayout: Math.round((saleAmount - commission) * 100) / 100 };
}

module.exports = { COMMISSION_TIERS, tierFor, commissionFor };
