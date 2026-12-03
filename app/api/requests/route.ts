export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { query, withTransaction } from '@/lib/db'
import { requireAuth } from '@/lib/api-auth'
import { jsonDbError, jsonSuccess, jsonZodError, parseJsonBody } from '@/lib/campaign-api'

const agreementItemInputSchema = z.object({
  item_type: z.enum(['reel', 'story', 'post', 'video', 'other'], {
    message: "item_type must be 'reel', 'story', 'post', 'video', or 'other'",
  }),
  platform: z.enum(['instagram', 'youtube'], {
    message: "platform must be 'instagram' or 'youtube'",
  }),
  description: z.string().trim().min(1, { message: 'Each item requires a non-empty description' }),
  sort_order: z.coerce.number().int().min(1).optional(),
})

const createBookingSchema = z
  .object({
    creator_id: z.coerce.number().int().positive({ message: 'Valid creator_id is required' }),
    collab_type: z.enum(['paid', 'barter', 'hybrid'], {
      message: "collab_type must be 'paid', 'barter', or 'hybrid'",
    }),
    offered_amount: z.coerce.number().int().min(0, { message: 'offered_amount must be >= 0' }).default(0),
    offer_details: z.string().optional().nullable(),
    message: z.string().optional().nullable(),
    terms_text: z.string().trim().min(1, { message: 'terms_text is required' }),
    guidelines_version: z.string().trim().min(1).default('2026-12-v1'),
    guidelines_accepted: z.boolean().optional(),
    acceptGuidelines: z.boolean().optional(),
    items: z
      .array(agreementItemInputSchema)
      .min(1, { message: 'At least one structured deliverable item is required' }),
    deadline: z.unknown().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.deadline !== undefined && data.deadline !== null && data.deadline !== '') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Deadline cannot be set at booking; set it after the agreement is signed',
        path: ['deadline'],
      })
    }

    if (data.guidelines_accepted !== true && data.acceptGuidelines !== true) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'You must accept the GoaConnect collaboration guidelines before booking',
        path: ['guidelines_accepted'],
      })
    }

    if ((data.collab_type === 'paid' || data.collab_type === 'hybrid') && data.offered_amount <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'offered_amount must be greater than 0 for paid and hybrid collaborations',
        path: ['offered_amount'],
      })
    }
  })

export async function GET(request: Request) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  const { searchParams } = new URL(request.url)
  const status = searchParams.get('status')?.trim()
  const q = searchParams.get('q')?.trim()
  const overdueOnly = searchParams.get('overdue') === 'true' || searchParams.get('overdue') === '1'
  const role = auth.role
  const userId = Number(auth.user.user_id)

  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '20', 10) || 20))
  const offset = (page - 1) * limit

  try {
    let sql = `
      SELECT
        cr.request_id,
        cr.business_id,
        cr.creator_id,
        cr.collab_type,
        cr.offered_amount,
        cr.offer_details,
        cr.deliverables,
        cr.message,
        cr.status,
        cr.requested_at,
        cr.responded_at,
        cr.deadline,
        b.business_name,
        b.industry AS business_industry,
        c.full_name AS creator_name,
        (SELECT handle FROM social_accounts sa WHERE sa.creator_id = c.creator_id LIMIT 1) AS creator_handle,
        CASE
          WHEN cr.status IN ('accepted', 'disputed', 'completed') THEN b.contact_phone
          ELSE NULL
        END AS contact_phone,
        vp.agreement_id,
        vp.agreement_version,
        vp.agreement_status,
        vp.guidelines_version,
        vp.business_signed_at,
        vp.creator_signed_at,
        vp.total_items,
        vp.submitted_items,
        vp.approved_items,
        vp.revision_requested_items,
        vp.deadline_set_at,
        vp.work_submitted_at,
        vp.work_approved_at,
        vp.completed_at,
        vp.current_stage,
        vp.is_overdue,
        vp.can_escalate_missing_deadline,
        vp.can_escalate_unreviewed_submission,
        vp.has_open_dispute,
        vp.open_dispute_id,
        (SELECT d.respondent_id FROM disputes d WHERE d.dispute_id = vp.open_dispute_id AND d.respondent_responded_at IS NULL) AS awaiting_dispute_respondent_id,
        vp.dispute_count,
        vp.latest_dispute_status,
        vp.latest_dispute_outcome,
        vp.business_is_restricted,
        vp.creator_is_restricted,
        COUNT(*) OVER() AS total_count
      FROM collaboration_requests cr
      JOIN businesses b ON cr.business_id = b.business_id
      JOIN creators c ON cr.creator_id = c.creator_id
      LEFT JOIN v_campaign_progress vp ON cr.request_id = vp.request_id
    `

    const conditions: string[] = []
    const params: unknown[] = []

    if (role === 'creator') {
      params.push(userId)
      conditions.push(`c.user_id = $${params.length}`)
    } else if (role === 'business') {
      params.push(userId)
      conditions.push(`b.user_id = $${params.length}`)
    } else if (role !== 'admin') {
      const emptyMeta = { page, limit, total: 0, totalPages: 0, hasNext: false, hasPrev: false }
      return jsonSuccess([], { pagination: emptyMeta, meta: emptyMeta })
    }

    if (status && status !== 'all') {
      params.push(status)
      conditions.push(`cr.status = $${params.length}`)
    }

    if (overdueOnly) {
      conditions.push('vp.is_overdue = true')
    }

    if (q) {
      params.push(`%${q}%`)
      const paramIdx = params.length
      conditions.push(`(
        c.full_name ILIKE $${paramIdx}
        OR b.business_name ILIKE $${paramIdx}
        OR cr.deliverables ILIKE $${paramIdx}
        OR cr.offer_details ILIKE $${paramIdx}
      )`)
    }

    if (conditions.length > 0) {
      sql += ' WHERE ' + conditions.join(' AND ')
    }

    sql += ' ORDER BY cr.requested_at DESC, cr.request_id DESC'

    params.push(limit)
    sql += ` LIMIT $${params.length}`
    params.push(offset)
    sql += ` OFFSET $${params.length}`

    const res = await query(sql, params)
    const total = res.rows.length > 0 ? Number(res.rows[0].total_count) : 0
    const totalPages = Math.ceil(total / limit)

    const data = res.rows.map((row) => {
      delete (row as Record<string, unknown>).total_count
      return row
    })

    const pagination = {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    }

    return jsonSuccess(data, { pagination, meta: pagination })
  } catch (err) {
    console.error('Failed to fetch requests:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to fetch collaboration requests' },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  const url = new URL(request.url)
  const queryId = url.searchParams.get('id')
  const queryAction = url.searchParams.get('action')

  if (queryId && queryAction) {
    const { PATCH: patchHandler } = await import('@/app/api/requests/[id]/route')
    return patchHandler(request, { params: Promise.resolve({ id: queryId }) })
  }

  if (auth.role !== 'business') {
    return NextResponse.json(
      { success: false, error: 'Only business accounts can create collaboration requests' },
      { status: 403 }
    )
  }

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parseResult = createBookingSchema.safeParse(parsedBody.data)
  if (!parseResult.success) {
    return jsonZodError(parseResult.error)
  }

  const {
    creator_id,
    collab_type,
    offered_amount,
    offer_details,
    message,
    terms_text,
    guidelines_version,
    items,
  } = parseResult.data

  const userId = Number(auth.user.user_id)
  const normalizedItems = items.map((item, idx) => ({
    item_type: item.item_type,
    platform: item.platform,
    description: item.description,
    sort_order: item.sort_order ?? idx + 1,
  }))

  try {
    const created = await withTransaction(userId, async (client) => {
      const reqRes = await client.query<{ request_id: number }>(
        `SELECT * FROM fn_create_campaign_request($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
        [
          userId,
          creator_id,
          collab_type,
          offered_amount,
          offer_details || null,
          message || null,
          terms_text,
          guidelines_version,
          JSON.stringify(normalizedItems),
        ]
      )
      const reqRow = reqRes.rows[0]

      const agRes = await client.query(
        `SELECT * FROM agreements WHERE request_id = $1 AND status <> 'superseded' LIMIT 1`,
        [reqRow.request_id]
      )
      const agreement = agRes.rows[0]

      const itemsRes = agreement
        ? await client.query(
            `SELECT * FROM agreement_items WHERE agreement_id = $1 ORDER BY sort_order ASC`,
            [agreement.agreement_id]
          )
        : { rows: [] }

      return {
        ...reqRow,
        agreement,
        items: itemsRes.rows,
      }
    })

    return jsonSuccess(created, {
      status: 201,
      message: 'Collaboration request and agreement v1 created',
    })
  } catch (err: unknown) {
    return jsonDbError(err, { fallbackMessage: 'Failed to create collaboration request' })
  }
}
