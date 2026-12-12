'use strict';
/**
 * Tiny JSON-file store. Good enough for the launch build's first run and for
 * local verification; swap for a real database before real traffic
 * (see LAUNCH-STEPS.md). Data lives in data/db.json, seeded on first boot
 * from data/listings.json (the 67 Kandi Deals sets mirrored from the
 * Muse-internal app on 2026-12-12).
 */
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const SEED_PATH = path.join(__dirname, '..', 'data', 'listings.json');

function load() {
  if (fs.existsSync(DB_PATH)) {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  }
  const listings = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
  const db = {
    listings,
    orders: [],
    // Kandace's own seller record. stripeVerified here is the LOCAL test-mode
    // mirror only — real verification is Stripe Connect onboarding at launch.
    sellers: [
      { name: 'Nailed by Kandi', username: 'nailedbykandi', email: 'NailedbyKandiLLC@gmail.com', totalSales: 0, salesCount: 0, stripeVerified: false, stripeAccountId: null },
    ],
    nextListingId: Math.max(...listings.map((l) => l.id)) + 1,
    nextOrderId: 1,
  };
  save(db);
  return db;
}

function save(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 1));
}

function getSeller(db, name) {
  let s = db.sellers.find((x) => x.name === name);
  if (!s) {
    s = { name, username: name.toLowerCase().replace(/[^a-z0-9]+/g, ''), email: '', totalSales: 0, salesCount: 0, stripeVerified: false, stripeAccountId: null };
    db.sellers.push(s);
  }
  return s;
}

module.exports = { load, save, getSeller, DB_PATH };
