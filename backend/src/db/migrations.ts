/**
 * The schema's migration. This workspace has no `drizzle-kit`, so this is
 * hand-written DDL rather than a generated one -- every statement mirrors a
 * table in `schema.ts` column for column, and both must change together.
 *
 * Every statement is `IF NOT EXISTS`, so running this against an
 * already-migrated database is a no-op: `openDatabase` (`client.ts`) calls
 * it on every open rather than tracking a separate "have I migrated"
 * marker, which is what keeps a fresh temporary test database and the real
 * one at `config.databasePath` set up the same way.
 */
import type { Database } from "better-sqlite3";

const STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    parent_category_id TEXT,
    visible INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS provider_applications (
    id TEXT PRIMARY KEY,
    wallet_address TEXT NOT NULL,
    name TEXT NOT NULL,
    title TEXT NOT NULL,
    category_id TEXT NOT NULL REFERENCES categories(id),
    service_description TEXT NOT NULL,
    session_format TEXT NOT NULL,
    session_length_minutes INTEGER NOT NULL,
    session_price_amount TEXT NOT NULL,
    deposit_rate_bps INTEGER NOT NULL,
    cancellation_window_hours INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    decision_at INTEGER,
    decision_by_wallet TEXT,
    rejection_reason TEXT,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS provider_profiles (
    id TEXT PRIMARY KEY,
    wallet_address TEXT NOT NULL UNIQUE,
    category_id TEXT NOT NULL REFERENCES categories(id),
    timezone TEXT NOT NULL DEFAULT 'Europe/Istanbul',
    bio TEXT NOT NULL DEFAULT '',
    languages TEXT NOT NULL DEFAULT '[]',
    session_format TEXT NOT NULL,
    session_length_minutes INTEGER NOT NULL,
    price_amount TEXT NOT NULL,
    deposit_rate_bps INTEGER NOT NULL,
    cancellation_window_hours INTEGER NOT NULL,
    max_booking_days_ahead INTEGER,
    buffer_minutes INTEGER NOT NULL DEFAULT 0,
    is_approved INTEGER NOT NULL DEFAULT 0,
    suspended_at INTEGER,
    suspension_reason TEXT,
    bookings_paused INTEGER NOT NULL DEFAULT 0,
    intake_answers TEXT NOT NULL DEFAULT '[]',
    verified_session_count INTEGER NOT NULL DEFAULT 0,
    provider_cancellation_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS availability_slots (
    id TEXT PRIMARY KEY,
    provider_profile_id TEXT NOT NULL REFERENCES provider_profiles(id),
    starts_at INTEGER NOT NULL,
    withdrawn_at INTEGER,
    created_at INTEGER NOT NULL,
    UNIQUE (provider_profile_id, starts_at)
  )`,
  // One-off closures: a closed day is its own row, so the provider's
  // repeating slot pattern is never rewritten to take a day off.
  `CREATE TABLE IF NOT EXISTS provider_closed_dates (
    provider_profile_id TEXT NOT NULL REFERENCES provider_profiles(id),
    date TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (provider_profile_id, date)
  )`,
  `CREATE TABLE IF NOT EXISTS bookings (
    id TEXT PRIMARY KEY,
    provider_profile_id TEXT NOT NULL REFERENCES provider_profiles(id),
    client_wallet_address TEXT NOT NULL,
    token_address TEXT NOT NULL,
    deposit_amount TEXT NOT NULL,
    balance_amount TEXT NOT NULL DEFAULT '0',
    cancel_deadline INTEGER NOT NULL,
    escrow_state TEXT,
    balance_state TEXT NOT NULL DEFAULT 'unpaid',
    escrow_contract_id TEXT,
    escrow_reconciled_at INTEGER,
    escrow_reconcile_attempted_at INTEGER,
    escrow_lock_claim_token TEXT,
    escrow_lock_claimed_at INTEGER,
    slot_id TEXT REFERENCES availability_slots(id),
    hold_expires_at INTEGER,
    hold_released_at INTEGER,
    hold_release_reason TEXT,
    escrow_deploy_xdr TEXT,
    escrow_deploy_tx_hash TEXT,
    escrow_fund_tx_hash TEXT,
    deploy_submitted_at INTEGER,
    anchor_quote_id TEXT,
    note TEXT,
    verified_session_counted_at INTEGER,
    provider_cancellation_counted_at INTEGER,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY,
    booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id),
    client_wallet_address TEXT NOT NULL,
    rating INTEGER NOT NULL,
    comment TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS cash_outs (
    id TEXT PRIMARY KEY,
    provider_wallet_address TEXT NOT NULL,
    anchor_transaction_id TEXT NOT NULL UNIQUE,
    treasury_account TEXT NOT NULL,
    memo TEXT NOT NULL,
    memo_type TEXT NOT NULL DEFAULT 'id',
    amount TEXT NOT NULL,
    fiat_amount TEXT NOT NULL,
    fiat_currency TEXT NOT NULL,
    anchor_status TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'awaiting_signature',
    reason TEXT,
    more_info_url TEXT,
    payment_built_hash TEXT,
    payment_tx_hash TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    sent_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS used_challenge_nonces (
    nonce TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    used_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS anchor_jwts (
    wallet_address TEXT PRIMARY KEY,
    jwt TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS event_worker_state (
    id INTEGER PRIMARY KEY,
    cursor TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS processed_events (
    booking_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    amount TEXT NOT NULL,
    ledger INTEGER NOT NULL,
    event_id TEXT NOT NULL PRIMARY KEY,
    is_anomaly INTEGER NOT NULL DEFAULT 0,
    processed_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS escrow_contract_deployments (
    booking_id TEXT NOT NULL,
    contract_id TEXT NOT NULL,
    deployed_at INTEGER NOT NULL,
    PRIMARY KEY (booking_id, contract_id)
  )`,
  `CREATE TABLE IF NOT EXISTS escrow_events (
    id TEXT PRIMARY KEY,
    booking_id TEXT NOT NULL REFERENCES bookings(id),
    wallet_address TEXT NOT NULL,
    type TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS escrow_processed_events (
    booking_id TEXT NOT NULL,
    contract_id TEXT NOT NULL,
    lifecycle_action TEXT NOT NULL,
    amount TEXT NOT NULL,
    ledger_seq TEXT NOT NULL,
    is_anomaly INTEGER NOT NULL DEFAULT 0,
    processed_at INTEGER NOT NULL,
    PRIMARY KEY (contract_id, lifecycle_action)
  )`,
  // Issue #264: background job leases and history (see schema.ts).
  `CREATE TABLE IF NOT EXISTS jobs (
    name TEXT PRIMARY KEY,
    lease_owner TEXT,
    lease_expires_at INTEGER,
    next_run_at INTEGER,
    last_started_at INTEGER,
    last_finished_at INTEGER,
    last_succeeded_at INTEGER,
    last_duration_ms INTEGER,
    last_error TEXT,
    last_error_at INTEGER,
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    run_count INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS escrow_reconciler_watermarks (
    contract_id TEXT PRIMARY KEY,
    last_ledger_seq TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS escrow_dispute_resolutions (
    booking_id TEXT PRIMARY KEY,
    contract_id TEXT NOT NULL,
    outcome TEXT NOT NULL,
    tx_hash TEXT NOT NULL,
    decided_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS escrow_dispute_openings (
    booking_id TEXT PRIMARY KEY,
    contract_id TEXT NOT NULL,
    opened_by_wallet TEXT NOT NULL,
    opened_by_role TEXT,
    reason TEXT NOT NULL,
    suggested_outcome TEXT,
    tx_hash TEXT NOT NULL,
    note TEXT,
    evidence_hash TEXT,
    opened_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS escrow_contract_deployments (
    booking_id TEXT NOT NULL,
    contract_id TEXT NOT NULL,
    deployed_at INTEGER NOT NULL,
    PRIMARY KEY (booking_id, contract_id)
  )`,
  `CREATE TABLE IF NOT EXISTS saved_shops (
    id TEXT PRIMARY KEY,
    client_wallet_address TEXT NOT NULL,
    provider_profile_id TEXT NOT NULL REFERENCES provider_profiles(id),
    created_at INTEGER NOT NULL,
    UNIQUE (client_wallet_address, provider_profile_id)
  )`,
  // Passkey pivot: users with an embedded custodial account, their passkey
  // credentials, and the consume-once WebAuthn challenges.
  `CREATE TABLE IF NOT EXISTS admin_decision_audit (
    id TEXT PRIMARY KEY,
    admin_wallet TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT NOT NULL,
    reason TEXT,
    decided_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL DEFAULT '',
    wallet_address TEXT NOT NULL UNIQUE,
    encrypted_secret TEXT NOT NULL,
    funded INTEGER NOT NULL DEFAULT 0,
    usdc_trustline INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS passkey_credentials (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    public_key TEXT NOT NULL,
    counter INTEGER NOT NULL DEFAULT 0,
    transports TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  )`,
  // Issue #65: a break cut out of one weekday's working hours.
  `CREATE TABLE IF NOT EXISTS provider_breaks (
    id TEXT PRIMARY KEY,
    provider_profile_id TEXT NOT NULL REFERENCES provider_profiles(id),
    weekday INTEGER NOT NULL,
    start_minute INTEGER NOT NULL,
    end_minute INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (provider_profile_id, weekday, start_minute)
  )`,
  `CREATE TABLE IF NOT EXISTS webauthn_challenges (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    challenge TEXT NOT NULL,
    user_id TEXT,
    display_name TEXT,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS shop_reports (
    id TEXT PRIMARY KEY,
    provider_profile_id TEXT NOT NULL REFERENCES provider_profiles(id),
    reported_by_wallet TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS waitlist_entries (
    id TEXT PRIMARY KEY,
    provider_profile_id TEXT NOT NULL REFERENCES provider_profiles(id),
    client_wallet_address TEXT NOT NULL,
    date TEXT NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (provider_profile_id, client_wallet_address, date)
  )`,
  `CREATE TABLE IF NOT EXISTS escrow_events (
    id TEXT PRIMARY KEY,
    booking_id TEXT NOT NULL REFERENCES bookings(id),
    wallet_address TEXT NOT NULL,
    type TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
];

/**
 * Issue #261: every secondary index, by name. Each one is also declared on
 * its table in `schema.ts` (same name, same columns, same `WHERE`), and
 * `test/db-query-plans.test.ts` proves through `EXPLAIN QUERY PLAN` that
 * the query each one exists for actually uses it.
 *
 * None is `UNIQUE`, so building one over an existing database can never
 * fail on duplicate rows. Partial indexes (`WHERE ...`) cover queries that
 * only ever read open rows, so they stay small as finished bookings pile
 * up -- and they are the only useful shape for a low-cardinality flag like
 * `provider_profiles.is_approved`, where a plain index would barely narrow
 * anything. The open-escrow predicate must stay character-for-character
 * equivalent to `getReconcilableBookings` (`bookings.ts`): SQLite only uses
 * a partial index when it can prove the query's `WHERE` implies the
 * index's.
 *
 * Indexes the existing constraints already provide are not repeated here:
 * `availability_slots UNIQUE (provider_profile_id, starts_at)` serves every
 * slot lookup by provider and start time, and `saved_shops UNIQUE
 * (client_wallet_address, provider_profile_id)` serves saved shops by
 * wallet. A second copy would only add write cost.
 */
export const INDEXES: ReadonlyArray<{ name: string; sql: string }> = [
  // Hold path: the slot-taken check in `insertBookingHoldIfSlotFree`.
  { name: "idx_bookings_slot_id", sql: "ON bookings(slot_id)" },
  // `/me/bookings` and the per-wallet pending-hold cap.
  {
    name: "idx_bookings_client_wallet",
    sql: "ON bookings(client_wallet_address, escrow_state, hold_expires_at)",
  },
  // `/me/provider/bookings`, the CSV export and reviews by provider.
  { name: "idx_bookings_provider_state", sql: "ON bookings(provider_profile_id, escrow_state)" },
  // The 15-second reconcile poll and the double-sale detector: open escrows only.
  {
    name: "idx_bookings_open_escrow",
    sql: "ON bookings(escrow_state, hold_expires_at) WHERE escrow_contract_id IS NOT NULL AND (escrow_state IS NULL OR escrow_state NOT IN ('released', 'refunded'))",
  },
  // Discover: approved, unsuspended shops, by category.
  {
    name: "idx_provider_profiles_discoverable",
    sql: "ON provider_profiles(category_id) WHERE is_approved = 1 AND suspended_at IS NULL",
  },
  // Booking timelines: a wallet's events for a set of bookings.
  { name: "idx_escrow_events_booking_wallet", sql: "ON escrow_events(booking_id, wallet_address)" },
  // A shop's waitlist for one date, and a client's own waitlist.
  { name: "idx_waitlist_entries_provider_date", sql: "ON waitlist_entries(provider_profile_id, date)" },
  { name: "idx_waitlist_entries_client", sql: "ON waitlist_entries(client_wallet_address)" },
  // Challenge rows by expiry, for sweeping spent and stale challenges.
  { name: "idx_used_challenge_nonces_expires_at", sql: "ON used_challenge_nonces(expires_at)" },
  { name: "idx_webauthn_challenges_expires_at", sql: "ON webauthn_challenges(expires_at)" },
  // Admin audit log, newest first.
  { name: "idx_admin_decision_audit_decided_at", sql: "ON admin_decision_audit(decided_at DESC, id DESC)" },
];

/**
 * Creates every missing index in {@link INDEXES} inside one `BEGIN
 * IMMEDIATE` transaction. On an already-migrated database nothing is
 * missing and no write lock is taken at all. Otherwise the lock is taken
 * once, up front, waiting at most the connection's busy timeout
 * (better-sqlite3's default is 5 seconds) for another writer -- never
 * part-way through. Readers keep reading while the indexes build and are
 * held only for the commit itself; another writer waits for the build,
 * which `npm run -w backend bench:queries` times at a realistic row count
 * so it can be checked against that 5-second budget. A failure rolls every
 * new index back together.
 */
function createIndexes(sqlite: Database): void {
  const existing = new Set(
    (sqlite.prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`).all() as Array<{ name: string }>).map(
      (row) => row.name,
    ),
  );
  const missing = INDEXES.filter((index) => !existing.has(index.name));
  if (missing.length === 0) {
    return;
  }
  sqlite
    .transaction(() => {
      for (const index of missing) {
        sqlite.exec(`CREATE INDEX IF NOT EXISTS ${index.name} ${index.sql}`);
      }
    })
    .immediate();
}

/** `true` when `table` already has a column named `column` -- `PRAGMA
 * table_info` is SQLite's own way to ask, and the only reliable one: a
 * `CREATE TABLE IF NOT EXISTS` is a silent no-op against a table that
 * already exists, so a column added to `schema.ts` after a database was
 * first created needs its own `ALTER TABLE`, guarded by this check so
 * re-running it against an already-migrated database stays a no-op too. */
function hasColumn(sqlite: Database, table: string, column: string): boolean {
  const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return columns.some((existing) => existing.name === column);
}

/**
 * Issue #222: migrates `processed_events` from the old composite primary
 * key `(booking_id, event_type)` to `event_id`. SQLite cannot `ALTER` a
 * primary key, so when the old shape is detected the table is rebuilt in
 * place: a new table with the new key, existing rows copied across, the
 * old table dropped, and the new one renamed. Existing rows keep all their
 * data and simply gain the new key -- no event is lost.
 *
 * The old shape is detected by reading the table's own DDL from
 * `sqlite_master` and checking for the old `PRIMARY KEY (booking_id,
 * event_type)` text. A database created after this change already has the
 * new key, so the check is a no-op.
 */
function migrateProcessedEventsToEventIdKey(sqlite: Database): void {
  const row = sqlite
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'processed_events'`)
    .get() as { sql: string } | undefined;
  if (!row || !row.sql.includes("PRIMARY KEY (booking_id, event_type)")) {
    return;
  }
  sqlite.exec(`BEGIN IMMEDIATE`);
  try {
    sqlite.exec(`CREATE TABLE processed_events_new (
      booking_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      amount TEXT NOT NULL,
      ledger INTEGER NOT NULL,
      event_id TEXT NOT NULL PRIMARY KEY,
      is_anomaly INTEGER NOT NULL DEFAULT 0,
      processed_at INTEGER NOT NULL
    )`);
    sqlite.exec(`INSERT INTO processed_events_new SELECT * FROM processed_events`);
    sqlite.exec(`DROP TABLE processed_events`);
    sqlite.exec(`ALTER TABLE processed_events_new RENAME TO processed_events`);
    sqlite.exec(`COMMIT`);
  } catch {
    sqlite.exec(`ROLLBACK`);
    throw new Error("Failed to migrate processed_events to event_id primary key");
  }
}

/** Applies every `CREATE TABLE IF NOT EXISTS` statement, in order (later
 * tables reference earlier ones via `REFERENCES`), then every column added
 * to an existing table since this database might first have been created
 * -- `bookings.escrow_contract_id` (Story 2.6): a database created before
 * this column existed has a `bookings` table the `CREATE TABLE IF NOT
 * EXISTS` above never touches, so without this every query that reads or
 * writes `escrow_contract_id` against it fails with "no such column".
 * Story 3.1 adds three more this same way: `provider_profiles.display_name`,
 * `.title` and `.location`, all `NOT NULL DEFAULT ''` so a pre-existing row
 * keeps working (it just shows an empty name/title/location until its
 * owner fills the rules form in). */
export function runMigrations(sqlite: Database): void {
  sqlite.pragma("foreign_keys = ON");
  for (const statement of STATEMENTS) {
    sqlite.exec(statement);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_contract_id")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_contract_id TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_reconciled_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_reconciled_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_reconcile_attempted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_reconcile_attempted_at INTEGER`);
  }
  if (!hasColumn(sqlite, "provider_profiles", "display_name")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN display_name TEXT NOT NULL DEFAULT ''`);
  }
  if (!hasColumn(sqlite, "provider_profiles", "title")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN title TEXT NOT NULL DEFAULT ''`);
  }
  if (!hasColumn(sqlite, "provider_profiles", "location")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN location TEXT NOT NULL DEFAULT ''`);
  }
  if (!hasColumn(sqlite, "provider_profiles", "time_zone")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'UTC'`);
  }
  // Admin suspension: nullable, so every pre-existing profile is simply
  // not suspended. Kept (rather than a boolean) because the panel shows
  // the reason and the timestamp records when the last suspension began.
  if (!hasColumn(sqlite, "provider_profiles", "suspended_at")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN suspended_at INTEGER`);
  }
  if (!hasColumn(sqlite, "provider_profiles", "suspension_reason")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN suspension_reason TEXT`);
  }
  // Issue #36: minimum notice minutes (0-7 days)
  if (!hasColumn(sqlite, "provider_profiles", "minimum_notice_minutes")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN minimum_notice_minutes INTEGER NOT NULL DEFAULT 0`);
  }
  if (!hasColumn(sqlite, "provider_profiles", "max_booking_days_ahead")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN max_booking_days_ahead INTEGER`);
  }
  // Issue #62: the shop's own pause/resume of new bookings.
  if (!hasColumn(sqlite, "provider_profiles", "bookings_paused")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN bookings_paused INTEGER NOT NULL DEFAULT 0`);
  }
  // Issue #64: the shop's own IANA timezone for labelling its slots. A
  // pre-existing row defaults to the zone the hours grid already used.
  if (!hasColumn(sqlite, "provider_profiles", "timezone")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN timezone TEXT NOT NULL DEFAULT 'Europe/Istanbul'`);
  }
  // Story 3.4: the AD-13 slot hold's own columns -- nullable, since a
  // database created before this story has `bookings` rows that never had a
  // slot or a hold expiry (and never will retroactively).
  if (!hasColumn(sqlite, "bookings", "slot_id")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN slot_id TEXT REFERENCES availability_slots(id)`);
  }
  if (!hasColumn(sqlite, "bookings", "hold_expires_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN hold_expires_at INTEGER`);
  }
  // Close-date hold release: both nullable, so every pre-existing booking
  // simply has no early hold release recorded.
  if (!hasColumn(sqlite, "bookings", "hold_released_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN hold_released_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "hold_release_reason")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN hold_release_reason TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_deploy_xdr")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_deploy_xdr TEXT`);
  }
  // Review follow-up (Story 3.4): the deploy/fund txHash columns
  // `submitSignedTransaction` matches a signed envelope's own computed hash
  // against, and the timestamp marking a deploy as actually submitted.
  if (!hasColumn(sqlite, "bookings", "escrow_deploy_tx_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_deploy_tx_hash TEXT`);
  }
  // Issue #7: the SEP-38 quote id persisted at lock time so the booking
  // retains its reference even if the quote later ages out or the deposit
  // fails. Nullable since pre-existing bookings have no quote id.
  if (!hasColumn(sqlite, "bookings", "anchor_quote_id")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN anchor_quote_id TEXT`);
  }
  // Issue #128: notice text + end date on provider profile
  if (!hasColumn(sqlite, "provider_profiles", "notice_text")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN notice_text TEXT NOT NULL DEFAULT ''`);
  }
  if (!hasColumn(sqlite, "provider_profiles", "notice_end_date")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN notice_end_date INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_fund_tx_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_fund_tx_hash TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "deploy_submitted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN deploy_submitted_at INTEGER`);
  }
  // Issue #6: the in-flight first-deploy claim (see `schema.ts`'s own column
  // comments) -- nullable, since a booking whose deploy already settled
  // never needs one.
  if (!hasColumn(sqlite, "bookings", "escrow_lock_claim_token")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_lock_claim_token TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_lock_claimed_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_lock_claimed_at INTEGER`);
  }
  // Review follow-up (Story 3.4): a future slot a booking still references
  // (actively or not) can never be hard-deleted once foreign_keys=ON --
  // `withdrawn_at` lets `replaceFutureSlots` mark it removed instead.
  if (!hasColumn(sqlite, "availability_slots", "withdrawn_at")) {
    sqlite.exec(`ALTER TABLE availability_slots ADD COLUMN withdrawn_at INTEGER`);
  }
  // Story 3.6: one stored txHash per new action, mirroring the escrow_deploy_
  // tx_hash/escrow_fund_tx_hash columns Story 3.4 already added this same way.
  if (!hasColumn(sqlite, "bookings", "escrow_complete_tx_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_complete_tx_hash TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_approve_tx_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_approve_tx_hash TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_release_tx_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_release_tx_hash TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_dispute_tx_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_dispute_tx_hash TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_resolve_tx_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_resolve_tx_hash TEXT`);
  }
  // Story 3.6 (review round): the pending-dispute build-time record (who,
  // what role, why -- overwritten on each rebuild, "last builder wins"),
  // and one "submitted at" timestamp per action kind (409 ACTION_PENDING).
  if (!hasColumn(sqlite, "bookings", "pending_dispute_reason")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN pending_dispute_reason TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "pending_dispute_opener_wallet")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN pending_dispute_opener_wallet TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "pending_dispute_opener_role")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN pending_dispute_opener_role TEXT`);
  }
  // Issue #22: the pending dispute's note and evidence hash.
  if (!hasColumn(sqlite, "bookings", "pending_dispute_note")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN pending_dispute_note TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "pending_dispute_evidence_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN pending_dispute_evidence_hash TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_complete_submitted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_complete_submitted_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_approve_submitted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_approve_submitted_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_release_submitted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_release_submitted_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_dispute_submitted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_dispute_submitted_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "escrow_resolve_submitted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN escrow_resolve_submitted_at INTEGER`);
  }
  if (!hasColumn(sqlite, "escrow_dispute_openings", "opened_by_role")) {
    sqlite.exec(`ALTER TABLE escrow_dispute_openings ADD COLUMN opened_by_role TEXT`);
  }
  // Issue #44: dispute withdrawal -- preserve the note on the withdrawn record
  if (!hasColumn(sqlite, "escrow_dispute_openings", "withdrawn_at")) {
    sqlite.exec(`ALTER TABLE escrow_dispute_openings ADD COLUMN withdrawn_at INTEGER`);
  }

  // Story 3.7: paying the balance before the session -- independent of the
  // escrow columns above (AD-3).
  if (!hasColumn(sqlite, "bookings", "balance_payment_built_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN balance_payment_built_hash TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "balance_payment_tx_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN balance_payment_tx_hash TEXT`);
  }

  // Story 2.4: SEP-6 local-currency deposit columns -- nullable, a booking
  // created before this story never had a local-currency path.
  if (!hasColumn(sqlite, "bookings", "anchor_deposit_id")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN anchor_deposit_id TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "anchor_deposit_status")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN anchor_deposit_status TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "anchor_deposit_more_info_url")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN anchor_deposit_more_info_url TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "anchor_deposit_bank_details")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN anchor_deposit_bank_details TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "anchor_deposit_expires_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN anchor_deposit_expires_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "anchor_deposit_amount_in")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN anchor_deposit_amount_in TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "anchor_deposit_updated_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN anchor_deposit_updated_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "anchor_trustline_tx_hash")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN anchor_trustline_tx_hash TEXT`);
  }
  // Mark client arrived: the shop marks when a client walks in.
  if (!hasColumn(sqlite, "bookings", "arrived_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN arrived_at INTEGER`);
  }
  // Optional client email for the shop's post-release mailto draft (#47).
  if (!hasColumn(sqlite, "bookings", "client_email")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN client_email TEXT`);
  }
  // Story 3.8: the client's private note on the booking. Backfill nullable.
  if (!hasColumn(sqlite, "bookings", "note")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN note TEXT`);
  }
  // Issue #35: appointment reminders
  if (!hasColumn(sqlite, "bookings", "client_reminder_shown_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN client_reminder_shown_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "provider_reminder_shown_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN provider_reminder_shown_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "verified_session_counted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN verified_session_counted_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "provider_cancellation_counted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN provider_cancellation_counted_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "note")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN note TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "late_note")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN late_note TEXT`);
  }
  // A shop can decline an unlocked hold on its own slot.
  if (!hasColumn(sqlite, "bookings", "declined_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN declined_at INTEGER`);
  }
  // Story 5.8: admin can hide categories from discovery and new applications.
  if (!hasColumn(sqlite, "categories", "visible")) {
    sqlite.exec(`ALTER TABLE categories ADD COLUMN visible INTEGER NOT NULL DEFAULT 1`);
  }
  // Issues #146-#148: the shop's intake questions and each booking's own
  // copy of them with the client's answers.
  if (!hasColumn(sqlite, "provider_profiles", "intake_questions")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN intake_questions TEXT NOT NULL DEFAULT '[]'`);
  }
  if (!hasColumn(sqlite, "bookings", "intake_answers")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN intake_answers TEXT NOT NULL DEFAULT '[]'`);
  }
  // Issue #149: a recorded in-person balance and its one correction.
  if (!hasColumn(sqlite, "bookings", "in_person_balance_amount")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN in_person_balance_amount TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "in_person_balance_previous_amount")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN in_person_balance_previous_amount TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "in_person_balance_corrected_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN in_person_balance_corrected_at INTEGER`);
  }
  // Story 3.8: the client's private note on a booking.
  if (!hasColumn(sqlite, "bookings", "note")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN note TEXT`);
  }
  // Issue #2: once-only markers for the two trust counters. A database
  // created before this story has existing bookings, so both are nullable
  // and stay null until their own event is first observed.
  if (!hasColumn(sqlite, "bookings", "verified_session_counted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN verified_session_counted_at INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "provider_cancellation_counted_at")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN provider_cancellation_counted_at INTEGER`);
  }
  // Issue #222: the last applied ledger and event id per booking, used to
  // refuse an older, out-of-order event that would regress a settled booking.
  if (!hasColumn(sqlite, "bookings", "last_applied_ledger")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN last_applied_ledger INTEGER`);
  }
  if (!hasColumn(sqlite, "bookings", "last_applied_event_id")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN last_applied_event_id TEXT`);
  }
  // Appointment buffer: minutes kept free after a locked booking before
  // another slot is offered. Default 0 keeps adjacent slots (existing rows).
  if (!hasColumn(sqlite, "provider_profiles", "buffer_minutes")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN buffer_minutes INTEGER NOT NULL DEFAULT 0`);
  }
  // Admin-only note on a provider application -- nullable, never shown to
  // the applicant.
  if (!hasColumn(sqlite, "provider_applications", "admin_note")) {
    sqlite.exec(`ALTER TABLE provider_applications ADD COLUMN admin_note TEXT`);
  }
  if (!hasColumn(sqlite, "bookings", "note")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN note TEXT`);
  }
  // Issue #151: shop choice of reminder timing.
  if (!hasColumn(sqlite, "provider_profiles", "reminder_timing")) {
    sqlite.exec(`ALTER TABLE provider_profiles ADD COLUMN reminder_timing TEXT NOT NULL DEFAULT 'day-before'`);
  }
  // Issue #152: a client's own silence of the reminder on one booking.
  if (!hasColumn(sqlite, "bookings", "client_reminder_silenced")) {
    sqlite.exec(`ALTER TABLE bookings ADD COLUMN client_reminder_silenced INTEGER NOT NULL DEFAULT 0`);
  }
  // Issue #222: migrate processed_events from the old composite key to
  // event_id, in place, before indexes are built.
  migrateProcessedEventsToEventIdKey(sqlite);
  // Issue #261: last, so every column an index names already exists on a
  // database created before that column did.
  createIndexes(sqlite);
}
