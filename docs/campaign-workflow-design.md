# GoaConnect Managed Campaign Workflow Design

> **Status:** Approved Design Specification (pre-migration / pre-implementation)  
> **Target Database:** PostgreSQL 16 (`goacreatordb` / `goa_test`, timezone `Asia/Kolkata`)  
> **Canonical ERD:** [docs/erd.eraser](erd.eraser) (symlinked to [docs/er-diagram.eraser](er-diagram.eraser); verified via `bun run db:erd-check`)  
> **Authoritative Summary:** [AGENTS.md](../AGENTS.md#database-erd)

---

## 1. Purpose & Architectural Principles

GoaConnect is transitioning from a one-click collaboration booking flow to a **managed campaign lifecycle**. Every booking becomes a structured, auditable workflow executed entirely on-platform with server-side timestamps:

1. **Structured Deliverables & Two-Party Agreement**: Proposals include itemized deliverables (`agreement_items`) and versioned contract terms (`agreements`) carrying commercial snapshots (`collab_type`, `offered_amount`), SHA-256 integrity hashing (`content_hash`), and mandatory business signature (`business_signed_at NOT NULL`), supporting change-request negotiation before creator signing.
2. **Post-Signature Deadline (`Asia/Kolkata`)**: Businesses set the campaign `deadline` once after both signatures are recorded; a `deadline` represents the end of that calendar day in `Asia/Kolkata`. Deliverable link submission is gated until the deadline is set.
3. **Verified Deliverable Submissions**: Creators submit one `https://` platform-matching URL per item (`deliverable_submissions`), with item-level approval or revision-request loops before campaign completion. A partial unique index on `post_url` allows resubmitting the same URL after `revision_requested` while blocking duplicate active URLs across campaigns.
4. **Append-Only Progress Timeline**: Every major milestone is recorded in `campaign_events` (strictly append-only: `UPDATE`, `DELETE`, and `TRUNCATE` blocked with no exemption) and surfaced via a 7-stage progress bar (`v_campaign_progress`) with dispute and overdue markers.
5. **Disputes & Tiered Sanctions**: Either party may freeze an active (`accepted`) campaign into `disputed` status; respondents have 72 hours to reply before admin arbitration using the signed agreement, deliverables, submissions, and event timeline as evidence. Guilty findings accumulate warnings (`1..3`) and escalate to admin-imposed restrictions (`4+`), enforcing login, booking, discovery visibility, and counterpart no-fault cancellation rules.
6. **Retention & Zero Legacy Drift**: All existing ERD table and column names remain unchanged. Campaign and user-history foreign keys use `ON DELETE RESTRICT` to preserve audit and legal records; existing dev/seed data is disposable.

---

## 2. Schema Changes, Retention & Data Dictionary

### 2.1 Timezone Convention (`Asia/Kolkata`) & Date Parsing
- Configure PostgreSQL database timezone to `Asia/Kolkata` (`ALTER DATABASE ... SET timezone = 'Asia/Kolkata'`) on **`goacreatordb`**, **`goa_test`**, and any template database (`goa_test_template` / `goa_api_test_template`), while still computing every SQL date comparison explicitly via `(now() AT TIME ZONE 'Asia/Kolkata')::date`.
- Configure `node-postgres` (`pg.types.setTypeParser(1082, (val) => val)` in `lib/db.ts`) so PostgreSQL `DATE` columns (OID `1082`) are returned as `'YYYY-MM-DD'` strings, never JS `Date` objects.
- A campaign `deadline` (`DATE`) means **23:59:59.999 `Asia/Kolkata` (IST, UTC+05:30)** on that calendar date.
- When setting a deadline, the date must be strictly greater than `(now() AT TIME ZONE 'Asia/Kolkata')::date`.
- A campaign becomes overdue only when `(now() AT TIME ZONE 'Asia/Kolkata')::date > deadline`.

### 2.2 Retention & Deletion Policy (`ON DELETE RESTRICT`)
To guarantee campaign, agreement, submission, timeline, dispute, and sanction history cannot be destroyed by cascading deletes:
- **`collaboration_requests`** references `businesses(business_id)` and `creators(creator_id)` with **`ON DELETE RESTRICT`**.
- **All foreign keys** from `agreements`, `agreement_items`, `deliverable_submissions`, `campaign_events`, `disputes`, and `sanctions` to `collaboration_requests`, `users` (and `agreements`, `agreement_items`, `disputes`) use **`ON DELETE RESTRICT`**.
- **Admin User Deletion Rule & API Error Mapping** (`DELETE /api/admin/users` and `DELETE /api/admin/users/[id]`):
  - Deleting a user is permitted **only** when the user has **zero collaboration requests** (as business or creator) and **zero sanctions** (as subject, imposer, or lifter), alongside existing last-admin and self-deletion guards.
  - Otherwise, the API rejects the deletion with **`409 Conflict`** and exact error message: `"has campaign history, use a block instead"`.
  - In the central API error handler (`lib/db.ts`), PostgreSQL foreign-key violations (SQLSTATE **`23503`**) map to **`409 Conflict`**.

### 2.3 Modified Existing Tables

#### `users`
- **Added column**: `terms_accepted_at TIMESTAMPTZ NOT NULL` (no default; explicitly supplied and recorded server-side at registration).
- All existing columns (`user_id`, `email`, `password_hash`, `role`, `is_verified`, `created_at`, `updated_at`) remain unchanged.

#### `collaboration_requests`
- **Updated FKs**: `business_id -> businesses(business_id) ON DELETE RESTRICT`, `creator_id -> creators(creator_id) ON DELETE RESTRICT`.
- **Updated `status` domain**: `CHECK (status IN ('pending', 'accepted', 'rejected', 'completed', 'cancelled', 'disputed'))`.
- **Updated `deadline` nullability**: `deadline DATE NULL` (initially `NULL` at request creation; set once by the business to a future `Asia/Kolkata` date only after the active agreement reaches `signed`, or optionally set by an admin when resolving a dispute with `outcome = 'resume'`; business cannot modify an already-set deadline).
- **Deliberate Denormalization (Request Mirror Rule) — `collab_type`, `offered_amount`, and `deliverables`**:
  - `collab_type`, `offered_amount`, and `deliverables` (auto-generated human-readable summary of the active agreement's `agreement_items`, e.g., `"1 Instagram Reel, 2 Instagram Stories"`) may change **only while `collaboration_requests.status = 'pending'`**, and **only to values equal to the active (`status <> 'superseded'`) agreement's** (`collab_type`, `offered_amount`, and formatted items summary). Once the request leaves `pending`, they become strictly immutable.
  - `fn_revise_agreement` executes in strict order: (1) supersede the old agreement version (`status = 'superseded'`), (2) insert the new version (`status = 'proposed'`) and its `agreement_items`, then (3) update `collaboration_requests`. `trg_collab_request_guard` verifies the updated request values directly against the active (`status <> 'superseded'`) agreement and its items.
  - **Justification**: Keeps list views (`GET /api/requests`, `v_collaborations`, `v_top_creators`, `v_top_businesses`, `v_taluka_stats`, `v_admin_kpis`, dashboard cards) and existing `ILIKE` text search fast and backwards-compatible without joining `agreements` and aggregating `agreement_items` on every list query. `agreements` and `agreement_items` remain the authoritative contract source of truth.

---

### 2.4 New Core ERD Tables

#### `agreements`
Stores versioned collaboration terms, per-version commercial snapshot, and bilateral signature timestamps for a `collaboration_requests` record.

| Column | PostgreSQL Type | Nullable | Default | Constraints / References | Description |
|---|---|---|---|---|---|
| `agreement_id` | `INT` | No | `ALWAYS AS IDENTITY` | `PRIMARY KEY` | Surrogate agreement identifier |
| `request_id` | `INT` | No | — | `FK -> collaboration_requests(request_id) ON DELETE RESTRICT` | Parent campaign request |
| `version` | `INT` | No | `1` | `CHECK (version >= 1)`, `UNIQUE (request_id, version)` | Monotonic version number (`1, 2, ...`) |
| `proposed_by` | `INT` | No | — | `FK -> users(user_id) ON DELETE RESTRICT` | Business user who proposed this version |
| `collab_type` | `TEXT` | No | — | `CHECK (collab_type IN ('paid', 'barter', 'hybrid'))` | Per-version commercial structure snapshot |
| `offered_amount` | `INT` | No | `0` | `CHECK (offered_amount >= 0 AND (collab_type NOT IN ('paid', 'hybrid') OR offered_amount > 0))` | Per-version offered INR amount snapshot |
| `terms_text` | `TEXT` | No | — | `CHECK (length(trim(terms_text)) > 0)` | Campaign terms, usage rights, and conditions |
| `guidelines_version` | `TEXT` | No | — | `CHECK (length(trim(guidelines_version)) > 0)` | Platform guidelines version accepted on send (e.g. `'2026-12-v1'`) |
| `status` | `TEXT` | No | `'proposed'` | `CHECK (status IN ('proposed', 'changes_requested', 'signed', 'superseded'))` | Negotiation state of this version |
| `change_note` | `TEXT` | Yes | `NULL` | Required non-empty when `status = 'changes_requested'` | Creator's requested modification note |
| `business_signed_at` | `TIMESTAMPTZ` | No | `now()` | `NOT NULL` on every version | Server timestamp when business signed by sending/revising |
| `creator_signed_at` | `TIMESTAMPTZ` | Yes | `NULL` | Non-null iff `status = 'signed'` | Server timestamp when creator signed |
| `content_hash` | `CHAR(64)` | No | — | `CHECK (content_hash ~ '^[0-9a-f]{64}$')` | SHA-256 hex digest of canonical agreement (`collab_type`, `offered_amount`, `terms_text`, `guidelines_version`, ordered items) |
| `created_at` | `TIMESTAMPTZ` | No | `now()` | — | Creation timestamp |

- **Unique & Partial Unique Indexes**:
  - `uq_agreements_request_version`: `UNIQUE (request_id, version)`
  - `uq_agreements_active_per_request`: `CREATE UNIQUE INDEX uq_agreements_active_per_request ON agreements (request_id) WHERE status <> 'superseded'` (enforces at most one non-superseded agreement per request).

#### `agreement_items`
Structured deliverables belonging to an agreement version. **One item = one link to deliver.**

| Column | PostgreSQL Type | Nullable | Default | Constraints / References | Description |
|---|---|---|---|---|---|
| `item_id` | `INT` | No | `ALWAYS AS IDENTITY` | `PRIMARY KEY` | Surrogate deliverable item identifier |
| `agreement_id` | `INT` | No | — | `FK -> agreements(agreement_id) ON DELETE RESTRICT` | Owning agreement version |
| `item_type` | `TEXT` | No | — | `CHECK (item_type IN ('reel', 'story', 'post', 'video', 'other'))` | Deliverable format |
| `platform` | `TEXT` | No | — | `CHECK (platform IN ('instagram', 'youtube'))` | Target social platform |
| `description` | `TEXT` | No | — | `CHECK (length(trim(description)) > 0)` | Specific creative brief for this link |
| `sort_order` | `INT` | No | `1` | `CHECK (sort_order >= 1)`, `UNIQUE (agreement_id, sort_order)` | Display & canonical hashing order |

#### `deliverable_submissions`
Links submitted by the creator for individual signed `agreement_items`, plus business review outcomes.

| Column | PostgreSQL Type | Nullable | Default | Constraints / References | Description |
|---|---|---|---|---|---|
| `submission_id` | `INT` | No | `ALWAYS AS IDENTITY` | `PRIMARY KEY` | Surrogate submission identifier |
| `request_id` | `INT` | No | — | `FK -> collaboration_requests(request_id) ON DELETE RESTRICT` | Campaign request |
| `item_id` | `INT` | No | — | `FK -> agreement_items(item_id) ON DELETE RESTRICT` | Target deliverable item on the signed agreement |
| `post_url` | `TEXT` | No | — | `CHECK (post_url ~* '^https://')`; partial unique index when active | Published post URL; platform domain enforced by trigger |
| `submitted_at` | `TIMESTAMPTZ` | No | `now()` | — | Server-side submission timestamp |
| `status` | `TEXT` | No | `'submitted'` | `CHECK (status IN ('submitted', 'approved', 'revision_requested'))` | Review status |
| `reviewed_at` | `TIMESTAMPTZ` | Yes | `NULL` | Non-null iff `status IN ('approved', 'revision_requested')` | Server-side review timestamp |
| `reviewer_note` | `TEXT` | Yes | `NULL` | Required non-empty when `status = 'revision_requested'` | Feedback from business |

- **Partial Unique Indexes**:
  - `uq_submissions_active_post_url`: `CREATE UNIQUE INDEX uq_submissions_active_post_url ON deliverable_submissions (post_url) WHERE status IN ('submitted', 'approved')` (allows a creator to resubmit the same `post_url` after `revision_requested`, while preventing one URL from being active in two items/campaigns).
  - `uq_submissions_active_per_item`: `CREATE UNIQUE INDEX uq_submissions_active_per_item ON deliverable_submissions (item_id) WHERE status IN ('submitted', 'approved')` (prevents duplicate concurrent pending or approved submissions per item while preserving historical `revision_requested` rows: `item 1-N submissions`).

#### `campaign_events`
**STRICTLY APPEND-ONLY** authoritative timeline of all campaign actions (`UPDATE`, `DELETE`, and `TRUNCATE` blocked with no exemption).

| Column | PostgreSQL Type | Nullable | Default | Constraints / References | Description |
|---|---|---|---|---|---|
| `event_id` | `INT` | No | `ALWAYS AS IDENTITY` | `PRIMARY KEY` | Sequential timeline event identifier |
| `request_id` | `INT` | No | — | `FK -> collaboration_requests(request_id) ON DELETE RESTRICT` | Associated campaign |
| `event_type` | `TEXT` | No | — | `CHECK (event_type IN (...))` (see §6) | Canonical event name |
| `actor_user_id` | `INT` | No | — | `FK -> users(user_id) ON DELETE RESTRICT` | Acting user (`business`, `creator`, or `admin`) |
| `occurred_at` | `TIMESTAMPTZ` | No | `now()` | — | Server-side event timestamp |
| `details` | `JSONB` | No | `'{}'::jsonb` | — | Structured event metadata snapshot |

#### `disputes`
On-platform dispute records raised by either party while a campaign is `accepted`.

| Column | PostgreSQL Type | Nullable | Default | Constraints / References | Description |
|---|---|---|---|---|---|
| `dispute_id` | `INT` | No | `ALWAYS AS IDENTITY` | `PRIMARY KEY` | Surrogate dispute identifier |
| `request_id` | `INT` | No | — | `FK -> collaboration_requests(request_id) ON DELETE RESTRICT` | Disputed campaign |
| `raised_by` | `INT` | No | — | `FK -> users(user_id) ON DELETE RESTRICT` | Party opening the dispute |
| `respondent_id` | `INT` | No | — | `FK -> users(user_id) ON DELETE RESTRICT` | Counterparty given 72h to respond |
| `reason` | `TEXT` | No | — | `CHECK (length(trim(reason)) > 0)` | Detailed complaint summary |
| `evidence_urls` | `TEXT[]` | No | `'{}'` | Trigger/check verifies each entry starts with `https://` | Supporting evidence links |
| `respondent_statement` | `TEXT` | Yes | `NULL` | — | Counterparty's written response |
| `respondent_responded_at` | `TIMESTAMPTZ` | Yes | `NULL` | Non-null iff `respondent_statement IS NOT NULL` | Server timestamp of response |
| `status` | `TEXT` | No | `'open'` | `CHECK (status IN ('open', 'resolved'))` | Dispute lifecycle status |
| `outcome` | `TEXT` | Yes | `NULL` | `CHECK (outcome IS NULL OR outcome IN ('resume', 'complete', 'cancel'))` | Admin resolution decision |
| `faulty_user_id` | `INT` | Yes | `NULL` | `FK -> users(user_id) ON DELETE RESTRICT`, `CHECK (faulty_user_id IS NULL OR faulty_user_id IN (raised_by, respondent_id))` | Party found at fault (or `NULL` for no fault) |
| `admin_notes` | `TEXT` | Yes | `NULL` | Required when `status = 'resolved'` | Written arbitration rationale |
| `resolved_by` | `INT` | Yes | `NULL` | `FK -> users(user_id) ON DELETE RESTRICT` | Admin user resolving the dispute |
| `raised_at` | `TIMESTAMPTZ` | No | `now()` | — | Server timestamp when dispute opened |
| `resolved_at` | `TIMESTAMPTZ` | Yes | `NULL` | Non-null iff `status = 'resolved'` | Server timestamp when dispute resolved |

- **Constraints & Indexes**:
  - `ck_disputes_different_parties`: `raised_by <> respondent_id`
  - `ck_disputes_faulty_party`: `faulty_user_id IS NULL OR faulty_user_id IN (raised_by, respondent_id)`
  - `ck_disputes_resolution_fields`: `(status = 'open' AND outcome IS NULL AND resolved_by IS NULL AND resolved_at IS NULL AND faulty_user_id IS NULL) OR (status = 'resolved' AND outcome IS NOT NULL AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND admin_notes IS NOT NULL)`
  - `uq_disputes_one_open_per_request`: `CREATE UNIQUE INDEX uq_disputes_one_open_per_request ON disputes (request_id) WHERE status = 'open'` (enforces at most one open dispute per request).

#### `sanctions`
Warnings, temporary blocks, suspensions, and financial penalties issued to users.

| Column | PostgreSQL Type | Nullable | Default | Constraints / References | Description |
|---|---|---|---|---|---|
| `sanction_id` | `INT` | No | `ALWAYS AS IDENTITY` | `PRIMARY KEY` | Surrogate sanction identifier |
| `user_id` | `INT` | No | — | `FK -> users(user_id) ON DELETE RESTRICT` | Sanctioned user |
| `dispute_id` | `INT` | Yes | `NULL` | `FK -> disputes(dispute_id) ON DELETE RESTRICT` | Originating dispute (`0-N` sanctions per dispute) |
| `sanction_type` | `TEXT` | No | — | `CHECK (sanction_type IN ('warning', 'temporary_block', 'suspension', 'penalty'))` | Escalation tier |
| `reason` | `TEXT` | No | — | `CHECK (length(trim(reason)) > 0)` | Reason shown to user/admins (e.g. `"Warning 1 of 3"`) |
| `starts_at` | `TIMESTAMPTZ` | No | `now()` | — | Effective start timestamp |
| `ends_at` | `TIMESTAMPTZ` | Yes | `NULL` | Required and `> starts_at` when `sanction_type = 'temporary_block'` | Expiry timestamp (if time-bounded) |
| `penalty_amount` | `INT` | Yes | `NULL` | Required `> 0` iff `sanction_type = 'penalty'` | Penalty amount in INR (obligation only, does not restrict login) |
| `penalty_status` | `TEXT` | Yes | `NULL` | `CHECK (penalty_status IS NULL OR penalty_status IN ('unpaid', 'settled', 'waived'))`; non-null iff `sanction_type = 'penalty'` | Settlement tracking for penalties |
| `imposed_by` | `INT` | No | — | `FK -> users(user_id) ON DELETE RESTRICT` | Admin user imposing/recording sanction |
| `lifted_at` | `TIMESTAMPTZ` | Yes | `NULL` | Paired with `lifted_by` | Timestamp if lifted early / overturned |
| `lifted_by` | `INT` | Yes | `NULL` | `FK -> users(user_id) ON DELETE RESTRICT` | Admin who lifted the sanction |
| `created_at` | `TIMESTAMPTZ` | No | `now()` | — | Creation timestamp |

- **Cross-Column Checks**:
  - `ck_sanctions_ends_after_starts`: `ends_at IS NULL OR ends_at > starts_at`
  - `ck_sanctions_temp_block_end`: `sanction_type <> 'temporary_block' OR ends_at IS NOT NULL`
  - `ck_sanctions_warning_no_end`: `sanction_type <> 'warning' OR ends_at IS NULL`
  - `ck_sanctions_penalty_fields`: `(sanction_type = 'penalty' AND penalty_amount IS NOT NULL AND penalty_amount > 0 AND penalty_status IS NOT NULL) OR (sanction_type <> 'penalty' AND penalty_amount IS NULL AND penalty_status IS NULL)`
  - `ck_sanctions_lifted_pair`: `(lifted_at IS NULL) = (lifted_by IS NULL)`

### 2.5 Entity Relationships Summary
- `businesses` `1-N` `collaboration_requests`; `creators` `1-N` `collaboration_requests` (`ON DELETE RESTRICT`)
- `collaboration_requests` `1-N` `agreements`; `users` `1-N` `agreements` (`proposed_by`)
- `agreements` `1-N` `agreement_items`
- `collaboration_requests` `1-N` `deliverable_submissions`; `agreement_items` `1-N` `deliverable_submissions`
- `collaboration_requests` `1-N` `campaign_events`; `users` `1-N` `campaign_events` (`actor_user_id`)
- `collaboration_requests` `1-N` `disputes`; `users` `1-N` `disputes` (`raised_by`, `respondent_id`, `faulty_user_id`, `resolved_by`)
- `users` `1-N` `sanctions` (`user_id`, `imposed_by`, `lifted_by`); `disputes` `0-N` `sanctions` (`dispute_id`)

---

## 3. State Diagrams (Mermaid)

### 3.1 Campaign Request Lifecycle State Diagram

```mermaid
stateDiagram-v2
    [*] --> pending : Business creates booking + Agreement v1 (business_signed_at set)

    state pending {
        [*] --> AgreementProposed : Agreement status = proposed
        AgreementProposed --> ChangesRequested : Creator requests changes (change_note)
        ChangesRequested --> AgreementProposed : Business revises (v+1 proposed, old superseded)
    }

    pending --> accepted : Creator signs via PATCH action=sign (creator_signed_at)
    pending --> rejected : Creator rejects via PATCH action=reject
    pending --> cancelled : Business withdraws OR non-blocked party cancels without fault

    state accepted {
        [*] --> AwaitingDeadline : deadline IS NULL (7d -> creator Escalate prompt)
        AwaitingDeadline --> InDelivery : Business sets future IST deadline (once)
        InDelivery --> WorkSubmitted : All items have active submission
        WorkSubmitted --> InDelivery : Business requests revision (7d wait -> creator Escalate prompt)
        WorkSubmitted --> WorkApproved : Business approves all items
        InDelivery --> WorkApproved : Last item approved
    }

    accepted --> completed : Business confirms via PATCH action=complete (all items approved)
    accepted --> disputed : Business or Creator raises dispute (freezes campaign)
    accepted --> cancelled : Cancel with reason OR non-blocked party cancels without fault

    state disputed {
        [*] --> AwaitingRespondent72h : Open dispute (72h response window starts)
        AwaitingRespondent72h --> ReadyForAdminDecision : Respondent submits statement (early resolve allowed)
        AwaitingRespondent72h --> ReadyForAdminDecision : 72h elapsed (late responses rejected 409)
    }

    disputed --> accepted : Admin resolves (outcome = resume, optional new_deadline)
    disputed --> completed : Admin resolves (outcome = complete)
    disputed --> cancelled : Admin resolves (outcome = cancel)

    completed --> [*] : Mutual reviews unlocked (no post-completion disputes)
    rejected --> [*]
    cancelled --> [*]
```

### 3.2 Dispute & Repeat-Offender Sanction Escalation Flow

```mermaid
flowchart TD
    D["Admin resolves dispute (status = resolved)"] --> F{"faulty_user_id set?"}
    F -- "No (NULL)" --> NoFault["No guilty finding recorded"]
    F -- "Yes" --> Count["Increment guilty_count for faulty_user_id"]
    Count --> Tier{"Which finding number?"}
    Tier -- "Findings 1 to 3" --> Warn["Auto-insert warning sanction: 'Warning n of 3'"]
    Warn --> StandingOk["User remains unrestricted (needs_sanction_review = false)"]
    Tier -- "4th finding onward" --> Flag["v_user_standing.needs_sanction_review = true"]
    Flag --> AdminReview["Admin reviews & records linked sanction on dispute_id"]
    AdminReview --> Choice{"Sanction type"}
    Choice -- "temporary_block (ends_at required)" --> BlockTemp["Restrict user until ends_at or lifted_at"]
    Choice -- "suspension" --> BlockPerm["Restrict user until lifted_at"]
    Choice -- "penalty (penalty_amount > 0)" --> Penalty["Record unpaid penalty (obligation only; no login block)"]
    BlockTemp --> Enforce["Cannot log in, cannot create/accept requests, hidden from discovery"]
    BlockPerm --> Enforce
    Enforce --> Banner["Pending/accepted campaigns show banner -> Cancel without fault; Disputed campaigns show hint to admin"]
```

---

## 4. Detailed Workflow Specification (Steps 1–7 & Escalation Prompts)

1. **Step 1 — Business Books a Creator (`pending`)**
   - Registration prerequisite: both accounts accepted platform terms (`users.terms_accepted_at IS NOT NULL`); neither party is currently restricted (`NOT is_restricted`).
   - Business submits `creator_id`, `collab_type` (`paid | barter | hybrid`), `offered_amount`, `offer_details` (brief), `message`, `terms_text`, `guidelines_version`, `guidelines_accepted: true`, and structured `items` (`>= 1` rows of `{ item_type, platform, description }`). `deadline` is NOT supplied (`NULL`).
   - Database transaction inserts `collaboration_requests` (`status = 'pending'`, `deadline = NULL`, mirrored `collab_type`, `offered_amount`, and auto-generated `deliverables` summary), inserts `agreements` (`version = 1`, `status = 'proposed'`, `proposed_by = business_user_id`, `collab_type`, `offered_amount`, `business_signed_at = now()`, `content_hash`), inserts `agreement_items`, and appends `request_created` + `agreement_proposed` (including `collab_type` and `offered_amount`) to `campaign_events`.

2. **Step 2 — Creator Responds / Agreement Negotiation (`pending` → `accepted` or `rejected`)**
   - While `request.status = 'pending'`:
     - **Sign** (`PATCH /api/requests/[id]` with `{ action: 'sign' }`): Allowed only when active agreement is `'proposed'` and neither party is restricted. Records `creator_signed_at = now()`, sets `agreements.status = 'signed'`, sets `collaboration_requests.status = 'accepted'` and `responded_at = now()`, reveals business contact details (which are shown for `status IN ('accepted', 'disputed', 'completed')` only), and logs `agreement_signed` + `request_accepted`.
     - **Request Changes** (`POST /api/requests/[id]/agreements/request-changes`): Allowed when active agreement is `'proposed'`. Creator provides a required `change_note`. Sets `agreements.status = 'changes_requested'` and keeps `collaboration_requests.status = 'pending'`. Logs `agreement_changes_requested`.
     - **Business Revises** (`POST /api/requests/[id]/agreements`): Allowed when active agreement is `'changes_requested'`. Marks current agreement `'superseded'`, inserts `version + 1` with updated `collab_type`, `offered_amount`, `terms_text`, `guidelines_version`, `items`, newly computed `content_hash`, and `business_signed_at = now()` (`NOT NULL`), mirrors `collab_type`, `offered_amount`, and `deliverables` onto `collaboration_requests`, and logs `agreement_revised` (including `collab_type` and `offered_amount`).
     - **Reject** (`PATCH /api/requests/[id]` with `{ action: 'reject' }`): Creator may reject while `pending` (from `'proposed'` or `'changes_requested'`). Sets `collaboration_requests.status = 'rejected'`, `responded_at = now()`. Logs `request_rejected`.
     - **Withdraw** (`PATCH /api/requests/[id]` with `{ action: 'cancel' }`): Business may withdraw while `pending`. Sets `collaboration_requests.status = 'cancelled'`. Logs `request_cancelled`.

3. **Step 3 — Post-Signature Immutability & Business-Set Deadline (`accepted`)**
   - Once both `business_signed_at` and `creator_signed_at` are set (`agreements.status = 'signed'`):
     - Agreement terms (`collab_type`, `offered_amount`, `terms_text`, `guidelines_version`, `content_hash`, `agreement_items`) and mirrored `collaboration_requests` fields are permanently immutable at the trigger layer.
   - Business sets `collaboration_requests.deadline` **once** (`POST /api/requests/[id]/deadline`) to a strictly future date in `Asia/Kolkata` (`deadline > (now() AT TIME ZONE 'Asia/Kolkata')::date`). Logs `deadline_set` (`occurred_at` becomes the `"Deadline set"` stage timestamp).
   - Creator deliverable submission is blocked by trigger/function until `deadline IS NOT NULL`.
   - **No-auto-action overdue & missing-deadline prompts**:
     - If `status = 'accepted'` and `(now() AT TIME ZONE 'Asia/Kolkata')::date > deadline`, the campaign displays an **`Overdue`** marker only (no automatic cancellation or penalty).
     - If `status = 'accepted'`, `deadline IS NULL`, and `now() >= agreement_signed_at + interval '7 days'`, the creator sees an **"Escalate to admin"** prompt that opens the dispute modal pre-filled with `"Deadline not set within 7 days of agreement signing"`.

4. **Step 4 — Deliverable Submission, Review & Completion (`accepted` → `completed`)**
   - Creator submits one `post_url` per `item_id` of the signed agreement (`POST /api/requests/[id]/submissions`).
   - Validation enforces:
     - Request is `accepted` and `deadline IS NOT NULL`.
     - URL starts with `https://` and host matches the item's `platform`:
       - `instagram`: `instagram.com` or `www.instagram.com`
       - `youtube`: `youtube.com`, `www.youtube.com`, `m.youtube.com`, or `youtu.be`
     - `post_url` is not currently active (`status IN ('submitted', 'approved')`) in any row (`uq_submissions_active_post_url`). After `revision_requested`, a creator **may resubmit the same `post_url`** (or submit a new one) as a new row, preserving submission history.
     - At most one active (`submitted` or `approved`) submission exists per `item_id` (`uq_submissions_active_per_item`).
   - Logs `deliverable_submitted`.
   - Business reviews each `'submitted'` row (`PATCH /api/requests/[id]/submissions/[submissionId]`):
     - **Approve**: sets `status = 'approved'`, `reviewed_at = now()`, optional `reviewer_note`. Logs `deliverable_approved`.
     - **Request Revision**: requires non-empty `reviewer_note`, sets `status = 'revision_requested'`, `reviewed_at = now()`. Logs `deliverable_revision_requested`.
   - **7-day review wait prompt**: If a `'submitted'` submission waits `>= 7 days` (`now() >= submitted_at + interval '7 days'`) while `status = 'accepted'`, the creator sees an **"Escalate to admin"** prompt that opens the dispute modal pre-filled with `"Deliverable submission awaiting business review for over 7 days"` (no automatic approval).
   - When **every** item on the signed agreement has an `'approved'` submission, business confirms completion (`PATCH /api/requests/[id]` with `{ action: 'complete' }`), setting `status = 'completed'`, logging `campaign_completed`, and unlocking mutual `reviews`.
   - **Accepted cancellation requires reason & blocks cancellation after work submission**: Cancelling an `'accepted'` campaign (`PATCH /api/requests/[id]` with `{ action: 'cancel', reason }`) requires a non-empty `reason` stored in `campaign_events.details` and increments `v_user_standing.cancelled_after_signing_count` for the cancelling actor (informational only; no automatic sanction). If **any** `deliverable_submissions` row exists for the request, `fn_cancel_request` refuses with **`409 Conflict`** and message `"work has been submitted, raise a dispute instead"` (exception: `cancel_due_to_block` via `fn_cancel_blocked_campaign` remains allowed when the counterpart is restricted).

5. **Step 5 — Disputes, 72-Hour Window & Admin Decision (`accepted` → `disputed` → `accepted | completed | cancelled`)**
   - Either party (`business` or `creator`) may raise a dispute while `collaboration_requests.status = 'accepted'` (`POST /api/requests/[id]/disputes`).
   - Inserts `disputes` row (`status = 'open'`, `raised_by`, `respondent_id`, `reason`, `evidence_urls`), transitions `collaboration_requests.status = 'disputed'`, and logs `dispute_raised`.
   - While `'disputed'`: deadline setting/modification, deliverable submissions, deliverable reviews, completion, and all user cancellations (including `"Cancel without fault"`) are frozen — disputed campaigns remain strictly under **admin resolution**.
   - Respondent has **72 hours** (`raised_at + interval '72 hours'`) to submit `respondent_statement` (`POST /api/disputes/[id]/respond`), recording `respondent_responded_at = now()` and logging `dispute_response_submitted`. Any submission after the 72-hour window is rejected with **`409 Conflict`**.
   - **Admin Arbitration** (`POST /api/admin/disputes/[id]/resolve`):
     - Allowed **only** once `respondent_responded_at IS NOT NULL` OR `now() >= raised_at + interval '72 hours'`.
     - Admin decides using the **signed agreement (`collab_type`, `offered_amount`, `terms_text`, `content_hash`), `agreement_items`, `deliverable_submissions`, and `campaign_events` timeline**, plus dispute statements/evidence and any **"counterparty restricted"** hint.
     - Admin selects `outcome`: `'resume'` (`request.status -> 'accepted'`), `'complete'` (`request.status -> 'completed'`), or `'cancel'` (`request.status -> 'cancelled'`), optional `faulty_user_id` (`raised_by`, `respondent_id`, or `NULL`), required `admin_notes`, and when `outcome = 'resume'`, an optional `new_deadline` (future `Asia/Kolkata` date).
     - `fn_resolve_dispute` updates `disputes` (`status = 'resolved', resolved_at = now(), ...`) **first**, then updates `collaboration_requests` in the same transaction so `trg_collab_request_guard` validates the transition directly against the resolved dispute (`resolved_at = now()`). If `new_deadline` is provided on `resume`, `collaboration_requests.deadline` is updated and `deadline_set_by_admin` is logged; if `deadline` was `NULL` and no `new_deadline` is provided, the business sets it once as usual. Logs `dispute_resolved`.

6. **Step 6 — Sanctions & Repeat-Offender Policy**
   - Each resolved dispute with `faulty_user_id IS NOT NULL` counts as one guilty finding in `v_user_standing.guilty_count`.
   - **Findings 1–3**: `fn_resolve_dispute` automatically inserts a `sanctions` row with `sanction_type = 'warning'`, `dispute_id`, `imposed_by = resolved_by`, and `reason = 'Warning n of 3: ...'`.
   - **Finding 4 onward (`guilty_count >= 4`)**: `v_user_standing.needs_sanction_review` becomes `true` until an admin records at least one linked sanction (`temporary_block` with `ends_at`, `suspension`, or `penalty` with `penalty_amount > 0`) referencing that `dispute_id`.
   - **Penalty semantics**: An `unpaid` `penalty` does **NOT** restrict the user by itself; it appears as a recorded obligation to the user and admins until marked `'settled'` or `'waived'`. An admin may separately impose a `temporary_block` or `suspension` with its own reason.
   - **Restriction Enforcement** (active `temporary_block` or `suspension`):
     - Restricted users **cannot log in** (`403 Forbidden`), and existing `sessions` are deleted when a blocking sanction is imposed (plus `getSession()` verifies standing).
     - Restricted users **cannot create or accept/sign requests** (enforced at both API and DB function/trigger levels).
     - Restricted creators are **hidden from discovery** (`v_creator_cards` excludes `is_restricted = true`).
     - **`pending` and `accepted`** campaigns involving a blocked user display a warning banner to the non-blocked counterpart, allowing them to **cancel without fault** via `PATCH /api/requests/[id]` with `{ action: 'cancel_due_to_block' }`. (`disputed` campaigns show a `"counterparty restricted"` hint to the admin instead.)

7. **Step 7 — Timeline Progress Bar & Markers**
   - Every campaign detail view displays a 7-stage progress bar backed by `v_campaign_progress` and `campaign_events`:
     1. **Request sent** (`request_sent_at`)
     2. **Terms proposed** (`terms_proposed_at`)
     3. **Agreement signed** (`agreement_signed_at`)
     4. **Deadline set** (`deadline_set_at`, plus `deadline` date)
     5. **Work submitted** (`work_submitted_at` once all items have active submissions)
     6. **Work approved** (`work_approved_at` once all items are approved)
     7. **Completed** (`completed_at`)
   - **Disputes appear as a marker** positioned alongside the timeline (showing `raised_at`, 72h response timestamp/due time, and `resolved_at` + outcome), and campaigns past their `Asia/Kolkata` deadline show an **`Overdue`** marker. Every reached stage displays its server-side timestamp.

---

## 5. Actor & Permission Matrix

| Action | Allowed Actor(s) | Required `request.status` | Required Sub-Conditions & Guards | Resulting State / Side Effects | Error Statuses |
|---|---|---|---|---|---|
| **Register account** | Unauthenticated visitor | N/A | `accept_terms = true` (`terms_accepted_at` set); `role IN ('business','creator')` | Creates `users` + profile + `sessions` | `400`, `403` (admin), `409` (dup email), `422` (loc) |
| **Log in** | Existing user | N/A | Valid credentials; `NOT v_user_standing.is_restricted` (`unpaid` penalty allowed) | Creates `sessions` cookie/token | `401` (creds), `403` (restricted), `429` (rate limit) |
| **Delete user (admin)** | Admin (`role='admin'`) | N/A | Not deleting self or last admin; **zero requests** (business or creator) and **zero sanctions** | Deletes `users` row (no campaign history) | `403`, `404`, `409` (`"has campaign history, use a block instead"`) |
| **Create booking + Agreement v1** | Business (`role='business'`) | New (`-> pending`) | Business & target creator not restricted; `>= 1` item; `guidelines_accepted = true`; no other `pending` pair; `deadline` omitted/`NULL` | `request=pending`, `agreement v1=proposed` (`business_signed_at NOT NULL`), items, `request_created` + `agreement_proposed` | `400`, `403` (role/restricted), `404`, `409` (dup pending) |
| **Sign agreement (`PATCH` `action='sign'`)** | Assigned Creator | `pending` | Active agreement `status = 'proposed'`; neither party restricted | `agreement=signed` (`creator_signed_at`), `request=accepted` (`responded_at`), `agreement_signed` + `request_accepted` | `403` (wrong party/restricted), `409` (wrong state) |
| **Request agreement changes** | Assigned Creator | `pending` | Active agreement `status = 'proposed'`; non-empty `change_note`; creator not restricted | `agreement=changes_requested`, `request` stays `pending`, `agreement_changes_requested` | `400`, `403`, `409` |
| **Revise agreement (`v+1`)** | Requesting Business | `pending` | Active agreement `status = 'changes_requested'`; `>= 1` item; valid `collab_type` & `offered_amount`; business not restricted | Old agreement `-> superseded`; new `v+1` `proposed` (`business_signed_at NOT NULL`), items, updates mirrored `collab_type`/`offered_amount`/`deliverables`, `agreement_revised` | `400`, `403`, `409` |
| **Reject request (`PATCH` `action='reject'`)** | Assigned Creator | `pending` | Active agreement in `'proposed'` or `'changes_requested'` | `request=rejected` (`responded_at`), `request_rejected` | `403`, `409` |
| **Withdraw pending (`PATCH` `action='cancel'`)** | Requesting Business | `pending` | Reason optional | `request=cancelled`, `request_cancelled` | `403`, `409` |
| **Set campaign deadline** | Requesting Business | `accepted` | Active agreement `'signed'`; `deadline IS NULL`; `p_deadline > (now() AT TIME ZONE 'Asia/Kolkata')::date` | Sets `request.deadline` (locked once set), `deadline_set` | `400`/`422` (past date), `403`, `409` (already set / not signed / disputed) |
| **Submit deliverable link** | Assigned Creator | `accepted` | `deadline IS NOT NULL`; `item_id` on signed agreement; no active `submitted`/`approved` row for `item_id`; `https://` matching `platform`; not active elsewhere (`uq_submissions_active_post_url`) | Inserts `deliverable_submissions` (`submitted`), `deliverable_submitted` | `400`/`422` (URL), `403`, `409` (no deadline / disputed / active URL dup / item locked) |
| **Approve / Request revision** | Requesting Business | `accepted` | Submission `status = 'submitted'`; non-empty `reviewer_note` if `revision_requested` | Updates submission (`approved` or `revision_requested`, `reviewed_at`), emits review event | `400`, `403`, `409` (disputed / already reviewed) |
| **Confirm completion (`PATCH` `action='complete'`)** | Requesting Business | `accepted` | `deadline IS NOT NULL`; all signed `agreement_items` have an `'approved'` submission | `request=completed`, `campaign_completed`, unlocks `reviews` | `403`, `409` (unapproved items / disputed) |
| **Cancel active (`PATCH` `action='cancel'`)** | Business or Creator | `accepted` | **Non-empty `reason` required**; **zero rows** in `deliverable_submissions` for the request | `request=cancelled`, `request_cancelled` (`reason` in `details`), increments `cancelled_after_signing_count` | `400` (missing reason), `403`, `409` (`"work has been submitted, raise a dispute instead"` / disputed / terminal) |
| **Cancel due to block (`PATCH` `action='cancel_due_to_block'`)** | Non-blocked Business or Creator | **`pending` or `accepted` only** | Counterpart `is_restricted = true` AND caller `is_restricted = false` *(allowed even after deliverable submission)* | `request=cancelled` without fault, `campaign_cancelled_blocked` | `403`, `409` (disputed / terminal / not blocked) |
| **Raise dispute** | Business or Creator | `accepted` | No existing `open` dispute on request; non-empty `reason`; valid `https://` evidence URLs | Inserts `disputes` (`open`), `request=disputed`, `dispute_raised` | `400`, `403`, `409` |
| **Respond to dispute** | Dispute `respondent_id` | `disputed` | Dispute `status = 'open'`; `respondent_responded_at IS NULL`; `now() <= raised_at + interval '72 hours'` | Updates `respondent_statement`, `respondent_responded_at`, `dispute_response_submitted` | `400`, `403`, **`409`** (window expired / already responded) |
| **Resolve dispute** | Admin (`role='admin'`) | `disputed` | Dispute `status = 'open'`; `respondent_responded_at IS NOT NULL OR now() >= raised_at + interval '72 hours'`; valid `outcome`, `faulty_user_id`, `admin_notes`; `new_deadline` only if `outcome='resume'` (future IST date) | Resolves dispute (`resolved_at = now()`), updates request (`accepted` / `completed` / `cancelled`), `dispute_resolved` (+ `deadline_set_by_admin` if `new_deadline`); auto-issues warning if finding `1..3` | `400`, `403`, `409` (72h not elapsed & no response) |
| **Impose / Lift / Settle sanction** | Admin (`role='admin'`) | Any / N/A | Target user exists; `ends_at` required for `temporary_block`; `penalty_amount > 0` for `penalty`; non-self-sanction check | Inserts/updates `sanctions`; revokes `sessions` if blocking; logs `audit_log` (+ `campaign_events` if `dispute_id` set) | `400`, `403`, `404`, `409` |
| **Submit review** | Business or Creator | `completed` | One review per reviewer per request | Inserts `reviews` (`trg_reviews_guard`) | `403`, `409` |

---

## 6. `campaign_events.event_type` Catalog

`campaign_events` is **strictly append-only** (`UPDATE`, `DELETE`, and `TRUNCATE` are blocked with no exemption). Every row records server-side `occurred_at = now()`, `actor_user_id`, and a structured `details` JSONB object.

| `event_type` | Actor Role | Triggering Action | Progress Stage Mapping | `details` JSONB Schema |
|---|---|---|---|---|
| `request_created` | `business` | `fn_create_campaign_request` | Stage 1: Request sent | `{ collab_type, offered_amount, deliverables_summary }` |
| `agreement_proposed` | `business` | `fn_create_campaign_request` | Stage 2: Terms proposed | `{ agreement_id, version: 1, collab_type, offered_amount, guidelines_version, content_hash, item_count }` |
| `agreement_changes_requested` | `creator` | `fn_request_agreement_changes` | Sub-step in `pending` | `{ agreement_id, version, change_note }` |
| `agreement_revised` | `business` | `fn_revise_agreement` | Stage 2: Terms proposed (updated) | `{ previous_agreement_id, previous_version, agreement_id, version, collab_type, offered_amount, guidelines_version, content_hash, item_count }` |
| `agreement_signed` | `creator` | `fn_sign_agreement` | Stage 3: Agreement signed | `{ agreement_id, version, content_hash, business_signed_at, creator_signed_at }` |
| `request_accepted` | `creator` | `fn_sign_agreement` | Stage 3 transition | `{ agreement_id, version }` |
| `request_rejected` | `creator` | `fn_respond_to_request` | Terminal exit | `{ agreement_id, version, reason? }` |
| `request_cancelled` | `business` / `creator` | `fn_cancel_request` | Terminal exit | `{ previous_status, cancelled_by_role, reason }` *(reason required when `previous_status = 'accepted'`)* |
| `campaign_cancelled_blocked` | `business` / `creator` | `fn_cancel_blocked_campaign` | Terminal exit (no fault) | `{ previous_status, blocked_user_id, sanction_id, without_fault: true }` |
| `deadline_set` | `business` | `fn_set_campaign_deadline` | Stage 4: Deadline set | `{ deadline, timezone: 'Asia/Kolkata' }` |
| `deadline_set_by_admin` | `admin` | `fn_resolve_dispute` (`outcome='resume'` with `p_new_deadline`) | Stage 4 (admin override on resume) | `{ dispute_id, previous_deadline, new_deadline, timezone: 'Asia/Kolkata' }` |
| `deliverable_submitted` | `creator` | `fn_submit_deliverable` | Stage 5: Work submitted | `{ submission_id, item_id, platform, item_type, post_url, submitted_items, total_items }` |
| `deliverable_approved` | `business` | `fn_review_deliverable` | Stage 6: Work approved | `{ submission_id, item_id, approved_items, total_items, reviewer_note? }` |
| `deliverable_revision_requested` | `business` | `fn_review_deliverable` | Delivery revision loop | `{ submission_id, item_id, reviewer_note }` |
| `campaign_completed` | `business` | `fn_complete_request` | Stage 7: Completed | `{ agreement_id, approved_items, total_items }` |
| `dispute_raised` | `business` / `creator` | `fn_raise_dispute` | Dispute marker (open) | `{ dispute_id, respondent_id, reason, evidence_count, response_due_at }` |
| `dispute_response_submitted` | `business` / `creator` | `fn_respond_to_dispute` | Dispute marker (responded) | `{ dispute_id, responded_within_window: true }` |
| `dispute_resolved` | `admin` | `fn_resolve_dispute` | Dispute marker (resolved) / Stage 7 if `complete` | `{ dispute_id, outcome, faulty_user_id, admin_notes, new_deadline? }` |
| `sanction_applied` | `admin` | `fn_resolve_dispute` (auto-warning) / `fn_impose_sanction` | Dispute / standing audit | `{ sanction_id, dispute_id, user_id, sanction_type, reason, finding_number?, ends_at?, penalty_amount? }` |

---

## 7. Planned PL/pgSQL Functions

All state-changing functions execute inside `withTransaction(userId, ...)` (setting `app.user_id` for `audit_log`), acquire row locks (`SELECT ... FOR UPDATE`) in strict order—**the `collaboration_requests` row first, then the `disputes` row** (and child rows) to prevent deadlocks—verify caller identity and restriction status, mutate rows, and append `campaign_events`.

1. **`fn_compute_agreement_hash(p_request_id INT, p_version INT, p_collab_type TEXT, p_offered_amount INT, p_terms_text TEXT, p_guidelines_version TEXT, p_items JSONB) RETURNS CHAR(64)`**
   - Deterministic `IMMUTABLE` helper building canonical JSON (including `collab_type`, `offered_amount`, `terms_text`, `guidelines_version`, and sorted `items`) and computing `encode(sha256(convert_to(..., 'UTF8')), 'hex')`.
2. **`fn_format_deliverables_summary(p_items JSONB) RETURNS TEXT`**
   - Groups structured items by `(platform, item_type)` in `sort_order` to produce the denormalized `collaboration_requests.deliverables` summary.
3. **`fn_is_user_restricted(p_user_id INT) RETURNS BOOLEAN`**
   - Returns `TRUE` **only** if `sanctions` contains an active `temporary_block` or `suspension` (`lifted_at IS NULL AND starts_at <= now() AND (ends_at IS NULL OR ends_at > now()) AND sanction_type IN ('temporary_block', 'suspension')`). Unpaid penalties do **not** return `TRUE`.
4. **`fn_create_campaign_request(p_business_user_id INT, p_creator_id INT, p_collab_type TEXT, p_offered_amount INT, p_offer_details TEXT, p_message TEXT, p_terms_text TEXT, p_guidelines_version TEXT, p_items JSONB) RETURNS collaboration_requests`**
   - Checks neither party is restricted; inserts `collaboration_requests` (`status='pending'`, `deadline=NULL`, mirrored `collab_type`/`offered_amount`/generated `deliverables`), `agreements` v1 (`proposed`, `collab_type`, `offered_amount`, `business_signed_at=now()`, `content_hash`), `agreement_items`, and events `request_created` + `agreement_proposed`.
5. **`fn_sign_agreement(p_request_id INT, p_creator_user_id INT) RETURNS collaboration_requests`**
   - Locks request and active agreement; checks creator ownership, neither party restricted, `request.status='pending'`, `agreement.status='proposed'`. Sets `agreement.creator_signed_at=now()`, `agreement.status='signed'`, `request.status='accepted'`, `request.responded_at=now()`, emits `agreement_signed` + `request_accepted`.
6. **`fn_request_agreement_changes(p_request_id INT, p_creator_user_id INT, p_change_note TEXT) RETURNS agreements`**
   - Locks request and active agreement (`status='proposed'`); checks creator ownership and non-restricted standing; sets `agreements.status='changes_requested'`, `change_note=p_change_note`; emits `agreement_changes_requested`.
7. **`fn_revise_agreement(p_request_id INT, p_business_user_id INT, p_collab_type TEXT, p_offered_amount INT, p_terms_text TEXT, p_guidelines_version TEXT, p_items JSONB) RETURNS agreements`**
   - Locks request (`status='pending'`) and active agreement (`status='changes_requested'`); checks business ownership, non-restricted standing, and `collab_type`/`offered_amount` constraints.
   - Executes in strict order: (1) marks old agreement `status='superseded'`; (2) inserts `version + 1` in `'proposed'` with `p_collab_type`, `p_offered_amount`, `business_signed_at=now()`, `content_hash`, and its `agreement_items`; then (3) updates `collaboration_requests` (`collab_type`, `offered_amount`, `deliverables`) to match the new active agreement; emits `agreement_revised` (with `collab_type` and `offered_amount`).
8. **`fn_respond_to_request(p_request_id INT, p_creator_id INT, p_action TEXT) RETURNS collaboration_requests`** *(updated)*
   - `'sign'` (and `'accept'` alias) delegates to `fn_sign_agreement`; `'reject'` transitions `pending -> rejected` with `responded_at=now()` and emits `request_rejected`.
9. **`fn_set_campaign_deadline(p_request_id INT, p_business_user_id INT, p_deadline DATE) RETURNS collaboration_requests`**
   - Locks request (`status='accepted'`); verifies business ownership, signed agreement exists, `deadline IS NULL`, and `p_deadline > (now() AT TIME ZONE 'Asia/Kolkata')::date`. Sets `deadline`, emits `deadline_set`.
10. **`fn_submit_deliverable(p_request_id INT, p_item_id INT, p_creator_user_id INT, p_post_url TEXT) RETURNS deliverable_submissions`**
    - Locks request (`status='accepted'`); verifies creator ownership, `deadline IS NOT NULL`, `item_id` belongs to signed agreement, URL matches platform domain (`https://`), and no active (`submitted` | `approved`) submission exists for `item_id` or `post_url`. Inserts `deliverable_submissions` (`submitted`), emits `deliverable_submitted`.
11. **`fn_review_deliverable(p_submission_id INT, p_business_user_id INT, p_decision TEXT, p_reviewer_note TEXT) RETURNS deliverable_submissions`**
    - Locks submission and parent request (`status='accepted'`); verifies business ownership and `submission.status='submitted'`. Sets `'approved'` or `'revision_requested'` (requiring note) + `reviewed_at=now()`, emits `deliverable_approved` or `deliverable_revision_requested`.
12. **`fn_complete_request(p_request_id INT, p_business_id INT) RETURNS collaboration_requests`** *(updated)*
    - Locks request (`status='accepted'`); verifies business ownership, `deadline IS NOT NULL`, and `COUNT(agreement_items) = COUNT(approved submissions)` on the signed agreement. Transitions to `'completed'`, emits `campaign_completed`.
13. **`fn_cancel_request(p_request_id INT, p_user_id INT, p_reason TEXT DEFAULT NULL) RETURNS collaboration_requests`** *(updated)*
    - Locks `collaboration_requests` `FOR UPDATE`; business may cancel `pending` (reason optional) or `accepted`; creator may cancel `accepted` only. **Forbids** cancellation when `status = 'disputed'`. If **any** `deliverable_submissions` row exists for `p_request_id`, refuses with `'work has been submitted, raise a dispute instead'` (mapped to `409`). **Requires non-empty `p_reason` whenever `status = 'accepted'`**. Emits `request_cancelled` with `reason` in `details`.
14. **`fn_cancel_blocked_campaign(p_request_id INT, p_user_id INT) RETURNS collaboration_requests`**
    - Locks `collaboration_requests` `FOR UPDATE`; allows the non-blocked party on a **`pending` or `accepted`** campaign (forbids `disputed`; allowed even if `deliverable_submissions` rows exist) to cancel without fault when the counterpart `fn_is_user_restricted(counterpart_user_id)` is `TRUE`; emits `campaign_cancelled_blocked`.
15. **`fn_raise_dispute(p_request_id INT, p_actor_user_id INT, p_reason TEXT, p_evidence_urls TEXT[]) RETURNS disputes`**
    - Locks request (`status='accepted'`); verifies party membership and no existing open dispute; inserts `disputes` (`open`), transitions `request.status='disputed'`, emits `dispute_raised`.
16. **`fn_respond_to_dispute(p_dispute_id INT, p_respondent_user_id INT, p_statement TEXT) RETURNS disputes`**
    - Resolves `request_id`, locks **`collaboration_requests` first** (`FOR UPDATE`), then locks **`disputes`** (`status='open'`); verifies `respondent_id = p_respondent_user_id`, `respondent_responded_at IS NULL`, and `now() <= raised_at + interval '72 hours'` (late responses fail with an error mapped to `409 Conflict`). Sets `respondent_statement`, `respondent_responded_at=now()`, emits `dispute_response_submitted`.
17. **`fn_resolve_dispute(p_dispute_id INT, p_admin_user_id INT, p_outcome TEXT, p_faulty_user_id INT, p_admin_notes TEXT, p_new_deadline DATE DEFAULT NULL) RETURNS disputes`**
    - Resolves `request_id`, locks **`collaboration_requests` first** (`FOR UPDATE`), then locks **`disputes`** (`status='open'`); verifies admin role, `respondent_responded_at IS NOT NULL OR now() >= raised_at + interval '72 hours'`, valid `outcome` (`resume | complete | cancel`), valid `faulty_user_id`, and `p_new_deadline IS NULL OR (p_outcome = 'resume' AND p_new_deadline > (now() AT TIME ZONE 'Asia/Kolkata')::date)`.
    - **First** updates `disputes` (`status = 'resolved', outcome = p_outcome, faulty_user_id = p_faulty_user_id, admin_notes = p_admin_notes, resolved_by = p_admin_user_id, resolved_at = now()`).
    - **Then** updates `collaboration_requests` (`status` mapped to `accepted` / `completed` / `cancelled`, plus `deadline = COALESCE(p_new_deadline, deadline)` when `p_outcome = 'resume'`). Because `disputes` is updated in the same transaction (`resolved_at = now()`), `trg_collab_request_guard` verifies the transition directly without any custom GUC.
    - Emits `dispute_resolved` (and `deadline_set_by_admin` if `p_new_deadline` was set).
    - If `p_faulty_user_id IS NOT NULL`, counts guilty findings for `p_faulty_user_id`: if `1 <= finding_num <= 3`, automatically inserts `'warning'` sanction (`"Warning " || finding_num || " of 3: ..."`) and emits `sanction_applied`.
18. **`fn_impose_sanction(p_user_id INT, p_admin_user_id INT, p_sanction_type TEXT, p_reason TEXT, p_dispute_id INT, p_ends_at TIMESTAMPTZ, p_penalty_amount INT) RETURNS sanctions`**
    - Verifies admin role, target non-admin user, valid type-specific fields; inserts `sanctions`; if blocking (`temporary_block | suspension`), deletes active rows in `sessions` for `p_user_id`; if `p_dispute_id IS NOT NULL`, emits `sanction_applied` on the campaign timeline.
19. **`fn_lift_sanction(p_sanction_id INT, p_admin_user_id INT, p_reason TEXT) RETURNS sanctions`** & **`fn_update_penalty_status(p_sanction_id INT, p_admin_user_id INT, p_penalty_status TEXT) RETURNS sanctions`**
    - Admin-only updates to lift an active sanction (`lifted_at = now(), lifted_by = p_admin_user_id`) or mark a `penalty` as `'settled'` / `'waived'`.

---

## 8. Planned Database Triggers

1. **`trg_collab_request_guard`** (`BEFORE INSERT OR UPDATE ON collaboration_requests`, updated):
   - On `INSERT`: enforces `NEW.status = 'pending'` and `NEW.deadline IS NULL`.
   - On `UPDATE`: enforces valid transitions:
     - `pending` -> `accepted | rejected | cancelled`
     - `accepted` -> `completed | cancelled | disputed`
     - `disputed` -> `accepted | completed | cancelled`: allowed **only** if a row in `disputes` exists for `NEW.request_id` with `status = 'resolved'`, `resolved_at = now()` (same transaction), and matching `outcome` (`resume -> accepted`, `complete -> completed`, `cancel -> cancelled`). No `app.*` GUC flag is used.
     - `rejected | completed | cancelled` -> immutable terminal states.
   - **Immutability (Request Mirror Rule)**:
     - `collab_type`, `offered_amount`, and `deliverables` may change **only while `OLD.status = 'pending' AND NEW.status = 'pending'`**, and **only to values equal to the active (`status <> 'superseded'`) agreement's** (`collab_type`, `offered_amount`, and formatted `deliverables` summary derived from its `agreement_items`), as verified directly by `trg_collab_request_guard`. Once the request leaves `pending`, `collab_type`, `offered_amount`, and `deliverables` are permanently immutable.
     - `deadline` may transition from `NULL` to a future `Asia/Kolkata` date (`> (now() AT TIME ZONE 'Asia/Kolkata')::date`) while `status = 'accepted'` and a `'signed'` agreement exists. Once `OLD.deadline IS NOT NULL`, `NEW.deadline` is immutable to the business; the **only** exception allowing `NEW.deadline IS DISTINCT FROM OLD.deadline` is an in-transaction `disputed -> accepted` transition backed by a `disputes` row with `status = 'resolved'`, `resolved_at = now()`, and `outcome = 'resume'`, where `NEW.deadline > (now() AT TIME ZONE 'Asia/Kolkata')::date`.
2. **`trg_agreements_guard`** (`BEFORE INSERT OR UPDATE OR DELETE ON agreements`):
   - Blocks `DELETE`.
   - Enforces `proposed_by` is the `business` user of `request_id`, `business_signed_at IS NOT NULL`, and `version = COALESCE(MAX(version), 0) + 1`.
   - Enforces valid transitions: `proposed -> changes_requested | signed | superseded`; `changes_requested -> superseded`.
   - Enforces complete immutability of `collab_type`, `offered_amount`, `terms_text`, `guidelines_version`, `content_hash`, `business_signed_at`, `version`, `request_id` after insert, and full row immutability once `'signed'` or `'superseded'`.
3. **`trg_agreement_items_guard`** (`BEFORE INSERT OR UPDATE OR DELETE ON agreement_items`):
   - Prevents inserting items into a `'signed'` or `'superseded'` agreement; prevents any `UPDATE` or `DELETE` on `agreement_items` onQ2.Discuss any 10 No-Code AI tools and their usage.ce created (revisions create `version + 1`).
4. **`trg_deliverable_submissions_guard`** (`BEFORE INSERT OR UPDATE ON deliverable_submissions`):
   - On `INSERT`: verifies parent request is `'accepted'`, `deadline IS NOT NULL`, `item_id` belongs to the `'signed'` agreement of `request_id`, and `post_url` matches `https://` + allowed domain for `item.platform` (`instagram.com`, `youtube.com`, `youtu.be`).
   - On `UPDATE`: freezes updates while parent request is `'disputed'`; allows only `'submitted' -> 'approved' | 'revision_requested'`; requires non-empty `reviewer_note` for `'revision_requested'`; enforces `request_id`, `item_id`, `post_url`, `submitted_at` immutability.
5. **`trg_campaign_events_append_only`** (`BEFORE UPDATE OR DELETE ON campaign_events` + **`trg_campaign_events_no_truncate`** `BEFORE TRUNCATE ON campaign_events`):
   - Unconditionally rejects **`UPDATE`**, **`DELETE`**, and **`TRUNCATE`** on `campaign_events` with **no exemption** (`RAISE EXCEPTION 'campaign_events is strictly append-only'`).
6. **`trg_disputes_guard`** (`BEFORE INSERT OR UPDATE OR DELETE ON disputes`):
   - Blocks `DELETE`; enforces request is `'accepted'` on insert and `raised_by` / `respondent_id` are the exact two parties; verifies `resolved_by` has `role = 'admin'`; enforces immutability once `OLD.status = 'resolved'`.
7. **`trg_sanctions_guard`** (`BEFORE INSERT OR UPDATE ON sanctions`) & **`trg_sanctions_revoke_sessions`** (`AFTER INSERT ON sanctions`):
   - Verifies `imposed_by` and `lifted_by` have `role = 'admin'`; verifies `dispute_id` (when set) references a `'resolved'` dispute involving `user_id`. `AFTER INSERT` deletes `sessions` for `NEW.user_id` when imposing an active `temporary_block` or `suspension`.
8. **`trg_reviews_guard`** (existing, retained):
   - Continues enforcing reviews only when `collaboration_requests.status = 'completed'`.
9. **Audit Triggers** (`AFTER INSERT OR UPDATE OR DELETE`, extending `fn_audit_trigger`):
   - Added on `agreements`, `deliverable_submissions`, `disputes`, and `sanctions`.

---

## 9. Planned Database Views

### 9.1 `v_campaign_progress`
Exposes live campaign workflow state, deliverable counts, 7 timeline stage timestamps, overdue & 7-day escalation flags, dispute markers, and counterparty restriction flags per `request_id`:
- Identity & core state: `request_id`, `business_id`, `creator_id`, `status`, `deadline`
- Active agreement: `agreement_id`, `agreement_version`, `agreement_status`, `collab_type`, `offered_amount`, `guidelines_version`, `content_hash`, `business_signed_at`, `creator_signed_at`
- Deliverable item counters: `total_items`, `submitted_items` (items whose latest submission is `submitted` or `approved`), `approved_items`, `revision_requested_items`
- **7 Stage Timestamps** (from `collaboration_requests`, `agreements`, `deliverable_submissions`, and `campaign_events`):
  1. `request_sent_at` (`cr.requested_at`)
  2. `terms_proposed_at` (`active_agreement.created_at`)
  3. `agreement_signed_at` (`signed_agreement.creator_signed_at`)
  4. `deadline_set_at` (`MAX(occurred_at)` for `event_type IN ('deadline_set', 'deadline_set_by_admin')`)
  5. `work_submitted_at` (`MAX(latest_sub.submitted_at)` when `submitted_items = total_items AND total_items > 0`, else `NULL`)
  6. `work_approved_at` (`MAX(latest_sub.reviewed_at)` when `approved_items = total_items AND total_items > 0`, else `NULL`)
  7. `completed_at` (`MAX(occurred_at)` for `campaign_completed` or `dispute_resolved` where `details->>'outcome' = 'complete'`)
- **Overdue & 7-Day Escalation Markers** (read-only flags, zero auto-actions):
  - `is_overdue` (`BOOLEAN`): `cr.status = 'accepted' AND cr.deadline IS NOT NULL AND (now() AT TIME ZONE 'Asia/Kolkata')::date > cr.deadline`
  - `can_escalate_missing_deadline` (`BOOLEAN`): `cr.status = 'accepted' AND cr.deadline IS NULL AND signed_agreement.creator_signed_at IS NOT NULL AND now() >= signed_agreement.creator_signed_at + interval '7 days'`
  - `can_escalate_unreviewed_submission` (`BOOLEAN`): `cr.status = 'accepted' AND EXISTS (SELECT 1 FROM deliverable_submissions ds WHERE ds.request_id = cr.request_id AND ds.status = 'submitted' AND now() >= ds.submitted_at + interval '7 days')`
- Dispute markers: `has_open_dispute` (`boolean`), `open_dispute_id`, `dispute_count`, `latest_dispute_status`, `latest_dispute_raised_at`, `latest_dispute_response_due_at` (`raised_at + interval '72 hours'`), `latest_dispute_responded_at`, `latest_dispute_resolved_at`, `latest_dispute_outcome`
- Counterpart restriction flags (joined from `v_user_standing`): `business_is_restricted`, `creator_is_restricted`
- Derived stage label: `current_stage` (`request_sent | terms_proposed | agreement_signed | deadline_set | work_submitted | work_approved | completed | disputed | rejected | cancelled`).

### 9.2 `v_user_standing`
One row per user summarizing disciplinary history, active restriction, post-signing cancellations, and sanction review flag:
- `user_id`, `email`, `role`
- `guilty_count` (`INT`): count of resolved `disputes` where `faulty_user_id = u.user_id`
- `warning_count` (`INT`): count of non-lifted `sanctions` where `sanction_type = 'warning'`
- `cancelled_after_signing_count` (`INT`): count of `campaign_events` where `actor_user_id = u.user_id AND event_type = 'request_cancelled' AND details->>'previous_status' = 'accepted'` *(informational only; triggers no automatic sanction)*
- `active_sanction_id` (`INT NULL`): highest-precedence currently active restriction (`suspension` > `temporary_block`)
- `active_restriction_type` (`TEXT NULL`): `'suspension'` | `'temporary_block'` | `NULL`
- `restriction_reason` (`TEXT NULL`), `restriction_starts_at` (`TIMESTAMPTZ NULL`), `restriction_ends_at` (`TIMESTAMPTZ NULL`)
- `is_restricted` (`BOOLEAN`): `TRUE` when `active_sanction_id IS NOT NULL` *(unpaid `penalty` does NOT set `is_restricted`)*
- `unpaid_penalty_count` (`INT`), `unpaid_penalty_total` (`INT`): count and INR sum of `sanction_type = 'penalty' AND penalty_status = 'unpaid' AND lifted_at IS NULL`
- `needs_sanction_review` (`BOOLEAN`): `TRUE` if any resolved guilty dispute with `ROW_NUMBER() OVER (PARTITION BY faulty_user_id ORDER BY resolved_at, dispute_id) >= 4` lacks a linked `sanctions` row where `sanction_type IN ('temporary_block', 'suspension', 'penalty')`
- `pending_review_dispute_count` (`INT`): count of 4th+ guilty findings awaiting an admin-recorded linked sanction.

### 9.3 Updates to Existing Views
- **`v_creator_cards`**: Join `v_user_standing vs ON cr.user_id = vs.user_id` and add `WHERE NOT vs.is_restricted` so restricted creators are automatically hidden from all discovery queries.
- **`v_collaborations`**: Update `WHERE cr.status IN ('accepted', 'disputed', 'completed')` so disputed active campaigns remain visible in collaboration workspaces.
- **`v_monthly_request_velocity`**: Add `disputed_count` column.
- **`v_admin_kpis`**: Add `disputed_collaborations`, `open_disputes`, `restricted_users`, and `users_needing_sanction_review`.

---

## 10. Planned Database Indexes

### 10.1 Partial Unique Indexes
- `uq_agreements_active_per_request` on `agreements (request_id) WHERE status <> 'superseded'`
- `uq_submissions_active_post_url` on `deliverable_submissions (post_url) WHERE status IN ('submitted', 'approved')`
- `uq_submissions_active_per_item` on `deliverable_submissions (item_id) WHERE status IN ('submitted', 'approved')`
- `uq_disputes_one_open_per_request` on `disputes (request_id) WHERE status = 'open'`

### 10.2 Foreign Key & Lookup Indexes
- `agreements`: `idx_agreements_request_id` `(request_id)`, `idx_agreements_proposed_by` `(proposed_by)`
- `agreement_items`: `idx_agreement_items_agreement_id` `(agreement_id)`
- `deliverable_submissions`: `idx_deliverable_submissions_request_id` `(request_id)`, `idx_deliverable_submissions_item_id` `(item_id)`, `idx_deliverable_submissions_req_status` `(request_id, status)`
- `campaign_events`: `idx_campaign_events_request_occurred` `(request_id, occurred_at ASC, event_id ASC)`, `idx_campaign_events_actor_user_id` `(actor_user_id)`, `idx_campaign_events_type` `(request_id, event_type)`, `idx_campaign_events_actor_cancelled` `(actor_user_id)` `WHERE event_type = 'request_cancelled'`
- `disputes`: `idx_disputes_request_id` `(request_id)`, `idx_disputes_raised_by` `(raised_by)`, `idx_disputes_respondent_id` `(respondent_id)`, `idx_disputes_resolved_by` `(resolved_by)`, `idx_disputes_open_raised` `(status, raised_at)` `WHERE status = 'open'`, `idx_disputes_faulty_resolved` `(faulty_user_id, resolved_at, dispute_id)` `WHERE status = 'resolved' AND faulty_user_id IS NOT NULL`
- `sanctions`: `idx_sanctions_user_id` `(user_id)`, `idx_sanctions_dispute_id` `(dispute_id)`, `idx_sanctions_imposed_by` `(imposed_by)`, `idx_sanctions_lifted_by` `(lifted_by)`, `idx_sanctions_active_user` `(user_id, starts_at, ends_at)` `WHERE lifted_at IS NULL`

---

## 11. Planned API Endpoints

### 11.1 Updated Existing Endpoints
- `POST /api/auth/register`: Require `accept_terms: true`; record `users.terms_accepted_at = now()`.
- `POST /api/auth/login` & `GET /api/auth/me` (plus `requireAuth()`): Reject restricted users (`v_user_standing.is_restricted`) with `403` and restriction metadata (`active_restriction_type`, `restriction_ends_at`, `restriction_reason`). Unpaid penalties do not block login.
- `GET /api/creators`, `GET /api/creators/featured`, `GET /api/creators/[id]`: Restricted creators excluded via `v_creator_cards`.
- `POST /api/requests`: Accept structured `items[]`, `terms_text`, `guidelines_version`, `guidelines_accepted`; reject `deadline` if provided; call `fn_create_campaign_request`.
- `GET /api/requests`, `GET /api/requests/[id]`: Return `v_campaign_progress` summary (including `is_overdue` and 7-day escalation flags), active `agreements` + `agreement_items`, `deliverable_submissions`, open/latest `disputes`, and counterpart restriction banner flags; contact details (`contact_phone`, counterparty `email` when surfaced) are revealed for `status IN ('accepted', 'disputed', 'completed')` **only** (never for `pending`, `rejected`, or `cancelled`).
- API error handling: PostgreSQL foreign-key violations (`23503`) are mapped to `409 Conflict` in the API error handler (`lib/db.ts`).
- `PATCH /api/requests/[id]`: Single lifecycle transition endpoint accepting `{ action: 'sign' | 'reject' | 'complete' | 'cancel' | 'cancel_due_to_block', reason? }` (with `'accept'` mapped to `'sign'` if needed for transition compatibility; `reason` required when cancelling an `accepted` campaign; `cancel_due_to_block` valid only in `pending` or `accepted`).
- `GET /api/collaborations`, `GET /api/collaborations/[id]`: Include `'disputed'` rows and campaign progress fields.
- `GET /api/notifications`: Compute feed from `campaign_events`, `disputes` (72h response reminders), `sanctions` (warnings `"Warning n of 3"` & unpaid penalty reminders), overdue / 7-day escalation alerts, and `reviews`.
- `GET /api/admin/dashboard`, `GET /api/admin/users`, `GET /api/admin/reports`: Include dispute metrics, restriction badges, and `v_user_standing` fields (`guilty_count`, `warning_count`, `cancelled_after_signing_count`, `unpaid_penalty_count`, `needs_sanction_review`).
- `DELETE /api/admin/users` & `DELETE /api/admin/users/[id]`: Allowed **only** if user has zero requests (business or creator) and zero sanctions; otherwise return **`409 Conflict`** with `"has campaign history, use a block instead"`.

### 11.2 New Endpoints
- `GET /api/requests/[id]/agreements` — List all agreement versions (`1..N`) with nested `agreement_items`.
- `POST /api/requests/[id]/agreements` — Business revises agreement after `changes_requested` (`fn_revise_agreement` taking `collab_type`, `offered_amount`, `terms_text`, `guidelines_version`, `items`).
- `POST /api/requests/[id]/agreements/request-changes` — Creator requests changes with `change_note` (`fn_request_agreement_changes`).
- `POST /api/requests/[id]/deadline` — Business sets future `Asia/Kolkata` `deadline` once (`fn_set_campaign_deadline`).
- `GET /api/requests/[id]/submissions` — List submissions grouped by `agreement_items`.
- `POST /api/requests/[id]/submissions` — Creator submits `post_url` for an `item_id` (`fn_submit_deliverable`).
- `PATCH /api/requests/[id]/submissions/[submissionId]` — Business approves or requests revision with `reviewer_note` (`fn_review_deliverable`).
- `GET /api/requests/[id]/timeline` — Return `v_campaign_progress` stage summary + ordered `campaign_events`.
- `GET /api/requests/[id]/disputes` & `POST /api/requests/[id]/disputes` — View disputes or raise a new dispute (`fn_raise_dispute`).
- `POST /api/disputes/[id]/respond` — Respondent submits `respondent_statement` within 72 hours (`fn_respond_to_dispute`; returns `409` after 72h).
- `GET /api/admin/disputes` — Filterable queue of `open` and `resolved` disputes with 72h SLA metadata.
- `GET /api/admin/disputes/[id]` — Full arbitration packet (request, signed agreement + `content_hash`, items, submissions, `campaign_events`, dispute details, both users' `v_user_standing`, and `"counterparty restricted"` hint when applicable).
- `POST /api/admin/disputes/[id]/resolve` — Admin sets `outcome`, `faulty_user_id`, `admin_notes`, and optional `new_deadline` when `outcome = 'resume'` (`fn_resolve_dispute`).
- `GET /api/admin/sanctions` — List sanctions & `needs_sanction_review = true` queue (`v_user_standing`).
- `POST /api/admin/sanctions` — Admin imposes `warning | temporary_block | suspension | penalty` (`fn_impose_sanction`).
- `PATCH /api/admin/sanctions/[id]` — Admin lifts a restriction (`fn_lift_sanction`) or marks penalty `settled` / `waived` (`fn_update_penalty_status`).
- `GET /api/account/standing` — Current user's `v_user_standing` (`"Warning n of 3"` & unpaid penalty obligations).

---

## 12. Planned Pages (Next.js App Router)

### 12.1 Updated Pages
- `/join`, `/register/business` — Required platform terms/guidelines acceptance checkbox (`terms_accepted_at`).
- `/login` — Clear restricted/blocked account error message with active sanction details.
- `/business/discover`, `/business/creators/[id]`, `/business/shortlist` — Restricted creators hidden from discovery; booking modal updated with dynamic deliverable item builder (`item_type`, `platform`, `description`), `terms_text`, guidelines checkbox, and **no deadline field**.
- `/business/requests`, `/creator/requests`, `/creator/collaborations` — Display `Disputed`, `Overdue`, and sub-stage badges, mirrored `deliverables` summary, and blocked-counterpart indicators.
- `/requests/[id]`, `/business/requests/[id]`, `/creator/requests/[id]` — Unified managed campaign console:
  - 7-stage progress bar with server-side timestamps, dispute markers, and **`Overdue`** badge
  - Blocked-counterpart warning banner + **Cancel without fault** action (for `pending` and `accepted` only)
  - **"Escalate to admin"** prompt when deadline is unset 7 days post-signing or submission waits 7 days for review (opens dispute modal with reason pre-filled)
  - Versioned Agreement viewer (diff/history, per-version `collab_type` & `offered_amount`, `content_hash`, Sign / Request Changes / Revise controls)
  - Post-signature future `Asia/Kolkata` Deadline setter (Business, one-time)
  - Deliverable items checklist with Creator URL submission & Business Approve / Request Revision controls
  - Accepted cancellation modal requiring a `reason`
  - Dispute drawer/panel (Raise Dispute, 72h Respondent Statement countdown & form)
  - Chronological `campaign_events` audit timeline
- `/business/dashboard`, `/creator/dashboard` — Display `"Warning n of 3"` banner, unpaid penalty obligation notices, and action-required alerts (pending signature, deadline not set, revision requested, overdue, 72h dispute response due).
- `/admin`, `/admin/users` — KPI cards for open disputes, restricted users, and `needs_sanction_review`; user table showing `guilty_count`, `warning_count`, `cancelled_after_signing_count`, restriction controls, and `409` delete protection for users with history.

### 12.2 New Pages
- `/guidelines` — The single canonical versioned GoaConnect Collaboration Guidelines page referenced by `agreements.guidelines_version` and `users.terms_accepted_at` (there is no separate `/rules` or `/terms` page).
- `/admin/disputes` — Admin dispute triage queue (`open` with 72h SLA status, `resolved` archive).
- `/admin/disputes/[id]` — Admin arbitration desk comparing signed agreement, items, submissions, and `campaign_events` side-by-side with `"counterparty restricted"` hint, optional `new_deadline` input on `resume`, and resolution controls.
- `/admin/sanctions` — Sanction review queue (`needs_sanction_review = true` from 4th+ guilty finding), active blocks/suspensions, unpaid penalties, and impose/lift/settle actions.

---

## 13. Planned Test Suite & Implementation Docs Sync

### 13.1 Test Database Reset Strategy
Because `campaign_events` strictly forbids `UPDATE`, `DELETE`, and `TRUNCATE` with no exemption, and campaign tables enforce `ON DELETE RESTRICT`, test suites **never clean up by deleting campaign or user rows**. Each SQL suite clones `goa_test` from a reference-data-only template database (`goa_test_template`), and API suites reset via template cloning (`goa_test` configured with timezone `Asia/Kolkata`).

### 13.2 72-Hour Dispute Test Time Travel
Tests verifying the 72-hour dispute window backdate `disputes.raised_at` strictly inside test scripts using PostgreSQL `SET LOCAL session_replication_role = replica;` (then resetting to `origin`) within the test setup transaction — with zero production bypass flags or parameters.

### 13.3 Schema & ERD Conformance
- **`bun run db:erd-check`** (`scripts/erd-check.ts`): Must pass across all 17 core tables, columns, PKs, and 32 non-system FKs defined in `docs/erd.eraser`.

### 13.4 In-Database Tests (`db/tests/*.sql`)
- **Updated existing files**:
  - `01_constraints_users.sql`: Verify `terms_accepted_at NOT NULL` rejects missing acceptance.
  - `06_constraints_collab_requests.sql`: Verify `deadline` defaults/allows `NULL`, `'disputed'` status allowed, `ON DELETE RESTRICT` retention enforced.
  - `08_triggers_collab_requests.sql`: Verify `deadline` cannot be set on insert or before agreement signing, can only be set once to a future `Asia/Kolkata` date, `disputed` transitions require same-transaction `resolved` dispute (`resolved_at = now()`), and `'disputed'` freezes mutations.
  - `11_functions_state_machine.sql`: Verify `fn_create_campaign_request`, `fn_sign_agreement`, `fn_request_agreement_changes`, `fn_revise_agreement` (updating `collab_type`/`offered_amount`/`deliverables`), `fn_set_campaign_deadline`, `fn_submit_deliverable`, `fn_review_deliverable`, `fn_cancel_request` (requiring reason on `accepted`), and `fn_complete_request`.
  - `13_views_validation.sql`: Verify `v_campaign_progress`, `v_user_standing` (including `cancelled_after_signing_count`), and updated views execute cleanly.
- **New SQL test files**:
  - `14_constraints_agreements_items.sql`: `UNIQUE(request_id, version)`, `uq_agreements_active_per_request`, `collab_type`/`offered_amount`/`business_signed_at NOT NULL`, `agreement_items` checks, request mirror mismatch refused.
  - `15_constraints_submissions_events.sql`: Partial unique indexes `uq_submissions_active_post_url` (allowing same-URL resubmission after `revision_requested` while blocking concurrent active duplicate) & `uq_submissions_active_per_item`, `https://` + domain checks, `campaign_events` strict no-`UPDATE`/no-`DELETE`/no-`TRUNCATE` checks.
  - `16_constraints_disputes_sanctions.sql`: `uq_disputes_one_open_per_request`, `ck_disputes_faulty_party`, `sanctions` type-specific checks (`ends_at` on `temporary_block`, `penalty_amount`/`penalty_status` on `penalty`).
  - `17_triggers_campaign_lifecycle.sql`: Agreement immutability after signing, item immutability, pre-deadline submission block, cancel after submission refused (`"work has been submitted, raise a dispute instead"`), `ON DELETE RESTRICT` retention checks.
  - `18_functions_disputes_sanctions.sql`: 72h window (using `session_replication_role = replica` for backdating), `new_deadline` + `deadline_set_by_admin` on `resume`, findings 1–3 auto-warnings, 4th finding `needs_sanction_review = true`, unpaid penalty non-blocking rule, restriction enforcement, `fn_cancel_blocked_campaign` (`pending`/`accepted` only).

### 13.5 Unit & API Integration Tests (`tests/unit/`, `tests/api/`)
- **Unit (`tests/unit/`)**: Platform URL validator, canonical `content_hash` SHA-256 determinism (including `collab_type` & `offered_amount`), `deliverables` summary formatter, `Asia/Kolkata` date checks, Zod schemas.
- **API (`tests/api/`)**:
  - `auth.test.ts` *(updated)*: Reject registration without `accept_terms`; verify restricted user gets `403` on login; verify unpaid `penalty` still permits login.
  - `admin.test.ts` *(updated)*: Verify `DELETE /api/admin/users/[id]` returns `409` with `"has campaign history, use a block instead"` when user has requests or sanctions, and succeeds for users with no history.
  - `collaboration_workflow.test.ts` *(updated)*: Full lifecycle `v1` -> `changes_requested` -> `v2` (changing `offered_amount`/items) -> `PATCH action='sign'` -> `deadline` -> `submit` -> `revision_requested` -> resubmit **same** `post_url` -> `approve` -> `PATCH action='complete'` -> `review`; plus `accepted` cancel with required `reason` updating `cancelled_after_signing_count`.
  - `disputes_and_sanctions.test.ts` *(new)*: Raise dispute -> freeze enforcement -> 72h late reply returns `409` -> early resolve after reply -> `resume` with `new_deadline` (`deadline_set_by_admin`) -> findings `1..3` warnings -> `4th` finding `needs_sanction_review` -> impose `temporary_block` -> hidden in discovery, blocked on login/booking -> counterpart cancels `pending`/`accepted` via `cancel_due_to_block` (blocked for `disputed`).

### 13.6 Playwright E2E Tests (`e2e/`)
- Update `01-business-request.spec.ts`, `02-creator-accept.spec.ts`, `03-business-complete-review.spec.ts` for structured deliverables, signing, post-sign deadline, submission, approval, and completion.
- Add `05-agreement-negotiation.spec.ts` and `06-dispute-and-sanctions.spec.ts` (including overdue badge, 7-day escalate prompt, dispute flow, warnings, block banner, and counterpart cancel without fault).

### 13.7 Documentation Updates During Implementation Work
Alongside the migrations, API routes, and UI implementation PRs (not deferred until afterwards), update:
- [docs/schema.md](schema.md)
- [docs/screen-to-table.md](screen-to-table.md)
- [api.http](../api.http)
- `docs/openapi.yaml`
- [README.md](../README.md)
- [docs/sql-demo.sql](sql-demo.sql)
- [docs/demo-script.md](demo-script.md)

---

## 14. Known Limitations

1. **Payment happens outside the platform**: `offered_amount` is a recorded contract term on `agreements` and `collaboration_requests`, not an on-platform payment or escrow transaction. GoaConnect does not process payouts, hold funds, or verify off-platform settlement.
2. **No dispute after completion**: Once a campaign reaches `completed` (either confirmed by the business or resolved by an admin with `outcome = 'complete'`), neither party can open a dispute on that request.
3. **No automatic check that a post stays live**: `deliverable_submissions.post_url` validates `https://` and platform domain syntax at submission time, but GoaConnect does not automatically poll Instagram or YouTube afterwards to verify that an approved post remains published, public, or unedited.
4. **Penalties recorded, not collected**: `sanctions` of type `'penalty'` track an owed INR amount and status (`unpaid | settled | waived`) administered manually; GoaConnect does not process payments, hold escrow, or deduct funds automatically.
5. **Guidelines text needs legal review**: Placeholder `guidelines_version` text and platform terms presented during registration and booking require formal legal review prior to production launch.
