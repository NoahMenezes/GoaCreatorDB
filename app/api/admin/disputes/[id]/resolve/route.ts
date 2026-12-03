export const dynamic = 'force-dynamic'
import { z } from 'zod'
import { withTransaction } from '@/lib/db'
import { requireAdmin } from '@/lib/api-auth'
import {
  jsonDbError,
  jsonSuccess,
  jsonZodError,
  parseJsonBody,
  parsePositiveIntId,
} from '@/lib/campaign-api'

const resolveDisputeSchema = z
  .object({
    outcome: z.enum(['resume', 'complete', 'cancel'], {
      message: "outcome must be 'resume', 'complete', or 'cancel'",
    }),
    faulty_user_id: z.coerce.number().int().positive().nullable().optional().default(null),
    admin_notes: z.string().trim().optional(),
    notes: z.string().trim().optional(),
    new_deadline: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'new_deadline must be YYYY-MM-DD' })
      .nullable()
      .optional()
      .default(null),
  })
  .superRefine((data, ctx) => {
    const notes = (data.admin_notes || data.notes || '').trim()
    if (!notes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'admin_notes (or notes) is required when resolving a dispute',
        path: ['admin_notes'],
      })
    }
    if (data.new_deadline && data.outcome !== 'resume') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'new_deadline can only be set when outcome is resume',
        path: ['new_deadline'],
      })
    }
  })

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request)
  if (auth instanceof Response) return auth

  const resolvedParams = await params
  const disputeId = parsePositiveIntId(resolvedParams.id, 'dispute ID')
  if (disputeId instanceof Response) return disputeId

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = resolveDisputeSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const adminUserId = Number(auth.user.user_id)
  const adminNotes = (parsed.data.admin_notes || parsed.data.notes || '').trim()
  const { outcome, faulty_user_id, new_deadline } = parsed.data

  try {
    const resolved = await withTransaction(adminUserId, async (client) => {
      const dispRes = await client.query<{ request_id: number; faulty_user_id: number | null }>(
        `SELECT * FROM fn_resolve_dispute($1, $2, $3, $4, $5, $6::date)`,
        [
          disputeId,
          adminUserId,
          outcome,
          faulty_user_id ?? null,
          adminNotes,
          new_deadline ?? null,
        ]
      )
      const dispute = dispRes.rows[0]

      const reqRes = await client.query(
        `SELECT * FROM collaboration_requests WHERE request_id = $1`,
        [dispute.request_id]
      )

      const sanctionRes = await client.query(
        `SELECT * FROM sanctions WHERE dispute_id = $1 ORDER BY sanction_id DESC`,
        [disputeId]
      )

      let faultyStanding = null
      if (dispute.faulty_user_id) {
        const stRes = await client.query(
          `SELECT * FROM v_user_standing WHERE user_id = $1`,
          [dispute.faulty_user_id]
        )
        faultyStanding = stRes.rows[0] || null
      }

      return {
        dispute,
        request: reqRes.rows[0] || null,
        sanctions_issued: sanctionRes.rows,
        faulty_user_standing: faultyStanding,
      }
    })

    return jsonSuccess(resolved, {
      message: `Dispute #${disputeId} resolved (${outcome})`,
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to resolve dispute' })
  }
}
