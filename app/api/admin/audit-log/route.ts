export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { query } from '@/lib/db'
import { requireAdmin } from '@/lib/api-auth'
import { jsonSuccess } from '@/lib/campaign-api'

const ALLOWED_TABLES = new Set([
  'disputes',
  'sanctions',
  'agreements',
  'deliverable_submissions',
  'collaboration_requests',
  'users',
  'creator_metrics',
  'reviews',
])

const ALLOWED_ACTIONS = new Set(['INSERT', 'UPDATE', 'DELETE'])

export async function GET(request: Request) {
  const auth = await requireAdmin(request)
  if (auth instanceof Response) return auth

  const { searchParams } = new URL(request.url)
  const table = searchParams.get('table')?.trim().toLowerCase()
  const action = searchParams.get('action')?.trim().toUpperCase()
  const q = searchParams.get('q')?.trim()
  const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1)
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') || '25', 10) || 25))
  const offset = (page - 1) * limit

  try {
    const conditions: string[] = []
    const params: unknown[] = []

    if (table && table !== 'all') {
      if (!ALLOWED_TABLES.has(table)) {
        return NextResponse.json(
          { success: false, error: `Unsupported table filter: ${table}` },
          { status: 400 }
        )
      }
      params.push(table)
      conditions.push(`al.table_name = $${params.length}`)
    }

    if (action && action !== 'ALL') {
      if (!ALLOWED_ACTIONS.has(action)) {
        return NextResponse.json(
          { success: false, error: "action must be 'INSERT', 'UPDATE', or 'DELETE'" },
          { status: 400 }
        )
      }
      params.push(action)
      conditions.push(`al.action = $${params.length}`)
    }

    if (q) {
      params.push(`%${q}%`)
      const idx = params.length
      conditions.push(`(
        al.table_name ILIKE $${idx}
        OR CAST(al.record_id AS TEXT) ILIKE $${idx}
        OR COALESCE(u.email, '') ILIKE $${idx}
        OR COALESCE(al.new_data::text, '') ILIKE $${idx}
        OR COALESCE(al.old_data::text, '') ILIKE $${idx}
      )`)
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''

    params.push(limit)
    const limitIdx = params.length
    params.push(offset)
    const offsetIdx = params.length

    const [rowsRes, countsRes] = await Promise.all([
      query(
        `SELECT
           al.log_id,
           al.table_name,
           al.record_id,
           al.action,
           al.old_data,
           al.new_data,
           al.changed_by,
           al.changed_at,
           u.email AS changed_by_email,
           u.role AS changed_by_role,
           COUNT(*) OVER() AS total_count
         FROM audit_log al
         LEFT JOIN users u ON al.changed_by = u.user_id
         ${whereClause}
         ORDER BY al.changed_at DESC, al.log_id DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params
      ),
      query<{ table_name: string; count: number }>(
        `SELECT table_name, COUNT(*)::int AS count
         FROM audit_log
         GROUP BY table_name
         ORDER BY table_name ASC`
      ),
    ])

    const total = rowsRes.rows.length > 0 ? Number(rowsRes.rows[0].total_count) : 0
    const totalPages = Math.ceil(total / limit)

    const entries = rowsRes.rows.map((row) => {
      delete (row as Record<string, unknown>).total_count
      return row
    })

    const tableCounts: Record<string, number> = {}
    let totalAll = 0
    for (const c of countsRes.rows) {
      tableCounts[c.table_name] = Number(c.count) || 0
      totalAll += Number(c.count) || 0
    }

    const pagination = {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    }

    return jsonSuccess(entries, {
      pagination,
      meta: {
        ...pagination,
        table_counts: tableCounts,
        total_all_entries: totalAll,
      },
    })
  } catch (err) {
    console.error('Failed to query audit log:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load audit log' },
      { status: 500 }
    )
  }
}
