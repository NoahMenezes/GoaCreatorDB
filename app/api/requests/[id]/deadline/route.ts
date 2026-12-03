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

const deadlineSchema = z.object({
  deadline: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'deadline must be in YYYY-MM-DD format' }),
})

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  if (auth.role !== 'business') {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: only business accounts can set campaign deadlines' },
      { status: 403 }
    )
  }

  const resolvedParams = await params
  const requestId = parsePositiveIntId(resolvedParams.id, 'request ID')
  if (requestId instanceof Response) return requestId

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = deadlineSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const userId = Number(auth.user.user_id)

  try {
    const updated = await withTransaction(userId, async (client) => {
      const res = await client.query(
        `SELECT * FROM fn_set_campaign_deadline($1, $2, $3::date)`,
        [requestId, userId, parsed.data.deadline]
      )
      return res.rows[0]
    })

    return jsonSuccess(updated, {
      message: 'Campaign deadline set',
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to set campaign deadline' })
  }
}
