-- Migration: 005_campaign_workflow_schema.sql
-- Description: Managed campaign workflow schema extensions:
--   - Asia/Kolkata timezone configuration
--   - users.terms_accepted_at NOT NULL
--   - collaboration_requests status ('disputed'), nullable deadline, ON DELETE RESTRICT
--   - New tables: agreements, agreement_items, deliverable_submissions,
--                 campaign_events, disputes, sanctions
--   - Named CHECK/UNIQUE/FK constraints, partial unique indexes, and lookup indexes

-- 1. Configure database & session timezone to Asia/Kolkata
DO $$
BEGIN
  EXECUTE format('ALTER DATABASE %I SET timezone TO %L', current_database(), 'Asia/Kolkata');
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'Insufficient privilege to ALTER DATABASE timezone; using session timezone Asia/Kolkata';
END $$;

SET TIME ZONE 'Asia/Kolkata';

-- 2. Extend users with required terms_accepted_at
ALTER TABLE users
  ADD COLUMN terms_accepted_at TIMESTAMPTZ;

UPDATE users
SET terms_accepted_at = created_at
WHERE terms_accepted_at IS NULL;

ALTER TABLE users
  ALTER COLUMN terms_accepted_at SET NOT NULL;

-- 3. Extend collaboration_requests (nullable deadline, 'disputed' status, ON DELETE RESTRICT)
ALTER TABLE collaboration_requests
  DROP CONSTRAINT fk_collab_requests_business,
  DROP CONSTRAINT fk_collab_requests_creator,
  DROP CONSTRAINT ck_requests_status;

ALTER TABLE collaboration_requests
  ADD CONSTRAINT fk_collab_requests_business
    FOREIGN KEY (business_id) REFERENCES businesses(business_id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_collab_requests_creator
    FOREIGN KEY (creator_id) REFERENCES creators(creator_id) ON DELETE RESTRICT,
  ADD CONSTRAINT ck_requests_status
    CHECK (status IN ('pending', 'accepted', 'rejected', 'completed', 'cancelled', 'disputed')),
  ALTER COLUMN deadline DROP NOT NULL;

-- 4. Helper for CHECK constraint on disputes.evidence_urls (all non-null https:// URLs)
CREATE OR REPLACE FUNCTION fn_all_urls_https(p_urls TEXT[])
RETURNS BOOLEAN AS $$
  SELECT COALESCE(bool_and(u IS NOT NULL AND u ~* '^https://[^[:space:]]+\.[^[:space:]]+'), true)
  FROM unnest(COALESCE(p_urls, '{}'::text[])) AS u;
$$ LANGUAGE sql IMMUTABLE;

-- 5. agreements (versioned contracts with commercial snapshot & content hash)
CREATE TABLE agreements (
  agreement_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id INT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  proposed_by INT NOT NULL,
  collab_type TEXT NOT NULL,
  offered_amount INT NOT NULL DEFAULT 0,
  terms_text TEXT NOT NULL,
  guidelines_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed',
  change_note TEXT,
  business_signed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  creator_signed_at TIMESTAMPTZ,
  content_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_agreements_request
    FOREIGN KEY (request_id) REFERENCES collaboration_requests(request_id) ON DELETE RESTRICT,
  CONSTRAINT fk_agreements_proposed_by
    FOREIGN KEY (proposed_by) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT uq_agreements_request_version UNIQUE (request_id, version),
  CONSTRAINT ck_agreements_version CHECK (version >= 1),
  CONSTRAINT ck_agreements_collab_type CHECK (collab_type IN ('paid', 'barter', 'hybrid')),
  CONSTRAINT ck_agreements_amount CHECK (
    offered_amount >= 0 AND (collab_type NOT IN ('paid', 'hybrid') OR offered_amount > 0)
  ),
  CONSTRAINT ck_agreements_terms_nonempty CHECK (length(trim(terms_text)) > 0),
  CONSTRAINT ck_agreements_guidelines_nonempty CHECK (length(trim(guidelines_version)) > 0),
  CONSTRAINT ck_agreements_status CHECK (status IN ('proposed', 'changes_requested', 'signed', 'superseded')),
  CONSTRAINT ck_agreements_change_note CHECK (
    status <> 'changes_requested' OR (change_note IS NOT NULL AND length(trim(change_note)) > 0)
  ),
  CONSTRAINT ck_agreements_creator_signed CHECK (
    (status = 'signed') = (creator_signed_at IS NOT NULL)
  ),
  CONSTRAINT ck_agreements_content_hash CHECK (content_hash ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX uq_agreements_active_per_request
  ON agreements (request_id)
  WHERE status <> 'superseded';

-- 6. agreement_items (one item = one link to deliver)
CREATE TABLE agreement_items (
  item_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agreement_id INT NOT NULL,
  item_type TEXT NOT NULL,
  platform TEXT NOT NULL,
  description TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 1,
  CONSTRAINT fk_agreement_items_agreement
    FOREIGN KEY (agreement_id) REFERENCES agreements(agreement_id) ON DELETE RESTRICT,
  CONSTRAINT ck_agreement_items_type CHECK (item_type IN ('reel', 'story', 'post', 'video', 'other')),
  CONSTRAINT ck_agreement_items_platform CHECK (platform IN ('instagram', 'youtube')),
  CONSTRAINT ck_agreement_items_description CHECK (length(trim(description)) > 0),
  CONSTRAINT ck_agreement_items_sort_order CHECK (sort_order >= 1),
  CONSTRAINT uq_agreement_items_sort_order UNIQUE (agreement_id, sort_order)
);

-- 7. deliverable_submissions (submitted post links & review decisions)
CREATE TABLE deliverable_submissions (
  submission_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id INT NOT NULL,
  item_id INT NOT NULL,
  post_url TEXT NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'submitted',
  reviewed_at TIMESTAMPTZ,
  reviewer_note TEXT,
  CONSTRAINT fk_submissions_request
    FOREIGN KEY (request_id) REFERENCES collaboration_requests(request_id) ON DELETE RESTRICT,
  CONSTRAINT fk_submissions_item
    FOREIGN KEY (item_id) REFERENCES agreement_items(item_id) ON DELETE RESTRICT,
  CONSTRAINT ck_submissions_post_url_https CHECK (post_url ~* '^https://[^[:space:]]+$'),
  CONSTRAINT ck_submissions_status CHECK (status IN ('submitted', 'approved', 'revision_requested')),
  CONSTRAINT ck_submissions_reviewed_at CHECK (
    (status = 'submitted' AND reviewed_at IS NULL) OR
    (status IN ('approved', 'revision_requested') AND reviewed_at IS NOT NULL)
  ),
  CONSTRAINT ck_submissions_revision_note CHECK (
    status <> 'revision_requested' OR (reviewer_note IS NOT NULL AND length(trim(reviewer_note)) > 0)
  )
);

CREATE UNIQUE INDEX uq_submissions_active_post_url
  ON deliverable_submissions (post_url)
  WHERE status IN ('submitted', 'approved');

CREATE UNIQUE INDEX uq_submissions_active_per_item
  ON deliverable_submissions (item_id)
  WHERE status IN ('submitted', 'approved');

-- 8. campaign_events (strictly append-only timeline)
CREATE TABLE campaign_events (
  event_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id INT NOT NULL,
  event_type TEXT NOT NULL,
  actor_user_id INT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT fk_campaign_events_request
    FOREIGN KEY (request_id) REFERENCES collaboration_requests(request_id) ON DELETE RESTRICT,
  CONSTRAINT fk_campaign_events_actor
    FOREIGN KEY (actor_user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT ck_campaign_events_type CHECK (event_type IN (
    'request_created',
    'agreement_proposed',
    'agreement_changes_requested',
    'agreement_revised',
    'agreement_signed',
    'request_accepted',
    'request_rejected',
    'request_cancelled',
    'campaign_cancelled_blocked',
    'deadline_set',
    'deadline_set_by_admin',
    'deliverable_submitted',
    'deliverable_approved',
    'deliverable_revision_requested',
    'campaign_completed',
    'dispute_raised',
    'dispute_response_submitted',
    'dispute_resolved',
    'sanction_applied'
  ))
);

-- 9. disputes (72h response window & admin arbitration)
CREATE TABLE disputes (
  dispute_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id INT NOT NULL,
  raised_by INT NOT NULL,
  respondent_id INT NOT NULL,
  reason TEXT NOT NULL,
  evidence_urls TEXT[] NOT NULL DEFAULT '{}',
  respondent_statement TEXT,
  respondent_responded_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'open',
  outcome TEXT,
  faulty_user_id INT,
  admin_notes TEXT,
  resolved_by INT,
  raised_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  CONSTRAINT fk_disputes_request
    FOREIGN KEY (request_id) REFERENCES collaboration_requests(request_id) ON DELETE RESTRICT,
  CONSTRAINT fk_disputes_raised_by
    FOREIGN KEY (raised_by) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_disputes_respondent
    FOREIGN KEY (respondent_id) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_disputes_faulty_user
    FOREIGN KEY (faulty_user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_disputes_resolved_by
    FOREIGN KEY (resolved_by) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT ck_disputes_reason_nonempty CHECK (length(trim(reason)) > 0),
  CONSTRAINT ck_disputes_evidence_urls CHECK (fn_all_urls_https(evidence_urls)),
  CONSTRAINT ck_disputes_different_parties CHECK (raised_by <> respondent_id),
  CONSTRAINT ck_disputes_respondent_pair CHECK (
    (respondent_statement IS NULL AND respondent_responded_at IS NULL) OR
    (respondent_statement IS NOT NULL AND length(trim(respondent_statement)) > 0 AND respondent_responded_at IS NOT NULL)
  ),
  CONSTRAINT ck_disputes_status CHECK (status IN ('open', 'resolved')),
  CONSTRAINT ck_disputes_outcome CHECK (outcome IS NULL OR outcome IN ('resume', 'complete', 'cancel')),
  CONSTRAINT ck_disputes_faulty_party CHECK (faulty_user_id IS NULL OR faulty_user_id IN (raised_by, respondent_id)),
  CONSTRAINT ck_disputes_resolution_fields CHECK (
    (status = 'open' AND outcome IS NULL AND resolved_by IS NULL AND resolved_at IS NULL AND faulty_user_id IS NULL) OR
    (status = 'resolved' AND outcome IS NOT NULL AND resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND admin_notes IS NOT NULL AND length(trim(admin_notes)) > 0)
  )
);

CREATE UNIQUE INDEX uq_disputes_one_open_per_request
  ON disputes (request_id)
  WHERE status = 'open';

-- 10. sanctions (warnings, blocks, suspensions, penalties)
CREATE TABLE sanctions (
  sanction_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id INT NOT NULL,
  dispute_id INT,
  sanction_type TEXT NOT NULL,
  reason TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at TIMESTAMPTZ,
  penalty_amount INT,
  penalty_status TEXT,
  imposed_by INT NOT NULL,
  lifted_at TIMESTAMPTZ,
  lifted_by INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fk_sanctions_user
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_sanctions_dispute
    FOREIGN KEY (dispute_id) REFERENCES disputes(dispute_id) ON DELETE RESTRICT,
  CONSTRAINT fk_sanctions_imposed_by
    FOREIGN KEY (imposed_by) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT fk_sanctions_lifted_by
    FOREIGN KEY (lifted_by) REFERENCES users(user_id) ON DELETE RESTRICT,
  CONSTRAINT ck_sanctions_type CHECK (sanction_type IN ('warning', 'temporary_block', 'suspension', 'penalty')),
  CONSTRAINT ck_sanctions_reason_nonempty CHECK (length(trim(reason)) > 0),
  CONSTRAINT ck_sanctions_ends_after_starts CHECK (ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT ck_sanctions_temp_block_end CHECK (sanction_type <> 'temporary_block' OR ends_at IS NOT NULL),
  CONSTRAINT ck_sanctions_warning_no_end CHECK (sanction_type <> 'warning' OR ends_at IS NULL),
  CONSTRAINT ck_sanctions_penalty_fields CHECK (
    (sanction_type = 'penalty' AND penalty_amount IS NOT NULL AND penalty_amount > 0 AND penalty_status IS NOT NULL AND penalty_status IN ('unpaid', 'settled', 'waived')) OR
    (sanction_type <> 'penalty' AND penalty_amount IS NULL AND penalty_status IS NULL)
  ),
  CONSTRAINT ck_sanctions_lifted_pair CHECK ((lifted_at IS NULL) = (lifted_by IS NULL))
);

-- 11. Foreign Key & Operational Lookup Indexes
CREATE INDEX idx_agreements_request_id ON agreements (request_id);
CREATE INDEX idx_agreements_proposed_by ON agreements (proposed_by);

CREATE INDEX idx_agreement_items_agreement_id ON agreement_items (agreement_id);

CREATE INDEX idx_deliverable_submissions_request_id ON deliverable_submissions (request_id);
CREATE INDEX idx_deliverable_submissions_item_id ON deliverable_submissions (item_id);
CREATE INDEX idx_deliverable_submissions_req_status ON deliverable_submissions (request_id, status);

CREATE INDEX idx_campaign_events_request_occurred ON campaign_events (request_id, occurred_at ASC, event_id ASC);
CREATE INDEX idx_campaign_events_actor_user_id ON campaign_events (actor_user_id);
CREATE INDEX idx_campaign_events_type ON campaign_events (request_id, event_type);
CREATE INDEX idx_campaign_events_actor_cancelled
  ON campaign_events (actor_user_id)
  WHERE event_type = 'request_cancelled';

CREATE INDEX idx_disputes_request_id ON disputes (request_id);
CREATE INDEX idx_disputes_raised_by ON disputes (raised_by);
CREATE INDEX idx_disputes_respondent_id ON disputes (respondent_id);
CREATE INDEX idx_disputes_resolved_by ON disputes (resolved_by);
CREATE INDEX idx_disputes_open_raised
  ON disputes (status, raised_at)
  WHERE status = 'open';
CREATE INDEX idx_disputes_faulty_resolved
  ON disputes (faulty_user_id, resolved_at, dispute_id)
  WHERE status = 'resolved' AND faulty_user_id IS NOT NULL;

CREATE INDEX idx_sanctions_user_id ON sanctions (user_id);
CREATE INDEX idx_sanctions_dispute_id ON sanctions (dispute_id);
CREATE INDEX idx_sanctions_imposed_by ON sanctions (imposed_by);
CREATE INDEX idx_sanctions_lifted_by ON sanctions (lifted_by);
CREATE INDEX idx_sanctions_active_user
  ON sanctions (user_id, starts_at, ends_at)
  WHERE lifted_at IS NULL;
