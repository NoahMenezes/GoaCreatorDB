export const dynamic = 'force-dynamic'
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

const respondDisputeSchema = z
  .object({
    statement: z.string().trim().optional(),
    respondent_statement: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    const text = (data.respondent_statement || data.statement || '').trim()
    if (!text) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'A non-empty respondent statement is required',
        path: ['statement'],
      })
    }
  })

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  const resolvedParams = await params
  const disputeId = parsePositiveIntId(resolvedParams.id, 'dispute ID')
  if (disputeId instanceof Response) return disputeId

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = respondDisputeSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const statement = (parsed.data.respondent_statement || parsed.data.statement || '').trim()
  const userId = Number(auth.user.user_id)

  try {
    const updated = await withTransaction(userId, async (client) => {
      const res = await client.query(
        `SELECT * FROM fn_respond_to_dispute($1, $2, $3)`,
        [disputeId, userId, statement]
      )
      return res.rows[0]
    })

    return jsonSuccess(updated, {
      message: 'Dispute response submitted',
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to submit dispute response' })
  }
}
