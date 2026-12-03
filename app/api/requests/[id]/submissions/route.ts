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

const submitDeliverableSchema = z.object({
  item_id: z.coerce.number().int().positive({ message: 'Valid item_id is required' }),
  post_url: z.string().trim().min(1, { message: 'post_url is required' }),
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

    const [itemsRes, subsRes] = await Promise.all([
      query(
        `SELECT ai.*
         FROM agreement_items ai
         JOIN agreements a ON ai.agreement_id = a.agreement_id
         WHERE a.request_id = $1 AND a.status <> 'superseded'
         ORDER BY ai.sort_order ASC`,
        [requestId]
      ),
      query(
        `SELECT *
         FROM deliverable_submissions
         WHERE request_id = $1
         ORDER BY submitted_at DESC, submission_id DESC`,
        [requestId]
      ),
    ])

    const byItem = new Map<number, Record<string, unknown>[]>()
    for (const sub of subsRes.rows) {
      const list = byItem.get(sub.item_id) || []
      list.push(sub)
      byItem.set(sub.item_id, list)
    }

    const grouped = itemsRes.rows.map((item) => {
      const history = byItem.get(item.item_id) || []
      return {
        ...item,
        latest_submission: history[0] || null,
        submissions: history,
      }
    })

    return jsonSuccess({ items: grouped, submissions: subsRes.rows })
  } catch (err) {
    console.error('Failed to fetch deliverables:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load deliverable submissions' },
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

  if (auth.role !== 'creator') {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: only creators can submit deliverables' },
      { status: 403 }
    )
  }

  const resolvedParams = await params
  const requestId = parsePositiveIntId(resolvedParams.id, 'request ID')
  if (requestId instanceof Response) return requestId

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = submitDeliverableSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const userId = Number(auth.user.user_id)

  try {
    const submission = await withTransaction(userId, async (client) => {
      const res = await client.query(
        `SELECT * FROM fn_submit_deliverable($1, $2, $3, $4)`,
        [requestId, parsed.data.item_id, userId, parsed.data.post_url]
      )
      return res.rows[0]
    })

    return jsonSuccess(submission, {
      status: 201,
      message: 'Deliverable link submitted for review',
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to submit deliverable' })
  }
}
