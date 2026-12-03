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

const raiseDisputeSchema = z.object({
  reason: z.string().trim().min(1, { message: 'Dispute reason is required' }),
  evidence_urls: z
    .array(
      z
        .string()
        .trim()
        .regex(/^https:\/\/[^\s]+\.[^\s]+/i, {
          message: 'Every evidence_url must be a valid https:// URL',
        })
    )
    .default([]),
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

    const res = await query(
      `SELECT
         d.*,
         (d.raised_at + interval '72 hours') AS response_due_at,
         (now() >= d.raised_at + interval '72 hours') AS is_response_window_elapsed,
         (d.status = 'open' AND (d.respondent_responded_at IS NOT NULL OR now() >= d.raised_at + interval '72 hours')) AS can_resolve_now,
         ur.role AS raised_by_role,
         uresp.role AS respondent_role
       FROM disputes d
       JOIN users ur ON d.raised_by = ur.user_id
       JOIN users uresp ON d.respondent_id = uresp.user_id
       WHERE d.request_id = $1
       ORDER BY d.raised_at DESC, d.dispute_id DESC`,
      [requestId]
    )

    return jsonSuccess(res.rows)
  } catch (err) {
    console.error('Failed to list disputes:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load campaign disputes' },
      { status: 500 }
    )
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  const resolvedParams = await params
  const requestId = parsePositiveIntId(resolvedParams.id, 'request ID')
  if (requestId instanceof Response) return requestId

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = raiseDisputeSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const userId = Number(auth.user.user_id)

  try {
    const dispute = await withTransaction(userId, async (client) => {
      const res = await client.query(
        `SELECT * FROM fn_raise_dispute($1, $2, $3, $4::text[])`,
        [requestId, userId, parsed.data.reason, parsed.data.evidence_urls]
      )
      return res.rows[0]
    })

    return jsonSuccess(dispute, {
      status: 201,
      message: 'Dispute opened; respondent has 72 hours to submit a response',
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to raise dispute' })
  }
}
