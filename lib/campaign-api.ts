import { NextResponse } from 'next/server'
import { z } from 'zod'
import { mapDbError, query } from '@/lib/db'

export function parsePositiveIntId(raw: string | number | undefined | null, label = 'ID'): number | Response {
  const num = Number(raw)
  if (!raw || !Number.isInteger(num) || num <= 0) {
    return NextResponse.json({ success: false, error: `Invalid ${label}` }, { status: 400 })
  }
  return num
}

export async function parseJsonBody(
  request: Request
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> {
  try {
    const data = await request.json()
    return { ok: true, data }
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ success: false, error: 'Invalid JSON request body' }, { status: 400 }),
    }
  }
}

export function jsonZodError(error: z.ZodError): Response {
  const firstIssue = error.issues[0]
  return NextResponse.json(
    {
      success: false,
      error: firstIssue?.message || 'Validation failed',
      details: error.issues,
    },
    { status: 400 }
  )
}

export function jsonDbError(
  err: unknown,
  options?: { operation?: 'delete_user' | 'generic'; fallbackMessage?: string }
): Response {
  const mapped = mapDbError(err, options)
  return NextResponse.json({ success: false, error: mapped.error }, { status: mapped.status })
}

export function jsonSuccess(
  data: unknown,
  options?: {
    status?: number
    message?: string
    pagination?: Record<string, unknown>
    meta?: Record<string, unknown>
  }
): Response {
  const payload: Record<string, unknown> = {
    success: true,
    data,
  }
  if (options?.message !== undefined) payload.message = options.message
  if (options?.pagination !== undefined) {
    payload.pagination = options.pagination
    payload.meta = options.meta ?? options.pagination
  } else if (options?.meta !== undefined) {
    payload.meta = options.meta
  }
  return NextResponse.json(payload, { status: options?.status ?? 200 })
}

export interface RequestPartyAccess {
  request_id: number
  business_id: number
  creator_id: number
  business_user_id: number
  creator_user_id: number
  status: 'pending' | 'accepted' | 'rejected' | 'completed' | 'cancelled' | 'disputed'
}

/**
 * Verifies request existence and that caller is a party (business or creator) or admin.
 * Returns 404 for both missing requests and unauthorized non-parties to prevent enumeration.
 */
export async function assertRequestAccess(
  requestId: number,
  userId: number,
  role: 'admin' | 'business' | 'creator'
): Promise<RequestPartyAccess | Response> {
  const res = await query<RequestPartyAccess>(
    `SELECT
       cr.request_id,
       cr.business_id,
       cr.creator_id,
       b.user_id AS business_user_id,
       c.user_id AS creator_user_id,
       cr.status
     FROM collaboration_requests cr
     JOIN businesses b ON cr.business_id = b.business_id
     JOIN creators c ON cr.creator_id = c.creator_id
     WHERE cr.request_id = $1`,
    [requestId]
  )

  if (res.rows.length === 0) {
    return NextResponse.json({ success: false, error: 'Request not found' }, { status: 404 })
  }

  const row = res.rows[0]
  if (role !== 'admin' && userId !== row.business_user_id && userId !== row.creator_user_id) {
    return NextResponse.json({ success: false, error: 'Request not found' }, { status: 404 })
  }

  return row
}
