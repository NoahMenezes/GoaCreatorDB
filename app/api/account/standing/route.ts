export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { query } from '@/lib/db'
import { requireAuth } from '@/lib/api-auth'

export async function GET(request: Request) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  const userId = Number(auth.user.user_id)

  try {
    const [standingRes, sanctionsRes] = await Promise.all([
      query(
        `SELECT
           user_id,
           email,
           role,
           guilty_count,
           warning_count,
           cancelled_after_signing_count,
           active_sanction_id,
           active_restriction_type,
           restriction_reason,
           restriction_starts_at,
           restriction_ends_at,
           is_restricted,
           unpaid_penalty_count,
           unpaid_penalty_total,
           needs_sanction_review,
           pending_review_dispute_count
         FROM v_user_standing
         WHERE user_id = $1`,
        [userId]
      ),
      query(
        `SELECT
           s.sanction_id,
           s.user_id,
           s.dispute_id,
           s.sanction_type,
           s.reason,
           s.starts_at,
           s.ends_at,
           s.penalty_amount,
           s.penalty_status,
           s.lifted_at,
           s.created_at
         FROM sanctions s
         WHERE s.user_id = $1
         ORDER BY s.created_at DESC, s.sanction_id DESC`,
        [userId]
      ),
    ])

    const standing = standingRes.rows[0] || {
      user_id: userId,
      email: auth.user.email,
      role: auth.role,
      guilty_count: 0,
      warning_count: 0,
      cancelled_after_signing_count: 0,
      active_sanction_id: null,
      active_restriction_type: null,
      restriction_reason: null,
      restriction_starts_at: null,
      restriction_ends_at: null,
      is_restricted: false,
      unpaid_penalty_count: 0,
      unpaid_penalty_total: 0,
      needs_sanction_review: false,
      pending_review_dispute_count: 0,
    }

    const sanctions = sanctionsRes.rows
    const warnings = sanctions.filter((s) => s.sanction_type === 'warning' && !s.lifted_at)
    const penalties = sanctions.filter((s) => s.sanction_type === 'penalty')

    return NextResponse.json({
      success: true,
      data: {
        standing,
        warnings,
        penalties,
        sanctions,
      },
    })
  } catch (err) {
    console.error('Failed to fetch account standing:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load account standing' },
      { status: 500 }
    )
  }
}
