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

const agreementItemSchema = z.object({
  item_type: z.enum(['reel', 'story', 'post', 'video', 'other']),
  platform: z.enum(['instagram', 'youtube']),
  description: z.string().trim().min(1, { message: 'Each item requires a description' }),
  sort_order: z.coerce.number().int().min(1).optional(),
})

const reviseAgreementSchema = z
  .object({
    collab_type: z.enum(['paid', 'barter', 'hybrid']),
    offered_amount: z.coerce.number().int().min(0).default(0),
    terms_text: z.string().trim().min(1, { message: 'terms_text is required' }),
    guidelines_version: z.string().trim().min(1).default('2026-12-v1'),
    items: z
      .array(agreementItemSchema)
      .min(1, { message: 'At least one structured deliverable item is required' }),
  })
  .superRefine((data, ctx) => {
    if ((data.collab_type === 'paid' || data.collab_type === 'hybrid') && data.offered_amount <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'offered_amount must be > 0 for paid and hybrid collaborations',
        path: ['offered_amount'],
      })
    }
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

    const [agRes, itemsRes] = await Promise.all([
      query(
        `SELECT *
         FROM agreements
         WHERE request_id = $1
         ORDER BY version DESC`,
        [requestId]
      ),
      query(
        `SELECT ai.*
         FROM agreement_items ai
         JOIN agreements a ON ai.agreement_id = a.agreement_id
         WHERE a.request_id = $1
         ORDER BY a.version DESC, ai.sort_order ASC`,
        [requestId]
      ),
    ])

    const byAg = new Map<number, Record<string, unknown>[]>()
    for (const item of itemsRes.rows) {
      const list = byAg.get(item.agreement_id) || []
      list.push(item)
      byAg.set(item.agreement_id, list)
    }

    const versions = agRes.rows.map((ag) => ({
      ...ag,
      items: byAg.get(ag.agreement_id) || [],
    }))

    return jsonSuccess(versions)
  } catch (err) {
    console.error('Failed to list agreements:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load agreement versions' },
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

  if (auth.role !== 'business') {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: only business accounts can revise agreements' },
      { status: 403 }
    )
  }

  const resolvedParams = await params
  const requestId = parsePositiveIntId(resolvedParams.id, 'request ID')
  if (requestId instanceof Response) return requestId

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = reviseAgreementSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const { collab_type, offered_amount, terms_text, guidelines_version, items } = parsed.data
  const normalizedItems = items.map((item, idx) => ({
    item_type: item.item_type,
    platform: item.platform,
    description: item.description,
    sort_order: item.sort_order ?? idx + 1,
  }))

  const userId = Number(auth.user.user_id)

  try {
    const revised = await withTransaction(userId, async (client) => {
      const agRes = await client.query<{ agreement_id: number }>(
        `SELECT * FROM fn_revise_agreement($1, $2, $3, $4, $5, $6, $7::jsonb)`,
        [
          requestId,
          userId,
          collab_type,
          offered_amount,
          terms_text,
          guidelines_version,
          JSON.stringify(normalizedItems),
        ]
      )
      const agreement = agRes.rows[0]
      const itemsRes = await client.query(
        `SELECT * FROM agreement_items WHERE agreement_id = $1 ORDER BY sort_order ASC`,
        [agreement.agreement_id]
      )
      return { ...agreement, items: itemsRes.rows }
    })

    return jsonSuccess(revised, {
      status: 201,
      message: 'Agreement revised and new version proposed',
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to revise agreement' })
  }
}
