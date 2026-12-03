export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { query, withTransaction } from '@/lib/db'
import { requireAuth } from '@/lib/api-auth'
import {
  jsonDbError,
  jsonSuccess,
  jsonZodError,
  parseJsonBody,
  parsePositiveIntId,
} from '@/lib/campaign-api'

const reviewSchema = z.object({
  decision: z.enum(['approve', 'approved', 'revision_requested', 'request_revision'], {
    message: "decision must be 'approve' or 'revision_requested'",
  }),
  reviewer_note: z.string().optional().nullable(),
  note: z.string().optional().nullable(),
})

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string; submissionId: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  if (auth.role !== 'business') {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: only business accounts can review deliverables' },
      { status: 403 }
    )
  }

  const resolvedParams = await params
  const requestId = parsePositiveIntId(resolvedParams.id, 'request ID')
  if (requestId instanceof Response) return requestId

  const submissionId = parsePositiveIntId(resolvedParams.submissionId, 'submission ID')
  if (submissionId instanceof Response) return submissionId

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = reviewSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const reviewerNote = (parsed.data.reviewer_note ?? parsed.data.note ?? null)?.trim() || null
  const userId = Number(auth.user.user_id)

  try {
    const subCheck = await query<{ request_id: number }>(
      'SELECT request_id FROM deliverable_submissions WHERE submission_id = $1',
      [submissionId]
    )
    if (subCheck.rows.length === 0 || subCheck.rows[0].request_id !== requestId) {
      return NextResponse.json(
        { success: false, error: 'Submission not found for this collaboration request' },
        { status: 404 }
      )
    }

    const updated = await withTransaction(userId, async (client) => {
      const res = await client.query(
        `SELECT * FROM fn_review_deliverable($1, $2, $3, $4)`,
        [submissionId, userId, parsed.data.decision, reviewerNote]
      )
      return res.rows[0]
    })

    return jsonSuccess(updated, {
      message: `Deliverable review recorded (${updated.status})`,
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to review deliverable' })
  }
}
