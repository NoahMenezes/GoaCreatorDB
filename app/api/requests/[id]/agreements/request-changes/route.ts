export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withTransaction } from '@/lib/db'
import { requireAuth } from '@/lib/api-auth'
import {
  jsonDbError,
  jsonSuccess,
  jsonZodError,
  parseJsonBody,
  parsePositiveIntId,
} from '@/lib/campaign-api'

const requestChangesSchema = z
  .object({
    change_note: z.string().trim().optional(),
    note: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    const text = (data.change_note || data.note || '').trim()
    if (!text) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A non-empty change_note is required',
        path: ['change_note'],
      })
    }
  })

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  if (auth.role !== 'creator') {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: only creators can request agreement changes' },
      { status: 403 }
    )
  }

  const resolvedParams = await params
  const requestId = parsePositiveIntId(resolvedParams.id, 'request ID')
  if (requestId instanceof Response) return requestId

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = requestChangesSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const changeNote = (parsed.data.change_note || parsed.data.note || '').trim()
  const userId = Number(auth.user.user_id)

  try {
    const updated = await withTransaction(userId, async (client) => {
      const res = await client.query(
        `SELECT * FROM fn_request_agreement_changes($1, $2, $3)`,
        [requestId, userId, changeNote]
      )
      return res.rows[0]
    })

    return jsonSuccess(updated, {
      message: 'Agreement changes requested',
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to request agreement changes' })
  }
}
