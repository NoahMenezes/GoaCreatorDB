export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { query } from '@/lib/db'
import { requireAdmin } from '@/lib/api-auth'
import { jsonSuccess, parsePositiveIntId } from '@/lib/campaign-api'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request)
  if (auth instanceof Response) return auth

  const resolvedParams = await params
  const disputeId = parsePositiveIntId(resolvedParams.id, 'dispute ID')
  if (disputeId instanceof Response) return disputeId

  try {
    const disputeRes = await query(
      `SELECT
         d.*,
         (d.raised_at + interval '72 hours') AS response_due_at,
         (now() >= d.raised_at + interval '72 hours') AS is_response_window_elapsed,
         (d.status = 'open' AND (d.respondent_responded_at IS NOT NULL OR now() >= d.raised_at + interval '72 hours')) AS can_resolve_now,
         GREATEST(0, EXTRACT(EPOCH FROM ((d.raised_at + interval '72 hours') - now())) / 3600.0) AS remaining_hours,
         GREATEST(0, EXTRACT(EPOCH FROM (now() - d.raised_at)) / 3600.0) AS age_hours,
         ur.email AS raised_by_email,
         ur.role AS raised_by_role,
         uresp.email AS respondent_email,
         uresp.role AS respondent_role,
         uresolved.email AS resolved_by_email
       FROM disputes d
       JOIN users ur ON d.raised_by = ur.user_id
       JOIN users uresp ON d.respondent_id = uresp.user_id
       LEFT JOIN users uresolved ON d.resolved_by = uresolved.user_id
       WHERE d.dispute_id = $1`,
      [disputeId]
    )

    if (disputeRes.rows.length === 0) {
      return NextResponse.json({ success: false, error: 'Dispute not found' }, { status: 404 })
    }

    const dispute = disputeRes.rows[0]
    const requestId = dispute.request_id

    const [
      requestRes,
      agreementsRes,
      itemsRes,
      submissionsRes,
      eventsRes,
      standingsRes,
      sanctionsRes,
    ] = await Promise.all([
      query(
        `SELECT
           cr.*,
           b.business_name,
           b.user_id AS business_user_id,
           b.contact_phone,
           c.full_name AS creator_name,
           c.user_id AS creator_user_id,
           ub.email AS business_email,
           uc.email AS creator_email,
           vp.*
         FROM collaboration_requests cr
         JOIN businesses b ON cr.business_id = b.business_id
         JOIN creators c ON cr.creator_id = c.creator_id
         JOIN users ub ON b.user_id = ub.user_id
         JOIN users uc ON c.user_id = uc.user_id
         LEFT JOIN v_campaign_progress vp ON cr.request_id = vp.request_id
         WHERE cr.request_id = $1`,
        [requestId]
      ),
      query<{ agreement_id: number; status: string;[key: string]: unknown }>(
        `SELECT * FROM agreements WHERE request_id = $1 ORDER BY version DESC`,
        [requestId]
      ),
      query(
        `SELECT ai.*
         FROM agreement_items ai
         JOIN agreements a ON ai.agreement_id = a.agreement_id
         WHERE a.request_id = $1
         ORDER BY a.version DESC, ai.sort_order ASC`,
        [requestId]
      ),
      query(
        `SELECT * FROM deliverable_submissions
         WHERE request_id = $1
         ORDER BY submitted_at DESC, submission_id DESC`,
        [requestId]
      ),
      query(
        `SELECT ce.*, u.role AS actor_role
         FROM campaign_events ce
         JOIN users u ON ce.actor_user_id = u.user_id
         WHERE ce.request_id = $1
         ORDER BY ce.occurred_at ASC, ce.event_id ASC`,
        [requestId]
      ),
      query(
        `SELECT * FROM v_user_standing WHERE user_id IN ($1, $2)`,
        [dispute.raised_by, dispute.respondent_id]
      ),
      query(
        `SELECT * FROM sanctions WHERE dispute_id = $1 ORDER BY created_at DESC`,
        [disputeId]
      ),
    ])

    const itemsByAg = new Map<number, Record<string, unknown>[]>()
    for (const item of itemsRes.rows) {
      const list = itemsByAg.get(item.agreement_id) || []
      list.push(item)
      itemsByAg.set(item.agreement_id, list)
    }

    const agreements = agreementsRes.rows.map((ag) => ({
      ...ag,
      items: itemsByAg.get(ag.agreement_id) || [],
    }))
    const signedAgreement =
      agreements.find((a) => a.status === 'signed') ||
      agreements.find((a) => a.status !== 'superseded') ||
      agreements[0] ||
      null

    const raisedByStanding = standingsRes.rows.find((s) => s.user_id === dispute.raised_by) || null
    const respondentStanding =
      standingsRes.rows.find((s) => s.user_id === dispute.respondent_id) || null

    const restrictedParties = [raisedByStanding, respondentStanding].filter(
      (s): s is NonNullable<typeof s> => Boolean(s?.is_restricted)
    )
    const counterpartyRestrictedHint =
      restrictedParties.length > 0
        ? `Counterparty restricted: ${restrictedParties
          .map((p) => `${p.email} (${p.active_restriction_type})`)
          .join(', ')}`
        : null

    return jsonSuccess({
      dispute,
      request: requestRes.rows[0] || null,
      signed_agreement: signedAgreement,
      agreements,
      items: signedAgreement?.items || [],
      submissions: submissionsRes.rows,
      timeline: eventsRes.rows,
      raised_by_standing: raisedByStanding,
      respondent_standing: respondentStanding,
      counterparty_restricted_hint: counterpartyRestrictedHint,
      linked_sanctions: sanctionsRes.rows,
    })
  } catch (err) {
    console.error('Failed to load admin dispute detail:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load dispute arbitration details' },
      { status: 500 }
    )
  }
}
