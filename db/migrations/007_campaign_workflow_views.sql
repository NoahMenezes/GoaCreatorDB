-- Migration: 007_campaign_workflow_views.sql
-- Description: Campaign workflow views (v_user_standing, v_campaign_progress) and updates
--              to v_creator_cards, v_collaborations, v_monthly_request_velocity, and v_admin_kpis

-- 1. View: v_user_standing
-- Exposes guilty_count, warning_count, cancelled_after_signing_count, active restriction,
-- unpaid penalty totals (non-restrictive), and needs_sanction_review (every 4th+ guilty
-- finding must have at least one linked non-warning sanction).
CREATE OR REPLACE VIEW v_user_standing AS
WITH guilty_findings AS (
  SELECT
    d.dispute_id,
    d.faulty_user_id AS user_id,
    d.resolved_at,
    ROW_NUMBER() OVER (
      PARTITION BY d.faulty_user_id
      ORDER BY d.resolved_at ASC, d.dispute_id ASC
    ) AS finding_number
  FROM disputes d
  WHERE d.status = 'resolved'
    AND d.faulty_user_id IS NOT NULL
),
guilty_agg AS (
  SELECT
    gf.user_id,
    COUNT(*)::INT AS guilty_count,
    COUNT(*) FILTER (
      WHERE gf.finding_number >= 4
        AND NOT EXISTS (
          SELECT 1
          FROM sanctions s
          WHERE s.dispute_id = gf.dispute_id
            AND s.user_id = gf.user_id
            AND s.sanction_type IN ('temporary_block', 'suspension', 'penalty')
        )
    )::INT AS pending_review_dispute_count
  FROM guilty_findings gf
  GROUP BY gf.user_id
),
sanctions_agg AS (
  SELECT
    s.user_id,
    COUNT(*) FILTER (WHERE s.sanction_type = 'warning' AND s.lifted_at IS NULL)::INT AS warning_count,
    COUNT(*) FILTER (
      WHERE s.sanction_type = 'penalty'
        AND s.penalty_status = 'unpaid'
        AND s.lifted_at IS NULL
    )::INT AS unpaid_penalty_count,
    COALESCE(
      SUM(s.penalty_amount) FILTER (
        WHERE s.sanction_type = 'penalty'
          AND s.penalty_status = 'unpaid'
          AND s.lifted_at IS NULL
      ),
      0
    )::INT AS unpaid_penalty_total
  FROM sanctions s
  GROUP BY s.user_id
),
cancelled_agg AS (
  SELECT
    ce.actor_user_id AS user_id,
    COUNT(*)::INT AS cancelled_after_signing_count
  FROM campaign_events ce
  WHERE ce.event_type = 'request_cancelled'
    AND ce.details->>'previous_status' = 'accepted'
  GROUP BY ce.actor_user_id
)
SELECT
  u.user_id,
  u.email,
  u.role,
  COALESCE(ga.guilty_count, 0) AS guilty_count,
  COALESCE(sa.warning_count, 0) AS warning_count,
  COALESCE(ca.cancelled_after_signing_count, 0) AS cancelled_after_signing_count,
  ar.sanction_id AS active_sanction_id,
  ar.sanction_type AS active_restriction_type,
  ar.reason AS restriction_reason,
  ar.starts_at AS restriction_starts_at,
  ar.ends_at AS restriction_ends_at,
  (ar.sanction_id IS NOT NULL) AS is_restricted,
  COALESCE(sa.unpaid_penalty_count, 0) AS unpaid_penalty_count,
  COALESCE(sa.unpaid_penalty_total, 0) AS unpaid_penalty_total,
  (COALESCE(ga.pending_review_dispute_count, 0) > 0) AS needs_sanction_review,
  COALESCE(ga.pending_review_dispute_count, 0) AS pending_review_dispute_count
FROM users u
LEFT JOIN guilty_agg ga ON u.user_id = ga.user_id
LEFT JOIN sanctions_agg sa ON u.user_id = sa.user_id
LEFT JOIN cancelled_agg ca ON u.user_id = ca.user_id
LEFT JOIN LATERAL (
  SELECT
    s.sanction_id,
    s.sanction_type,
    s.reason,
    s.starts_at,
    s.ends_at
  FROM sanctions s
  WHERE s.user_id = u.user_id
    AND s.sanction_type IN ('temporary_block', 'suspension')
    AND s.lifted_at IS NULL
    AND s.starts_at <= now()
    AND (s.ends_at IS NULL OR s.ends_at > now())
  ORDER BY
    CASE s.sanction_type WHEN 'suspension' THEN 1 ELSE 2 END ASC,
    s.ends_at DESC NULLS FIRST,
    s.sanction_id DESC
  LIMIT 1
) ar ON true;

-- 2. View: v_campaign_progress
-- Exposes 7 timeline stage timestamps, item/submission progress, overdue (Asia/Kolkata)
-- & 7-day escalation flags, dispute markers, and counterpart restriction flags.
CREATE OR REPLACE VIEW v_campaign_progress AS
WITH active_agreements AS (
  SELECT
    a.agreement_id,
    a.request_id,
    a.version,
    a.status,
    a.collab_type,
    a.offered_amount,
    a.guidelines_version,
    a.content_hash,
    a.business_signed_at,
    a.creator_signed_at,
    a.created_at
  FROM agreements a
  WHERE a.status <> 'superseded'
),
latest_item_submissions AS (
  SELECT DISTINCT ON (ds.item_id)
    ds.item_id,
    ds.request_id,
    ds.submission_id,
    ds.status,
    ds.submitted_at,
    ds.reviewed_at
  FROM deliverable_submissions ds
  ORDER BY ds.item_id, ds.submitted_at DESC, ds.submission_id DESC
),
item_progress AS (
  SELECT
    aa.request_id,
    COUNT(ai.item_id)::INT AS total_items,
    COUNT(lis.submission_id) FILTER (WHERE lis.status IN ('submitted', 'approved'))::INT AS submitted_items,
    COUNT(lis.submission_id) FILTER (WHERE lis.status = 'approved')::INT AS approved_items,
    COUNT(lis.submission_id) FILTER (WHERE lis.status = 'revision_requested')::INT AS revision_requested_items,
    CASE
      WHEN COUNT(ai.item_id) > 0
       AND COUNT(lis.submission_id) FILTER (WHERE lis.status IN ('submitted', 'approved')) = COUNT(ai.item_id)
      THEN MAX(lis.submitted_at)
      ELSE NULL
    END AS work_submitted_at,
    CASE
      WHEN COUNT(ai.item_id) > 0
       AND COUNT(lis.submission_id) FILTER (WHERE lis.status = 'approved') = COUNT(ai.item_id)
      THEN MAX(lis.reviewed_at)
      ELSE NULL
    END AS work_approved_at,
    BOOL_OR(lis.status = 'submitted' AND now() >= lis.submitted_at + interval '7 days') AS has_7d_unreviewed_submission
  FROM active_agreements aa
  JOIN agreement_items ai ON aa.agreement_id = ai.agreement_id
  LEFT JOIN latest_item_submissions lis ON ai.item_id = lis.item_id
  GROUP BY aa.request_id
),
event_timestamps AS (
  SELECT
    ce.request_id,
    MAX(ce.occurred_at) FILTER (WHERE ce.event_type IN ('deadline_set', 'deadline_set_by_admin')) AS deadline_set_at,
    MAX(ce.occurred_at) FILTER (
      WHERE ce.event_type = 'campaign_completed'
         OR (ce.event_type = 'dispute_resolved' AND ce.details->>'outcome' = 'complete')
    ) AS completed_at,
    MAX(ce.occurred_at) FILTER (WHERE ce.event_type = 'request_rejected') AS rejected_at,
    MAX(ce.occurred_at) FILTER (WHERE ce.event_type IN ('request_cancelled', 'campaign_cancelled_blocked')) AS cancelled_at
  FROM campaign_events ce
  GROUP BY ce.request_id
),
dispute_summary AS (
  SELECT
    d.request_id,
    COUNT(*)::INT AS dispute_count,
    BOOL_OR(d.status = 'open') AS has_open_dispute,
    MAX(d.dispute_id) FILTER (WHERE d.status = 'open') AS open_dispute_id
  FROM disputes d
  GROUP BY d.request_id
),
latest_dispute AS (
  SELECT DISTINCT ON (d.request_id)
    d.request_id,
    d.dispute_id,
    d.status,
    d.raised_at,
    d.raised_at + interval '72 hours' AS response_due_at,
    d.respondent_responded_at,
    d.resolved_at,
    d.outcome
  FROM disputes d
  ORDER BY d.request_id, d.raised_at DESC, d.dispute_id DESC
)
SELECT
  cr.request_id,
  cr.business_id,
  cr.creator_id,
  cr.status,
  cr.deadline,
  aa.agreement_id,
  aa.version AS agreement_version,
  aa.status AS agreement_status,
  COALESCE(aa.collab_type, cr.collab_type) AS collab_type,
  COALESCE(aa.offered_amount, cr.offered_amount) AS offered_amount,
  aa.guidelines_version,
  aa.content_hash,
  aa.business_signed_at,
  aa.creator_signed_at,
  COALESCE(ip.total_items, 0) AS total_items,
  COALESCE(ip.submitted_items, 0) AS submitted_items,
  COALESCE(ip.approved_items, 0) AS approved_items,
  COALESCE(ip.revision_requested_items, 0) AS revision_requested_items,
  cr.requested_at AS request_sent_at,
  aa.created_at AS terms_proposed_at,
  aa.creator_signed_at AS agreement_signed_at,
  et.deadline_set_at,
  ip.work_submitted_at,
  ip.work_approved_at,
  et.completed_at,
  et.rejected_at,
  et.cancelled_at,
  (cr.status = 'accepted' AND cr.deadline IS NOT NULL AND (now() AT TIME ZONE 'Asia/Kolkata')::date > cr.deadline) AS is_overdue,
  (cr.status = 'accepted' AND cr.deadline IS NULL AND aa.creator_signed_at IS NOT NULL AND now() >= aa.creator_signed_at + interval '7 days') AS can_escalate_missing_deadline,
  (cr.status = 'accepted' AND COALESCE(ip.has_7d_unreviewed_submission, false)) AS can_escalate_unreviewed_submission,
  COALESCE(ds.has_open_dispute, false) AS has_open_dispute,
  ds.open_dispute_id,
  COALESCE(ds.dispute_count, 0) AS dispute_count,
  ld.status AS latest_dispute_status,
  ld.raised_at AS latest_dispute_raised_at,
  ld.response_due_at AS latest_dispute_response_due_at,
  ld.respondent_responded_at AS latest_dispute_responded_at,
  ld.resolved_at AS latest_dispute_resolved_at,
  ld.outcome AS latest_dispute_outcome,
  vs_biz.is_restricted AS business_is_restricted,
  vs_cr.is_restricted AS creator_is_restricted,
  CASE
    WHEN cr.status = 'disputed' THEN 'disputed'
    WHEN cr.status = 'rejected' THEN 'rejected'
    WHEN cr.status = 'cancelled' THEN 'cancelled'
    WHEN cr.status = 'completed' THEN 'completed'
    WHEN ip.work_approved_at IS NOT NULL THEN 'work_approved'
    WHEN ip.work_submitted_at IS NOT NULL THEN 'work_submitted'
    WHEN cr.deadline IS NOT NULL THEN 'deadline_set'
    WHEN aa.creator_signed_at IS NOT NULL THEN 'agreement_signed'
    WHEN aa.agreement_id IS NOT NULL THEN 'terms_proposed'
    ELSE 'request_sent'
  END AS current_stage
FROM collaboration_requests cr
JOIN businesses b ON cr.business_id = b.business_id
JOIN creators c ON cr.creator_id = c.creator_id
JOIN v_user_standing vs_biz ON b.user_id = vs_biz.user_id
JOIN v_user_standing vs_cr ON c.user_id = vs_cr.user_id
LEFT JOIN active_agreements aa ON cr.request_id = aa.request_id
LEFT JOIN item_progress ip ON cr.request_id = ip.request_id
LEFT JOIN event_timestamps et ON cr.request_id = et.request_id
LEFT JOIN dispute_summary ds ON cr.request_id = ds.request_id
LEFT JOIN latest_dispute ld ON cr.request_id = ld.request_id;

-- 3. Update v_creator_cards: exclude restricted creators from discovery
CREATE OR REPLACE VIEW v_creator_cards AS
WITH creator_cats AS (
  SELECT
    cc.creator_id,
    jsonb_agg(
      jsonb_build_object(
        'category_id', c.category_id,
        'category_name', c.category_name,
        'is_primary', cc.is_primary
      ) ORDER BY cc.is_primary DESC, c.category_name ASC
    ) AS categories,
    MAX(CASE WHEN cc.is_primary THEN c.category_name ELSE NULL END) AS primary_category
  FROM creator_categories cc
  JOIN categories c ON cc.category_id = c.category_id
  GROUP BY cc.creator_id
),
creator_metrics_agg AS (
  SELECT
    sa.creator_id,
    COALESCE(SUM(lm.follower_count), 0)::INT AS total_followers,
    ROUND(COALESCE(AVG(lm.engagement_rate), 0)::numeric, 2) AS avg_engagement_rate,
    BOOL_OR(lm.data_source = 'admin_verified') AS has_admin_verified_metrics
  FROM social_accounts sa
  LEFT JOIN v_creator_latest_metrics lm ON sa.account_id = lm.account_id
  GROUP BY sa.creator_id
),
creator_reviews_agg AS (
  SELECT
    r.reviewee_id,
    ROUND(AVG(r.rating)::numeric, 2) AS avg_rating,
    COUNT(r.review_id)::INT AS review_count
  FROM reviews r
  GROUP BY r.reviewee_id
)
SELECT
  cr.creator_id,
  cr.user_id,
  u.email,
  cr.full_name,
  cr.bio,
  cr.accepts_barter,
  cr.min_paid_rate,
  cr.created_at,
  l.location_id,
  l.area_name,
  l.taluka,
  l.district,
  COALESCE(cc.categories, '[]'::jsonb) AS categories,
  cc.primary_category,
  COALESCE(cma.total_followers, 0) AS total_followers,
  COALESCE(cma.avg_engagement_rate, 0) AS avg_engagement_rate,
  COALESCE(cra.avg_rating, 0) AS avg_rating,
  COALESCE(cra.review_count, 0) AS review_count,
  u.is_verified AS is_account_verified,
  COALESCE(cma.has_admin_verified_metrics, false) AS is_metrics_verified,
  (u.is_verified OR COALESCE(cma.has_admin_verified_metrics, false)) AS is_verified
FROM creators cr
JOIN users u ON cr.user_id = u.user_id
JOIN v_user_standing vs ON u.user_id = vs.user_id
JOIN locations l ON cr.location_id = l.location_id
LEFT JOIN creator_cats cc ON cr.creator_id = cc.creator_id
LEFT JOIN creator_metrics_agg cma ON cr.creator_id = cma.creator_id
LEFT JOIN creator_reviews_agg cra ON cr.user_id = cra.reviewee_id
WHERE NOT vs.is_restricted;

-- 4. Update v_collaborations: include disputed active campaigns
CREATE OR REPLACE VIEW v_collaborations AS
SELECT
  cr.request_id,
  cr.business_id,
  b.business_name,
  cr.creator_id,
  c.full_name AS creator_name,
  bl.area_name AS business_area,
  bl.taluka AS business_taluka,
  cl.area_name AS creator_area,
  cl.taluka AS creator_taluka,
  cr.collab_type,
  cr.offered_amount,
  cr.offer_details,
  cr.deliverables,
  cr.message,
  cr.status,
  cr.requested_at,
  cr.responded_at,
  cr.deadline
FROM collaboration_requests cr
JOIN businesses b ON cr.business_id = b.business_id
JOIN locations bl ON b.location_id = bl.location_id
JOIN creators c ON cr.creator_id = c.creator_id
JOIN locations cl ON c.location_id = cl.location_id
WHERE cr.status IN ('accepted', 'disputed', 'completed');

-- 5. Update v_monthly_request_velocity: append disputed_count
CREATE OR REPLACE VIEW v_monthly_request_velocity AS
SELECT
  to_char(date_trunc('month', requested_at AT TIME ZONE 'Asia/Kolkata'), 'YYYY-MM') AS month,
  COUNT(*)::INT AS total_requests,
  COUNT(CASE WHEN status = 'pending' THEN 1 END)::INT AS pending_count,
  COUNT(CASE WHEN status = 'accepted' THEN 1 END)::INT AS accepted_count,
  COUNT(CASE WHEN status = 'completed' THEN 1 END)::INT AS completed_count,
  COUNT(CASE WHEN status = 'rejected' THEN 1 END)::INT AS rejected_count,
  COUNT(CASE WHEN status = 'cancelled' THEN 1 END)::INT AS cancelled_count,
  COALESCE(SUM(offered_amount), 0)::BIGINT AS total_offered_amount,
  COALESCE(SUM(CASE WHEN status = 'completed' THEN offered_amount ELSE 0 END), 0)::BIGINT AS completed_offered_amount,
  COUNT(CASE WHEN status = 'disputed' THEN 1 END)::INT AS disputed_count
FROM collaboration_requests
GROUP BY date_trunc('month', requested_at AT TIME ZONE 'Asia/Kolkata')
ORDER BY date_trunc('month', requested_at AT TIME ZONE 'Asia/Kolkata') DESC;

-- 6. Update v_admin_kpis: append dispute & sanction KPIs
CREATE OR REPLACE VIEW v_admin_kpis AS
SELECT
  (SELECT COUNT(*)::INT FROM users) AS total_users,
  (SELECT COUNT(*)::INT FROM creators) AS total_creators,
  (SELECT COUNT(*)::INT FROM businesses) AS total_businesses,
  (SELECT COUNT(*)::INT FROM users WHERE is_verified = true) AS verified_users,
  (SELECT COUNT(*)::INT FROM collaboration_requests WHERE status = 'pending') AS pending_requests,
  (SELECT COUNT(*)::INT FROM collaboration_requests WHERE status = 'accepted') AS active_collaborations,
  (SELECT COUNT(*)::INT FROM collaboration_requests WHERE status = 'completed') AS completed_collaborations,
  (SELECT COALESCE(SUM(offered_amount), 0)::BIGINT FROM collaboration_requests WHERE status = 'completed' AND collab_type IN ('paid', 'hybrid')) AS total_completed_deal_volume,
  (SELECT ROUND(AVG(rating)::numeric, 2) FROM reviews) AS platform_avg_rating,
  (SELECT COUNT(*)::INT FROM audit_log) AS total_audit_entries,
  (SELECT COUNT(*)::INT FROM collaboration_requests WHERE status = 'disputed') AS disputed_collaborations,
  (SELECT COUNT(*)::INT FROM disputes WHERE status = 'open') AS open_disputes,
  (SELECT COUNT(*)::INT FROM v_user_standing WHERE is_restricted = true) AS restricted_users,
  (SELECT COUNT(*)::INT FROM v_user_standing WHERE needs_sanction_review = true) AS users_needing_sanction_review;
