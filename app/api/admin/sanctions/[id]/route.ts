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

const patchSanctionSchema = z
  .object({
    action: z.enum(['lift']).optional(),
    reason: z.string().trim().optional().nullable(),
    penalty_status: z.enum(['settled', 'waived']).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action !== 'lift' && !data.penalty_status) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide either action: 'lift' or penalty_status: 'settled' | 'waived'",
        path: ['action'],
      })
    }
  })

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(request)
  if (auth instanceof Response) return auth

  const resolvedParams = await params
  const sanctionId = parsePositiveIntId(resolvedParams.id, 'sanction ID')
  if (sanctionId instanceof Response) return sanctionId

  const parsedBody = await parseJsonBody(request)
  if (!parsedBody.ok) return parsedBody.response

  const parsed = patchSanctionSchema.safeParse(parsedBody.data)
  if (!parsed.success) return jsonZodError(parsed.error)

  const adminUserId = Number(auth.user.user_id)

  try {
    const updated = await withTransaction(adminUserId, async (client) => {
      if (parsed.data.action === 'lift') {
        const res = await client.query(
          `SELECT * FROM fn_lift_sanction($1, $2, $3)`,
          [sanctionId, adminUserId, parsed.data.reason || null]
        )
        return res.rows[0]
      }

      const res = await client.query(
        `SELECT * FROM fn_update_penalty_status($1, $2, $3)`,
        [sanctionId, adminUserId, parsed.data.penalty_status!]
      )
      return res.rows[0]
    })

    return jsonSuccess(updated, {
      message:
        parsed.data.action === 'lift'
          ? `Sanction #${sanctionId} lifted`
          : `Penalty status updated to ${updated.penalty_status}`,
    })
  } catch (err) {
    return jsonDbError(err, { fallbackMessage: 'Failed to update sanction' })
  }
}
