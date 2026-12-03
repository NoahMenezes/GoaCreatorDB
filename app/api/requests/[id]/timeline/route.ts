export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { query } from '@/lib/db'
import { requireAuth } from '@/lib/api-auth'
import { assertRequestAccess, jsonSuccess, parsePositiveIntId } from '@/lib/campaign-api'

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

    const [progressRes, eventsRes] = await Promise.all([
      query(`SELECT * FROM v_campaign_progress WHERE request_id = $1`, [requestId]),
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
    ])

    const progress = progressRes.rows[0] || null
    const stages = progress
      ? [
          { key: 'request_sent', label: 'Request sent', timestamp: progress.request_sent_at },
          { key: 'terms_proposed', label: 'Terms proposed', timestamp: progress.terms_proposed_at },
          { key: 'agreement_signed', label: 'Agreement signed', timestamp: progress.agreement_signed_at },
          { key: 'deadline_set', label: 'Deadline set', timestamp: progress.deadline_set_at },
          { key: 'work_submitted', label: 'Work submitted', timestamp: progress.work_submitted_at },
          { key: 'work_approved', label: 'Work approved', timestamp: progress.work_approved_at },
          { key: 'completed', label: 'Completed', timestamp: progress.completed_at },
        ]
      : []

    return jsonSuccess({
      progress,
      stages,
      events: eventsRes.rows,
    })
  } catch (err) {
    console.error('Failed to fetch campaign timeline:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load campaign timeline' },
      { status: 500 }
    )
  }
}
