export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { query, withTransaction } from '@/lib/db'
import { requireAdmin } from '@/lib/api-auth'
import { jsonDbError, jsonSuccess, jsonZodError, parseJsonBody } from '@/lib/campaign-api'

const imposeSanctionSchema = z
  .object({
    user_id: z.coerce.number().int().positive({ message: 'Valid user_id is required' }),
    sanction_type: z.enum(['warning', 'temporary_block', 'suspension', 'penalty']).optional(),
    type: z.enum(['warning', 'temporary_block', 'suspension', 'penalty']).optional(),
    reason: z.string().trim().min(1, { message: 'Sanction reason is required' }),
    dispute_id: z.coerce.number().int().positive().nullable().optional().default(null),
    ends_at: z.string().trim().nullable().optional().default(null),
    penalty_amount: z.coerce.number().int().positive().nullable().optional().default(null),
  })
  .superRefine((data, ctx) => {
    const st = data.sanction_type || data.type
    if (!st) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "sanction_type (or type) is required: 'warning', 'temporary_block', 'suspension', or 'penalty'",
        path: ['sanction_type'],
      })
      return
    }
    if (st === 'temporary_block' && !data.ends_at) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'ends_at is required for temporary_block',
        path: ['ends_at'],
      })
    }
    if (st === 'penalty' && (!data.penalty_amount || data.penalty_amount <= 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'penalty_amount > 0 is required for penalty',
        path: ['penalty_amount'],
      })
    }
    if (st === 'warning' && data.ends_at) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'warning sanctions cannot have an ends_at date',
        path: ['ends_at'],
      })
    }
  })

export async function GET(request: Request) {
  const auth = await requireAdmin(request)
  if (auth instanceof Response) return auth

  const { searchParams } = new URL(request.url)
  const needsReviewOnly =
    searchParams.get('needs_review') === 'true' || searchParams.get('needs_sanction_review') === 'true'
  const filterType = searchParams.get('type')?.trim()
  const filterUserId = searchParams.get('user_id') ? Number(searchParams.get('user_id')) : null

  try {
    const [standingsRes, sanctionsRes] = await Promise.all([
      query(
        `SELECT
           vs.*,
           c.full_name AS creator_name,
           b.business_name,
           COALESCE(
             (
               SELECT jsonb_agg(
                 jsonb_build_object(
                   'dispute_id', gf.dispute_id,
                   'request_id', gf.request_id,
                   'resolved_at', gf.resolved_at
                 ) ORDER BY gf.resolved_at ASC, gf.dispute_id ASC
               )
               FROM (
                 SELECT
                   d.dispute_id,
                   d.request_id,
                   d.resolved_at,
                   d.faulty_user_id,
                   ROW_NUMBER() OVER (
                     PARTITION BY d.faulty_user_id
                     ORDER BY d.resolved_at ASC, d.dispute_id ASC
                   ) AS finding_number
                 FROM disputes d
                 WHERE d.status = 'resolved' AND d.faulty_user_id = vs.user_id
               ) gf
               WHERE gf.finding_number >= 4
                 AND NOT EXISTS (
                   SELECT 1 FROM sanctions sx
                   WHERE sx.dispute_id = gf.dispute_id
                     AND sx.user_id = vs.user_id
                     AND sx.sanction_type IN ('temporary_block', 'suspension', 'penalty')
                 )
             ),
             '[]'::jsonb
           ) AS pending_review_disputes
         FROM v_user_standing vs
         LEFT JOIN creators c ON vs.user_id = c.user_id
         LEFT JOIN businesses b ON vs.user_id = b.user_id
         WHERE vs.guilty_count > 0
            OR vs.warning_count > 0
            OR vs.is_restricted = true
            OR vs.unpaid_penalty_count > 0
            OR vs.needs_sanction_review = true
            OR vs.cancelled_after_signing_count > 0
         ORDER BY
           vs.needs_sanction_review DESC,
           vs.pending_review_dispute_count DESC,
           vs.is_restricted DESC,
           vs.guilty_count DESC,
           vs.unpaid_penalty_total DESC,
           vs.user_id ASC`
      ),
      (() => {
        const conds: string[] = []
        const params: unknown[] = []
        if (filterType) {
          params.push(filterType)
          conds.push(`s.sanction_type = $${params.length}`)
        }
        if (filterUserId && Number.isInteger(filterUserId) && filterUserId > 0) {
          params.push(filterUserId)
          conds.push(`s.user_id = $${params.length}`)
        }
        const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : ''
        return query(
          `SELECT
             s.*,
             u.email AS user_email,
             u.role AS user_role,
             c.full_name AS creator_name,
             b.business_name,
             ui.email AS imposed_by_email,
             ul.email AS lifted_by_email,
             vs.needs_sanction_review AS user_needs_sanction_review
           FROM sanctions s
           JOIN users u ON s.user_id = u.user_id
           LEFT JOIN creators c ON s.user_id = c.user_id
           LEFT JOIN businesses b ON s.user_id = b.user_id
           JOIN users ui ON s.imposed_by = ui.user_id
           LEFT JOIN users ul ON s.lifted_by = ul.user_id
           JOIN v_user_standing vs ON s.user_id = vs.user_id
           ${where}
           ORDER BY vs.needs_sanction_review DESC, (s.lifted_at IS NULL) DESC, s.created_at DESC, s.sanction_id DESC`,
          params
        )
      })(),
    ])

    const standings = needsReviewOnly
      ? standingsRes.rows.filter((s) => s.needs_sanction_review)
      : standingsRes.rows
    const usersNeedingReview = standingsRes.rows.filter((s) => s.needs_sanction_review)

    return jsonSuccess({
      users_needing_review: usersNeedingReview,
      user_standings: standings,
      sanctions: sanctionsRes.rows,
    })
  } catch (err) {
    console.error('Failed to fetch sanctions queue:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load sanctions queue' },
      { status: 500 }
    )
  }
}

export async function POST(request: Request) {
  const auth = await requireAdmin(request)
  if (auth instanceof Response) return auth

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = imposeSanctionSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const sanctionType = (parsed.data.sanction_type || parsed.data.type)!
  const adminUserId = Number(auth.user.user_id)

  try {
    const result = await withTransaction(adminUserId, async (client) => {
      const res = await client.query(
        `SELECT * FROM fn_impose_sanction($1, $2, $3, $4, $5, $6::timestamptz, $7)`,
        [
          parsed.data.user_id,
          adminUserId,
          sanctionType,
          parsed.data.reason,
          parsed.data.dispute_id ?? null,
          parsed.data.ends_at ?? null,
          parsed.data.penalty_amount ?? null,
        ]
      )
      const sanction = res.rows[0]
      const standingRes = await client.query(
        `SELECT * FROM v_user_standing WHERE user_id = $1`,
        [parsed.data.user_id]
      )
      return {
        sanction,
        user_standing: standingRes.rows[0] || null,
      }
    })

    return jsonSuccess(result, {
      status: 201,
      message: `Sanction (${sanctionType}) applied`,
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to apply sanction' })
  }
}
