'use strict';
/**
 * Store — two backends, one shape.
 *
 * LOCAL (default, DATABASE_URL unset): the original JSON-file store.
 * State lives in data/db.json, seeded on first load from data/listings.json
 * (the 67 Kandi Deals sets mirrored from the Muse-internal app on
 * 2026-12-12). Behavior here is unchanged from the launch build.
 *
 * POSTGRES (DATABASE_URL set — production on Render): Render's filesystem
 * is ephemeral, so the whole store document lives in ONE row of ONE table
 * (`app_state`, id = 1, doc JSONB) in an external Postgres (Neon free
 * tier). On boot the row is loaded into memory (seeded + inserted if the
 * table/row doesn't exist yet); load() hands each request a deep clone of
 * the in-memory document — the same read/write semantics the file store
 * had — and every save() replaces the in-memory document and persists the
 * whole document back through a serialized write queue, so writes land in
 * call order even though callers don't await them.
 *
 * FAIL CLOSED: if DATABASE_URL is set but Postgres is unreachable at boot,
 * init() rejects and server.js exits non-zero rather than silently
 * falling back to local files (which would lose bids/orders on restart).
 * A write that fails AFTER boot is logged loudly and the in-memory state
 * stays authoritative while the process runs.
 */
const fs = require('fs');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'db.json');
const SEED_PATH = path.join(__dirname, '..', 'data', 'listings.json');
const USE_PG = Boolean(process.env.DATABASE_URL);

function seedDocument() {
  const listings = JSON.parse(fs.readFileSync(SEED_PATH, 'utf8'));
  return {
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
}

function clone(doc) {
  return JSON.parse(JSON.stringify(doc));
}

// ---------------- local file backend (DATABASE_URL unset) ----------------

function loadLocal() {
  if (fs.existsSync(DB_PATH)) {
    return JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
  }
  const db = seedDocument();
  saveLocal(db);
  return db;
}

function saveLocal(db) {
  fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 1));
}

// ---------------- Postgres backend (DATABASE_URL set) ----------------

let pool = null;
let masterDoc = null;               // authoritative in-memory document
let initPromise = null;             // memoized boot init
let writeChain = Promise.resolve(); // serialized whole-document writes

function makePool() {
  // Lazy require: local/demo mode never loads pg at all.
  const { Pool } = require('pg');
  const url = process.env.DATABASE_URL;
  const cfg = { connectionString: url, connectionTimeoutMillis: 10000 };
  // Neon requires TLS. If the URL doesn't pin an sslmode, default to TLS
  // with a non-verifying handshake (Neon's pooler endpoints present a
  // chain node-postgres can't always verify); an explicit sslmode in the
  // URL (e.g. verify-full or disable) is respected as-is.
  if (!/[?&]sslmode=/i.test(url)) cfg.ssl = { rejectUnauthorized: false };
  return new Pool(cfg);
}

async function initPg() {
  pool = makePool();
  await pool.query(
    'CREATE TABLE IF NOT EXISTS app_state (' +
    'id INTEGER PRIMARY KEY, ' +
    'doc JSONB NOT NULL, ' +
    'updated_at TIMESTAMPTZ NOT NULL DEFAULT now())'
  );
  const { rows } = await pool.query('SELECT doc FROM app_state WHERE id = 1');
  if (rows.length > 0) {
    masterDoc = rows[0].doc;
  } else {
    masterDoc = seedDocument();
    await pool.query(
      'INSERT INTO app_state (id, doc) VALUES (1, $1) ON CONFLICT (id) DO NOTHING',
      [JSON.stringify(masterDoc)]
    );
    // If a concurrent boot won the insert race, adopt the stored document.
    const again = await pool.query('SELECT doc FROM app_state WHERE id = 1');
    if (again.rows.length > 0) masterDoc = again.rows[0].doc;
  }
  return masterDoc;
}

/**
 * Boot hook. No-op in local mode. In Postgres mode connects, creates the
 * table if missing, and loads (or seeds) the single state row. Rejects on
 * any failure — server.js treats that as fatal (fail closed).
 */
function init() {
  if (!USE_PG) return Promise.resolve(null);
  if (!initPromise) {
    initPromise = initPg().catch((err) => {
      // Allow a later retry to re-attempt rather than caching the failure.
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

function savePg(db) {
  masterDoc = clone(db);
  const snapshot = JSON.stringify(masterDoc);
  writeChain = writeChain
    .then(() => pool.query(
      'INSERT INTO app_state (id, doc, updated_at) VALUES (1, $1, now()) ' +
      'ON CONFLICT (id) DO UPDATE SET doc = EXCLUDED.doc, updated_at = now()',
      [snapshot]
    ))
    .catch((err) => {
      // The in-memory document stays authoritative while the process runs;
      // surface the failure loudly instead of crashing mid-traffic.
      console.error(`store: Postgres write failed (state kept in memory, will retry on next save): ${err && err.message || err}`);
    });
}

/** Resolves when every queued Postgres write has settled (shutdown/tests). */
function flush() {
  return writeChain;
}

// ---------------- shared API (same call sites as before) ----------------

function load() {
  if (!USE_PG) return loadLocal();
  if (!masterDoc) {
    // server.js awaits init() before listening, so this only fires on a
    // programming error — fail loudly rather than serving an empty floor.
    throw new Error('Postgres store used before init() completed.');
  }
  return clone(masterDoc);
}

function save(db) {
  if (!USE_PG) return saveLocal(db);
  return savePg(db);
}

function getSeller(db, name) {
  let s = db.sellers.find((x) => x.name === name);
  if (!s) {
    s = { name, username: name.toLowerCase().replace(/[^a-z0-9]+/g, ''), email: '', totalSales: 0, salesCount: 0, stripeVerified: false, stripeAccountId: null };
    db.sellers.push(s);
  }
  return s;
}

module.exports = { load, save, getSeller, init, flush, DB_PATH, USE_PG };
