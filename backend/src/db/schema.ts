/**
 * The Drizzle schema: the mirror for everything the chain does not hold.
 *
 * `bookings` carries the two independent state fields AD-3 requires:
 * `escrowState` (locked/released/refunded), written only by the event worker
 * in `../chain/event-worker.ts`, and `balanceState` (unpaid/paid_platform/
 * paid_cash), written only by the backend's own services. Nothing here
 * merges them into one column.
 *
 * All amounts are stored as `text`, carrying an integer string in the
 * asset's smallest unit (AD-7) -- never a float, never a SQLite `INTEGER`,
 * which cannot hold a full `i128` without losing precision.
 *
 * `migrations.ts` is this schema's hand-written DDL (no drizzle-kit in this
 * workspace); a column added here must be added there too.
 */
import { sql } from "drizzle-orm";
import { sqliteTable, text, integer, index, primaryKey, unique } from "drizzle-orm/sqlite-core";

/** Initial set: therapy and wellbeing, education and lessons, consulting,
 * fitness and beauty (PRD Data Model Additions). Story 5.8: admin can hide
 * a category from discovery and new applications while keeping existing
 * shops readable. */
export const categories = sqliteTable("categories", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  parentCategoryId: text("parent_category_id"),
  /** Story 5.8: false when hidden by admin. Defaults to true for seeded
   * categories. Hidden categories don't appear in discovery or the apply
   * form. */
  visible: integer("visible", { mode: "boolean" }).notNull().default(true),
});

export const PROVIDER_APPLICATION_STATES = ["pending", "approved", "rejected"] as const;
export type ProviderApplicationState = (typeof PROVIDER_APPLICATION_STATES)[number];

/** A professional's application to join the marketplace (Story 4.1). The
 * `provider_profiles` row a decision creates is a separate concern -- this
 * table only ever records the application and its own state. */
export const providerApplications = sqliteTable("provider_applications", {
  id: text("id").primaryKey(),
  walletAddress: text("wallet_address").notNull(),
  name: text("name").notNull(),
  title: text("title").notNull(),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id),
  serviceDescription: text("service_description").notNull(),
  sessionFormat: text("session_format").notNull(),
  sessionLengthMinutes: integer("session_length_minutes").notNull(),
  /** Integer string, smallest unit (AD-7). */
  sessionPriceAmount: text("session_price_amount").notNull(),
  /** Deposit rate in basis points of the session price (integer, AD-7). */
  depositRateBps: integer("deposit_rate_bps").notNull(),
  cancellationWindowHours: integer("cancellation_window_hours").notNull(),
  state: text("state", { enum: PROVIDER_APPLICATION_STATES }).notNull().default("pending"),
  decisionAt: integer("decision_at"),
  decisionByWallet: text("decision_by_wallet"),
  rejectionReason: text("rejection_reason"),
  /** Admin-only working note. Never part of the applicant's view or the
   * public profile -- the applicant-facing text is `rejectionReason`.
   * Null when no note is set (clearing a note stores null, not ""). */
  adminNote: text("admin_note"),
  createdAt: integer("created_at").notNull(),
});

/** A listed, bookable professional. Visible on the marketplace only once
 * `isApproved` is set (Story 4.1/4.2's job, not this story's). */
export const providerProfiles = sqliteTable("provider_profiles", {
  id: text("id").primaryKey(),
  walletAddress: text("wallet_address").notNull().unique(),
  categoryId: text("category_id")
    .notNull()
    .references(() => categories.id),
  /** Story 3.1: the name a card/profile shows. Defaults to `''` only for a
   * row created before this story -- a real profile always sets it. */
  displayName: text("display_name").notNull().default(""),
  /** Story 3.1: a short professional title, e.g. "Clinical psychologist". */
  title: text("title").notNull().default(""),
  /** Story 3.1: free-text location shown on the card (no geocoding in this
   * story -- Istanbul strings for the demo seed). */
  location: text("location").notNull().default(""),
  timeZone: text("time_zone").notNull().default("UTC"),
  bio: text("bio").notNull().default(""),
  /** Issues #64/#65: the IANA timezone the shop's hours, slot labels and
   * weekday breaks are named in. Defaults to the zone the demo's hours grid
   * has always used; stored slot instants are never rewritten by it. */
  timezone: text("timezone").notNull().default("Europe/Istanbul"),
  /** JSON-encoded array of language codes/names. */
  languages: text("languages").notNull().default("[]"),
  sessionFormat: text("session_format").notNull(),
  sessionLengthMinutes: integer("session_length_minutes").notNull(),
  /** Integer string, smallest unit (AD-7). */
  priceAmount: text("price_amount").notNull(),
  depositRateBps: integer("deposit_rate_bps").notNull(),
  cancellationWindowHours: integer("cancellation_window_hours").notNull(),
  /** Issue #36: minimum notice in minutes (0-10080, i.e. 0-7 days). Slots
   * sooner than this are not offered/held. Zero means immediate booking.
   * Defaults to 0 for profiles created before this field. */
  minimumNoticeMinutes: integer("minimum_notice_minutes").notNull().default(0),
  /** Null means unlimited; otherwise clients may book only this many days ahead. */
  maxBookingDaysAhead: integer("max_booking_days_ahead"),
  /** Minutes kept free after a locked booking before another slot may be
   * offered (0-120). Does not change weekly hours or move existing locks. */
  bufferMinutes: integer("buffer_minutes").notNull().default(0),
  /** Issue #151: shop choice of reminder timing: "day-before" (default) or "same-morning". */
  reminderTiming: text("reminder_timing", { enum: ["day-before", "same-morning"] }).notNull().default("day-before"),
  /** JSON array of `{ id, label, required }` -- the questions a client is
   * asked on each booking. Each booking keeps its own copy of the questions
   * it was asked (`bookings.intake_answers`), so changing these later never
   * rewrites an answer already stored on a booking. */
  intakeQuestions: text("intake_questions").notNull().default("[]"),
  isApproved: integer("is_approved", { mode: "boolean" }).notNull().default(false),
  /**
   * Admin suspension. A suspended shop stays `isApproved` -- it was
   * approved once -- but every marketplace read excludes it
   * (`db/providerProfiles.ts`), `getPublicProviderProfile` treats it as
   * not found, and `holdSlot` refuses it, so it cannot take new bookings.
   * `suspensionReason` is the latest reason an admin gave. Existing
   * bookings are never touched.
   */
  suspendedAt: integer("suspended_at"),
  suspensionReason: text("suspension_reason"),
  /** Issue #62: the shop's own pause on *new* bookings. Independent of
   * `isApproved` -- an admin suspension still hides the shop entirely, and
   * this pause never clears one. While `true`, discovery advertises the
   * shop as not taking bookings and `holdSlot` refuses a new hold; existing
   * bookings, locks, releases and disputes are untouched. */
  bookingsPaused: integer("bookings_paused", { mode: "boolean" }).notNull().default(false),
  /** An admin suspension (not the shop's own pause). Non-null while the
   * shop is suspended: it is hidden from discovery and search and cannot
   * take new bookings. Clearing both puts the shop back into discovery
   * with no re-approval. Existing bookings are never touched. */
  suspendedAt: integer("suspended_at"),
  suspensionReason: text("suspension_reason"),
  /** Issue #128: notice text shown on public profile and booking page
   * until `noticeEndDate`. Non-null means the notice is active. */
  noticeText: text("notice_text").notNull().default(''),
  /** Issue #128: end date (epoch seconds) after which the notice is no longer
   * shown. Past this date the notice is cleared automatically. */
  noticeEndDate: integer("notice_end_date"),
  /** Issue #145: optional/intake answers stored as JSON. Each entry has
   * `questionId`, `questionText`, `isOptional`, and `answer`. Null answer
   * means unanswered (only allowed when `isOptional` is true). */
  intakeAnswers: text("intake_answers").notNull().default("[]"),
  /** Increases only on the chain's `released` event (FR20); never written
   * by hand outside the event worker's own bookkeeping. */
  verifiedSessionCount: integer("verified_session_count").notNull().default(0),
  /** Increases only when the provider is the party who cancelled (FR23).
   * A client cancelling, a refund, or a dispute with any other reason never
   * touches it. */
  providerCancellationCount: integer("provider_cancellation_count").notNull().default(0),
  /**
   * Admin suspension of a shop: `suspendedAt` hides it from discovery and
   * booking until cleared; `suspensionReason` is the latest reason an admin
   * gave. Once cleared, the shop returns without a second approval.
   */
  suspendedAt: integer("suspended_at"),
  suspensionReason: text("suspension_reason"),
  createdAt: integer("created_at").notNull(),
}, (table) => [
  // Issue #261: discover reads approved, unsuspended shops only -- a
  // partial index, since `is_approved` alone has two values and a plain
  // index on it would barely narrow anything.
  index("idx_provider_profiles_discoverable")
    .on(table.categoryId)
    .where(sql`is_approved = 1 AND suspended_at IS NULL`),
]);

/**
 * Story 3.1: a concrete, bookable slot (architecture ERD:
 * `PROVIDER_PROFILE ||--o{ AVAILABILITY_SLOT`) -- a specific start time, not
 * a recurring rule, because Story 3.4 must hold and consume exactly one row
 * (see the story's own Design Notes, "Why concrete slots, not weekly
 * rules"). `startsAt` is UTC epoch seconds; the slot lasts the owning
 * profile's own `sessionLengthMinutes`. The unique pair keeps
 * `services/availability.ts`'s replace-all-future save idempotent under a
 * retry: saving the same set twice can never produce two rows for the same
 * start time.
 */
export const availabilitySlots = sqliteTable(
  "availability_slots",
  {
    id: text("id").primaryKey(),
    providerProfileId: text("provider_profile_id")
      .notNull()
      .references(() => providerProfiles.id),
    startsAt: integer("starts_at").notNull(),
    /** Set when `replaceFutureSlots` would otherwise need to delete this
     * row but cannot: a booking (active or not) still references it via
     * `bookings.slot_id`, and `foreign_keys=ON` refuses the delete. A
     * withdrawn slot is excluded from every open/public/card listing, the
     * same as a deleted one would be, and re-adding the same start time
     * clears this back to `null` rather than inserting a second row for
     * it (the unique pair below still names one row per start time). */
    withdrawnAt: integer("withdrawn_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [unique().on(table.providerProfileId, table.startsAt)],
);

/**
 * Story (one-off closures): a provider's closed calendar dates. A closure is
 * deliberately a row of its own rather than a rewrite of `availability_slots`:
 * the shop's weekly/ repeating pattern stays exactly as it was, and only the
 * closed day stops offering slots. `date` is the UTC calendar day in
 * `YYYY-MM-DD` form, derived from a slot's `starts_at` with SQLite's
 * `unixepoch`/`strftime` so the same date a client picked is the one filtered
 * out everywhere slots are read. Closing a date never touches a booking.
 */
export const providerClosedDates = sqliteTable(
  "provider_closed_dates",
  {
    providerProfileId: text("provider_profile_id")
      .notNull()
      .references(() => providerProfiles.id),
    date: text("date").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.providerProfileId, table.date] })],
);

/** Booking states the contract can never produce. `escrowState` is `null`
 * until the event worker processes the booking's first event -- the row is
 * written before the chain call (AD-13's hold), so it exists before any
 * event about it can arrive. */
export const ESCROW_STATES = ["locked", "disputed", "released", "refunded"] as const;
export type EscrowState = (typeof ESCROW_STATES)[number];

export const BALANCE_STATES = ["unpaid", "paid_platform", "paid_cash"] as const;
export type BalanceState = (typeof BALANCE_STATES)[number];

/** Why an unpaid hold ended before its own clock ran out. Today the only
 * cause is a shop closing that whole date; a released hold is expired
 * (`holdExpiresAt` set to the release moment) so the slot is free again,
 * and the client-facing views read this reason to say so plainly. */
export const HOLD_RELEASE_REASONS = ["shop-closed-date"] as const;
export type HoldReleaseReason = (typeof HOLD_RELEASE_REASONS)[number];

/**
 * A booking, matched to the on-chain `booking_id` (AD-13's ULID, stored
 * here as 32 lowercase hex characters -- the same 16 bytes the contract's
 * `BytesN<16>` holds).
 *
 * AD-1/AD-3: `escrowState` is written **only** by the event worker
 * (`../chain/event-worker.ts`); every other writer of this row, including
 * every service in `../services/`, must leave that column alone.
 */
/** Story 3.6 (review round): the five reasons a dispute may be opened for,
 * bound to the opener's own role -- a client may claim `client-cancel`,
 * `provider-no-show` or `disagreement`; a provider may claim
 * `provider-cancel`, `client-no-show` or `disagreement` (see
 * `services/booking.ts`'s own role-scoped whitelists). `suggestedOutcome`
 * (see `escrowDisputeOpenings` below) is derived from this plus the
 * cancellation policy (decided 2026-09-18, "who cancels decides") -- except
 * `disagreement`, which the policy names no automatic outcome for, so its
 * `suggestedOutcome` stays `null`: the admin picks with no policy steer at
 * all, never a guess this backend invents on the policy's behalf. */
export const DISPUTE_REASONS = ["client-cancel", "provider-cancel", "client-no-show", "provider-no-show", "disagreement"] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];

export const DISPUTE_OPENER_ROLES = ["client", "provider"] as const;
export type DisputeOpenerRole = (typeof DISPUTE_OPENER_ROLES)[number];

export const bookings = sqliteTable("bookings", {
  id: text("id").primaryKey(),
  providerProfileId: text("provider_profile_id")
    .notNull()
    .references(() => providerProfiles.id),
  clientWalletAddress: text("client_wallet_address").notNull(),
  /** Optional client contact email for post-release shop mailto drafts.
   * Never required for booking; never shown on the public proof page. */
  clientEmail: text("client_email"),
  /** The token contract the deposit is denominated in (C... or G...). */
  tokenAddress: text("token_address").notNull(),
  /** Integer string, smallest unit (AD-7); the amount locked on chain. */
  depositAmount: text("deposit_amount").notNull(),
  /** Integer string, smallest unit (AD-7); the remainder of the session
   * price, settled off the escrow contract (Story 3.7). */
  balanceAmount: text("balance_amount").notNull().default("0"),
  /**
   * Issues #146-#148: the intake questions this booking was asked, each with
   * the client's answer, as a JSON array of
   * `{ questionId, label, required, answer }`. Copied from the shop's
   * questions at hold time, so a later change to those questions never
   * rewrites this booking. A question the client has not answered yet is
   * kept with `answer: ""` -- never dropped -- so the shop still sees what
   * was asked. Private to the client, the shop and an admin resolving a
   * dispute: the public proof page and discovery never read this column.
   */
  intakeAnswers: text("intake_answers").notNull().default("[]"),
  /** UTC epoch seconds -- the same unit and value passed to `create_booking`. */
  cancelDeadline: integer("cancel_deadline").notNull(),
  /** `null` until the event worker records this booking's first event. */
  escrowState: text("escrow_state", { enum: ESCROW_STATES }),
  balanceState: text("balance_state", { enum: BALANCE_STATES }).notNull().default("unpaid"),
  /**
   * Story 2.6: the Trustless Work escrow's predicted `contractId`, persisted
   * by `services/booking.ts`'s `lockDeposit` the moment the deploy XDR is
   * built -- before it is ever signed or submitted. This is the anti-forgery
   * boundary AC4 requires (amended 2026-09-19): the reconciler only ever
   * polls `contractId`s that appear here, never escrows discovered by their
   * own self-reported `engagementId` (anyone can deploy an escrow naming any
   * `engagementId`, so trusting that field alone would let a third party's
   * escrow move this booking to `locked`). `null` until `lockDeposit` runs,
   * then written once: `lockDeposit` refuses to deploy again, because the
   * earlier deploy may already have landed and been funded.
   */
  escrowContractId: text("escrow_contract_id"),
   /** UTC epoch seconds when the last chain read for this booking completed
    * successfully. Failed reads never advance this timestamp. */
   escrowReconciledAt: integer("escrow_reconciled_at"),
   /** UTC epoch seconds of the most recent user-requested reconcile attempt,
    * used to enforce the per-booking refresh interval across app instances. */
   escrowReconcileAttemptedAt: integer("escrow_reconcile_attempted_at"),
  /**
   * Issue #7: the SEP-38 quote id that was used to generate the local-currency
   * deposit amount. Persisted at lock time so the booking retains its reference
   * even if the quote later ages out or the deposit fails. The first id is kept
   * on re-lock; persists even if deposit later fails.
   */
  anchorQuoteId: text("anchor_quote_id"),
  /**
   * Issue #6: the in-flight first-deploy claim's own token. `lockDeposit`
   * takes this claim with one conditioned `UPDATE` *before* it calls the
   * escrow adapter (see `db/bookings.ts`'s `claimEscrowLock`), so two
   * requests for the same booking can never both reach `deploy` -- unlike
   * the `escrowContractId` write below it, which only lands *after* the
   * adapter call and so could never keep the deploy itself single. Cleared
   * in the same write that persists a `contractId`, and released again if
   * the deploy fails, so a failed deploy stays retryable.
   */
  escrowLockClaimToken: text("escrow_lock_claim_token"),
  /** UTC epoch seconds `escrow_lock_claim_token` was taken at -- a claim
   * older than the stale window (see `claimEscrowLock`) is treated as
   * abandoned, since a request whose process died mid-deploy would
   * otherwise lock the booking out of ever deploying. */
  escrowLockClaimedAt: integer("escrow_lock_claimed_at"),
  /**
   * Story 3.4: the AD-13 slot hold's own slot (3.1's `availability_slots`).
   * `null` only for a booking inserted before this column existed (Story
   * 2.6-era tests and rows) -- every booking `holdSlot` creates from here on
   * always sets this. This is the join a slot's "is it actively held or
   * locked" check reads (`getReconcilableBookings`'s sibling,
   * `insertBookingHoldIfSlotFree`): at most one booking per `slotId` may be
   * "active" (a non-expired hold, or a non-null `escrowState`) at a time.
   */
  slotId: text("slot_id").references(() => availabilitySlots.id),
  /**
   * Story 3.4 (AD-13): the hold's own 10-minute expiry, UTC epoch seconds.
   * `null` for a pre-3.4 booking. Once this passes with `escrowState` still
   * `null`, the slot is holdable again (the row itself is kept -- see the
   * story's own Design Notes, "Why expired holds keep their row"). Lock and
   * fund both refuse once this has passed and `escrowState` is still `null`
   * (`409 HOLD_EXPIRED`); submit does not check this, since a transaction
   * the client already signed must still be allowed to land.
   */
  holdExpiresAt: integer("hold_expires_at"),
  /**
   * Set when a shop's close-date action released this unpaid hold early, and
   * why. Both stay `null` for a hold that merely ran out on its own clock
   * (and for every locked booking, which that action never touches), so the
   * client-facing copy can tell "the shop closed this date" apart from a
   * plain expiry. UTC epoch seconds.
   */
  holdReleasedAt: integer("hold_released_at"),
  holdReleaseReason: text("hold_release_reason", { enum: HOLD_RELEASE_REASONS }),
  /**
   * Story 3.4: the unsigned deploy XDR `lockDeposit` built for the
   * currently-persisted `escrowContractId`, stored so a retried `lock` call
   * (after a declined wallet signature) returns the exact same XDR and
   * `contractId` rather than building a second, competing escrow for the
   * same booking (Design Notes: "Why retry reuses the stored deploy XDR").
   * Cleared only on an explicit `rebuild: true` request, and only while no
   * deploy has been submitted yet and `escrowState` is still `null`.
   */
  escrowDeployXdr: text("escrow_deploy_xdr"),
  /** The Trustless Work-returned `txHash` for the currently-persisted
   * deploy XDR -- `submitSignedTransaction` decodes whatever signed
   * envelope it is handed, computes its own hash, and relays it only when
   * that hash matches this column (or `escrowFundTxHash` below); this is
   * what stops `submit` from relaying a signed transaction for a *different*
   * booking's escrow. */
  escrowDeployTxHash: text("escrow_deploy_tx_hash"),
  /** The Trustless Work-returned `txHash` for the most recently built fund
   * XDR -- overwritten every time `fundDeposit` builds one (unlike the
   * deploy XDR, funding is not write-once, so only the latest build is
   * ever the one worth signing). */
  escrowFundTxHash: text("escrow_fund_tx_hash"),
  /** Set once a signed deploy transaction whose hash matches
   * `escrowDeployTxHash` has been successfully relayed via `submit` --
   * `fundDeposit` refuses until this is set (building a fund transaction
   * against a contract that may not exist on chain yet is unverified), and
   * `lockDeposit`'s retry path returns `{deployed: true}` once it is,
   * skipping straight to fund with no XDR to sign again. Setting this also
   * extends `holdExpiresAt` to ten minutes from that moment, since the
   * client has now committed a real signature and needs time to complete
   * funding. UTC epoch seconds. */
  deploySubmittedAt: integer("deploy_submitted_at"),
  /**
   * Story 3.6: one stored `txHash` per completion/release/resolution action
   * this booking has ever built, each set the moment its own unsigned XDR
   * is built (mirroring `escrowDeployTxHash`/`escrowFundTxHash`'s own
   * pattern) so `submitSignedTransaction`'s hash-matching rule (3.4's
   * submit allow-list) extends to every Story 3.6 action, never only
   * deploy/fund. Overwritten on each rebuild of that same action -- unlike
   * the deploy XDR, none of these are write-once, since a declined
   * signature must still be retryable.
   */
  escrowCompleteTxHash: text("escrow_complete_tx_hash"),
  escrowApproveTxHash: text("escrow_approve_tx_hash"),
  escrowReleaseTxHash: text("escrow_release_tx_hash"),
  /** The pending dispute's own built hash -- "last builder wins": rebuilding
   * (before ever submitting) simply overwrites this, `pendingDisputeReason`,
   * `pendingDisputeOpenerWallet` and `pendingDisputeOpenerRole` together.
   * Recording the actual `escrow_dispute_openings` row only happens once a
   * signed transaction matching this hash is relayed successfully (see that
   * table's own doc comment) -- never at build time, so an unsigned XDR the
   * caller never signs ("Never mind") leaves no such row. */
  escrowDisputeTxHash: text("escrow_dispute_tx_hash"),
  pendingDisputeReason: text("pending_dispute_reason", { enum: DISPUTE_REASONS }),
  pendingDisputeOpenerWallet: text("pending_dispute_opener_wallet"),
  pendingDisputeOpenerRole: text("pending_dispute_opener_role", { enum: ["client", "provider"] }),
  /** Issue #22: the note the dispute opener attached to the pending dispute
   * (free text, may be empty). Stored here at build time so
   * `submitSignedTransaction` can write it into `escrow_dispute_openings`
   * once a matching signed transaction is actually relayed. */
  pendingDisputeNote: text("pending_dispute_note"),
  /** Issue #22: the SHA-256 hex evidence hash the dispute opener attached
   * (64 lowercase hex characters, or null). Stored here at build time the
   * same way, and written to `escrow_dispute_openings` at submit time. The
   * document itself is never stored -- only this hash is. */
  pendingDisputeEvidenceHash: text("pending_dispute_evidence_hash"),
  /** The unsigned resolve-dispute transaction's own hash -- also recorded on
   * `escrow_dispute_resolutions.tx_hash` (Design Notes: "Why the resolution
   * decision is recorded with its txHash"), duplicated here purely so
   * `submitSignedTransaction` can match against every action's hash from
   * this one row, without a second query. */
  escrowResolveTxHash: text("escrow_resolve_tx_hash"),
  /**
   * Story 3.6 (review round): one "submitted at" timestamp per action kind
   * (`complete`/`approve`/`release`/`dispute`/`resolve`), set only once a
   * signed transaction matching that action's own stored hash is actually
   * relayed -- mirrors `deploySubmittedAt`'s own role for the deploy step.
   * While one of these is set and the reconciler's own chain-derived
   * lifecycle has not yet moved past what that action would produce, a
   * fresh build of the *same* action is refused (`409 ACTION_PENDING`)
   * rather than silently building a second, competing transaction for a
   * signature that may already be in flight. UTC epoch seconds.
   */
  escrowCompleteSubmittedAt: integer("escrow_complete_submitted_at"),
  escrowApproveSubmittedAt: integer("escrow_approve_submitted_at"),
  escrowReleaseSubmittedAt: integer("escrow_release_submitted_at"),
  escrowDisputeSubmittedAt: integer("escrow_dispute_submitted_at"),
  escrowResolveSubmittedAt: integer("escrow_resolve_submitted_at"),

  /**
   * Story 3.7: paying the balance before the session -- entirely
   * independent of the escrow columns above (AD-3: this payment never
   * touches `escrow_state` or Trustless Work). `balancePaymentBuiltHash` is
   * the hash of the plain Stellar USDC payment Pactly built from the
   * booking's own `clientWalletAddress` to the provider's wallet
   * (`services/booking.ts`'s `buildBalancePayment`); mirrors
   * `escrowDeployTxHash`'s own role -- `submitBalancePayment` only ever
   * relays a signed envelope whose own computed hash matches this column
   * (the same submit-binding rule 3.4 established), never any other signed
   * transaction. Not write-once (unlike the deploy hash): a declined
   * signature must still be retryable, so each `buildBalancePayment` call
   * simply overwrites whatever was stored before.
   */
  balancePaymentBuiltHash: text("balance_payment_built_hash"),
  /** The real, on-chain transaction hash once `getTransaction` reports
   * SUCCESS for that same payment -- set in the same write that moves
   * `balanceState` to `"paid_platform"`, never before (the spec's own
   * "Always" rule: "paid_platform, only after getTransaction reports
   * SUCCESS"). `null` for a booking whose balance is unpaid, or paid in
   * cash (which has no transaction to point at). */
  balancePaymentTxHash: text("balance_payment_tx_hash"),
  /**
   * Issue #149: the balance figure recorded as settled in person when this
   * booking was cancelled (integer string, smallest unit, AD-7). `null`
   * until a figure is recorded. The shop may correct it exactly once:
   * the correction moves the first figure into
   * `inPersonBalancePreviousAmount` and stamps `inPersonBalanceCorrectedAt`,
   * so the original number is never lost and a second correction is refused.
   */
  inPersonBalanceAmount: text("in_person_balance_amount"),
  inPersonBalancePreviousAmount: text("in_person_balance_previous_amount"),
  /** UTC epoch seconds. */
  inPersonBalanceCorrectedAt: integer("in_person_balance_corrected_at"),

  /**
   * Story 2.4: the SEP-6 local-currency deposit opened against this
   * booking. `anchorDepositId` is the anchor's own transaction id;
   * `anchorDepositStatus` is the last polled SEP-6 status (raw, mapped to
   * plain words at the service layer). Bank details are a JSON snapshot of
   * what the anchor returned when the deposit opened, so a later poll that
   * omits instructions still has something to show. `null` until the
   * client opens a local-currency deposit.
   */
  anchorDepositId: text("anchor_deposit_id"),
  anchorDepositStatus: text("anchor_deposit_status"),
  anchorDepositMoreInfoUrl: text("anchor_deposit_more_info_url"),
  anchorDepositBankDetails: text("anchor_deposit_bank_details"),
  /** UTC epoch seconds -- the anchor's own expiry, when it supplied one. */
  anchorDepositExpiresAt: integer("anchor_deposit_expires_at"),
  /** The amount the sandbox simulate endpoint should replay (the TRY the
   * client is meant to send), captured from the open/poll response. */
  anchorDepositAmountIn: text("anchor_deposit_amount_in"),
  /** UTC epoch seconds -- last successful poll (or open). */
  anchorDepositUpdatedAt: integer("anchor_deposit_updated_at"),
  /** Hash of the unsigned change-trust XDR built when the wallet had no
   * USDC trustline -- submit matches against this the same way 3.7's
   * balance payment does. */
  anchorTrustlineTxHash: text("anchor_trustline_tx_hash"),
  /**
   * Story 4.3/issue #2: set exactly once, in the same transaction that
   * writes `escrowState = "released"`, and only when the provider's
   * verified-session count was incremented for this booking. Reading this
   * nullity (rather than trusting the dedupe ledger alone) is what makes a
   * replayed or twice-reconciled release count once, independently of which
   * reconciliation path observed it. UTC epoch seconds.
   */
  verifiedSessionCountedAt: integer("verified_session_counted_at"),
  /** Issue #2: the same once-only marker for the provider-cancellation
   * count -- set when a dispute whose reason is `provider-cancel` is first
   * recorded. A client's cancelling never sets it. */
  providerCancellationCountedAt: integer("provider_cancellation_counted_at"),

  /**
   * Issue #222: the ledger sequence of the last chain event this worker
   * applied to this booking. Used to refuse an older, out-of-order event
   * that would regress a settled booking back to a prior state. `null`
   * until the booking's first event is applied.
   */
  lastAppliedLedger: integer("last_applied_ledger"),
  /** Issue #222: the RPC event id of the last chain event applied to this
   * booking, stored alongside `lastAppliedLedger` for traceability. `null`
   * until the booking's first event is applied. */
  lastAppliedEventId: text("last_applied_event_id"),

  /**
   * Story: Mark client arrived -- the shop marks when a client walks in for
   * a locked booking, at or after the appointment start. Set once by the
   * provider; clients see it but cannot set it themselves. UTC epoch seconds.
   */
  arrivedAt: integer("arrived_at"),
  /** Issue #35: UTC epoch seconds when client reminder was shown. Set once,
   * never cleared. When null and appointment is within 24h, reminder is
   * shown to client. */
  /**
   * UTC epoch seconds when the shop declined this hold (`declineHold`),
   * `null` otherwise. Declining also moves `holdExpiresAt` into the past,
   * so every "is this slot free" query frees the slot without knowing about
   * this column; this column only tells a declined hold apart from one that
   * simply timed out.
   */
  declinedAt: integer("declined_at"),
  clientReminderShownAt: integer("client_reminder_shown_at"),
  /** Issue #152: client choice to silence reminder on this booking. */
  clientReminderSilenced: integer("client_reminder_silenced", { mode: "boolean" }).notNull().default(false),
  /** Issue #35: UTC epoch seconds when provider reminder was shown. Set once,
   * never cleared. When null and appointment is within 24h, reminder is
   * shown to provider. */
  providerReminderShownAt: integer("provider_reminder_shown_at"),
  /** Issue #77: a short late note (up to 140 chars) the shop sets on a
   * locked booking. The client sees it on the booking; it never appears on
   * the public profile. Clearing the note removes it. */
  lateNote: text("late_note"),

  /** Story 3.8: private note left by the client on this booking (up to 500 chars). Visible on the booking detail page to the shop and the client, never on the public profile or discovery. */
  note: text("note"),

  createdAt: integer("created_at").notNull(),
}, (table) => [
  // Issue #261 -- every index here is mirrored in `migrations.ts`'s
  // `INDEXES`, and `test/db-query-plans.test.ts` proves each is used.
  index("idx_bookings_slot_id").on(table.slotId),
  index("idx_bookings_client_wallet").on(table.clientWalletAddress, table.escrowState, table.holdExpiresAt),
  index("idx_bookings_provider_state").on(table.providerProfileId, table.escrowState),
  // Open escrows only: the reconcile poll and the double-sale detector.
  index("idx_bookings_open_escrow")
    .on(table.escrowState, table.holdExpiresAt)
    .where(sql`escrow_contract_id IS NOT NULL AND (escrow_state IS NULL OR escrow_state NOT IN ('released', 'refunded'))`),
]);

/** At most one review per booking, and only for a booking whose deposit was
 * released -- enforced by the service that writes this table (Story 4.4),
 * not by this schema. */
export const reviews = sqliteTable("reviews", {
  id: text("id").primaryKey(),
  bookingId: text("booking_id")
    .notNull()
    .unique()
    .references(() => bookings.id),
  clientWalletAddress: text("client_wallet_address").notNull(),
  rating: integer("rating").notNull(),
  comment: text("comment").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

/**
 * Issue #1 (Story 2.3): one row per SEP-6 cash-out a provider starts. The
 * anchor's own transaction id is the external identity; Pactly's `id` is
 * what the panel addresses. `treasuryAccount`/`memo` are the anchor's
 * returned destinations for the USDC payment; `paymentBuiltHash` is the
 * hash-binding record `submit` matches a signed envelope against, the same
 * rule Story 3.7's balance payment already follows. `status` is Pactly's
 * own plain-language state (see `services/cashOut.ts`); `anchorStatus`
 * keeps the anchor's raw value for polling and support.
 */
export const CASH_OUT_STATES = ["awaiting_signature", "waiting", "sent", "paid_out", "failed"] as const;
export type CashOutState = (typeof CASH_OUT_STATES)[number];

export const cashOuts = sqliteTable("cash_outs", {
  id: text("id").primaryKey(),
  providerWalletAddress: text("provider_wallet_address").notNull(),
  anchorTransactionId: text("anchor_transaction_id").notNull().unique(),
  treasuryAccount: text("treasury_account").notNull(),
  memo: text("memo").notNull(),
  memoType: text("memo_type").notNull().default("id"),
  /** Integer string, smallest unit (AD-7) -- the USDC the provider sends. */
  amount: text("amount").notNull(),
  /** Decimal string, local-currency amount the anchor receives (2dp). */
  fiatAmount: text("fiat_amount").notNull(),
  fiatCurrency: text("fiat_currency").notNull(),
  /** The anchor's raw status, kept exactly as received. */
  anchorStatus: text("anchor_status").notNull(),
  status: text("status", { enum: CASH_OUT_STATES }).notNull().default("awaiting_signature"),
  /** The anchor's own plain reason once it reports `error`, never a raw body. */
  reason: text("reason"),
  moreInfoUrl: text("more_info_url"),
  /** Hash of the unsigned payment built for this cash-out (submit binding). */
  paymentBuiltHash: text("payment_built_hash"),
  paymentTxHash: text("payment_tx_hash"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  /** UTC epoch seconds -- set once the payment is confirmed on chain. */
  sentAt: integer("sent_at"),
});

/**
 * Single-use enforcement for Pactly's own SEP-10-shaped challenge (Story
 * 2.1 patch round -- a live HTTP probe showed the same signed challenge
 * could be replayed for unlimited fresh Pactly JWTs). `nonce` is the
 * challenge's own `manage_data` value, unique per issued challenge;
 * `../auth/challenge.ts` records one row here the first time a challenge
 * verifies successfully, and refuses a second submission of the same
 * nonce. `expiresAt` mirrors the challenge's own timebounds so a cleanup
 * job (not yet needed at this scale) would know what is safe to prune.
 */
export const usedChallengeNonces = sqliteTable("used_challenge_nonces", {
  nonce: text("nonce").primaryKey(),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at").notNull(),
}, (table) => [
  index("idx_used_challenge_nonces_expires_at").on(table.expiresAt),
]);

/**
 * The anchor's JWT cache (Story 2.1): one row per wallet, keyed by wallet
 * address, so the anchor's real SEP-10 exchange is not re-run on every call
 * that needs it (`../anchor/sep10.ts` is expensive and hits a third
 * party; `../services/auth.ts` reads this first and only refreshes once
 * `expiresAt` has actually passed). Never read by any route directly, and
 * never present in this backend's own HTTP responses -- only the Pactly JWT
 * goes to the caller (AD-5).
 */
export const anchorJwts = sqliteTable("anchor_jwts", {
  walletAddress: text("wallet_address").primaryKey(),
  jwt: text("jwt").notNull(),
  /** Epoch milliseconds, decoded from the anchor's own JWT `exp` claim. */
  expiresAt: integer("expires_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/**
 * The event worker's own bookkeeping (AD-9): a single row holding the last
 * processed RPC events cursor. `id` is always `1` -- this table never holds
 * more than one row, so "the stored cursor" needs no further lookup key.
 */
export const eventWorkerState = sqliteTable("event_worker_state", {
  id: integer("id").primaryKey(),
  cursor: text("cursor"),
  updatedAt: integer("updated_at").notNull(),
});

/**
 * The dedupe ledger AD-9 requires: one row per RPC `event_id` ever applied.
 * A batch that replays an already-processed event id inserts nothing here
 * and changes nothing else -- see `../chain/event-worker.ts`'s `processEvent`.
 * Keyed by `event_id` (unique per emitted event) rather than
 * `(booking_id, event_type)`, so a booking can emit the same event type
 * twice (e.g. a dispute opened, withdrawn and opened again) without the
 * second emission being treated as a duplicate and dropped.
 */
export const processedEvents = sqliteTable(
  "processed_events",
  {
    bookingId: text("booking_id").notNull(),
    /** `locked` | `released` | `refunded` | `cancelled` | `forfeited` --
     * kept distinct from `escrowState` on purpose: `released` and
     * `forfeited` share a state but not a meaning (AD-4). */
    eventType: text("event_type").notNull(),
    /** Integer string, smallest unit (AD-7), round-tripped exactly. */
    amount: text("amount").notNull(),
    ledger: integer("ledger").notNull(),
    /** The RPC event's own id -- the dedupe key. Unique per emitted event,
     * so two events of the same type for one booking both get their own row. */
    eventId: text("event_id").notNull(),
    /** Set when the booking id had no matching row -- surfaced as an
     * anomaly (the I/O matrix's "unknown booking id" row) rather than
     * inventing one. */
    isAnomaly: integer("is_anomaly", { mode: "boolean" }).notNull().default(false),
    processedAt: integer("processed_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId] })],
);

/**
 * Story 2.6's own reconciler dedupe ledger (amended 2026-09-19): the
 * reconciler no longer discovers events off `EscrowEvent.kind` (the SDK
 * defines no fixed vocabulary for it -- see the reconciler's own top doc
 * comment); it derives a lifecycle transition from an `EscrowSummary`
 * read-model row's own fields (`status`, `balance`, `snapshot.dispute`,
 * `snapshot.released`, milestone approvals). The dedupe key changes to
 * `(contractId, lifecycleAction)` -- a transition either happened for this
 * escrow or it did not; there is no per-transaction identity on the
 * read-model row to key on the way `processedEvents.eventType` could.
 * `lifecycleAction` is one of `EscrowLifecycleAction`
 * (`../escrow/trustless-work/reconciler.ts`): `funded` | `completed` |
 * `approved` | `disputed` | `released` | `resolved` -- `resolved` is kept distinct from
 * `released` so `getEscrowLifecycle` can tell "the happy path released"
 * apart from "a dispute was resolved" for Epic 3's finer UX labels
 * (Design Notes: "Why lifecycle rows are finer than escrow_state").
 */
export const escrowProcessedEvents = sqliteTable(
  "escrow_processed_events",
  {
    bookingId: text("booking_id").notNull(),
    /** The Trustless Work escrow's own identity (a Soroban `C...`) -- half
     * of the dedupe key. */
    contractId: text("contract_id").notNull(),
    lifecycleAction: text("lifecycle_action").notNull(),
    /** Integer string, smallest unit (AD-7), best-effort from the
     * read-model row's own `balance` at the time this transition was
     * derived -- never the SDK's own human-decimal string (see the
     * reconciler's own amount-conversion note). */
    amount: text("amount").notNull(),
    /** The escrow's own `lastLedgerSeq` at the time this transition was
     * derived, kept as the string it arrives as (Trustless Work's
     * read-model uses strings for ledger sequence numbers, not a
     * JS-safe integer) -- traceability only; the watermark that actually
     * gates re-processing lives in `escrowReconcilerWatermarks` below. */
    ledgerSeq: text("ledger_seq").notNull(),
    isAnomaly: integer("is_anomaly", { mode: "boolean" }).notNull().default(false),
    processedAt: integer("processed_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.contractId, table.lifecycleAction] })],
);

/**
 * The reconciler's per-escrow restart watermark (AC4, amended 2026-09-19):
 * one row per `contractId` this backend has ever polled, holding the
 * highest `EscrowSummary.lastLedgerSeq` seen for it. Replaces a single
 * global cursor (Story 2.6's first, pre-amendment attempt) because the
 * reconciler no longer scans one global event stream -- it polls a
 * `contractIds` list rebuilt fresh from `bookings.escrow_contract_id` on
 * every run, and a restart must skip only the escrow rows it has already
 * looked at, not resume some unrelated single position.
 */
export const escrowReconcilerWatermarks = sqliteTable("escrow_reconciler_watermarks", {
  contractId: text("contract_id").primaryKey(),
  lastLedgerSeq: text("last_ledger_seq").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const DISPUTE_OUTCOMES = ["refund-client", "pay-provider"] as const;
export type DisputeOutcome = (typeof DISPUTE_OUTCOMES)[number];

/**
 * Pactly's own dispute-resolution decision (Design Notes: "Why the
 * resolution decision is recorded with its txHash"), one row per booking
 * (at most one dispute resolution per booking, ever -- a booking's deposit
 * can only be allocated once). Written by `services/booking.ts`'s
 * `resolveBookingDispute` the moment the unsigned resolve-dispute XDR is
 * built; read by the reconciler once the chain shows the dispute resolved
 * and the balance at zero, to learn which of `refunded`/`released` that
 * evidence actually means -- the read-model shows *that* a dispute
 * resolved, never *to whom* the money went (AC7: never an outcome a
 * deadline infers on its own).
 */
export const escrowDisputeResolutions = sqliteTable("escrow_dispute_resolutions", {
  bookingId: text("booking_id").primaryKey(),
  contractId: text("contract_id").notNull(),
  outcome: text("outcome", { enum: DISPUTE_OUTCOMES }).notNull(),
  /** The unsigned resolve-dispute transaction's own hash -- the hash the
   * signed transaction lands with once submitted, so this row names exactly
   * the allocation Pactly signed. */
  txHash: text("tx_hash").notNull(),
  decidedAt: integer("decided_at").notNull(),
});

/**
 * Story 3.6: records that a dispute was opened -- who opened it, why, and
 * the policy's own suggested outcome (stated to the user *before* they ever
 * open resolution, per EXPERIENCE.md's "Cancelling and resolution" -- this
 * table is where that same sentence's evidence lives for the admin's own
 * "Resolutions" list). One row per booking (a booking's deposit can only
 * ever be disputed once before it is resolved); written by
 * `services/booking.ts`'s `openDispute` the moment the unsigned
 * start-dispute XDR is built. Distinct from `escrowDisputeResolutions`
 * above, which records the *admin's* later decision, not the dispute's own
 * opening.
 */
/**
 * Passkey pivot: one row per person who signed up with a passkey. The
 * custodial Stellar account this backend creates for them is the user's
 * whole on-chain identity -- `walletAddress` is its public key and is the
 * exact value every other table already keys on (`bookings
 * .client_wallet_address`, `provider_profiles.wallet_address`, the Pactly
 * JWT's own `sub`), so nothing downstream changes. `encryptedSecret` is
 * the account's secret seed under AES-256-GCM (`../custodial/keys.ts`;
 * `iv.tag.ciphertext`, base64url) -- never returned by any route, never
 * logged. `funded`/`usdcTrustline` are the two best-effort readiness flags
 * `../custodial/funding.ts` sets once friendbot and the change-trust have
 * actually landed.
 */
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull().default(""),
  walletAddress: text("wallet_address").notNull().unique(),
  encryptedSecret: text("encrypted_secret").notNull(),
  funded: integer("funded", { mode: "boolean" }).notNull().default(false),
  usdcTrustline: integer("usdc_trustline", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at").notNull(),
});

/** A WebAuthn credential registered to a user. `id` is the base64url
 * credential id the authenticator reports (what a discoverable-credential
 * login sends back, so it is the lookup key); `publicKey` is the COSE key
 * as base64url; `counter` is the signature counter
 * `verifyAuthenticationResponse` checks and advances. */
export const passkeyCredentials = sqliteTable("passkey_credentials", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  publicKey: text("public_key").notNull(),
  counter: integer("counter").notNull().default(0),
  /** JSON-encoded array of transport hints (`["internal"]`, ...). */
  transports: text("transports").notNull().default("[]"),
  createdAt: integer("created_at").notNull(),
  /** Count of failed passkey prompt attempts. Reset on successful sign-in. */
  failedAttempts: integer("failed_attempts").notNull().default(0),
  /** Epoch ms when the failure counter was last reset. Used to compute wait time. */
  failuresResetAt: integer("failures_reset_at"),
});

/**
 * Issue #65: a break cut out of one weekday's hours. `weekday` is 0
 * (Sunday) through 6 (Saturday) in the owning profile's own `timezone`, and
 * the window is `[startMinute, endMinute)`. A break is weekly/recurring,
 * not tied to one date; `services/availability.ts` rejects an overlap and a
 * window outside that day's working range, and a saved break prunes any
 * *open* future slot inside it (an actively booked slot is never touched).
 */
export const providerBreaks = sqliteTable(
  "provider_breaks",
  {
    id: text("id").primaryKey(),
    providerProfileId: text("provider_profile_id")
      .notNull()
      .references(() => providerProfiles.id),
    weekday: integer("weekday").notNull(),
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [unique().on(table.providerProfileId, table.weekday, table.startMinute)],
);

export const WEBAUTHN_CHALLENGE_KINDS = ["register", "login", "assert"] as const;
export type WebauthnChallengeKind = (typeof WEBAUTHN_CHALLENGE_KINDS)[number];

/** A pending passkey ceremony's challenge: issued by the `/options` step,
 * consumed (deleted) exactly once by the matching `/verify` step. `userId`
 * is the user id a registration will create the user under (pre-allocated
 * so `id` and `registrationId` stay distinct); `displayName` carries the
 * registration's own chosen name across the two steps, since the verify
 * body only ever names the ceremony. `expiresAt` is epoch milliseconds. */
export const webauthnChallenges = sqliteTable("webauthn_challenges", {
  id: text("id").primaryKey(),
  kind: text("kind", { enum: WEBAUTHN_CHALLENGE_KINDS }).notNull(),
  challenge: text("challenge").notNull(),
  userId: text("user_id"),
  displayName: text("display_name"),
  expiresAt: integer("expires_at").notNull(),
}, (table) => [
  index("idx_webauthn_challenges_expires_at").on(table.expiresAt),
]);

export const ADMIN_DECISION_ACTIONS = ["approve-application", "reject-application", "resolve-dispute"] as const;
export type AdminDecisionAction = (typeof ADMIN_DECISION_ACTIONS)[number];

/** An append-only record of every admin decision: who decided, what they did,
 * which target it applied to, the reason they submitted, and when. Written in
 * the same DB transaction as the decision itself so a failed decision never
 * leaves a row behind. */
export const adminDecisionAudit = sqliteTable("admin_decision_audit", {
  id: text("id").primaryKey(),
  adminWallet: text("admin_wallet").notNull(),
  action: text("action", { enum: ADMIN_DECISION_ACTIONS }).notNull(),
  targetId: text("target_id").notNull(),
  reason: text("reason"),
  /** UTC epoch milliseconds. */
  decidedAt: integer("decided_at").notNull(),
}, (table) => [
  index("idx_admin_decision_audit_decided_at").on(sql`decided_at DESC`, sql`id DESC`),
]);

export const escrowDisputeOpenings = sqliteTable("escrow_dispute_openings", {
  bookingId: text("booking_id").primaryKey(),
  contractId: text("contract_id").notNull(),
  openedByWallet: text("opened_by_wallet").notNull(),
  /** Story 3.6 (review round): which role actually opened it -- the admin
   * list shows this alongside the reason. */
  openedByRole: text("opened_by_role", { enum: DISPUTE_OPENER_ROLES }),
  reason: text("reason", { enum: DISPUTE_REASONS }).notNull(),
  /** `null` only for `reason: "disagreement"` -- see this table's own doc
   * comment. */
  suggestedOutcome: text("suggested_outcome", { enum: DISPUTE_OUTCOMES }),
  /** The unsigned start-dispute transaction's own hash. */
  txHash: text("tx_hash").notNull(),
  /** Story 3.6 amendment (Issue #22): a free-text note the dispute opener
   * attaches to the dispute, so a client can point at a document without
   * the file itself ever being stored. `null` when none was given. */
  note: text("note"),
  /** Story 3.6 amendment (Issue #22): a SHA-256 hex string (64 lowercase
   * hex characters) the opener attests to, hashing a document they can
   * point at. The file itself is never stored -- only this hash is.
   * `null` when none was given. */
  evidenceHash: text("evidence_hash"),
  /** UTC epoch seconds (review round: was epoch milliseconds -- brought in
   * line with every other booking-related time column, and with
   * `cancelDeadline`, which `suggestedOutcome`'s own client-cancel branch
   * compares it against). */
  openedAt: integer("opened_at").notNull(),
  /** UTC epoch seconds when the dispute was withdrawn by its opener. Null
   * while the dispute is still open. */
  withdrawnAt: integer("withdrawn_at"),
});

/**
 * Story: saved shops (#73) - a client's personal list of shops they want to
 * book again. Only signed-in clients can save shops; only approved shops can
 * be saved. Saving is idempotent (saving twice is a no-op). A shop with a
 * booking is not saved automatically. The unique constraint on (clientWallet,
 * providerProfileId) prevents duplicates.
 */
export const savedShops = sqliteTable(
  "saved_shops",
  {
    id: text("id").primaryKey(),
    clientWalletAddress: text("client_wallet_address").notNull(),
    providerProfileId: text("provider_profile_id")
      .notNull()
      .references(() => providerProfiles.id),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [unique().on(table.clientWalletAddress, table.providerProfileId)],
);

/**
 * Shop reports: a signed-in client can report a shop listing to admins.
 * One report per client per shop per day. Does not change the shop's status.
 */
export const shopReports = sqliteTable("shop_reports", {
  id: text("id").primaryKey(),
  providerProfileId: text("provider_profile_id")
    .notNull()
    .references(() => providerProfiles.id),
  reportedByWallet: text("reported_by_wallet").notNull(),
  /** The report reason, capped at 500 characters. */
  reason: text("reason").notNull(),
  /** UTC epoch seconds. */
  createdAt: integer("created_at").notNull(),
});

/**
 * Waitlist: a client can join a waitlist for a specific shop and date when
 * no open slots are available. One entry per client per shop per date.
 * Does not hold a slot or take a deposit.
 */
export const waitlistEntries = sqliteTable(
  "waitlist_entries",
  {
    id: text("id").primaryKey(),
    providerProfileId: text("provider_profile_id")
      .notNull()
      .references(() => providerProfiles.id),
    clientWalletAddress: text("client_wallet_address").notNull(),
    /** The UTC calendar date in YYYY-MM-DD form. */
    date: text("date").notNull(),
    /** Optional note from the client, capped at 300 characters. */
    note: text("note"),
    /** UTC epoch seconds. */
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    unique().on(table.providerProfileId, table.clientWalletAddress, table.date),
    index("idx_waitlist_entries_provider_date").on(table.providerProfileId, table.date),
    index("idx_waitlist_entries_client").on(table.clientWalletAddress),
  ],
);

export type WaitlistEntryRow = typeof waitlistEntries.$inferSelect;

/**
 * Issue #7: every escrow contract id a deploy ever returned for a booking,
 * including one a later retry replaced. `bookings.escrow_contract_id` can
 * only ever hold the current one, so a deploy that was replaced left a real
 * contract -- possibly holding money -- that nothing in the app still links
 * to; this table is what makes those visible to the client and to support.
 *
 * Write-only alongside that persisted id (never a replacement for it): every
 * settlement call still reads `bookings.escrow_contract_id`, so a replaced
 * id can never be used to move money by accident. Duplicate (booking,
 * contract) pairs -- a retried lock that re-persisted the same deploy -- are
 * recorded once.
 */
export const escrowContractDeployments = sqliteTable(
  "escrow_contract_deployments",
  {
    bookingId: text("booking_id").notNull(),
    /** The Trustless Work escrow's own identity (a Soroban `C...`) exactly
     * as `deploy` returned it. */
    contractId: text("contract_id").notNull(),
    /** UTC epoch seconds -- when this contract id was persisted for the
     * booking, the same clock `bookings.deploy_submitted_at` uses. */
    deployedAt: integer("deployed_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.bookingId, table.contractId] })],
);

export type EscrowContractDeploymentRow = typeof escrowContractDeployments.$inferSelect;

/**
 * Issue #31: one row per party (client or provider) per booking-level event
 * (lock, release, dispute, resolve). Every such action appends an event for
 * each party to the booking, so both sides have an in-app list of what
 * happened on a booking they are part of, newest first, linking to the
 * booking. A row is scoped to one wallet -- one party never sees the other
 * party's events for a booking they are not in (rows are keyed by
 * `(booking_id, wallet_address)` plus the event's own order, so a party
 * only ever reads rows for their own wallet on bookings they belong to).
 */
export const escrowEvents = sqliteTable("escrow_events", {
  id: text("id").primaryKey(),
  bookingId: text("booking_id")
    .notNull()
    .references(() => bookings.id),
  /** Which party this event row is visible to -- the client's wallet or the
   * provider's wallet on this booking. */
  walletAddress: text("wallet_address").notNull(),
  /** `lock` | `release` | `dispute` | `resolve`. */
  type: text("type", { enum: ["lock", "release", "dispute", "resolve"] }).notNull(),
  /** UTC epoch seconds -- the event's own wall-clock when it was recorded. */
  createdAt: integer("created_at").notNull(),
}, (table) => [
  index("idx_escrow_events_booking_wallet").on(table.bookingId, table.walletAddress),
]);

/**
 * Issue #264: one row per background job (`src/jobs/registry.ts`). The
 * lease columns make sure only one instance runs a job at a time; the
 * shared `nextRunAt` makes a job run once per interval across every
 * instance, not once per instance; the rest is the job's history, shown
 * by `GET /admin/jobs`. All times are epoch milliseconds.
 */
export const jobs = sqliteTable("jobs", {
  name: text("name").primaryKey(),
  /** The instance running the job right now, or null when free. */
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: integer("lease_expires_at"),
  /** The earliest time any instance may start the job again. */
  nextRunAt: integer("next_run_at"),
  lastStartedAt: integer("last_started_at"),
  lastFinishedAt: integer("last_finished_at"),
  lastSucceededAt: integer("last_succeeded_at"),
  lastDurationMs: integer("last_duration_ms"),
  lastError: text("last_error"),
  lastErrorAt: integer("last_error_at"),
  /** Failures since the last success; drives the backoff. */
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  runCount: integer("run_count").notNull().default(0),
});
