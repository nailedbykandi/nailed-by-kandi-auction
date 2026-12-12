'use strict';
/**
 * Auction clock rules (Kandace, Sat 2026-12-12):
 *  - Every auction ends on a Sunday at 8:00pm Eastern. Weekly cycle.
 *  - A listing can be in a "Buy Now live, bidding held" state: Buy Now works
 *    from the moment the listing is on the floor; bidding opens at startsAt.
 */
const TZ = 'America/New_York';

const etParts = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
});
const WEEKDAY_IDX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function partsInET(date) {
  const p = {};
  for (const part of etParts.formatToParts(date)) p[part.type] = part.value;
  return {
    year: +p.year, month: +p.month, day: +p.day,
    hour: +p.hour % 24, minute: +p.minute, second: +p.second,
    weekday: WEEKDAY_IDX[p.weekday],
  };
}

/** Convert an America/New_York wall-clock time to a UTC Date. */
function etWallToUtc(year, month, day, hour, minute) {
  let guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  // Two-pass offset correction (handles EST/EDT).
  for (let i = 0; i < 2; i++) {
    const p = partsInET(new Date(guess));
    const seen = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess += Date.UTC(year, month - 1, day, hour, minute, 0) - seen;
  }
  return new Date(guess);
}

/** The next Sunday 20:00 ET strictly after `from` (same-day counts if before 20:00 ET). */
function nextSundayClose(from = new Date()) {
  const p = partsInET(from);
  let addDays = (7 - p.weekday) % 7; // days until Sunday (0 if today is Sunday)
  let candidate = etWallToUtc(p.year, p.month, p.day + addDays, 20, 0);
  if (candidate <= from) {
    const p2 = partsInET(new Date(candidate.getTime() + 24 * 3600 * 1000));
    candidate = etWallToUtc(p2.year, p2.month, p2.day + ((7 - p2.weekday) % 7 || 7), 20, 0);
    // Simpler fallback: +7 days from the first candidate keeps the same ET wall time.
    if (candidate <= from) candidate = new Date(etWallToUtc(p.year, p.month, p.day + addDays + 7, 20, 0));
  }
  return candidate;
}

/** Listing phase right now: 'buy-now-only' | 'open' | 'ended' */
function phaseOf(listing, now = new Date()) {
  const start = listing.startsAt ? new Date(listing.startsAt) : null;
  const end = new Date(listing.endsAt);
  if (now >= end || listing.status === 'ended' || listing.status === 'sold') return 'ended';
  if (start && now < start) return 'buy-now-only';
  return 'open';
}

module.exports = { nextSundayClose, phaseOf, etWallToUtc, partsInET };
