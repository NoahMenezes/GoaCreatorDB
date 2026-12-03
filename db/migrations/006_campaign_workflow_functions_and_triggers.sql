-- Migration: 006_campaign_workflow_functions_and_triggers.sql
-- Description: PL/pgSQL helpers, triggers, audit extensions, and transactional state-machine functions

-- ============================================================================
-- 1. Pure Helpers: Items Normalization, SHA-256 Content Hash, Deliverables Summary, URL & Restriction Checks
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_normalize_agreement_items(p_items JSONB)
RETURNS JSONB AS $$
DECLARE
  v_elem JSONB;
  v_idx INT := 0;
  v_sort INT;
  v_type TEXT;
  v_platform TEXT;
  v_desc TEXT;
  v_used_orders INT[] := '{}';
  v_rows JSONB;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) < 1 THEN
    RAISE EXCEPTION 'At least one structured agreement item is required';
  END IF;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_idx := v_idx + 1;
    IF jsonb_typeof(v_elem) <> 'object' THEN
      RAISE EXCEPTION 'Each agreement item must be a JSON object';
    END IF;

    v_type := lower(trim(COALESCE(v_elem->>'item_type', '')));
    v_platform := lower(trim(COALESCE(v_elem->>'platform', '')));
    v_desc := trim(COALESCE(v_elem->>'description', ''));
    v_sort := COALESCE(NULLIF(trim(COALESCE(v_elem->>'sort_order', '')), '')::INT, v_idx);

    IF v_type NOT IN ('reel', 'story', 'post', 'video', 'other') THEN
      RAISE EXCEPTION 'Invalid item_type: %', v_type;
    END IF;
    IF v_platform NOT IN ('instagram', 'youtube') THEN
      RAISE EXCEPTION 'Invalid platform: %', v_platform;
    END IF;
    IF length(v_desc) = 0 THEN
      RAISE EXCEPTION 'Agreement item description cannot be empty';
    END IF;
    IF v_sort < 1 THEN
      RAISE EXCEPTION 'Agreement item sort_order must be >= 1';
    END IF;
    IF v_sort = ANY(v_used_orders) THEN
      RAISE EXCEPTION 'Duplicate agreement item sort_order: %', v_sort;
    END IF;

    v_used_orders := array_append(v_used_orders, v_sort);
  END LOOP;

  SELECT jsonb_agg(
    jsonb_build_object(
      'sort_order', COALESCE(NULLIF(trim(COALESCE(t.elem->>'sort_order', '')), '')::INT, t.ord::INT),
      'item_type', lower(trim(t.elem->>'item_type')),
      'platform', lower(trim(t.elem->>'platform')),
      'description', trim(t.elem->>'description')
    )
    ORDER BY COALESCE(NULLIF(trim(COALESCE(t.elem->>'sort_order', '')), '')::INT, t.ord::INT) ASC
  )
  INTO v_rows
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS t(elem, ord);

  RETURN v_rows;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION fn_compute_agreement_hash(
  p_request_id INT,
  p_version INT,
  p_collab_type TEXT,
  p_offered_amount INT,
  p_terms_text TEXT,
  p_guidelines_version TEXT,
  p_items JSONB
)
RETURNS CHAR(64) AS $$
DECLARE
  v_payload JSONB;
BEGIN
  v_payload := jsonb_build_object(
    'request_id', p_request_id,
    'version', p_version,
    'collab_type', p_collab_type,
    'offered_amount', p_offered_amount,
    'terms_text', trim(p_terms_text),
    'guidelines_version', trim(p_guidelines_version),
    'items', p_items
  );
  RETURN encode(sha256(convert_to(v_payload::TEXT, 'UTF8')), 'hex');
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION fn_format_deliverables_summary(p_items JSONB)
RETURNS TEXT AS $$
DECLARE
  v_summary TEXT;
BEGIN
  WITH grouped AS (
    SELECT
      elem->>'platform' AS platform,
      elem->>'item_type' AS item_type,
      COUNT(*)::INT AS cnt,
      MIN((elem->>'sort_order')::INT) AS first_order
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY elem->>'platform', elem->>'item_type'
  )
  SELECT string_agg(
    format(
      '%s %s %s',
      cnt,
      CASE platform WHEN 'instagram' THEN 'Instagram' WHEN 'youtube' THEN 'YouTube' ELSE initcap(platform) END,
      CASE
        WHEN cnt = 1 THEN
          CASE item_type
            WHEN 'reel' THEN 'Reel'
            WHEN 'story' THEN 'Story'
            WHEN 'post' THEN 'Post'
            WHEN 'video' THEN 'Video'
            ELSE 'Deliverable'
          END
        ELSE
          CASE item_type
            WHEN 'reel' THEN 'Reels'
            WHEN 'story' THEN 'Stories'
            WHEN 'post' THEN 'Posts'
            WHEN 'video' THEN 'Videos'
            ELSE 'Deliverables'
          END
      END
    ),
    ', ' ORDER BY first_order ASC
  )
  INTO v_summary
  FROM grouped;

  RETURN COALESCE(v_summary, '');
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION fn_validate_deliverable_url(p_platform TEXT, p_post_url TEXT)
RETURNS BOOLEAN AS $$
BEGIN
  IF p_post_url IS NULL OR p_post_url !~* '^https://[^[:space:]]+$' THEN
    RETURN FALSE;
  END IF;

  IF p_platform = 'instagram' THEN
    RETURN p_post_url ~* '^https://(www\.)?instagram\.com/[^[:space:]]+';
  ELSIF p_platform = 'youtube' THEN
    RETURN p_post_url ~* '^https://((www\.|m\.)?youtube\.com|youtu\.be)/[^[:space:]]+';
  END IF;

  RETURN FALSE;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION fn_is_user_restricted(p_user_id INT)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1
    FROM sanctions s
    WHERE s.user_id = p_user_id
      AND s.sanction_type IN ('temporary_block', 'suspension')
      AND s.lifted_at IS NULL
      AND s.starts_at <= now()
      AND (s.ends_at IS NULL OR s.ends_at > now())
  );
END;
$$ LANGUAGE plpgsql STABLE;

-- ============================================================================
-- 2. Updated & New Guards / Triggers
-- ============================================================================

-- 2a. collaboration_requests guard (replaces 002 implementation)
CREATE OR REPLACE FUNCTION fn_collab_request_guard()
RETURNS TRIGGER AS $$
DECLARE
  v_today_ist DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_signed_ag RECORD;
  v_active_rev RECORD;
  v_resolved_outcome TEXT;
  v_total_items INT := 0;
  v_approved_items INT := 0;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.deadline IS NOT NULL THEN
      RAISE EXCEPTION 'Deadline must be NULL when creating a collaboration request (set after agreement signing)';
    END IF;

    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'New collaboration requests must be created in pending status (received: %)', NEW.status;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Status transitions
    IF OLD.status <> NEW.status THEN
      IF OLD.status = 'pending' THEN
        IF NEW.status NOT IN ('accepted', 'rejected', 'cancelled') THEN
          RAISE EXCEPTION 'Invalid status transition: pending cannot transition to %', NEW.status;
        END IF;

        IF NEW.status = 'accepted' THEN
          SELECT * INTO v_signed_ag
          FROM agreements a
          WHERE a.request_id = NEW.request_id
            AND a.status = 'signed'
            AND a.business_signed_at IS NOT NULL
            AND a.creator_signed_at IS NOT NULL;

          IF NOT FOUND THEN
            RAISE EXCEPTION 'Cannot accept request % without a fully signed agreement', NEW.request_id;
          END IF;

          IF NEW.deadline IS NOT NULL THEN
            RAISE EXCEPTION 'Deadline cannot be set during acceptance; set deadline after signing';
          END IF;

          IF NEW.responded_at IS NULL THEN
            NEW.responded_at := now();
          END IF;
        ELSIF NEW.status = 'rejected' THEN
          IF NEW.responded_at IS NULL THEN
            NEW.responded_at := now();
          END IF;
        END IF;

      ELSIF OLD.status = 'accepted' THEN
        IF NEW.status NOT IN ('completed', 'cancelled', 'disputed') THEN
          RAISE EXCEPTION 'Invalid status transition: accepted cannot transition to %', NEW.status;
        END IF;

        IF NEW.status = 'completed' THEN
          IF OLD.deadline IS NULL THEN
            RAISE EXCEPTION 'Cannot complete request % before deadline has been set', NEW.request_id;
          END IF;

          IF EXISTS (SELECT 1 FROM disputes d WHERE d.request_id = NEW.request_id AND d.status = 'open') THEN
            RAISE EXCEPTION 'Cannot complete request % while a dispute is open', NEW.request_id;
          END IF;

          SELECT COUNT(*)::INT INTO v_total_items
          FROM agreement_items ai
          JOIN agreements a ON ai.agreement_id = a.agreement_id
          WHERE a.request_id = NEW.request_id AND a.status = 'signed';

          SELECT COUNT(DISTINCT ds.item_id)::INT INTO v_approved_items
          FROM deliverable_submissions ds
          JOIN agreement_items ai ON ds.item_id = ai.item_id
          JOIN agreements a ON ai.agreement_id = a.agreement_id
          WHERE a.request_id = NEW.request_id AND a.status = 'signed' AND ds.status = 'approved';

          IF v_total_items = 0 OR v_approved_items < v_total_items THEN
            RAISE EXCEPTION 'Cannot complete request %: all % deliverables must be approved (approved: %)',
              NEW.request_id, v_total_items, v_approved_items;
          END IF;

        ELSIF NEW.status = 'disputed' THEN
          IF NOT EXISTS (SELECT 1 FROM disputes d WHERE d.request_id = NEW.request_id AND d.status = 'open') THEN
            RAISE EXCEPTION 'Cannot transition request % to disputed without an open dispute row', NEW.request_id;
          END IF;

        ELSIF NEW.status = 'cancelled' THEN
          IF EXISTS (SELECT 1 FROM disputes d WHERE d.request_id = NEW.request_id AND d.status = 'open') THEN
            RAISE EXCEPTION 'Cannot cancel request % while a dispute is open', NEW.request_id;
          END IF;
        END IF;

      ELSIF OLD.status = 'disputed' THEN
        IF NEW.status NOT IN ('accepted', 'completed', 'cancelled') THEN
          RAISE EXCEPTION 'Invalid status transition: disputed cannot transition to %', NEW.status;
        END IF;

        SELECT d.outcome INTO v_resolved_outcome
        FROM disputes d
        WHERE d.request_id = NEW.request_id
          AND d.status = 'resolved'
          AND d.resolved_at = now()
        ORDER BY d.dispute_id DESC
        LIMIT 1;

        IF NOT FOUND OR
           (NEW.status = 'accepted' AND v_resolved_outcome <> 'resume') OR
           (NEW.status = 'completed' AND v_resolved_outcome <> 'complete') OR
           (NEW.status = 'cancelled' AND v_resolved_outcome <> 'cancel') THEN
          RAISE EXCEPTION 'Transition from disputed to % requires a dispute resolved in the same transaction with matching outcome', NEW.status;
        END IF;

      ELSE
        RAISE EXCEPTION 'Cannot transition request from terminal status % to %', OLD.status, NEW.status;
      END IF;
    END IF;

    -- Deadline rules
    IF NEW.deadline IS DISTINCT FROM OLD.deadline THEN
      IF OLD.status = 'accepted' AND NEW.status = 'accepted' THEN
        IF OLD.deadline IS NOT NULL THEN
          RAISE EXCEPTION 'Campaign deadline has already been set (%) and cannot be modified', OLD.deadline;
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM agreements a
          WHERE a.request_id = NEW.request_id
            AND a.status = 'signed'
            AND a.business_signed_at IS NOT NULL
            AND a.creator_signed_at IS NOT NULL
        ) THEN
          RAISE EXCEPTION 'Deadline can only be set after the agreement is fully signed';
        END IF;

        IF EXISTS (SELECT 1 FROM disputes d WHERE d.request_id = NEW.request_id AND d.status = 'open') THEN
          RAISE EXCEPTION 'Deadline cannot be set while request % is disputed', NEW.request_id;
        END IF;

        IF NEW.deadline IS NULL OR NEW.deadline <= v_today_ist THEN
          RAISE EXCEPTION 'Deadline must be a future date in Asia/Kolkata (received: %, current IST date: %)',
            NEW.deadline, v_today_ist;
        END IF;

      ELSIF OLD.status = 'disputed' AND NEW.status = 'accepted' THEN
        -- Admin resume may optionally supply a future new_deadline
        IF NEW.deadline IS NULL OR NEW.deadline <= v_today_ist THEN
          RAISE EXCEPTION 'Admin resume deadline must be a future date in Asia/Kolkata (received: %, current IST date: %)',
            NEW.deadline, v_today_ist;
        END IF;

      ELSE
        RAISE EXCEPTION 'Deadline cannot be set or changed during transition % -> %', OLD.status, NEW.status;
      END IF;
    END IF;

    -- Terms immutability & mirror check against active non-superseded agreement
    IF (NEW.offered_amount IS DISTINCT FROM OLD.offered_amount) OR
       (NEW.deliverables IS DISTINCT FROM OLD.deliverables) OR
       (NEW.collab_type IS DISTINCT FROM OLD.collab_type) THEN
      IF OLD.status <> 'pending' OR NEW.status <> 'pending' THEN
        RAISE EXCEPTION 'Request terms (offered_amount, deliverables, collab_type) are immutable once request leaves pending';
      END IF;

      SELECT
        a.agreement_id,
        a.collab_type,
        a.offered_amount,
        COALESCE(
          (
            SELECT fn_format_deliverables_summary(
              jsonb_agg(
                jsonb_build_object(
                  'item_type', ai.item_type,
                  'platform', ai.platform,
                  'description', ai.description,
                  'sort_order', ai.sort_order
                )
                ORDER BY ai.sort_order ASC
              )
            )
            FROM agreement_items ai
            WHERE ai.agreement_id = a.agreement_id
          ),
          ''
        ) AS expected_deliverables
      INTO v_active_rev
      FROM agreements a
      WHERE a.request_id = NEW.request_id
        AND a.status <> 'superseded'
      LIMIT 1;

      IF NOT FOUND OR
         NEW.collab_type IS DISTINCT FROM v_active_rev.collab_type OR
         NEW.offered_amount IS DISTINCT FROM v_active_rev.offered_amount OR
         NEW.deliverables IS DISTINCT FROM v_active_rev.expected_deliverables THEN
        RAISE EXCEPTION 'Request mirror mismatch: collaboration_requests commercial fields must equal active agreement';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2b. agreements guard
CREATE OR REPLACE FUNCTION fn_agreements_guard()
RETURNS TRIGGER AS $$
DECLARE
  v_req RECORD;
  v_max_ver INT;
  v_item_count INT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'agreements rows cannot be deleted';
  END IF;

  SELECT
    cr.status,
    b.user_id AS business_user_id
  INTO v_req
  FROM collaboration_requests cr
  JOIN businesses b ON cr.business_id = b.business_id
  WHERE cr.request_id = NEW.request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % does not exist', NEW.request_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_req.status <> 'pending' THEN
      RAISE EXCEPTION 'Agreements can only be proposed for pending requests (status: %)', v_req.status;
    END IF;

    IF NEW.proposed_by <> v_req.business_user_id THEN
      RAISE EXCEPTION 'Agreement must be proposed by the requesting business user (%)', v_req.business_user_id;
    END IF;

    SELECT COALESCE(MAX(version), 0) INTO v_max_ver
    FROM agreements
    WHERE request_id = NEW.request_id;

    IF NEW.version <> v_max_ver + 1 THEN
      RAISE EXCEPTION 'Invalid agreement version % for request % (expected %)', NEW.version, NEW.request_id, v_max_ver + 1;
    END IF;

    IF NEW.status <> 'proposed' THEN
      RAISE EXCEPTION 'New agreement versions must start in proposed status (received: %)', NEW.status;
    END IF;

    IF NEW.business_signed_at IS NULL THEN
      NEW.business_signed_at := now();
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status IN ('signed', 'superseded') THEN
      RAISE EXCEPTION 'Agreement % in status % is permanently immutable', OLD.agreement_id, OLD.status;
    END IF;

    IF (NEW.agreement_id <> OLD.agreement_id) OR
       (NEW.request_id <> OLD.request_id) OR
       (NEW.version <> OLD.version) OR
       (NEW.proposed_by <> OLD.proposed_by) OR
       (NEW.collab_type <> OLD.collab_type) OR
       (NEW.offered_amount <> OLD.offered_amount) OR
       (NEW.terms_text <> OLD.terms_text) OR
       (NEW.guidelines_version <> OLD.guidelines_version) OR
       (NEW.business_signed_at <> OLD.business_signed_at) OR
       (NEW.content_hash <> OLD.content_hash) OR
       (NEW.created_at <> OLD.created_at) THEN
      RAISE EXCEPTION 'Agreement terms, hash, and business signature are immutable after creation; revise to create a new version';
    END IF;

    IF OLD.status = 'proposed' THEN
      IF NEW.status NOT IN ('proposed', 'changes_requested', 'signed', 'superseded') THEN
        RAISE EXCEPTION 'Invalid agreement transition: proposed -> %', NEW.status;
      END IF;
    ELSIF OLD.status = 'changes_requested' THEN
      IF NEW.status NOT IN ('changes_requested', 'superseded') THEN
        RAISE EXCEPTION 'Invalid agreement transition: changes_requested -> % (business must revise to supersede)', NEW.status;
      END IF;
    END IF;

    IF NEW.status = 'signed' THEN
      IF v_req.status <> 'pending' THEN
        RAISE EXCEPTION 'Cannot sign agreement when request % is in status %', NEW.request_id, v_req.status;
      END IF;

      SELECT COUNT(*)::INT INTO v_item_count
      FROM agreement_items
      WHERE agreement_id = NEW.agreement_id;

      IF v_item_count < 1 THEN
        RAISE EXCEPTION 'Cannot sign agreement % without at least one deliverable item', NEW.agreement_id;
      END IF;

      IF NEW.creator_signed_at IS NULL THEN
        NEW.creator_signed_at := now();
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_agreements_guard
BEFORE INSERT OR UPDATE OR DELETE ON agreements
FOR EACH ROW
EXECUTE FUNCTION fn_agreements_guard();

-- 2c. agreement_items guard (immutable once created; cannot add to signed/superseded)
CREATE OR REPLACE FUNCTION fn_agreement_items_guard()
RETURNS TRIGGER AS $$
DECLARE
  v_ag RECORD;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    RAISE EXCEPTION 'agreement_items are immutable (% forbidden); revise agreement to create a new version', TG_OP;
  END IF;

  SELECT a.status AS ag_status, cr.status AS req_status
  INTO v_ag
  FROM agreements a
  JOIN collaboration_requests cr ON a.request_id = cr.request_id
  WHERE a.agreement_id = NEW.agreement_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Agreement % does not exist', NEW.agreement_id;
  END IF;

  IF v_ag.ag_status <> 'proposed' OR v_ag.req_status <> 'pending' THEN
    RAISE EXCEPTION 'Cannot add items to agreement % (agreement status: %, request status: %)',
      NEW.agreement_id, v_ag.ag_status, v_ag.req_status;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_agreement_items_guard
BEFORE INSERT OR UPDATE OR DELETE ON agreement_items
FOR EACH ROW
EXECUTE FUNCTION fn_agreement_items_guard();

-- 2d. deliverable_submissions guard (deadline set, not disputed, signed item, https + platform domain)
CREATE OR REPLACE FUNCTION fn_deliverable_submissions_guard()
RETURNS TRIGGER AS $$
DECLARE
  v_req RECORD;
  v_item RECORD;
  v_signed_ag_id INT;
BEGIN
  SELECT status, deadline INTO v_req
  FROM collaboration_requests
  WHERE request_id = NEW.request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % does not exist', NEW.request_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_req.status <> 'accepted' THEN
      RAISE EXCEPTION 'Deliverables can only be submitted while request is accepted (current status: %)', v_req.status;
    END IF;

    IF v_req.deadline IS NULL THEN
      RAISE EXCEPTION 'Cannot submit deliverables before the business sets a campaign deadline';
    END IF;

    SELECT agreement_id INTO v_signed_ag_id
    FROM agreements
    WHERE request_id = NEW.request_id
      AND status = 'signed'
      AND business_signed_at IS NOT NULL
      AND creator_signed_at IS NOT NULL;

    IF v_signed_ag_id IS NULL THEN
      RAISE EXCEPTION 'No signed agreement found for request %', NEW.request_id;
    END IF;

    SELECT item_id, agreement_id, platform INTO v_item
    FROM agreement_items
    WHERE item_id = NEW.item_id;

    IF NOT FOUND OR v_item.agreement_id <> v_signed_ag_id THEN
      RAISE EXCEPTION 'Item % does not belong to the signed agreement for request %', NEW.item_id, NEW.request_id;
    END IF;

    IF NOT fn_validate_deliverable_url(v_item.platform, NEW.post_url) THEN
      RAISE EXCEPTION 'Invalid % URL: % (must be https:// matching platform domain)', v_item.platform, NEW.post_url;
    END IF;

    IF NEW.status <> 'submitted' THEN
      RAISE EXCEPTION 'New deliverable submissions must start in submitted status';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF v_req.status <> 'accepted' THEN
      RAISE EXCEPTION 'Submissions cannot be updated or reviewed when request status is %', v_req.status;
    END IF;

    IF OLD.status <> 'submitted' THEN
      RAISE EXCEPTION 'Reviewed submission % is immutable (status: %)', OLD.submission_id, OLD.status;
    END IF;

    IF (NEW.submission_id <> OLD.submission_id) OR
       (NEW.request_id <> OLD.request_id) OR
       (NEW.item_id <> OLD.item_id) OR
       (NEW.post_url <> OLD.post_url) OR
       (NEW.submitted_at <> OLD.submitted_at) THEN
      RAISE EXCEPTION 'Submission identity, item_id, post_url, and submitted_at are immutable';
    END IF;

    IF NEW.status NOT IN ('approved', 'revision_requested') THEN
      RAISE EXCEPTION 'Submission review must transition to approved or revision_requested (received: %)', NEW.status;
    END IF;

    IF NEW.reviewed_at IS NULL THEN
      NEW.reviewed_at := now();
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_deliverable_submissions_guard
BEFORE INSERT OR UPDATE ON deliverable_submissions
FOR EACH ROW
EXECUTE FUNCTION fn_deliverable_submissions_guard();

-- 2e. campaign_events strictly append-only (no UPDATE, DELETE, or TRUNCATE)
CREATE OR REPLACE FUNCTION fn_campaign_events_append_only()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'campaign_events is strictly append-only (% is forbidden)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_campaign_events_append_only
BEFORE UPDATE OR DELETE ON campaign_events
FOR EACH ROW
EXECUTE FUNCTION fn_campaign_events_append_only();

CREATE TRIGGER trg_campaign_events_no_truncate
BEFORE TRUNCATE ON campaign_events
FOR EACH STATEMENT
EXECUTE FUNCTION fn_campaign_events_append_only();

-- 2f. disputes guard
CREATE OR REPLACE FUNCTION fn_disputes_guard()
RETURNS TRIGGER AS $$
DECLARE
  v_req RECORD;
  v_admin_role TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'disputes cannot be deleted';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT
      cr.status,
      b.user_id AS business_user_id,
      c.user_id AS creator_user_id
    INTO v_req
    FROM collaboration_requests cr
    JOIN businesses b ON cr.business_id = b.business_id
    JOIN creators c ON cr.creator_id = c.creator_id
    WHERE cr.request_id = NEW.request_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Collaboration request % does not exist', NEW.request_id;
    END IF;

    IF v_req.status <> 'accepted' THEN
      RAISE EXCEPTION 'Disputes can only be raised on accepted campaigns (current status: %)', v_req.status;
    END IF;

    IF NOT (
      (NEW.raised_by = v_req.business_user_id AND NEW.respondent_id = v_req.creator_user_id) OR
      (NEW.raised_by = v_req.creator_user_id AND NEW.respondent_id = v_req.business_user_id)
    ) THEN
      RAISE EXCEPTION 'Dispute parties must be the business and creator of request %', NEW.request_id;
    END IF;

    IF NEW.status <> 'open' THEN
      RAISE EXCEPTION 'New disputes must be created in open status';
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.status = 'resolved' THEN
      RAISE EXCEPTION 'Resolved dispute % is immutable', OLD.dispute_id;
    END IF;

    IF (NEW.dispute_id <> OLD.dispute_id) OR
       (NEW.request_id <> OLD.request_id) OR
       (NEW.raised_by <> OLD.raised_by) OR
       (NEW.respondent_id <> OLD.respondent_id) OR
       (NEW.reason <> OLD.reason) OR
       (NEW.evidence_urls IS DISTINCT FROM OLD.evidence_urls) OR
       (NEW.raised_at <> OLD.raised_at) THEN
      RAISE EXCEPTION 'Core dispute fields (parties, reason, evidence, raised_at) are immutable';
    END IF;

    IF NEW.respondent_statement IS DISTINCT FROM OLD.respondent_statement THEN
      IF OLD.respondent_responded_at IS NOT NULL THEN
        RAISE EXCEPTION 'Respondent has already submitted a statement for dispute %', OLD.dispute_id;
      END IF;
      IF now() > OLD.raised_at + interval '72 hours' THEN
        RAISE EXCEPTION '72-hour response window has expired for dispute %', OLD.dispute_id;
      END IF;
      IF NEW.respondent_responded_at IS NULL THEN
        NEW.respondent_responded_at := now();
      END IF;
    END IF;

    IF NEW.status = 'resolved' THEN
      SELECT role INTO v_admin_role FROM users WHERE user_id = NEW.resolved_by;
      IF v_admin_role IS NULL OR v_admin_role <> 'admin' THEN
        RAISE EXCEPTION 'disputes.resolved_by must reference an admin user';
      END IF;

      IF COALESCE(NEW.respondent_responded_at, OLD.respondent_responded_at) IS NULL
         AND now() < OLD.raised_at + interval '72 hours' THEN
        RAISE EXCEPTION 'Cannot resolve dispute % before respondent replies or 72 hours have elapsed (due at %)',
          OLD.dispute_id, OLD.raised_at + interval '72 hours';
      END IF;

      IF NEW.resolved_at IS NULL THEN
        NEW.resolved_at := now();
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_disputes_guard
BEFORE INSERT OR UPDATE OR DELETE ON disputes
FOR EACH ROW
EXECUTE FUNCTION fn_disputes_guard();

-- 2g. sanctions guard + session revocation
CREATE OR REPLACE FUNCTION fn_sanctions_guard()
RETURNS TRIGGER AS $$
DECLARE
  v_role TEXT;
  v_disp RECORD;
BEGIN
  SELECT role INTO v_role FROM users WHERE user_id = NEW.user_id;
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Target user % does not exist', NEW.user_id;
  END IF;
  IF v_role = 'admin' THEN
    RAISE EXCEPTION 'Sanctions cannot be imposed on admin accounts';
  END IF;

  SELECT role INTO v_role FROM users WHERE user_id = NEW.imposed_by;
  IF v_role IS NULL OR v_role <> 'admin' THEN
    RAISE EXCEPTION 'sanctions.imposed_by must reference an admin user';
  END IF;

  IF NEW.lifted_by IS NOT NULL THEN
    SELECT role INTO v_role FROM users WHERE user_id = NEW.lifted_by;
    IF v_role IS NULL OR v_role <> 'admin' THEN
      RAISE EXCEPTION 'sanctions.lifted_by must reference an admin user';
    END IF;
  END IF;

  IF NEW.dispute_id IS NOT NULL THEN
    SELECT status, raised_by, respondent_id, faulty_user_id INTO v_disp
    FROM disputes
    WHERE dispute_id = NEW.dispute_id;

    IF NOT FOUND OR v_disp.status <> 'resolved' THEN
      RAISE EXCEPTION 'Linked dispute % must exist and be resolved', NEW.dispute_id;
    END IF;

    IF NOT (
      (v_disp.faulty_user_id IS NOT NULL AND NEW.user_id = v_disp.faulty_user_id) OR
      (v_disp.faulty_user_id IS NULL AND NEW.user_id IN (v_disp.raised_by, v_disp.respondent_id))
    ) THEN
      RAISE EXCEPTION 'Sanctioned user % does not match the faulty party of dispute %', NEW.user_id, NEW.dispute_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sanctions_guard
BEFORE INSERT OR UPDATE ON sanctions
FOR EACH ROW
EXECUTE FUNCTION fn_sanctions_guard();

CREATE OR REPLACE FUNCTION fn_sanctions_revoke_sessions()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.sanction_type IN ('temporary_block', 'suspension')
     AND NEW.lifted_at IS NULL
     AND NEW.starts_at <= now()
     AND (NEW.ends_at IS NULL OR NEW.ends_at > now()) THEN
    DELETE FROM sessions WHERE user_id = NEW.user_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sanctions_revoke_sessions
AFTER INSERT OR UPDATE ON sanctions
FOR EACH ROW
EXECUTE FUNCTION fn_sanctions_revoke_sessions();

-- 2h. Extend fn_audit_trigger and attach audit triggers to new tables
CREATE OR REPLACE FUNCTION fn_audit_trigger()
RETURNS TRIGGER AS $$
DECLARE
  v_actor_str TEXT;
  v_actor_id INT;
  v_record_id INT;
  v_old_data JSONB := NULL;
  v_new_data JSONB := NULL;
BEGIN
  BEGIN
    v_actor_str := current_setting('app.user_id', true);
    IF v_actor_str IS NOT NULL AND v_actor_str ~ '^\d+$' THEN
      v_actor_id := v_actor_str::INT;
    ELSE
      v_actor_id := NULL;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_actor_id := NULL;
  END;

  IF TG_OP = 'INSERT' THEN
    v_new_data := to_jsonb(NEW);
    CASE TG_TABLE_NAME
      WHEN 'users' THEN v_record_id := NEW.user_id;
      WHEN 'collaboration_requests' THEN v_record_id := NEW.request_id;
      WHEN 'creator_metrics' THEN v_record_id := NEW.metric_id;
      WHEN 'reviews' THEN v_record_id := NEW.review_id;
      WHEN 'agreements' THEN v_record_id := NEW.agreement_id;
      WHEN 'deliverable_submissions' THEN v_record_id := NEW.submission_id;
      WHEN 'disputes' THEN v_record_id := NEW.dispute_id;
      WHEN 'sanctions' THEN v_record_id := NEW.sanction_id;
      ELSE v_record_id := 0;
    END CASE;

    INSERT INTO audit_log (table_name, record_id, action, old_data, new_data, changed_by, changed_at)
    VALUES (TG_TABLE_NAME, v_record_id, 'INSERT', NULL, v_new_data, v_actor_id, now());

    RETURN NEW;

  ELSIF TG_OP = 'UPDATE' THEN
    v_old_data := to_jsonb(OLD);
    v_new_data := to_jsonb(NEW);
    CASE TG_TABLE_NAME
      WHEN 'users' THEN v_record_id := NEW.user_id;
      WHEN 'collaboration_requests' THEN v_record_id := NEW.request_id;
      WHEN 'creator_metrics' THEN v_record_id := NEW.metric_id;
      WHEN 'reviews' THEN v_record_id := NEW.review_id;
      WHEN 'agreements' THEN v_record_id := NEW.agreement_id;
      WHEN 'deliverable_submissions' THEN v_record_id := NEW.submission_id;
      WHEN 'disputes' THEN v_record_id := NEW.dispute_id;
      WHEN 'sanctions' THEN v_record_id := NEW.sanction_id;
      ELSE v_record_id := 0;
    END CASE;

    INSERT INTO audit_log (table_name, record_id, action, old_data, new_data, changed_by, changed_at)
    VALUES (TG_TABLE_NAME, v_record_id, 'UPDATE', v_old_data, v_new_data, v_actor_id, now());

    RETURN NEW;

  ELSIF TG_OP = 'DELETE' THEN
    v_old_data := to_jsonb(OLD);
    CASE TG_TABLE_NAME
      WHEN 'users' THEN v_record_id := OLD.user_id;
      WHEN 'collaboration_requests' THEN v_record_id := OLD.request_id;
      WHEN 'creator_metrics' THEN v_record_id := OLD.metric_id;
      WHEN 'reviews' THEN v_record_id := OLD.review_id;
      WHEN 'agreements' THEN v_record_id := OLD.agreement_id;
      WHEN 'deliverable_submissions' THEN v_record_id := OLD.submission_id;
      WHEN 'disputes' THEN v_record_id := OLD.dispute_id;
      WHEN 'sanctions' THEN v_record_id := OLD.sanction_id;
      ELSE v_record_id := 0;
    END CASE;

    INSERT INTO audit_log (table_name, record_id, action, old_data, new_data, changed_by, changed_at)
    VALUES (TG_TABLE_NAME, v_record_id, 'DELETE', v_old_data, NULL, v_actor_id, now());

    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_agreements
AFTER INSERT OR UPDATE OR DELETE ON agreements
FOR EACH ROW EXECUTE FUNCTION fn_audit_trigger();

CREATE TRIGGER trg_audit_deliverable_submissions
AFTER INSERT OR UPDATE OR DELETE ON deliverable_submissions
FOR EACH ROW EXECUTE FUNCTION fn_audit_trigger();

CREATE TRIGGER trg_audit_disputes
AFTER INSERT OR UPDATE OR DELETE ON disputes
FOR EACH ROW EXECUTE FUNCTION fn_audit_trigger();

CREATE TRIGGER trg_audit_sanctions
AFTER INSERT OR UPDATE OR DELETE ON sanctions
FOR EACH ROW EXECUTE FUNCTION fn_audit_trigger();

-- ============================================================================
-- 3. Transactional Campaign Workflow PL/pgSQL Functions (per design doc §7)
-- ============================================================================

-- 3.1 Create booking + Agreement v1 + items + events
CREATE OR REPLACE FUNCTION fn_create_campaign_request(
  p_business_user_id INT,
  p_creator_id INT,
  p_collab_type TEXT,
  p_offered_amount INT,
  p_offer_details TEXT,
  p_message TEXT,
  p_terms_text TEXT,
  p_guidelines_version TEXT,
  p_items JSONB
)
RETURNS collaboration_requests AS $$
DECLARE
  v_biz RECORD;
  v_creator RECORD;
  v_norm_items JSONB;
  v_summary TEXT;
  v_req collaboration_requests;
  v_ag agreements;
  v_hash CHAR(64);
  v_elem JSONB;
BEGIN
  SELECT business_id, user_id INTO v_biz
  FROM businesses
  WHERE user_id = p_business_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unauthorized: user % does not have a business profile', p_business_user_id;
  END IF;

  IF fn_is_user_restricted(p_business_user_id) THEN
    RAISE EXCEPTION 'Restricted user % cannot create collaboration requests', p_business_user_id;
  END IF;

  SELECT creator_id, user_id INTO v_creator
  FROM creators
  WHERE creator_id = p_creator_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Creator % not found', p_creator_id;
  END IF;

  IF fn_is_user_restricted(v_creator.user_id) THEN
    RAISE EXCEPTION 'Target creator % is currently restricted and cannot receive requests', p_creator_id;
  END IF;

  v_norm_items := fn_normalize_agreement_items(p_items);
  v_summary := fn_format_deliverables_summary(v_norm_items);

  INSERT INTO collaboration_requests (
    business_id,
    creator_id,
    collab_type,
    offered_amount,
    offer_details,
    deliverables,
    message,
    status,
    deadline
  ) VALUES (
    v_biz.business_id,
    p_creator_id,
    p_collab_type,
    COALESCE(p_offered_amount, 0),
    p_offer_details,
    v_summary,
    p_message,
    'pending',
    NULL
  )
  RETURNING * INTO v_req;

  v_hash := fn_compute_agreement_hash(
    v_req.request_id,
    1,
    p_collab_type,
    COALESCE(p_offered_amount, 0),
    p_terms_text,
    p_guidelines_version,
    v_norm_items
  );

  INSERT INTO agreements (
    request_id,
    version,
    proposed_by,
    collab_type,
    offered_amount,
    terms_text,
    guidelines_version,
    status,
    business_signed_at,
    content_hash
  ) VALUES (
    v_req.request_id,
    1,
    p_business_user_id,
    p_collab_type,
    COALESCE(p_offered_amount, 0),
    trim(p_terms_text),
    trim(p_guidelines_version),
    'proposed',
    now(),
    v_hash
  )
  RETURNING * INTO v_ag;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(v_norm_items) LOOP
    INSERT INTO agreement_items (agreement_id, item_type, platform, description, sort_order)
    VALUES (
      v_ag.agreement_id,
      v_elem->>'item_type',
      v_elem->>'platform',
      v_elem->>'description',
      (v_elem->>'sort_order')::INT
    );
  END LOOP;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES
    (
      v_req.request_id,
      'request_created',
      p_business_user_id,
      now(),
      jsonb_build_object(
        'collab_type', p_collab_type,
        'offered_amount', COALESCE(p_offered_amount, 0),
        'deliverables_summary', v_summary
      )
    ),
    (
      v_req.request_id,
      'agreement_proposed',
      p_business_user_id,
      now(),
      jsonb_build_object(
        'agreement_id', v_ag.agreement_id,
        'version', 1,
        'collab_type', p_collab_type,
        'offered_amount', COALESCE(p_offered_amount, 0),
        'guidelines_version', v_ag.guidelines_version,
        'content_hash', v_ag.content_hash,
        'item_count', jsonb_array_length(v_norm_items)
      )
    );

  RETURN v_req;
END;
$$ LANGUAGE plpgsql;

-- 3.2 Creator signs active proposed agreement
CREATE OR REPLACE FUNCTION fn_sign_agreement(
  p_request_id INT,
  p_creator_user_id INT
)
RETURNS collaboration_requests AS $$
DECLARE
  v_req collaboration_requests;
  v_biz_user_id INT;
  v_creator_user_id INT;
  v_ag agreements;
  v_db_items JSONB;
  v_expected_hash CHAR(64);
BEGIN
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  SELECT b.user_id INTO v_biz_user_id FROM businesses b WHERE b.business_id = v_req.business_id;
  SELECT c.user_id INTO v_creator_user_id FROM creators c WHERE c.creator_id = v_req.creator_id;

  IF p_creator_user_id <> v_creator_user_id THEN
    RAISE EXCEPTION 'Unauthorized: only assigned creator user (%) can sign request %', v_creator_user_id, p_request_id;
  END IF;

  IF fn_is_user_restricted(p_creator_user_id) THEN
    RAISE EXCEPTION 'Restricted user % cannot accept or sign collaboration requests', p_creator_user_id;
  END IF;

  IF fn_is_user_restricted(v_biz_user_id) THEN
    RAISE EXCEPTION 'Cannot sign request % because the requesting business is currently restricted', p_request_id;
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Cannot sign request % in status % (must be pending)', p_request_id, v_req.status;
  END IF;

  SELECT * INTO v_ag
  FROM agreements
  WHERE request_id = p_request_id AND status <> 'superseded'
  FOR UPDATE;

  IF NOT FOUND OR v_ag.status <> 'proposed' THEN
    RAISE EXCEPTION 'Request % does not have a proposed agreement awaiting signature', p_request_id;
  END IF;

  -- Verify canonical content_hash against current terms + ordered items at dual-signature time
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'sort_order', ai.sort_order,
        'item_type', ai.item_type,
        'platform', ai.platform,
        'description', trim(ai.description)
      )
      ORDER BY ai.sort_order ASC
    ),
    '[]'::jsonb
  )
  INTO v_db_items
  FROM agreement_items ai
  WHERE ai.agreement_id = v_ag.agreement_id;

  v_expected_hash := fn_compute_agreement_hash(
    v_ag.request_id,
    v_ag.version,
    v_ag.collab_type,
    v_ag.offered_amount,
    v_ag.terms_text,
    v_ag.guidelines_version,
    v_db_items
  );

  IF v_expected_hash <> v_ag.content_hash THEN
    RAISE EXCEPTION 'Agreement % integrity check failed: content_hash mismatch', v_ag.agreement_id;
  END IF;

  UPDATE agreements
  SET status = 'signed',
      creator_signed_at = now()
  WHERE agreement_id = v_ag.agreement_id
  RETURNING * INTO v_ag;

  UPDATE collaboration_requests
  SET status = 'accepted',
      responded_at = now()
  WHERE request_id = p_request_id
  RETURNING * INTO v_req;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES
    (
      p_request_id,
      'agreement_signed',
      p_creator_user_id,
      now(),
      jsonb_build_object(
        'agreement_id', v_ag.agreement_id,
        'version', v_ag.version,
        'content_hash', v_ag.content_hash,
        'business_signed_at', v_ag.business_signed_at,
        'creator_signed_at', v_ag.creator_signed_at
      )
    ),
    (
      p_request_id,
      'request_accepted',
      p_creator_user_id,
      now(),
      jsonb_build_object(
        'agreement_id', v_ag.agreement_id,
        'version', v_ag.version
      )
    );

  RETURN v_req;
END;
$$ LANGUAGE plpgsql;

-- 3.3 Creator requests changes to proposed agreement
CREATE OR REPLACE FUNCTION fn_request_agreement_changes(
  p_request_id INT,
  p_creator_user_id INT,
  p_change_note TEXT
)
RETURNS agreements AS $$
DECLARE
  v_req collaboration_requests;
  v_creator_user_id INT;
  v_ag agreements;
BEGIN
  IF p_change_note IS NULL OR length(trim(p_change_note)) = 0 THEN
    RAISE EXCEPTION 'A non-empty change_note is required when requesting agreement changes';
  END IF;

  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  SELECT c.user_id INTO v_creator_user_id FROM creators c WHERE c.creator_id = v_req.creator_id;

  IF p_creator_user_id <> v_creator_user_id THEN
    RAISE EXCEPTION 'Unauthorized: only assigned creator user (%) can request changes on request %', v_creator_user_id, p_request_id;
  END IF;

  IF fn_is_user_restricted(p_creator_user_id) THEN
    RAISE EXCEPTION 'Restricted user % cannot request agreement changes', p_creator_user_id;
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Changes can only be requested while request is pending (current status: %)', v_req.status;
  END IF;

  SELECT * INTO v_ag
  FROM agreements
  WHERE request_id = p_request_id AND status <> 'superseded'
  FOR UPDATE;

  IF NOT FOUND OR v_ag.status <> 'proposed' THEN
    RAISE EXCEPTION 'Active agreement for request % must be in proposed status to request changes', p_request_id;
  END IF;

  UPDATE agreements
  SET status = 'changes_requested',
      change_note = trim(p_change_note)
  WHERE agreement_id = v_ag.agreement_id
  RETURNING * INTO v_ag;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    p_request_id,
    'agreement_changes_requested',
    p_creator_user_id,
    now(),
    jsonb_build_object(
      'agreement_id', v_ag.agreement_id,
      'version', v_ag.version,
      'change_note', v_ag.change_note
    )
  );

  RETURN v_ag;
END;
$$ LANGUAGE plpgsql;

-- 3.4 Business revises agreement -> version+1, supersedes old, mirrors collab_type/offered_amount/deliverables
CREATE OR REPLACE FUNCTION fn_revise_agreement(
  p_request_id INT,
  p_business_user_id INT,
  p_collab_type TEXT,
  p_offered_amount INT,
  p_terms_text TEXT,
  p_guidelines_version TEXT,
  p_items JSONB
)
RETURNS agreements AS $$
DECLARE
  v_req collaboration_requests;
  v_biz_user_id INT;
  v_old_ag agreements;
  v_new_ag agreements;
  v_norm_items JSONB;
  v_summary TEXT;
  v_new_version INT;
  v_hash CHAR(64);
  v_elem JSONB;
BEGIN
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  SELECT b.user_id INTO v_biz_user_id FROM businesses b WHERE b.business_id = v_req.business_id;

  IF p_business_user_id <> v_biz_user_id THEN
    RAISE EXCEPTION 'Unauthorized: only requesting business user (%) can revise request %', v_biz_user_id, p_request_id;
  END IF;

  IF fn_is_user_restricted(p_business_user_id) THEN
    RAISE EXCEPTION 'Restricted user % cannot revise agreements', p_business_user_id;
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Agreements can only be revised while request is pending (current status: %)', v_req.status;
  END IF;

  SELECT * INTO v_old_ag
  FROM agreements
  WHERE request_id = p_request_id AND status <> 'superseded'
  FOR UPDATE;

  IF NOT FOUND OR v_old_ag.status <> 'changes_requested' THEN
    RAISE EXCEPTION 'Active agreement for request % must be in changes_requested status before revision', p_request_id;
  END IF;

  v_norm_items := fn_normalize_agreement_items(p_items);
  v_summary := fn_format_deliverables_summary(v_norm_items);
  v_new_version := v_old_ag.version + 1;
  v_hash := fn_compute_agreement_hash(
    p_request_id,
    v_new_version,
    p_collab_type,
    COALESCE(p_offered_amount, 0),
    p_terms_text,
    p_guidelines_version,
    v_norm_items
  );

  UPDATE agreements
  SET status = 'superseded'
  WHERE agreement_id = v_old_ag.agreement_id;

  INSERT INTO agreements (
    request_id,
    version,
    proposed_by,
    collab_type,
    offered_amount,
    terms_text,
    guidelines_version,
    status,
    business_signed_at,
    content_hash
  ) VALUES (
    p_request_id,
    v_new_version,
    p_business_user_id,
    p_collab_type,
    COALESCE(p_offered_amount, 0),
    trim(p_terms_text),
    trim(p_guidelines_version),
    'proposed',
    now(),
    v_hash
  )
  RETURNING * INTO v_new_ag;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(v_norm_items) LOOP
    INSERT INTO agreement_items (agreement_id, item_type, platform, description, sort_order)
    VALUES (
      v_new_ag.agreement_id,
      v_elem->>'item_type',
      v_elem->>'platform',
      v_elem->>'description',
      (v_elem->>'sort_order')::INT
    );
  END LOOP;

  UPDATE collaboration_requests
  SET collab_type = p_collab_type,
      offered_amount = COALESCE(p_offered_amount, 0),
      deliverables = v_summary
  WHERE request_id = p_request_id;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    p_request_id,
    'agreement_revised',
    p_business_user_id,
    now(),
    jsonb_build_object(
      'previous_agreement_id', v_old_ag.agreement_id,
      'previous_version', v_old_ag.version,
      'agreement_id', v_new_ag.agreement_id,
      'version', v_new_ag.version,
      'collab_type', p_collab_type,
      'offered_amount', COALESCE(p_offered_amount, 0),
      'guidelines_version', v_new_ag.guidelines_version,
      'content_hash', v_new_ag.content_hash,
      'item_count', jsonb_array_length(v_norm_items)
    )
  );

  RETURN v_new_ag;
END;
$$ LANGUAGE plpgsql;

-- 3.5 Creator responds ('sign' / 'accept' / 'reject') - preserves compatibility signature
CREATE OR REPLACE FUNCTION fn_respond_to_request(
  p_request_id INT,
  p_creator_id INT,
  p_action TEXT
)
RETURNS collaboration_requests AS $$
DECLARE
  v_req collaboration_requests;
  v_creator_user_id INT;
  v_ag RECORD;
BEGIN
  IF p_action NOT IN ('sign', 'accept', 'reject') THEN
    RAISE EXCEPTION 'Invalid response action: %. Allowed actions are sign, accept, or reject', p_action;
  END IF;

  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  IF v_req.creator_id <> p_creator_id THEN
    RAISE EXCEPTION 'Unauthorized: only assigned creator (creator_id %) can respond to request %', v_req.creator_id, p_request_id;
  END IF;

  SELECT user_id INTO v_creator_user_id FROM creators WHERE creator_id = p_creator_id;

  IF p_action IN ('sign', 'accept') THEN
    RETURN fn_sign_agreement(p_request_id, v_creator_user_id);
  END IF;

  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'Cannot reject request in status: % (must be pending)', v_req.status;
  END IF;

  SELECT agreement_id, version INTO v_ag
  FROM agreements
  WHERE request_id = p_request_id AND status <> 'superseded';

  UPDATE collaboration_requests
  SET status = 'rejected',
      responded_at = now()
  WHERE request_id = p_request_id
  RETURNING * INTO v_req;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    p_request_id,
    'request_rejected',
    v_creator_user_id,
    now(),
    jsonb_build_object(
      'agreement_id', v_ag.agreement_id,
      'version', v_ag.version
    )
  );

  RETURN v_req;
END;
$$ LANGUAGE plpgsql;

-- 3.6 Business sets deadline once (Asia/Kolkata future date, post-signature)
CREATE OR REPLACE FUNCTION fn_set_campaign_deadline(
  p_request_id INT,
  p_business_user_id INT,
  p_deadline DATE
)
RETURNS collaboration_requests AS $$
DECLARE
  v_req collaboration_requests;
  v_biz_user_id INT;
  v_today_ist DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  SELECT b.user_id INTO v_biz_user_id FROM businesses b WHERE b.business_id = v_req.business_id;

  IF p_business_user_id <> v_biz_user_id THEN
    RAISE EXCEPTION 'Unauthorized: only requesting business user (%) can set deadline on request %', v_biz_user_id, p_request_id;
  END IF;

  IF v_req.status <> 'accepted' THEN
    RAISE EXCEPTION 'Deadline can only be set on accepted campaigns (current status: %)', v_req.status;
  END IF;

  IF v_req.deadline IS NOT NULL THEN
    RAISE EXCEPTION 'Campaign deadline has already been set (%) and cannot be changed', v_req.deadline;
  END IF;

  IF p_deadline IS NULL OR p_deadline <= v_today_ist THEN
    RAISE EXCEPTION 'Deadline must be a future date in Asia/Kolkata (received: %, current IST date: %)', p_deadline, v_today_ist;
  END IF;

  UPDATE collaboration_requests
  SET deadline = p_deadline
  WHERE request_id = p_request_id
  RETURNING * INTO v_req;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    p_request_id,
    'deadline_set',
    p_business_user_id,
    now(),
    jsonb_build_object(
      'deadline', p_deadline,
      'timezone', 'Asia/Kolkata'
    )
  );

  RETURN v_req;
END;
$$ LANGUAGE plpgsql;

-- 3.7 Creator submits deliverable link per item
CREATE OR REPLACE FUNCTION fn_submit_deliverable(
  p_request_id INT,
  p_item_id INT,
  p_creator_user_id INT,
  p_post_url TEXT
)
RETURNS deliverable_submissions AS $$
DECLARE
  v_req collaboration_requests;
  v_creator_user_id INT;
  v_signed_ag_id INT;
  v_item RECORD;
  v_sub deliverable_submissions;
  v_total_items INT := 0;
  v_submitted_items INT := 0;
BEGIN
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  SELECT c.user_id INTO v_creator_user_id FROM creators c WHERE c.creator_id = v_req.creator_id;

  IF p_creator_user_id <> v_creator_user_id THEN
    RAISE EXCEPTION 'Unauthorized: only assigned creator user (%) can submit deliverables for request %', v_creator_user_id, p_request_id;
  END IF;

  IF v_req.status <> 'accepted' THEN
    RAISE EXCEPTION 'Cannot submit deliverables when request status is %', v_req.status;
  END IF;

  IF v_req.deadline IS NULL THEN
    RAISE EXCEPTION 'Cannot submit deliverables before the business sets a deadline';
  END IF;

  SELECT agreement_id INTO v_signed_ag_id
  FROM agreements
  WHERE request_id = p_request_id AND status = 'signed';

  IF v_signed_ag_id IS NULL THEN
    RAISE EXCEPTION 'No signed agreement found for request %', p_request_id;
  END IF;

  SELECT item_id, item_type, platform INTO v_item
  FROM agreement_items
  WHERE item_id = p_item_id AND agreement_id = v_signed_ag_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deliverable item % does not belong to signed agreement for request %', p_item_id, p_request_id;
  END IF;

  INSERT INTO deliverable_submissions (request_id, item_id, post_url, status)
  VALUES (p_request_id, p_item_id, trim(p_post_url), 'submitted')
  RETURNING * INTO v_sub;

  SELECT COUNT(*)::INT INTO v_total_items
  FROM agreement_items WHERE agreement_id = v_signed_ag_id;

  SELECT COUNT(DISTINCT ds.item_id)::INT INTO v_submitted_items
  FROM deliverable_submissions ds
  JOIN agreement_items ai ON ds.item_id = ai.item_id
  WHERE ai.agreement_id = v_signed_ag_id
    AND ds.status IN ('submitted', 'approved');

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    p_request_id,
    'deliverable_submitted',
    p_creator_user_id,
    now(),
    jsonb_build_object(
      'submission_id', v_sub.submission_id,
      'item_id', p_item_id,
      'platform', v_item.platform,
      'item_type', v_item.item_type,
      'post_url', v_sub.post_url,
      'submitted_items', v_submitted_items,
      'total_items', v_total_items
    )
  );

  RETURN v_sub;
END;
$$ LANGUAGE plpgsql;

-- 3.8 Business reviews submission (approve | revision_requested)
CREATE OR REPLACE FUNCTION fn_review_deliverable(
  p_submission_id INT,
  p_business_user_id INT,
  p_decision TEXT,
  p_reviewer_note TEXT DEFAULT NULL
)
RETURNS deliverable_submissions AS $$
DECLARE
  v_sub deliverable_submissions;
  v_req collaboration_requests;
  v_req_id INT;
  v_biz_user_id INT;
  v_signed_ag_id INT;
  v_total_items INT := 0;
  v_approved_items INT := 0;
BEGIN
  IF p_decision NOT IN ('approve', 'approved', 'request_revision', 'revision_requested') THEN
    RAISE EXCEPTION 'Invalid review decision: %. Must be approve or revision_requested', p_decision;
  END IF;

  SELECT request_id INTO v_req_id
  FROM deliverable_submissions
  WHERE submission_id = p_submission_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Submission % not found', p_submission_id;
  END IF;

  -- Lock order: collaboration_requests first, then child submission row
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = v_req_id
  FOR UPDATE;

  SELECT * INTO v_sub
  FROM deliverable_submissions
  WHERE submission_id = p_submission_id
  FOR UPDATE;

  SELECT b.user_id INTO v_biz_user_id FROM businesses b WHERE b.business_id = v_req.business_id;

  IF p_business_user_id <> v_biz_user_id THEN
    RAISE EXCEPTION 'Unauthorized: only requesting business user (%) can review submission %', v_biz_user_id, p_submission_id;
  END IF;

  IF v_req.status <> 'accepted' THEN
    RAISE EXCEPTION 'Cannot review submissions while request status is %', v_req.status;
  END IF;

  IF v_sub.status <> 'submitted' THEN
    RAISE EXCEPTION 'Submission % has already been reviewed (status: %)', p_submission_id, v_sub.status;
  END IF;

  IF p_decision IN ('approve', 'approved') THEN
    UPDATE deliverable_submissions
    SET status = 'approved',
        reviewed_at = now(),
        reviewer_note = NULLIF(trim(COALESCE(p_reviewer_note, '')), '')
    WHERE submission_id = p_submission_id
    RETURNING * INTO v_sub;

    SELECT agreement_id INTO v_signed_ag_id
    FROM agreements WHERE request_id = v_req.request_id AND status = 'signed';

    SELECT COUNT(*)::INT INTO v_total_items
    FROM agreement_items WHERE agreement_id = v_signed_ag_id;

    SELECT COUNT(DISTINCT ds.item_id)::INT INTO v_approved_items
    FROM deliverable_submissions ds
    JOIN agreement_items ai ON ds.item_id = ai.item_id
    WHERE ai.agreement_id = v_signed_ag_id AND ds.status = 'approved';

    INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
    VALUES (
      v_req.request_id,
      'deliverable_approved',
      p_business_user_id,
      now(),
      jsonb_build_object(
        'submission_id', v_sub.submission_id,
        'item_id', v_sub.item_id,
        'approved_items', v_approved_items,
        'total_items', v_total_items,
        'reviewer_note', v_sub.reviewer_note
      )
    );
  ELSE
    IF p_reviewer_note IS NULL OR length(trim(p_reviewer_note)) = 0 THEN
      RAISE EXCEPTION 'A non-empty reviewer_note is required when requesting a deliverable revision';
    END IF;

    UPDATE deliverable_submissions
    SET status = 'revision_requested',
        reviewed_at = now(),
        reviewer_note = trim(p_reviewer_note)
    WHERE submission_id = p_submission_id
    RETURNING * INTO v_sub;

    INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
    VALUES (
      v_req.request_id,
      'deliverable_revision_requested',
      p_business_user_id,
      now(),
      jsonb_build_object(
        'submission_id', v_sub.submission_id,
        'item_id', v_sub.item_id,
        'reviewer_note', v_sub.reviewer_note
      )
    );
  END IF;

  RETURN v_sub;
END;
$$ LANGUAGE plpgsql;

-- 3.9 Business confirms completion (all items must have approved submissions)
CREATE OR REPLACE FUNCTION fn_complete_request(
  p_request_id INT,
  p_business_id INT
)
RETURNS collaboration_requests AS $$
DECLARE
  v_req collaboration_requests;
  v_biz_user_id INT;
  v_signed_ag_id INT;
  v_total_items INT := 0;
  v_approved_items INT := 0;
BEGIN
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  IF v_req.business_id <> p_business_id THEN
    RAISE EXCEPTION 'Unauthorized: only requesting business (business_id %) can complete request %', v_req.business_id, p_request_id;
  END IF;

  IF v_req.status <> 'accepted' THEN
    RAISE EXCEPTION 'Cannot complete request in status: % (must be accepted)', v_req.status;
  END IF;

  SELECT b.user_id INTO v_biz_user_id FROM businesses b WHERE b.business_id = v_req.business_id;
  SELECT agreement_id INTO v_signed_ag_id FROM agreements WHERE request_id = p_request_id AND status = 'signed';

  SELECT COUNT(*)::INT INTO v_total_items
  FROM agreement_items WHERE agreement_id = v_signed_ag_id;

  SELECT COUNT(DISTINCT ds.item_id)::INT INTO v_approved_items
  FROM deliverable_submissions ds
  JOIN agreement_items ai ON ds.item_id = ai.item_id
  WHERE ai.agreement_id = v_signed_ag_id AND ds.status = 'approved';

  UPDATE collaboration_requests
  SET status = 'completed'
  WHERE request_id = p_request_id
  RETURNING * INTO v_req;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    p_request_id,
    'campaign_completed',
    v_biz_user_id,
    now(),
    jsonb_build_object(
      'agreement_id', v_signed_ag_id,
      'approved_items', v_approved_items,
      'total_items', v_total_items
    )
  );

  RETURN v_req;
END;
$$ LANGUAGE plpgsql;

-- 3.10 Cancel request (pending: business only; accepted: either party with REQUIRED reason; disputed: forbidden)
DROP FUNCTION IF EXISTS fn_cancel_request(INT, INT);

CREATE OR REPLACE FUNCTION fn_cancel_request(
  p_request_id INT,
  p_user_id INT,
  p_reason TEXT DEFAULT NULL
)
RETURNS collaboration_requests AS $$
DECLARE
  v_req collaboration_requests;
  v_biz_user_id INT;
  v_creator_user_id INT;
  v_prev_status TEXT;
  v_role TEXT;
BEGIN
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  SELECT b.user_id INTO v_biz_user_id FROM businesses b WHERE b.business_id = v_req.business_id;
  SELECT c.user_id INTO v_creator_user_id FROM creators c WHERE c.creator_id = v_req.creator_id;

  IF p_user_id = v_biz_user_id THEN
    v_role := 'business';
  ELSIF p_user_id = v_creator_user_id THEN
    v_role := 'creator';
  ELSE
    RAISE EXCEPTION 'Unauthorized: user % is not a party to collaboration request %', p_user_id, p_request_id;
  END IF;

  v_prev_status := v_req.status;

  IF v_req.status = 'disputed' THEN
    RAISE EXCEPTION 'Cannot cancel disputed request %; disputed campaigns require admin resolution', p_request_id;
  END IF;

  IF v_role = 'business' THEN
    IF v_req.status NOT IN ('pending', 'accepted') THEN
      RAISE EXCEPTION 'Business cannot cancel request in status: % (must be pending or accepted)', v_req.status;
    END IF;
  ELSE
    IF v_req.status <> 'accepted' THEN
      RAISE EXCEPTION 'Creator cannot cancel request in status: % (creator can cancel accepted requests only; reject pending requests)', v_req.status;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM deliverable_submissions ds
    WHERE ds.request_id = p_request_id
  ) THEN
    RAISE EXCEPTION 'work has been submitted, raise a dispute instead';
  END IF;

  IF v_prev_status = 'accepted' AND (p_reason IS NULL OR length(trim(p_reason)) = 0) THEN
    RAISE EXCEPTION 'A cancellation reason is required when cancelling an accepted campaign';
  END IF;

  UPDATE collaboration_requests
  SET status = 'cancelled'
  WHERE request_id = p_request_id
  RETURNING * INTO v_req;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    p_request_id,
    'request_cancelled',
    p_user_id,
    now(),
    jsonb_build_object(
      'previous_status', v_prev_status,
      'cancelled_by_role', v_role,
      'reason', NULLIF(trim(COALESCE(p_reason, '')), '')
    )
  );

  RETURN v_req;
END;
$$ LANGUAGE plpgsql;

-- 3.11 Non-blocked counterpart cancels pending or accepted campaign without fault
CREATE OR REPLACE FUNCTION fn_cancel_blocked_campaign(
  p_request_id INT,
  p_user_id INT
)
RETURNS collaboration_requests AS $$
DECLARE
  v_req collaboration_requests;
  v_biz_user_id INT;
  v_creator_user_id INT;
  v_counterpart_id INT;
  v_prev_status TEXT;
  v_sanction_id INT;
BEGIN
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  SELECT b.user_id INTO v_biz_user_id FROM businesses b WHERE b.business_id = v_req.business_id;
  SELECT c.user_id INTO v_creator_user_id FROM creators c WHERE c.creator_id = v_req.creator_id;

  IF p_user_id = v_biz_user_id THEN
    v_counterpart_id := v_creator_user_id;
  ELSIF p_user_id = v_creator_user_id THEN
    v_counterpart_id := v_biz_user_id;
  ELSE
    RAISE EXCEPTION 'Unauthorized: user % is not a party to collaboration request %', p_user_id, p_request_id;
  END IF;

  IF v_req.status NOT IN ('pending', 'accepted') THEN
    RAISE EXCEPTION 'Cancel without fault applies to pending and accepted campaigns only (current status: %)', v_req.status;
  END IF;

  IF fn_is_user_restricted(p_user_id) THEN
    RAISE EXCEPTION 'Restricted user % cannot invoke cancel without fault', p_user_id;
  END IF;

  SELECT s.sanction_id INTO v_sanction_id
  FROM sanctions s
  WHERE s.user_id = v_counterpart_id
    AND s.sanction_type IN ('temporary_block', 'suspension')
    AND s.lifted_at IS NULL
    AND s.starts_at <= now()
    AND (s.ends_at IS NULL OR s.ends_at > now())
  ORDER BY s.sanction_id DESC
  LIMIT 1;

  IF v_sanction_id IS NULL THEN
    RAISE EXCEPTION 'Counterpart user % is not currently restricted', v_counterpart_id;
  END IF;

  v_prev_status := v_req.status;

  UPDATE collaboration_requests
  SET status = 'cancelled'
  WHERE request_id = p_request_id
  RETURNING * INTO v_req;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    p_request_id,
    'campaign_cancelled_blocked',
    p_user_id,
    now(),
    jsonb_build_object(
      'previous_status', v_prev_status,
      'blocked_user_id', v_counterpart_id,
      'sanction_id', v_sanction_id,
      'without_fault', true
    )
  );

  RETURN v_req;
END;
$$ LANGUAGE plpgsql;

-- 3.12 Raise dispute (freezes accepted campaign into disputed)
CREATE OR REPLACE FUNCTION fn_raise_dispute(
  p_request_id INT,
  p_actor_user_id INT,
  p_reason TEXT,
  p_evidence_urls TEXT[] DEFAULT '{}'
)
RETURNS disputes AS $$
DECLARE
  v_req collaboration_requests;
  v_biz_user_id INT;
  v_creator_user_id INT;
  v_respondent_id INT;
  v_dispute disputes;
BEGIN
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Collaboration request % not found', p_request_id;
  END IF;

  SELECT b.user_id INTO v_biz_user_id FROM businesses b WHERE b.business_id = v_req.business_id;
  SELECT c.user_id INTO v_creator_user_id FROM creators c WHERE c.creator_id = v_req.creator_id;

  IF p_actor_user_id = v_biz_user_id THEN
    v_respondent_id := v_creator_user_id;
  ELSIF p_actor_user_id = v_creator_user_id THEN
    v_respondent_id := v_biz_user_id;
  ELSE
    RAISE EXCEPTION 'Unauthorized: user % is not a party to request %', p_actor_user_id, p_request_id;
  END IF;

  IF v_req.status <> 'accepted' THEN
    RAISE EXCEPTION 'Disputes can only be raised while campaign is accepted (current status: %)', v_req.status;
  END IF;

  INSERT INTO disputes (
    request_id,
    raised_by,
    respondent_id,
    reason,
    evidence_urls,
    status
  ) VALUES (
    p_request_id,
    p_actor_user_id,
    v_respondent_id,
    trim(p_reason),
    COALESCE(p_evidence_urls, '{}'::text[]),
    'open'
  )
  RETURNING * INTO v_dispute;

  UPDATE collaboration_requests
  SET status = 'disputed'
  WHERE request_id = p_request_id;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    p_request_id,
    'dispute_raised',
    p_actor_user_id,
    now(),
    jsonb_build_object(
      'dispute_id', v_dispute.dispute_id,
      'respondent_id', v_respondent_id,
      'reason', v_dispute.reason,
      'evidence_count', COALESCE(array_length(v_dispute.evidence_urls, 1), 0),
      'response_due_at', v_dispute.raised_at + interval '72 hours'
    )
  );

  RETURN v_dispute;
END;
$$ LANGUAGE plpgsql;

-- 3.13 Respondent submits statement within 72h
CREATE OR REPLACE FUNCTION fn_respond_to_dispute(
  p_dispute_id INT,
  p_respondent_user_id INT,
  p_statement TEXT
)
RETURNS disputes AS $$
DECLARE
  v_dispute disputes;
  v_req collaboration_requests;
  v_req_id INT;
BEGIN
  IF p_statement IS NULL OR length(trim(p_statement)) = 0 THEN
    RAISE EXCEPTION 'A non-empty respondent_statement is required';
  END IF;

  SELECT request_id INTO v_req_id
  FROM disputes
  WHERE dispute_id = p_dispute_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispute % not found', p_dispute_id;
  END IF;

  -- Lock order: collaboration_requests row first, then disputes row
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = v_req_id
  FOR UPDATE;

  SELECT * INTO v_dispute
  FROM disputes
  WHERE dispute_id = p_dispute_id
  FOR UPDATE;

  IF v_dispute.respondent_id <> p_respondent_user_id THEN
    RAISE EXCEPTION 'Unauthorized: only respondent user (%) can reply to dispute %', v_dispute.respondent_id, p_dispute_id;
  END IF;

  IF v_dispute.status <> 'open' THEN
    RAISE EXCEPTION 'Dispute % is already resolved', p_dispute_id;
  END IF;

  IF v_dispute.respondent_responded_at IS NOT NULL THEN
    RAISE EXCEPTION 'Respondent has already submitted a statement for dispute %', p_dispute_id;
  END IF;

  IF now() > v_dispute.raised_at + interval '72 hours' THEN
    RAISE EXCEPTION '72-hour response window has expired for dispute %', p_dispute_id;
  END IF;

  UPDATE disputes
  SET respondent_statement = trim(p_statement),
      respondent_responded_at = now()
  WHERE dispute_id = p_dispute_id
  RETURNING * INTO v_dispute;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    v_dispute.request_id,
    'dispute_response_submitted',
    p_respondent_user_id,
    now(),
    jsonb_build_object(
      'dispute_id', p_dispute_id,
      'responded_within_window', true
    )
  );

  RETURN v_dispute;
END;
$$ LANGUAGE plpgsql;

-- 3.14 Admin resolves dispute (auto-warning for findings 1..3; 4+ flagged via v_user_standing)
CREATE OR REPLACE FUNCTION fn_resolve_dispute(
  p_dispute_id INT,
  p_admin_user_id INT,
  p_outcome TEXT,
  p_faulty_user_id INT,
  p_admin_notes TEXT,
  p_new_deadline DATE DEFAULT NULL
)
RETURNS disputes AS $$
DECLARE
  v_admin_role TEXT;
  v_dispute disputes;
  v_req collaboration_requests;
  v_req_id INT;
  v_target_status TEXT;
  v_prev_deadline DATE;
  v_today_ist DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  v_finding_num INT;
  v_sanction sanctions;
BEGIN
  SELECT role INTO v_admin_role FROM users WHERE user_id = p_admin_user_id;
  IF v_admin_role IS NULL OR v_admin_role <> 'admin' THEN
    RAISE EXCEPTION 'Unauthorized: only admins can resolve disputes';
  END IF;

  IF p_outcome NOT IN ('resume', 'complete', 'cancel') THEN
    RAISE EXCEPTION 'Invalid dispute outcome: %. Allowed values: resume, complete, cancel', p_outcome;
  END IF;

  IF p_admin_notes IS NULL OR length(trim(p_admin_notes)) = 0 THEN
    RAISE EXCEPTION 'admin_notes is required when resolving a dispute';
  END IF;

  IF p_new_deadline IS NOT NULL AND p_outcome <> 'resume' THEN
    RAISE EXCEPTION 'new_deadline can only be set when dispute outcome is resume';
  END IF;

  IF p_new_deadline IS NOT NULL AND p_new_deadline <= v_today_ist THEN
    RAISE EXCEPTION 'new_deadline must be a future date in Asia/Kolkata (received: %, current IST date: %)',
      p_new_deadline, v_today_ist;
  END IF;

  SELECT request_id INTO v_req_id
  FROM disputes
  WHERE dispute_id = p_dispute_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispute % not found', p_dispute_id;
  END IF;

  -- Lock order: collaboration_requests row first, then disputes row
  SELECT * INTO v_req
  FROM collaboration_requests
  WHERE request_id = v_req_id
  FOR UPDATE;

  SELECT * INTO v_dispute
  FROM disputes
  WHERE dispute_id = p_dispute_id
  FOR UPDATE;

  IF v_dispute.status <> 'open' OR v_req.status <> 'disputed' THEN
    RAISE EXCEPTION 'Dispute % cannot be resolved (dispute status: %, request status: %)',
      p_dispute_id, v_dispute.status, v_req.status;
  END IF;

  IF p_faulty_user_id IS NOT NULL AND p_faulty_user_id NOT IN (v_dispute.raised_by, v_dispute.respondent_id) THEN
    RAISE EXCEPTION 'faulty_user_id (%) must be either raised_by (%) or respondent_id (%)',
      p_faulty_user_id, v_dispute.raised_by, v_dispute.respondent_id;
  END IF;

  -- Update dispute first so trg_collab_request_guard validates same-transaction resolution directly
  UPDATE disputes
  SET status = 'resolved',
      outcome = p_outcome,
      faulty_user_id = p_faulty_user_id,
      admin_notes = trim(p_admin_notes),
      resolved_by = p_admin_user_id,
      resolved_at = now()
  WHERE dispute_id = p_dispute_id
  RETURNING * INTO v_dispute;

  v_target_status := CASE p_outcome
    WHEN 'resume' THEN 'accepted'
    WHEN 'complete' THEN 'completed'
    WHEN 'cancel' THEN 'cancelled'
  END;

  v_prev_deadline := v_req.deadline;

  UPDATE collaboration_requests
  SET status = v_target_status,
      deadline = CASE
        WHEN p_outcome = 'resume' AND p_new_deadline IS NOT NULL THEN p_new_deadline
        ELSE deadline
      END
  WHERE request_id = v_req.request_id;

  INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
  VALUES (
    v_req.request_id,
    'dispute_resolved',
    p_admin_user_id,
    now(),
    jsonb_build_object(
      'dispute_id', p_dispute_id,
      'outcome', p_outcome,
      'faulty_user_id', p_faulty_user_id,
      'admin_notes', v_dispute.admin_notes,
      'new_deadline', p_new_deadline
    )
  );

  IF p_outcome = 'resume' AND p_new_deadline IS NOT NULL THEN
    INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
    VALUES (
      v_req.request_id,
      'deadline_set_by_admin',
      p_admin_user_id,
      now(),
      jsonb_build_object(
        'dispute_id', p_dispute_id,
        'previous_deadline', v_prev_deadline,
        'new_deadline', p_new_deadline,
        'timezone', 'Asia/Kolkata'
      )
    );
  END IF;

  IF p_faulty_user_id IS NOT NULL THEN
    SELECT COUNT(*)::INT INTO v_finding_num
    FROM disputes
    WHERE status = 'resolved'
      AND faulty_user_id = p_faulty_user_id;

    IF v_finding_num BETWEEN 1 AND 3 THEN
      INSERT INTO sanctions (
        user_id,
        dispute_id,
        sanction_type,
        reason,
        starts_at,
        imposed_by
      ) VALUES (
        p_faulty_user_id,
        p_dispute_id,
        'warning',
        format('Warning %s of 3: Guilty finding in dispute #%s (%s)', v_finding_num, p_dispute_id, p_outcome),
        now(),
        p_admin_user_id
      )
      RETURNING * INTO v_sanction;

      INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
      VALUES (
        v_req.request_id,
        'sanction_applied',
        p_admin_user_id,
        now(),
        jsonb_build_object(
          'sanction_id', v_sanction.sanction_id,
          'dispute_id', p_dispute_id,
          'user_id', p_faulty_user_id,
          'sanction_type', 'warning',
          'reason', v_sanction.reason,
          'finding_number', v_finding_num
        )
      );
    END IF;
  END IF;

  RETURN v_dispute;
END;
$$ LANGUAGE plpgsql;

-- 3.15 Impose sanction
CREATE OR REPLACE FUNCTION fn_impose_sanction(
  p_user_id INT,
  p_admin_user_id INT,
  p_sanction_type TEXT,
  p_reason TEXT,
  p_dispute_id INT DEFAULT NULL,
  p_ends_at TIMESTAMPTZ DEFAULT NULL,
  p_penalty_amount INT DEFAULT NULL
)
RETURNS sanctions AS $$
DECLARE
  v_admin_role TEXT;
  v_sanction sanctions;
  v_req_id INT;
BEGIN
  SELECT role INTO v_admin_role FROM users WHERE user_id = p_admin_user_id;
  IF v_admin_role IS NULL OR v_admin_role <> 'admin' THEN
    RAISE EXCEPTION 'Unauthorized: only admins can impose sanctions';
  END IF;

  IF p_dispute_id IS NOT NULL THEN
    SELECT request_id INTO v_req_id FROM disputes WHERE dispute_id = p_dispute_id;
    IF v_req_id IS NOT NULL THEN
      -- Lock order: collaboration_requests row first, then disputes row
      PERFORM 1 FROM collaboration_requests WHERE request_id = v_req_id FOR UPDATE;
      PERFORM 1 FROM disputes WHERE dispute_id = p_dispute_id FOR UPDATE;
    END IF;
  END IF;

  INSERT INTO sanctions (
    user_id,
    dispute_id,
    sanction_type,
    reason,
    starts_at,
    ends_at,
    penalty_amount,
    penalty_status,
    imposed_by
  ) VALUES (
    p_user_id,
    p_dispute_id,
    p_sanction_type,
    trim(p_reason),
    now(),
    p_ends_at,
    CASE WHEN p_sanction_type = 'penalty' THEN p_penalty_amount ELSE NULL END,
    CASE WHEN p_sanction_type = 'penalty' THEN 'unpaid' ELSE NULL END,
    p_admin_user_id
  )
  RETURNING * INTO v_sanction;

  IF p_dispute_id IS NOT NULL THEN
    SELECT request_id INTO v_req_id FROM disputes WHERE dispute_id = p_dispute_id;
    IF v_req_id IS NOT NULL THEN
      INSERT INTO campaign_events (request_id, event_type, actor_user_id, occurred_at, details)
      VALUES (
        v_req_id,
        'sanction_applied',
        p_admin_user_id,
        now(),
        jsonb_build_object(
          'sanction_id', v_sanction.sanction_id,
          'dispute_id', p_dispute_id,
          'user_id', p_user_id,
          'sanction_type', p_sanction_type,
          'reason', v_sanction.reason,
          'ends_at', p_ends_at,
          'penalty_amount', p_penalty_amount
        )
      );
    END IF;
  END IF;

  RETURN v_sanction;
END;
$$ LANGUAGE plpgsql;

-- 3.16 Lift sanction
CREATE OR REPLACE FUNCTION fn_lift_sanction(
  p_sanction_id INT,
  p_admin_user_id INT,
  p_reason TEXT DEFAULT NULL
)
RETURNS sanctions AS $$
DECLARE
  v_admin_role TEXT;
  v_sanction sanctions;
BEGIN
  SELECT role INTO v_admin_role FROM users WHERE user_id = p_admin_user_id;
  IF v_admin_role IS NULL OR v_admin_role <> 'admin' THEN
    RAISE EXCEPTION 'Unauthorized: only admins can lift sanctions';
  END IF;

  SELECT * INTO v_sanction
  FROM sanctions
  WHERE sanction_id = p_sanction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sanction % not found', p_sanction_id;
  END IF;

  IF v_sanction.lifted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Sanction % has already been lifted', p_sanction_id;
  END IF;

  UPDATE sanctions
  SET lifted_at = now(),
      lifted_by = p_admin_user_id,
      reason = CASE
        WHEN p_reason IS NOT NULL AND length(trim(p_reason)) > 0
          THEN v_sanction.reason || ' [Lifted: ' || trim(p_reason) || ']'
        ELSE v_sanction.reason
      END
  WHERE sanction_id = p_sanction_id
  RETURNING * INTO v_sanction;

  RETURN v_sanction;
END;
$$ LANGUAGE plpgsql;

-- 3.17 Update penalty status (settled | waived)
CREATE OR REPLACE FUNCTION fn_update_penalty_status(
  p_sanction_id INT,
  p_admin_user_id INT,
  p_penalty_status TEXT
)
RETURNS sanctions AS $$
DECLARE
  v_admin_role TEXT;
  v_sanction sanctions;
BEGIN
  SELECT role INTO v_admin_role FROM users WHERE user_id = p_admin_user_id;
  IF v_admin_role IS NULL OR v_admin_role <> 'admin' THEN
    RAISE EXCEPTION 'Unauthorized: only admins can update penalty status';
  END IF;

  IF p_penalty_status NOT IN ('settled', 'waived') THEN
    RAISE EXCEPTION 'Invalid penalty status transition: %. Must be settled or waived', p_penalty_status;
  END IF;

  SELECT * INTO v_sanction
  FROM sanctions
  WHERE sanction_id = p_sanction_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sanction % not found', p_sanction_id;
  END IF;

  IF v_sanction.sanction_type <> 'penalty' THEN
    RAISE EXCEPTION 'Sanction % is not a penalty', p_sanction_id;
  END IF;

  IF v_sanction.penalty_status <> 'unpaid' THEN
    RAISE EXCEPTION 'Penalty % is already %', p_sanction_id, v_sanction.penalty_status;
  END IF;

  UPDATE sanctions
  SET penalty_status = p_penalty_status
  WHERE sanction_id = p_sanction_id
  RETURNING * INTO v_sanction;

  RETURN v_sanction;
END;
$$ LANGUAGE plpgsql;
