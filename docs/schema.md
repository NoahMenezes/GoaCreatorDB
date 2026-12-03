# GoaConnect Database Schema & Data Dictionary

This document is the technical reference for the **GoaConnect** PostgreSQL 16 relational schema (migrations `001` through `007`). The canonical entity-relationship source definitions live in [docs/erd.eraser](erd.eraser) and [docs/er-diagram.eraser](er-diagram.eraser), verified continuously against live PostgreSQL via `bun run db:erd-check` ([scripts/erd-check.ts](../scripts/erd-check.ts)).

## 1. Architecture Summary

- **Engine & Extensions**: PostgreSQL 16 (`Asia/Kolkata` timezone), `citext` (case-insensitive emails), `pg_trgm` (GIN trigram search on creator names and handles).
- **Table Inventory**: **17 Core Business ERD Tables** + **3 Supporting System Tables** (`sessions`, `password_reset_tokens`, `audit_log`), plus `schema_migrations` for SQL migration tracking.
- **Database-Layer Guarantees**: **117 table/column constraints** (including named `PRIMARY KEY`, `UNIQUE`, `FOREIGN KEY`, and `CHECK` rules), **82 indexes** (covering primary keys, partial unique invariants, FKs, composite B-trees, and GIN trigram indexes), **20 triggers**, **36 custom PL/pgSQL functions** (`fn_*`), and **11 views**.
- **Campaign State & Governance**: Every booking, agreement revision, digital signature, deadline assignment, deliverable submission/review, dispute lifecycle action, and sanction executes atomically inside PL/pgSQL functions wrapped by `withTransaction(userId, ...)` ([lib/db.ts](../lib/db.ts)), setting `app.user_id` locally for audit logging (`fn_audit_trigger`) and emitting immutable entries in `campaign_events`.

---

## 2. Normalization & Deliberate Denormalization Notes

The schema satisfies **Third Normal Form (3NF)** across all 17 core tables, with explicit, trigger-enforced denormalization only where list/search performance demands it:

1. **First Normal Form (1NF)**:
   - All multi-valued attributes are decomposed into child tables: `creator_categories` (creator niches), `social_accounts` (platforms per creator), `creator_metrics` (time-series snapshots per social account), `agreement_items` (individual deliverables per agreement version), and `deliverable_submissions` (submission/review history per item).
   - Exception: `disputes.evidence_urls` stores a `TEXT[]` array of validated `https://` evidence links attached directly to a single dispute filing (`CHECK (fn_all_urls_https(evidence_urls))`), and `campaign_events.details` stores structured `JSONB` event payloads per immutable audit event.
2. **Second Normal Form (2NF)**:
   - Every composite-key bridge table (`creator_categories(creator_id, category_id)` and `shortlists(business_id, creator_id)`) contains only attributes wholly dependent on the complete composite primary key (`is_primary`, `note`, `saved_at`).
3. **Third Normal Form (3NF)**:
   - Reference geographies live in `locations` (removing `area_name -> taluka -> district` transitive dependencies from `creators` and `businesses`).
   - Category names live in `categories`, and account credentials (`email`, `password_hash`, `role`, `is_verified`) live in `users` separate from role profiles (`businesses`, `creators`).
4. **Deliberate Trigger-Enforced Denormalization**:
   - `collaboration_requests.collab_type`, `collaboration_requests.offered_amount`, and `collaboration_requests.deliverables` duplicate the active (non-`superseded`) agreement summary so creator/business list and dashboard queries avoid multi-table `agreement_items` aggregation.
   - Strict consistency is enforced in PostgreSQL by `trg_collab_request_guard`: these mirrored columns may only change while `status = 'pending'`, and must always equal the active agreement row (`fn_revise_agreement` supersedes the old agreement, inserts the new version + items, then updates the mirror fields). `agreements` and `agreement_items` remain the canonical source of truth.

---

## 3. Data Dictionary: Core Business ERD Tables (17)

### 3.1 `users`
Authentication identities, role ownership, verification status, and mandatory terms consent.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `user_id` | `INT` | NO | Identity | `users_pkey` (`PRIMARY KEY`) |
| `email` | `CITEXT` | NO | — | `uq_users_email` (`UNIQUE`) |
| `password_hash` | `TEXT` | NO | — | Bcrypt hash |
| `role` | `TEXT` | NO | — | `ck_users_role`: `'admin' \| 'business' \| 'creator'` |
| `is_verified` | `BOOLEAN` | NO | `false` | `ck_users_is_verified` |
| `terms_accepted_at` | `TIMESTAMPTZ` | NO | — | Timestamp of platform guidelines & terms consent (required at registration) |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | — |
| `updated_at` | `TIMESTAMPTZ` | NO | `now()` | Maintained by `trg_users_set_updated_at` |

### 3.2 `locations`
Goa geographic taxonomy (North Goa and South Goa talukas & areas).

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `location_id` | `INT` | NO | Identity | `locations_pkey` (`PRIMARY KEY`) |
| `area_name` | `TEXT` | NO | — | `uq_locations_area_taluka` (`UNIQUE(area_name, taluka)`) |
| `taluka` | `TEXT` | NO | — | Part of `uq_locations_area_taluka` |
| `district` | `TEXT` | NO | — | `ck_locations_district`: `'North Goa' \| 'South Goa'` |

### 3.3 `categories`
Controlled vocabulary of creator content niches.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `category_id` | `INT` | NO | Identity | `categories_pkey` (`PRIMARY KEY`) |
| `category_name` | `TEXT` | NO | — | `uq_categories_category_name` (`UNIQUE`) |

### 3.4 `businesses`
Brand and local business profiles (`1:1` with `users`).

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `business_id` | `INT` | NO | Identity | `businesses_pkey` (`PRIMARY KEY`) |
| `user_id` | `INT` | NO | — | `uq_businesses_user_id`, FK `fk_businesses_user` -> `users(user_id)` `ON DELETE CASCADE` |
| `location_id` | `INT` | NO | — | FK `fk_businesses_location` -> `locations(location_id)` `ON DELETE RESTRICT` |
| `business_name` | `TEXT` | NO | — | — |
| `industry` | `TEXT` | YES | — | — |
| `description` | `TEXT` | YES | — | — |
| `contact_phone` | `TEXT` | YES | — | Exposed to creators only on `accepted`, `disputed`, or `completed` campaigns |
| `instagram_handle` | `TEXT` | YES | — | — |

### 3.5 `creators`
Creator profiles and commercial collaboration preferences (`1:1` with `users`).

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `creator_id` | `INT` | NO | Identity | `creators_pkey` (`PRIMARY KEY`) |
| `user_id` | `INT` | NO | — | `uq_creators_user_id`, FK `fk_creators_user` -> `users(user_id)` `ON DELETE CASCADE` |
| `location_id` | `INT` | NO | — | FK `fk_creators_location` -> `locations(location_id)` `ON DELETE RESTRICT` |
| `full_name` | `TEXT` | NO | — | Indexed with GIN trigram (`idx_creators_full_name_trgm`) |
| `bio` | `TEXT` | YES | — | — |
| `accepts_barter` | `BOOLEAN` | NO | `false` | — |
| `min_paid_rate` | `INT` | NO | `0` | `ck_creators_min_paid_rate` (`>= 0`) |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | — |

### 3.6 `creator_categories`
`N:M` assignment between `creators` and `categories` with at most one primary niche.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `creator_id` | `INT` | NO | — | `pk_creator_categories` (`PRIMARY KEY`), FK -> `creators(creator_id)` `ON DELETE CASCADE` |
| `category_id` | `INT` | NO | — | `pk_creator_categories` (`PRIMARY KEY`), FK -> `categories(category_id)` `ON DELETE CASCADE` |
| `is_primary` | `BOOLEAN` | NO | `false` | Partial unique index `uq_creator_categories_primary` (`WHERE is_primary = true`) |

### 3.7 `social_accounts`
Creator platform handles (`1:N` from `creators`, max 1 per platform per creator).

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `account_id` | `INT` | NO | Identity | `social_accounts_pkey` (`PRIMARY KEY`) |
| `creator_id` | `INT` | NO | — | FK `fk_social_accounts_creator` -> `creators(creator_id)` `ON DELETE CASCADE` |
| `platform` | `TEXT` | NO | — | `ck_social_accounts_platform`: `'instagram' \| 'youtube'` |
| `handle` | `TEXT` | NO | — | GIN trigram `idx_social_accounts_handle_trgm`; `uq_social_accounts_platform_handle` `UNIQUE(platform, handle)` |
| `profile_url` | `TEXT` | YES | — | `uq_social_accounts_creator_platform` `UNIQUE(creator_id, platform)` |

### 3.8 `creator_metrics`
Time-series audience and engagement snapshots per social account.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `metric_id` | `INT` | NO | Identity | `creator_metrics_pkey` (`PRIMARY KEY`) |
| `account_id` | `INT` | NO | — | FK `fk_creator_metrics_account` -> `social_accounts(account_id)` `ON DELETE CASCADE` |
| `follower_count` | `INT` | NO | `0` | `ck_creator_metrics_counts` (`>= 0`) |
| `avg_likes` | `NUMERIC` | YES | — | `ck_creator_metrics_counts` (`IS NULL OR >= 0`) |
| `avg_views` | `NUMERIC` | YES | — | `ck_creator_metrics_counts` (`IS NULL OR >= 0`) |
| `avg_comments` | `NUMERIC` | YES | — | `ck_creator_metrics_counts` (`IS NULL OR >= 0`) |
| `engagement_rate` | `NUMERIC` | YES | — | `ck_creator_metrics_rates` (`0..100`) |
| `audience_goa_pct` | `NUMERIC` | YES | — | `ck_creator_metrics_rates` (`0..100`) |
| `data_source` | `TEXT` | NO | `'self_reported'` | `ck_creator_metrics_data_source`: `'self_reported' \| 'admin_verified'` |
| `verified_by` | `INT` | YES | — | FK `fk_creator_metrics_verified_by` -> `users(user_id)` `ON DELETE RESTRICT`; `ck_creator_metrics_verified_source`: `((data_source = 'admin_verified') = (verified_by IS NOT NULL))` |
| `recorded_at` | `TIMESTAMPTZ` | NO | `now()` | `uq_creator_metrics_account_recorded` `UNIQUE(account_id, recorded_at)` |

### 3.9 `collaboration_requests`
Campaign lifecycle anchor connecting one business and one creator.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `request_id` | `INT` | NO | Identity | `collaboration_requests_pkey` (`PRIMARY KEY`) |
| `business_id` | `INT` | NO | — | FK `fk_collab_requests_business` -> `businesses(business_id)` `ON DELETE RESTRICT` |
| `creator_id` | `INT` | NO | — | FK `fk_collab_requests_creator` -> `creators(creator_id)` `ON DELETE RESTRICT`; partial unique `uq_requests_pending_pair` `WHERE status = 'pending'` |
| `collab_type` | `TEXT` | NO | — | `ck_requests_collab_type`: `'paid' \| 'barter' \| 'hybrid'` (mirrored from active agreement) |
| `offered_amount` | `INT` | NO | `0` | `ck_requests_amount` (`>= 0`, `> 0` for `paid`/`hybrid`; mirrored from active agreement) |
| `offer_details` | `TEXT` | YES | — | — |
| `deliverables` | `TEXT` | YES | — | Auto-formatted summary of active `agreement_items` |
| `message` | `TEXT` | YES | — | Initial booking brief message |
| `status` | `TEXT` | NO | `'pending'` | `ck_requests_status`: `'pending' \| 'accepted' \| 'rejected' \| 'completed' \| 'cancelled' \| 'disputed'` |
| `requested_at` | `TIMESTAMPTZ` | NO | `now()` | — |
| `responded_at` | `TIMESTAMPTZ` | YES | — | — |
| `deadline` | `DATE` | YES | — | End of calendar day in `Asia/Kolkata`. Must be `NULL` on creation; set once by business after signing (or by admin on `disputed -> resume`) |

### 3.10 `agreements`
Versioned, hash-sealed collaboration contracts linked to `collaboration_requests`.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `agreement_id` | `INT` | NO | Identity | `agreements_pkey` (`PRIMARY KEY`) |
| `request_id` | `INT` | NO | — | FK `fk_agreements_request` -> `collaboration_requests(request_id)` `ON DELETE RESTRICT` |
| `version` | `INT` | NO | `1` | `ck_agreements_version` (`>= 1`); `uq_agreements_request_version` (`UNIQUE(request_id, version)`) |
| `proposed_by` | `INT` | NO | — | FK `fk_agreements_proposed_by` -> `users(user_id)` `ON DELETE RESTRICT` |
| `collab_type` | `TEXT` | NO | — | `ck_agreements_collab_type`: `'paid' \| 'barter' \| 'hybrid'` |
| `offered_amount` | `INT` | NO | `0` | `ck_agreements_amount` (`>= 0`, `> 0` for `paid`/`hybrid`) |
| `terms_text` | `TEXT` | NO | — | `ck_agreements_terms_nonempty` |
| `guidelines_version` | `TEXT` | NO | — | `ck_agreements_guidelines_nonempty` (e.g. `'v1.0'`) |
| `status` | `TEXT` | NO | `'proposed'` | `ck_agreements_status`: `'proposed' \| 'changes_requested' \| 'signed' \| 'superseded'`; `uq_agreements_active_per_request` ensures max one non-`superseded` row per request |
| `change_note` | `TEXT` | YES | — | `ck_agreements_change_note` (required non-empty when `status = 'changes_requested'`) |
| `business_signed_at` | `TIMESTAMPTZ` | NO | `now()` | Business proposes & pre-signs every agreement version |
| `creator_signed_at` | `TIMESTAMPTZ` | YES | — | `ck_agreements_creator_signed`: `((status = 'signed') = (creator_signed_at IS NOT NULL))` |
| `content_hash` | `CHAR(64)` | NO | — | `ck_agreements_content_hash` (`^[0-9a-f]{64}$`) computed by `fn_compute_agreement_hash` |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | — |

### 3.11 `agreement_items`
Immutable line-item deliverables belonging to a specific agreement version.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `item_id` | `INT` | NO | Identity | `agreement_items_pkey` (`PRIMARY KEY`) |
| `agreement_id` | `INT` | NO | — | FK `fk_agreement_items_agreement` -> `agreements(agreement_id)` `ON DELETE RESTRICT` |
| `item_type` | `TEXT` | NO | — | `ck_agreement_items_type`: `'reel' \| 'story' \| 'post' \| 'video' \| 'other'` |
| `platform` | `TEXT` | NO | — | `ck_agreement_items_platform`: `'instagram' \| 'youtube'` |
| `description` | `TEXT` | NO | — | `ck_agreement_items_description` (non-empty) |
| `sort_order` | `INT` | NO | `1` | `ck_agreement_items_sort_order` (`>= 1`); `uq_agreement_items_sort_order` (`UNIQUE(agreement_id, sort_order)`) |

### 3.12 `deliverable_submissions`
Creator deliverable URL proofs and business review decisions per `agreement_items` row.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `submission_id` | `INT` | NO | Identity | `deliverable_submissions_pkey` (`PRIMARY KEY`) |
| `request_id` | `INT` | NO | — | FK `fk_submissions_request` -> `collaboration_requests(request_id)` `ON DELETE RESTRICT` |
| `item_id` | `INT` | NO | — | FK `fk_submissions_item` -> `agreement_items(item_id)` `ON DELETE RESTRICT` |
| `post_url` | `TEXT` | NO | — | `ck_submissions_post_url_https`; platform URL checked by `fn_validate_deliverable_url`; partial unique `uq_submissions_active_post_url` `WHERE status IN ('submitted', 'approved')` |
| `submitted_at` | `TIMESTAMPTZ` | NO | `now()` | — |
| `status` | `TEXT` | NO | `'submitted'` | `ck_submissions_status`: `'submitted' \| 'approved' \| 'revision_requested'`; `uq_submissions_active_per_item` (`WHERE status IN ('submitted', 'approved')`) |
| `reviewed_at` | `TIMESTAMPTZ` | YES | — | `ck_submissions_reviewed_at` (null when `submitted`, non-null when reviewed) |
| `reviewer_note` | `TEXT` | YES | — | `ck_submissions_revision_note` (required non-empty on `revision_requested`) |

### 3.13 `campaign_events`
Strictly append-only (`INSERT`-only) ledger of every state change in a campaign lifecycle.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `event_id` | `INT` | NO | Identity | `campaign_events_pkey` (`PRIMARY KEY`) |
| `request_id` | `INT` | NO | — | FK `fk_campaign_events_request` -> `collaboration_requests(request_id)` `ON DELETE RESTRICT` |
| `event_type` | `TEXT` | NO | — | `ck_campaign_events_type` (19 allowed event types, see Section 5) |
| `actor_user_id` | `INT` | NO | — | FK `fk_campaign_events_actor` -> `users(user_id)` `ON DELETE RESTRICT` |
| `occurred_at` | `TIMESTAMPTZ` | NO | `now()` | Indexed with `(request_id, occurred_at, event_id)` |
| `details` | `JSONB` | NO | `'{}'::jsonb` | Structured metadata (version, hash, outcome, deadline, note, etc.) |

### 3.14 `disputes`
Formal escalations with a 72-hour respondent reply window and admin resolution controls.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `dispute_id` | `INT` | NO | Identity | `disputes_pkey` (`PRIMARY KEY`) |
| `request_id` | `INT` | NO | — | FK `fk_disputes_request` -> `collaboration_requests(request_id)` `ON DELETE RESTRICT`; `uq_disputes_one_open_per_request` (`WHERE status = 'open'`) |
| `raised_by` | `INT` | NO | — | FK `fk_disputes_raised_by` -> `users(user_id)` `ON DELETE RESTRICT` |
| `respondent_id` | `INT` | NO | — | FK `fk_disputes_respondent` -> `users(user_id)` `ON DELETE RESTRICT`; `ck_disputes_different_parties` |
| `reason` | `TEXT` | NO | — | `ck_disputes_reason_nonempty` |
| `evidence_urls` | `TEXT[]` | NO | `'{}'::text[]` | `ck_disputes_evidence_urls` (`fn_all_urls_https(evidence_urls)`) |
| `respondent_statement` | `TEXT` | YES | — | `ck_disputes_respondent_pair` (paired with `respondent_responded_at`) |
| `respondent_responded_at` | `TIMESTAMPTZ` | YES | — | Allowed within `raised_at + 72 hours` |
| `status` | `TEXT` | NO | `'open'` | `ck_disputes_status`: `'open' \| 'resolved'` |
| `outcome` | `TEXT` | YES | — | `ck_disputes_outcome`: `'resume' \| 'complete' \| 'cancel'` |
| `faulty_user_id` | `INT` | YES | — | FK `fk_disputes_faulty_user` -> `users(user_id)` `ON DELETE RESTRICT`; `ck_disputes_faulty_party` (`raised_by` or `respondent_id`) |
| `admin_notes` | `TEXT` | YES | — | Required non-empty on resolution (`ck_disputes_resolution_fields`) |
| `resolved_by` | `INT` | YES | — | FK `fk_disputes_resolved_by` -> `users(user_id)` `ON DELETE RESTRICT` |
| `raised_at` | `TIMESTAMPTZ` | NO | `now()` | — |
| `resolved_at` | `TIMESTAMPTZ` | YES | — | Verified directly by `trg_collab_request_guard` when transitioning `disputed` requests |

### 3.15 `sanctions`
Moderation ledger recording warnings, temporary blocks, suspensions, and financial penalties.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `sanction_id` | `INT` | NO | Identity | `sanctions_pkey` (`PRIMARY KEY`) |
| `user_id` | `INT` | NO | — | FK `fk_sanctions_user` -> `users(user_id)` `ON DELETE RESTRICT` |
| `dispute_id` | `INT` | YES | — | FK `fk_sanctions_dispute` -> `disputes(dispute_id)` `ON DELETE RESTRICT` |
| `sanction_type` | `TEXT` | NO | — | `ck_sanctions_type`: `'warning' \| 'temporary_block' \| 'suspension' \| 'penalty'` |
| `reason` | `TEXT` | NO | — | `ck_sanctions_reason_nonempty` |
| `starts_at` | `TIMESTAMPTZ` | NO | `now()` | — |
| `ends_at` | `TIMESTAMPTZ` | YES | — | Required on `temporary_block` (`ck_sanctions_temp_block_end`), null on `warning` (`ck_sanctions_warning_no_end`), strictly `> starts_at` (`ck_sanctions_ends_after_starts`) |
| `penalty_amount` | `INT` | YES | — | `ck_sanctions_penalty_fields`: `> 0` for `penalty`, NULL otherwise |
| `penalty_status` | `TEXT` | YES | — | `ck_sanctions_penalty_fields`: `'unpaid' \| 'settled' \| 'waived'` for `penalty`, NULL otherwise |
| `imposed_by` | `INT` | NO | — | FK `fk_sanctions_imposed_by` -> `users(user_id)` `ON DELETE RESTRICT` |
| `lifted_at` | `TIMESTAMPTZ` | YES | — | `ck_sanctions_lifted_pair`: `((lifted_at IS NULL) = (lifted_by IS NULL))` |
| `lifted_by` | `INT` | YES | — | FK `fk_sanctions_lifted_by` -> `users(user_id)` `ON DELETE RESTRICT` |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | — |

### 3.16 `reviews`
Mutual `1..5` ratings unlocked strictly after campaign completion.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `review_id` | `INT` | NO | Identity | `reviews_pkey` (`PRIMARY KEY`) |
| `request_id` | `INT` | NO | — | FK `fk_reviews_request` -> `collaboration_requests(request_id)` `ON DELETE CASCADE`; `uq_reviews_request_reviewer` |
| `reviewer_id` | `INT` | NO | — | FK `fk_reviews_reviewer` -> `users(user_id)` `ON DELETE CASCADE`; `ck_reviews_different_parties` |
| `reviewee_id` | `INT` | NO | — | FK `fk_reviews_reviewee` -> `users(user_id)` `ON DELETE CASCADE` |
| `rating` | `INT` | NO | — | `ck_reviews_rating` (`1..5`) |
| `comment` | `TEXT` | YES | — | — |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | Validated by `trg_reviews_guard` |

### 3.17 `shortlists`
Business saved-creator bookmarks (`N:M` bridge).

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `business_id` | `INT` | NO | — | `pk_shortlists` (`PRIMARY KEY`), FK -> `businesses(business_id)` `ON DELETE CASCADE` |
| `creator_id` | `INT` | NO | — | `pk_shortlists` (`PRIMARY KEY`), FK -> `creators(creator_id)` `ON DELETE CASCADE` |
| `note` | `TEXT` | YES | — | — |
| `saved_at` | `TIMESTAMPTZ` | NO | `now()` | — |

---

## 4. Data Dictionary: Supporting System Tables (3)

### 4.1 `sessions`
Active HTTP-only session tokens. Immediately purged by `trg_sanctions_revoke_sessions` upon active block/suspension.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `session_id` | `INT` | NO | Identity | `sessions_pkey` (`PRIMARY KEY`) |
| `token` | `TEXT` | NO | — | `uq_sessions_token` (`UNIQUE`) |
| `user_id` | `INT` | NO | — | FK `fk_sessions_user` -> `users(user_id)` `ON DELETE CASCADE` |
| `created_at` | `TIMESTAMPTZ` | NO | `now()` | — |
| `expires_at` | `TIMESTAMPTZ` | NO | — | — |

### 4.2 `password_reset_tokens`
Single-use hashed password reset tokens.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `token_id` | `INT` | NO | Identity | `password_reset_tokens_pkey` (`PRIMARY KEY`) |
| `user_id` | `INT` | NO | — | FK `fk_password_reset_tokens_user` -> `users(user_id)` `ON DELETE CASCADE` |
| `token_hash` | `TEXT` | NO | — | `uq_password_reset_tokens_hash` (`UNIQUE`) |
| `expires_at` | `TIMESTAMPTZ` | NO | — | — |
| `used_at` | `TIMESTAMPTZ` | YES | — | Null until redeemed |

### 4.3 `audit_log`
Centralized row-level DML audit log (`INSERT | UPDATE | DELETE`) written automatically by `fn_audit_trigger()` using `app.user_id`.

| Column | Type | Nullable | Default | Constraints / Notes |
| --- | --- | --- | --- | --- |
| `log_id` | `INT` | NO | Identity | `audit_log_pkey` (`PRIMARY KEY`) |
| `table_name` | `TEXT` | NO | — | Audited table name |
| `record_id` | `INT` | NO | — | Target primary key |
| `action` | `TEXT` | NO | — | `ck_audit_log_action`: `'INSERT' \| 'UPDATE' \| 'DELETE'` |
| `old_data` | `JSONB` | YES | — | Before-image (`NULL` on `INSERT`) |
| `new_data` | `JSONB` | YES | — | After-image (`NULL` on `DELETE`) |
| `changed_by` | `INT` | YES | — | Resolved from `current_setting('app.user_id', true)` |
| `changed_at` | `TIMESTAMPTZ` | NO | `now()` | — |

---

## 5. Campaign Event Ledger Types (`campaign_events`)

Constraint `ck_campaign_events_type` permits exactly **19 event types**:
- Booking & Agreements: `request_created`, `agreement_proposed`, `agreement_changes_requested`, `agreement_revised`, `agreement_signed`
- Lifecycle & Cancellations: `request_accepted`, `request_rejected`, `request_cancelled`, `campaign_cancelled_blocked`
- Deadlines & Deliverables: `deadline_set`, `deadline_set_by_admin`, `deliverable_submitted`, `deliverable_approved`, `deliverable_revision_requested`, `campaign_completed`
- Disputes & Sanctions: `dispute_raised`, `dispute_response_submitted`, `dispute_resolved`, `sanction_applied`

---

## 6. Triggers Catalog (20 Triggers)

| Table | Trigger Name | Timing & Event | Function | Purpose |
| --- | --- | --- | --- | --- |
| `users` | `trg_users_set_updated_at` | `BEFORE UPDATE` | `fn_set_updated_at()` | Keeps `users.updated_at` synchronized |
| `collaboration_requests` | `trg_collab_request_guard` | `BEFORE INSERT OR UPDATE` | `fn_collab_request_guard()` | Enforces state machine, `deadline IS NULL` on insert, `accepted -> disputed -> resume/complete/cancel` checked directly against resolved `disputes` (`resolved_at = now()`), and pending mirror parity against active agreement |
| `creator_metrics` | `trg_creator_metrics_admin_check` | `BEFORE INSERT OR UPDATE` | `fn_creator_metrics_admin_check()` | Ensures `verified_by` references an `admin` when `data_source = 'admin_verified'` |
| `reviews` | `trg_reviews_guard` | `BEFORE INSERT OR UPDATE` | `fn_reviews_guard()` | Restricts reviews to `completed` campaigns and valid participants |
| `agreements` | `trg_agreements_guard` | `BEFORE INSERT OR UPDATE OR DELETE` | `fn_agreements_guard()` | Locks `signed`/`superseded` versions, verifies SHA-256 `content_hash`, forbids deletes |
| `agreement_items` | `trg_agreement_items_guard` | `BEFORE INSERT OR UPDATE OR DELETE` | `fn_agreement_items_guard()` | Protects agreed deliverables from mutation or deletion |
| `deliverable_submissions` | `trg_deliverable_submissions_guard` | `BEFORE INSERT OR UPDATE` | `fn_deliverable_submissions_guard()` | Enforces platform URL host matching and submission-to-review transitions |
| `campaign_events` | `trg_campaign_events_append_only` | `BEFORE UPDATE OR DELETE` | `fn_campaign_events_append_only()` | Unconditionally blocks updates and deletes with no exemption |
| `campaign_events` | `trg_campaign_events_no_truncate` | `BEFORE TRUNCATE` (Statement) | `fn_campaign_events_append_only()` | Unconditionally blocks `TRUNCATE campaign_events` |
| `disputes` | `trg_disputes_guard` | `BEFORE INSERT OR UPDATE OR DELETE` | `fn_disputes_guard()` | Prevents deleting disputes, verifies active campaign state, 72h window/reply resolution rules |
| `sanctions` | `trg_sanctions_guard` | `BEFORE INSERT OR UPDATE` | `fn_sanctions_guard()` | Validates sanction issuer role and immutable post-imposition fields |
| `sanctions` | `trg_sanctions_revoke_sessions` | `AFTER INSERT OR UPDATE` | `fn_sanctions_revoke_sessions()` | Deletes active `sessions` immediately when a `temporary_block` or `suspension` takes effect |
| **Audited Tables (8)** | `trg_audit_*` | `AFTER INSERT OR UPDATE OR DELETE` | `fn_audit_trigger()` | Enabled on `users`, `collaboration_requests`, `creator_metrics`, `reviews`, `agreements`, `deliverable_submissions`, `disputes`, `sanctions` |

---

## 7. PL/pgSQL Functions Catalog (36 Custom `fn_*` Functions)

### 7.1 Transactional Workflow & Governance Functions
- `fn_create_campaign_request(p_business_user_id INT, p_creator_id INT, p_collab_type TEXT, p_offered_amount INT, p_offer_details TEXT, p_message TEXT, p_terms_text TEXT, p_guidelines_version TEXT, p_items JSONB) -> collaboration_requests`
- `fn_sign_agreement(p_request_id INT, p_creator_user_id INT) -> collaboration_requests`
- `fn_request_agreement_changes(p_request_id INT, p_creator_user_id INT, p_change_note TEXT) -> agreements`
- `fn_revise_agreement(p_request_id INT, p_business_user_id INT, p_collab_type TEXT, p_offered_amount INT, p_terms_text TEXT, p_guidelines_version TEXT, p_items JSONB) -> agreements`
- `fn_respond_to_request(p_request_id INT, p_creator_id INT, p_action TEXT) -> collaboration_requests`
- `fn_set_campaign_deadline(p_request_id INT, p_business_user_id INT, p_deadline DATE) -> collaboration_requests`
- `fn_submit_deliverable(p_request_id INT, p_item_id INT, p_creator_user_id INT, p_post_url TEXT) -> deliverable_submissions`
- `fn_review_deliverable(p_submission_id INT, p_business_user_id INT, p_decision TEXT, p_reviewer_note TEXT) -> deliverable_submissions`
- `fn_complete_request(p_request_id INT, p_business_id INT) -> collaboration_requests`
- `fn_cancel_request(p_request_id INT, p_user_id INT, p_reason TEXT) -> collaboration_requests`
- `fn_cancel_blocked_campaign(p_request_id INT, p_user_id INT) -> collaboration_requests`
- `fn_raise_dispute(p_request_id INT, p_actor_user_id INT, p_reason TEXT, p_evidence_urls TEXT[]) -> disputes`
- `fn_respond_to_dispute(p_dispute_id INT, p_respondent_user_id INT, p_statement TEXT) -> disputes`
- `fn_resolve_dispute(p_dispute_id INT, p_admin_user_id INT, p_outcome TEXT, p_faulty_user_id INT, p_admin_notes TEXT, p_new_deadline DATE) -> disputes`
- `fn_impose_sanction(p_user_id INT, p_admin_user_id INT, p_sanction_type TEXT, p_reason TEXT, p_dispute_id INT, p_ends_at TIMESTAMPTZ, p_penalty_amount INT) -> sanctions`
- `fn_lift_sanction(p_sanction_id INT, p_admin_user_id INT, p_reason TEXT) -> sanctions`
- `fn_update_penalty_status(p_sanction_id INT, p_admin_user_id INT, p_penalty_status TEXT) -> sanctions`
- `fn_trust_score(p_user_id INT) -> INT`

### 7.2 Validation, Hash, Standing & Trigger Helper Functions
- `fn_all_urls_https(p_urls TEXT[]) -> BOOLEAN`
- `fn_normalize_agreement_items(p_items JSONB) -> JSONB`
- `fn_compute_agreement_hash(p_request_id INT, p_version INT, p_collab_type TEXT, p_offered_amount INT, p_terms_text TEXT, p_guidelines_version TEXT, p_items JSONB) -> CHAR(64)`
- `fn_format_deliverables_summary(p_items JSONB) -> TEXT`
- `fn_validate_deliverable_url(p_platform TEXT, p_post_url TEXT) -> BOOLEAN`
- `fn_is_user_restricted(p_user_id INT) -> BOOLEAN`
- Trigger functions (12): `fn_set_updated_at`, `fn_audit_trigger`, `fn_collab_request_guard`, `fn_creator_metrics_admin_check`, `fn_reviews_guard`, `fn_agreements_guard`, `fn_agreement_items_guard`, `fn_deliverable_submissions_guard`, `fn_campaign_events_append_only`, `fn_disputes_guard`, `fn_sanctions_guard`, `fn_sanctions_revoke_sessions`.

---

## 8. Database Views (11)

| View | Role / Purpose | Key Columns Exposed |
| --- | --- | --- |
| `v_user_standing` | Moderation & user governance standing | `guilty_count`, `warning_count`, `cancelled_after_signing_count`, `active_sanction_id`, `active_restriction_type`, `is_restricted`, `unpaid_penalty_count`, `unpaid_penalty_total`, `needs_sanction_review`, `pending_review_dispute_count` |
| `v_campaign_progress` | Canonical campaign stage & escalation monitor | `current_stage`, `agreement_version`, `content_hash`, 9 timestamps (`request_sent_at`..`cancelled_at`), `total_items`/`submitted_items`/`approved_items`/`revision_requested_items`, `is_overdue`, `can_escalate_missing_deadline`, `can_escalate_unreviewed_submission`, `latest_dispute_*`, party restriction flags |
| `v_admin_kpis` | Admin executive metrics snapshot | `total_users`, `total_creators`, `total_businesses`, `verified_users`, `pending_requests`, `active_collaborations`, `completed_collaborations`, `total_completed_deal_volume`, `platform_avg_rating`, `total_audit_entries`, `disputed_collaborations`, `open_disputes`, `restricted_users`, `users_needing_sanction_review` |
| `v_creator_latest_metrics` | Latest time-series snapshot per social account | `DISTINCT ON (account_id) ... ORDER BY account_id, recorded_at DESC` |
| `v_creator_cards` | Discovery directory card projection | Creator details, location, `categories` JSONB, `primary_category`, `total_followers`, `avg_engagement_rate`, `avg_rating`, `review_count`, verified flags |
| `v_collaborations` | Active/disputed/completed engagements | Joined request, business, creator, and locations for `status IN ('accepted', 'disputed', 'completed')` |
| `v_category_distribution` | Niche popularity breakdown | `creator_count`, `primary_creator_count`, `pct_of_creators` |
| `v_taluka_stats` | Taluka & district analytics | `creator_count`, `business_count`, `avg_offered_amount`, `top_category` |
| `v_monthly_request_velocity` | Monthly request status trends (`Asia/Kolkata`) | `month`, `total_requests`, `pending_count`..`cancelled_count`, `disputed_count`, deal volumes |
| `v_top_creators` | Creator leaderboard | `completed_deals`, `total_earned`, `avg_rating`, `review_count` |
| `v_top_businesses` | Business leaderboard | `completed_deals`, `total_spent`, `avg_rating`, `review_count` |

---

## 9. Indexing Strategy (82 Total Indexes)

Beyond all 21 primary key indexes and 12 `UNIQUE` constraint indexes:

- **Critical Partial Unique Indexes (Workflow Invariants)**:
  - `uq_creator_categories_primary` on `creator_categories(creator_id) WHERE is_primary = true`
  - `uq_requests_pending_pair` on `collaboration_requests(business_id, creator_id) WHERE status = 'pending'`
  - `uq_agreements_active_per_request` on `agreements(request_id) WHERE status <> 'superseded'`
  - `uq_submissions_active_per_item` on `deliverable_submissions(item_id) WHERE status IN ('submitted', 'approved')`
  - `uq_submissions_active_post_url` on `deliverable_submissions(post_url) WHERE status IN ('submitted', 'approved')` (prevents sharing an active URL across campaigns while allowing resubmission after `revision_requested`)
  - `uq_disputes_one_open_per_request` on `disputes(request_id) WHERE status = 'open'`
- **Filtered / Partial Operational Indexes**:
  - `idx_disputes_open_raised` (`disputes(status, raised_at) WHERE status = 'open'`)
  - `idx_disputes_faulty_resolved` (`disputes(faulty_user_id, resolved_at, dispute_id) WHERE status = 'resolved' AND faulty_user_id IS NOT NULL`)
  - `idx_sanctions_active_user` (`sanctions(user_id, starts_at, ends_at) WHERE lifted_at IS NULL`)
  - `idx_campaign_events_actor_cancelled` (`campaign_events(actor_user_id) WHERE event_type = 'request_cancelled'`)
- **GIN Trigram Indexes**:
  - `idx_creators_full_name_trgm` on `creators USING gin (full_name gin_trgm_ops)`
  - `idx_social_accounts_handle_trgm` on `social_accounts USING gin (handle gin_trgm_ops)`
- **Composite & Foreign-Key B-Tree Indexes**:
  - Timeline & submission lookups: `idx_campaign_events_request_occurred`, `idx_campaign_events_type`, `idx_deliverable_submissions_req_status`
  - Creator/business request queues: `idx_collab_requests_business_status`, `idx_collab_requests_creator_status`, `idx_creator_metrics_account_recorded_desc`
  - All foreign keys and audit log keys (`idx_audit_log_table_record`, `idx_audit_log_changed_by`, etc.).
