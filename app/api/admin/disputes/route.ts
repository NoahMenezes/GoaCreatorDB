export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { query } from '@/lib/db'
import { requireAdmin } from '@/lib/api-auth'
import { jsonSuccess } from '@/lib/campaign-api'

export async function GET(request: Request) {
  const auth = await requireAdmin(request)
  if (auth instanceof Response) return auth

  const { searchParams } = new URL(request.url)
  const status = searchParams.get('status')?.trim()?.toLowerCase()
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '20', 10) || 20))
  const offset = (page - 1) * limit

  try {
    const conditions: string[] = []
    const params: unknown[] = []

    if (status && status !== 'all') {
      if (status !== 'open' && status !== 'awaiting_response' && status !== 'resolved') {
        return NextResponse.json(
          { success: false, error: "status must be 'open', 'awaiting_response', or 'resolved'" },
          { status: 400 }
        )
      }
      if (status === 'awaiting_response') {
        conditions.push(
          `d.status = 'open' AND d.respondent_responded_at IS NULL AND now() < d.raised_at + interval '72 hours'`
        )
      } else {
        params.push(status)
        conditions.push(`d.status = $${params.length}`)
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    params.push(limit)
    const limitIdx = params.length
    params.push(offset)
    const offsetIdx = params.length

    const [res, countsRes] = await Promise.all([
      query(
        `SELECT
           d.*,
           (d.raised_at + interval '72 hours') AS response_due_at,
           (now() >= d.raised_at + interval '72 hours') AS is_response_window_elapsed,
           (d.status = 'open' AND (d.respondent_responded_at IS NOT NULL OR now() >= d.raised_at + interval '72 hours')) AS can_resolve_now,
           GREATEST(0, EXTRACT(EPOCH FROM ((d.raised_at + interval '72 hours') - now())) / 3600.0) AS remaining_hours,
           GREATEST(0, EXTRACT(EPOCH FROM (now() - d.raised_at)) / 3600.0) AS age_hours,
           cr.status AS request_status,
           cr.collab_type,
           cr.offered_amount,
           cr.deliverables,
           cr.deadline,
           b.business_name,
           c.full_name AS creator_name,
           ur.email AS raised_by_email,
           ur.role AS raised_by_role,
           uresp.email AS respondent_email,
           uresp.role AS respondent_role,
           vsr.is_restricted AS raised_by_is_restricted,
           vsresp.is_restricted AS respondent_is_restricted,
           (vsr.is_restricted OR vsresp.is_restricted) AS has_restricted_counterparty,
           COUNT(*) OVER() AS total_count
         FROM disputes d
         JOIN collaboration_requests cr ON d.request_id = cr.request_id
         JOIN businesses b ON cr.business_id = b.business_id
         JOIN creators c ON cr.creator_id = c.creator_id
         JOIN users ur ON d.raised_by = ur.user_id
         JOIN users uresp ON d.respondent_id = uresp.user_id
         JOIN v_user_standing vsr ON d.raised_by = vsr.user_id
         JOIN v_user_standing vsresp ON d.respondent_id = vsresp.user_id
         ${whereClause}
         ORDER BY (d.status = 'open') DESC, d.raised_at ASC, d.dispute_id DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params
      ),
      query<{
        all_count: number
        open_count: number
        awaiting_response_count: number
        resolved_count: number
      }>(
        `SELECT
           COUNT(*)::int AS all_count,
           COUNT(*) FILTER (WHERE status = 'open')::int AS open_count,
           COUNT(*) FILTER (
             WHERE status = 'open'
               AND respondent_responded_at IS NULL
               AND now() < raised_at + interval '72 hours'
           )::int AS awaiting_response_count,
           COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved_count
         FROM disputes`
      ),
    ])

    const total = res.rows.length > 0 ? Number(res.rows[0].total_count) : 0
    const totalPages = Math.ceil(total / limit)

    const data = res.rows.map((row) => {
      delete (row as Record<string, unknown>).total_count
      return row
    })

    const counts = countsRes.rows[0] || {
      all_count: 0,
      open_count: 0,
      awaiting_response_count: 0,
      resolved_count: 0,
    }

    const pagination = {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    }

    return jsonSuccess(data, { pagination, meta: { ...pagination, counts } })
  } catch (err) {
    console.error('Failed to list admin disputes:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load disputes' },
      { status: 500 }
    )
  }
}
