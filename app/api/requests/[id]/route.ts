export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { query, withTransaction } from '@/lib/db'
import { requireAuth } from '@/lib/api-auth'
import {
  assertRequestAccess,
  jsonDbError,
  jsonSuccess,
  jsonZodError,
  parseJsonBody,
  parsePositiveIntId,
} from '@/lib/campaign-api'

const patchActionSchema = z.object({
  action: z.enum([
    'sign',
    'accept',
    'request_changes',
    'reject',
    'decline',
    'complete',
    'cancel',
    'cancel_due_to_block',
  ]),
  reason: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
  change_note: z.string().optional().nullable(),
})

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  const resolvedParams = await params
  const requestId = parsePositiveIntId(resolvedParams.id, 'request ID')
  if (requestId instanceof Response) return requestId

  try {
    const access = await assertRequestAccess(requestId, Number(auth.user.user_id), auth.role)
    if (access instanceof Response) return access

    const [
      detailRes,
      agreementsRes,
      itemsRes,
      submissionsRes,
      eventsRes,
      disputesRes,
      reviewsRes,
    ] = await Promise.all([
      query(
        `SELECT
           cr.*,
           b.business_name,
           b.industry,
           b.contact_phone,
           b.instagram_handle AS business_instagram,
           lb.area_name AS business_area,
           lb.taluka AS business_taluka,
           lb.district AS business_district,
           c.full_name AS creator_name,
           (SELECT sa.handle FROM social_accounts sa
            WHERE sa.creator_id = c.creator_id AND sa.platform = 'instagram'
            LIMIT 1) AS creator_instagram,
           (SELECT cat.category_name FROM creator_categories cc
            JOIN categories cat ON cat.category_id = cc.category_id
            WHERE cc.creator_id = c.creator_id
            ORDER BY cc.is_primary DESC, cat.category_name ASC
            LIMIT 1) AS creator_primary_category,
           lc.area_name AS creator_area,
           lc.taluka AS creator_taluka,
           lc.district AS creator_district,
           ub.user_id AS business_user_id,
           uc.user_id AS creator_user_id,
           ub.email AS business_email,
           uc.email AS creator_email,
           vp.agreement_id,
           vp.agreement_version,
           vp.agreement_status,
           vp.guidelines_version,
           vp.content_hash,
           vp.business_signed_at,
           vp.creator_signed_at,
           vp.total_items,
           vp.submitted_items,
           vp.approved_items,
           vp.revision_requested_items,
           vp.request_sent_at,
           vp.terms_proposed_at,
           vp.agreement_signed_at,
           vp.deadline_set_at,
           vp.work_submitted_at,
           vp.work_approved_at,
           vp.completed_at,
           vp.rejected_at,
           vp.cancelled_at,
           vp.is_overdue,
           vp.can_escalate_missing_deadline,
           vp.can_escalate_unreviewed_submission,
           vp.has_open_dispute,
           vp.open_dispute_id,
           vp.dispute_count,
           vp.latest_dispute_status,
           vp.latest_dispute_raised_at,
           vp.latest_dispute_response_due_at,
           vp.latest_dispute_responded_at,
           vp.latest_dispute_resolved_at,
           vp.latest_dispute_outcome,
           vp.business_is_restricted,
           vp.creator_is_restricted,
           vp.current_stage
         FROM collaboration_requests cr
         JOIN businesses b ON cr.business_id = b.business_id
         JOIN creators c ON cr.creator_id = c.creator_id
         LEFT JOIN locations lb ON b.location_id = lb.location_id
         LEFT JOIN locations lc ON c.location_id = lc.location_id
         JOIN users ub ON b.user_id = ub.user_id
         JOIN users uc ON c.user_id = uc.user_id
         LEFT JOIN v_campaign_progress vp ON cr.request_id = vp.request_id
         WHERE cr.request_id = $1`,
        [requestId]
      ),
      query<{ agreement_id: number; status: string;[key: string]: unknown }>(
        `SELECT *
         FROM agreements
         WHERE request_id = $1
         ORDER BY version DESC`,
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
        `SELECT *
         FROM deliverable_submissions
         WHERE request_id = $1
         ORDER BY submitted_at DESC, submission_id DESC`,
        [requestId]
      ),
      query(
        `SELECT
           ce.event_id,
           ce.request_id,
           ce.event_type,
           ce.actor_user_id,
           ce.occurred_at,
           ce.details,
           u.role AS actor_role
         FROM campaign_events ce
         JOIN users u ON ce.actor_user_id = u.user_id
         WHERE ce.request_id = $1
         ORDER BY ce.occurred_at ASC, ce.event_id ASC`,
        [requestId]
      ),
      query(
        `SELECT
           d.*,
           (d.raised_at + interval '72 hours') AS response_due_at,
           (now() >= d.raised_at + interval '72 hours') AS is_response_window_elapsed,
           (d.status = 'open' AND (d.respondent_responded_at IS NOT NULL OR now() >= d.raised_at + interval '72 hours')) AS can_resolve_now
         FROM disputes d
         WHERE d.request_id = $1
         ORDER BY d.raised_at DESC, d.dispute_id DESC`,
        [requestId]
      ),
      query(
        `SELECT
           r.review_id,
           r.request_id,
           r.reviewer_id,
           r.reviewee_id,
           r.rating,
           r.comment,
           r.created_at,
           u.role AS reviewer_role
         FROM reviews r
         JOIN users u ON r.reviewer_id = u.user_id
         WHERE r.request_id = $1
         ORDER BY r.created_at ASC`,
        [requestId]
      ),
    ])

    const row = detailRes.rows[0]
    if (!row) {
      return NextResponse.json({ success: false, error: 'Request not found' }, { status: 404 })
    }

    const userId = Number(auth.user.user_id)

    // Privacy: reveal business contact_phone only when request is accepted, disputed, or completed
    const contactAllowed =
      row.status === 'accepted' || row.status === 'disputed' || row.status === 'completed'
    if (userId === row.creator_user_id && !contactAllowed) {
      row.contact_phone = null
    }

    // Never expose raw user email addresses to counterparties
    if (userId === row.creator_user_id) {
      delete row.business_email
    } else if (userId === row.business_user_id) {
      delete row.creator_email
    }

    // Nest items per agreement version & attach latest_submission onto active items
    const itemsByAgreement = new Map<number, Record<string, unknown>[]>()
    for (const item of itemsRes.rows) {
      const list = itemsByAgreement.get(item.agreement_id) || []
      list.push(item)
      itemsByAgreement.set(item.agreement_id, list)
    }

    const submissionsByItem = new Map<number, Record<string, unknown>[]>()
    for (const sub of submissionsRes.rows) {
      const list = submissionsByItem.get(sub.item_id) || []
      list.push(sub)
      submissionsByItem.set(sub.item_id, list)
    }

    const agreements = agreementsRes.rows.map((ag) => ({
      ...ag,
      items: itemsByAgreement.get(ag.agreement_id) || [],
    }))

    const currentAgreement =
      agreements.find((ag) => ag.status !== 'superseded') || agreements[0] || null

    const activeItems = (currentAgreement?.items || []).map((item: Record<string, unknown>) => {
      const itemSubs = submissionsByItem.get(Number(item.item_id)) || []
      return {
        ...item,
        latest_submission: itemSubs[0] || null,
        submissions: itemSubs,
      }
    })

    const activeDispute = disputesRes.rows.find((d) => d.status === 'open') || null

    const stages = [
      { key: 'request_sent', label: 'Request sent', timestamp: row.request_sent_at },
      { key: 'terms_proposed', label: 'Terms proposed', timestamp: row.terms_proposed_at },
      { key: 'agreement_signed', label: 'Agreement signed', timestamp: row.agreement_signed_at },
      { key: 'deadline_set', label: 'Deadline set', timestamp: row.deadline_set_at },
      { key: 'work_submitted', label: 'Work submitted', timestamp: row.work_submitted_at },
      { key: 'work_approved', label: 'Work approved', timestamp: row.work_approved_at },
      { key: 'completed', label: 'Completed', timestamp: row.completed_at },
    ]

    return jsonSuccess({
      ...row,
      current_agreement: currentAgreement,
      agreements,
      items: activeItems,
      submissions: submissionsRes.rows,
      timeline: eventsRes.rows,
      events: eventsRes.rows,
      stages,
      disputes: disputesRes.rows,
      active_dispute: activeDispute,
      reviews: reviewsRes.rows,
    })
  } catch (err) {
    console.error('Failed to fetch request:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to fetch collaboration request' },
      { status: 500 }
    )
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return handleAction(request, params)
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  return handleAction(request, params)
}

async function handleAction(
  request: Request,
  paramsPromise: Promise<{ id: string }>
) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  const resolvedParams = await paramsPromise
  const requestId = parsePositiveIntId(resolvedParams.id, 'request ID')
  if (requestId instanceof Response) return requestId

  const parsedBody = await parseJsonBody(request)
  const rawBody: Record<string, unknown> = parsedBody.ok
    ? ((parsedBody.data as Record<string, unknown>) || {})
    : {}

  const url = new URL(request.url)
  const rawAction = String(rawBody.action || url.searchParams.get('action') || '')
    .toLowerCase()
    .trim()

  const normalized = patchActionSchema.safeParse({
    ...rawBody,
    action: rawAction,
  })
  if (!normalized.success) {
    return jsonZodError(normalized.error)
  }

  let { action } = normalized.data
  if (action === 'decline') action = 'reject'
  if (action === 'accept') action = 'sign'

  const reason = (normalized.data.reason ?? normalized.data.note ?? null)?.trim() || null
  const changeNote = (normalized.data.change_note ?? normalized.data.note ?? null)?.trim() || null
  const userId = Number(auth.user.user_id)

  try {
    const result = await withTransaction(userId, async (client) => {
      if (action === 'sign') {
        if (auth.role !== 'creator') {
          throw Object.assign(new Error('Unauthorized: only creators can sign agreements'), {
            code: 'P0001',
          })
        }
        const res = await client.query(`SELECT * FROM fn_sign_agreement($1, $2)`, [requestId, userId])
        return res.rows[0]
      }

      if (action === 'request_changes') {
        if (auth.role !== 'creator') {
          throw Object.assign(new Error('Unauthorized: only creators can request agreement changes'), {
            code: 'P0001',
          })
        }
        if (!changeNote) {
          throw Object.assign(
            new Error('A non-empty change_note is required when requesting agreement changes'),
            { code: 'P0001' }
          )
        }
        const res = await client.query(`SELECT * FROM fn_request_agreement_changes($1, $2, $3)`, [
          requestId,
          userId,
          changeNote,
        ])
        return res.rows[0]
      }

      if (action === 'reject') {
        const crLookup = await client.query<{ creator_id: number }>(
          'SELECT creator_id FROM creators WHERE user_id = $1',
          [userId]
        )
        if (crLookup.rows.length === 0) {
          throw Object.assign(new Error('Unauthorized: only creators can reject requests'), {
            code: 'P0001',
          })
        }
        const res = await client.query(`SELECT * FROM fn_respond_to_request($1, $2, 'reject')`, [
          requestId,
          crLookup.rows[0].creator_id,
        ])
        return res.rows[0]
      }

      if (action === 'complete') {
        const bizLookup = await client.query<{ business_id: number }>(
          'SELECT business_id FROM businesses WHERE user_id = $1',
          [userId]
        )
        if (bizLookup.rows.length === 0) {
          throw Object.assign(new Error('Unauthorized: only businesses can complete requests'), {
            code: 'P0001',
          })
        }
        const res = await client.query(`SELECT * FROM fn_complete_request($1, $2)`, [
          requestId,
          bizLookup.rows[0].business_id,
        ])
        return res.rows[0]
      }

      if (action === 'cancel_due_to_block') {
        const res = await client.query(`SELECT * FROM fn_cancel_blocked_campaign($1, $2)`, [
          requestId,
          userId,
        ])
        return res.rows[0]
      }

      // action === 'cancel'
      const res = await client.query(`SELECT * FROM fn_cancel_request($1, $2, $3)`, [
        requestId,
        userId,
        reason,
      ])
      return res.rows[0]
    })

    return jsonSuccess(result || { request_id: requestId, action }, {
      message: `Request updated with action: ${action}`,
    })
  } catch (err: unknown) {
    return jsonDbError(err, { fallbackMessage: 'State transition failed' })
  }
}
