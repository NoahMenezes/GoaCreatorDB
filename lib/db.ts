import { Pool, PoolClient, QueryResult, QueryResultRow, types } from 'pg'

// Return PostgreSQL DATE columns (OID 1082) as literal 'YYYY-MM-DD' strings, never JS Date objects.
types.setTypeParser(1082, (val: string) => val)

export function getDatabaseUrl(): string {
  return (
    process.env.DATABASE_URL ||
    'postgresql://goacreator:goacreator_secret_password@localhost:5433/goacreatordb'
  )
}

const globalForDb = globalThis as unknown as {
  pgPool?: Pool
  currentDbUrl?: string
}

export function getPool(): Pool {
  const dbUrl = getDatabaseUrl()
  if (
    !globalForDb.pgPool ||
    globalForDb.currentDbUrl !== dbUrl ||
    (globalForDb.pgPool as unknown as { ending: boolean; ended: boolean }).ending ||
    (globalForDb.pgPool as unknown as { ending: boolean; ended: boolean }).ended
  ) {
    if (globalForDb.pgPool) {
      try {
        globalForDb.pgPool.end()
      } catch {
        // Ignore end error
      }
    }
    globalForDb.currentDbUrl = dbUrl
    globalForDb.pgPool = new Pool({
      connectionString: dbUrl,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    })
    isShuttingDown = false
  }
  return globalForDb.pgPool
}

export const pool: Pool = new Proxy({} as Pool, {
  get(_target, prop) {
    const activePool = getPool()
    const value = (activePool as unknown as Record<string, unknown>)[prop as string]
    if (typeof value === 'function') {
      return value.bind(activePool)
    }
    return value
  },
})

// Graceful shutdown handling
let isShuttingDown = false

export async function closePool(): Promise<void> {
  if (globalForDb.pgPool) {
    const p = globalForDb.pgPool
    globalForDb.pgPool = undefined
    await p.end()
  }
}

export const closeDb = closePool

if (typeof process !== 'undefined') {
  const handleExit = async () => {
    if (isShuttingDown) return
    isShuttingDown = true
    try {
      await closePool()
    } catch {
      // Ignore exit cleanup error
    }
  }
  process.once('SIGINT', handleExit)
  process.once('SIGTERM', handleExit)
}

export type DbRow = Record<string, any>

/**
 * Execute a query against the PostgreSQL pool.
 */
export async function query<T extends QueryResultRow = DbRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params)
}

/**
 * Transaction helper with optional actor user ID setting for audit trigger.
 * Usage:
 *   await withTransaction(async (client) => { ... })
 *   await withTransaction(userId, async (client) => { ... })
 */
export async function withTransaction<T>(
  fnOrUserId: ((client: PoolClient) => Promise<T>) | number | null | undefined,
  maybeFn?: (client: PoolClient) => Promise<T>
): Promise<T> {
  let fn: (client: PoolClient) => Promise<T>
  let actorUserId: number | null | undefined = null

  if (typeof fnOrUserId === 'function') {
    fn = fnOrUserId
  } else {
    actorUserId = fnOrUserId
    fn = maybeFn!
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    if (actorUserId != null) {
      await client.query("SELECT set_config('app.user_id', $1, true)", [
        actorUserId.toString(),
      ])
    }
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // Ignore rollback failure if connection was lost
    }
    throw error
  } finally {
    client.release()
  }
}

/**
 * Legacy compatibility stub: initDb returns a wrapper or pool query helper
 */
export async function initDb() {
  return {
    query: async (text: string, params?: unknown[]) => {
      const res = await pool.query(text, params)
      return res.rows
    },
    exec: async (text: string) => {
      await pool.query(text)
    },
  }
}

export async function getDb() {
  return initDb()
}

// -----------------------------------------------------------------------------
// PostgreSQL Error Mapping Helpers (ON DELETE RESTRICT / 23503 & PL/pgSQL P0001)
// -----------------------------------------------------------------------------

export interface PgErrorLike {
  code?: string
  detail?: string
  constraint?: string
  table?: string
  schema?: string
  message?: string
}

export function getPgErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const code = (err as PgErrorLike).code
    return typeof code === 'string' ? code : undefined
  }
  return undefined
}

export function isForeignKeyViolation(err: unknown): boolean {
  return getPgErrorCode(err) === '23503'
}

export function isUniqueViolation(err: unknown): boolean {
  return getPgErrorCode(err) === '23505'
}

const USER_HISTORY_RESTRICT_CONSTRAINTS = new Set([
  'fk_collab_requests_business',
  'fk_collab_requests_creator',
  'fk_agreements_proposed_by',
  'fk_campaign_events_actor',
  'fk_disputes_raised_by',
  'fk_disputes_respondent',
  'fk_disputes_faulty_user',
  'fk_disputes_resolved_by',
  'fk_sanctions_user',
  'fk_sanctions_imposed_by',
  'fk_sanctions_lifted_by',
  'fk_creator_metrics_verified_by',
])

const USER_HISTORY_RESTRICT_TABLES = new Set([
  'collaboration_requests',
  'agreements',
  'campaign_events',
  'disputes',
  'sanctions',
  'creator_metrics',
])

/**
 * Maps PostgreSQL driver / trigger errors into clean HTTP status codes and messages.
 * Foreign-key violations (SQLSTATE 23503, e.g. ON DELETE RESTRICT) always map to 409 Conflict.
 */
export function mapDbError(
  err: unknown,
  options?: { operation?: 'delete_user' | 'generic'; fallbackMessage?: string }
): { status: number; error: string } {
  const pgErr = (typeof err === 'object' && err !== null ? err : {}) as PgErrorLike
  const code = getPgErrorCode(err)
  const rawMessage = err instanceof Error ? err.message : pgErr.message || ''

  if (code === '23503') {
    const constraint = pgErr.constraint || ''
    const table = pgErr.table || ''
    if (
      options?.operation === 'delete_user' ||
      USER_HISTORY_RESTRICT_CONSTRAINTS.has(constraint) ||
      USER_HISTORY_RESTRICT_TABLES.has(table)
    ) {
      return { status: 409, error: 'has campaign history, use a block instead' }
    }
    return {
      status: 409,
      error: 'Cannot complete operation because this record is still referenced by existing history',
    }
  }

  if (code === '23505') {
    return { status: 409, error: rawMessage || 'Conflict: duplicate record already exists' }
  }

  if (code === 'P0001') {
    if (rawMessage.includes('work has been submitted, raise a dispute instead')) {
      return { status: 409, error: 'work has been submitted, raise a dispute instead' }
    }
    if (
      rawMessage.startsWith('Unauthorized:') ||
      rawMessage.startsWith('Restricted user') ||
      rawMessage.includes('is currently restricted') ||
      rawMessage.includes('reference an admin user') ||
      rawMessage.includes('cannot be imposed on admin')
    ) {
      return { status: 403, error: rawMessage }
    }
    if (rawMessage.includes('not found') || rawMessage.includes('does not exist')) {
      return { status: 404, error: rawMessage }
    }
    if (
      rawMessage.startsWith('Invalid status transition') ||
      rawMessage.startsWith('Invalid agreement transition') ||
      rawMessage.startsWith('Invalid penalty status transition') ||
      rawMessage.includes('must be either raised_by') ||
      rawMessage.includes('cannot be set') ||
      rawMessage.includes('cannot be resolved') ||
      rawMessage.includes('Cannot ') ||
      rawMessage.includes('immutable') ||
      rawMessage.includes('already ') ||
      rawMessage.includes('expired') ||
      rawMessage.includes('counterpart')
    ) {
      return { status: 409, error: rawMessage }
    }
    if (
      rawMessage.includes('is required') ||
      rawMessage.startsWith('Invalid ') ||
      rawMessage.includes('must be') ||
      rawMessage.includes('must match') ||
      rawMessage.includes('A non-empty') ||
      rawMessage.includes('At least one') ||
      rawMessage.includes('cannot be empty') ||
      rawMessage.includes('Duplicate agreement') ||
      rawMessage.includes('does not belong')
    ) {
      return { status: 400, error: rawMessage }
    }
    return { status: 409, error: rawMessage || 'Workflow conflict' }
  }

  if (code === '42501') {
    return { status: 403, error: rawMessage || 'Forbidden' }
  }

  if (code === '23514' || code === '23502' || code === '22P02' || code === '22007' || code === '22008') {
    return { status: 400, error: rawMessage || 'Invalid request data' }
  }

  return {
    status: 500,
    error: options?.fallbackMessage || 'Database operation failed',
  }
}

export function dbErrorResponse(
  err: unknown,
  options?: { operation?: 'delete_user' | 'generic'; fallbackMessage?: string }
): Response {
  const mapped = mapDbError(err, options)
  return new Response(JSON.stringify({ success: false, error: mapped.error }), {
    status: mapped.status,
    headers: { 'Content-Type': 'application/json' },
  })
}

// -----------------------------------------------------------------------------
// Database Row Types (ERD column names & Integer IDs)
// -----------------------------------------------------------------------------

export interface UserRow {
  user_id: number
  email: string
  password_hash: string
  role: 'admin' | 'business' | 'creator'
  is_verified: boolean
  terms_accepted_at?: string
  created_at: string
  updated_at: string
}

export interface LocationRow {
  location_id: number
  area_name: string
  taluka: string
  district: 'North Goa' | 'South Goa'
}

export interface CategoryRow {
  category_id: number
  category_name: string
}

export interface BusinessRow {
  business_id: number
  user_id: number
  location_id: number
  business_name: string
  industry: string | null
  description: string | null
  contact_phone: string | null
  instagram_handle: string | null
}

export interface CreatorRow {
  creator_id: number
  user_id: number
  location_id: number
  full_name: string
  bio: string | null
  accepts_barter: boolean
  min_paid_rate: number
  created_at: string
}

export interface CreatorCategoryRow {
  creator_id: number
  category_id: number
  is_primary: boolean
}

export interface SocialAccountRow {
  account_id: number
  creator_id: number
  platform: 'instagram' | 'youtube'
  handle: string
  profile_url: string | null
}

export interface CreatorMetricRow {
  metric_id: number
  account_id: number
  follower_count: number
  avg_likes: number | null
  avg_views: number | null
  avg_comments: number | null
  engagement_rate: number | null
  audience_goa_pct: number | null
  data_source: 'self_reported' | 'admin_verified'
  verified_by: number | null
  recorded_at: string
}

export interface CollaborationRequestRow {
  request_id: number
  business_id: number
  creator_id: number
  collab_type: 'paid' | 'barter' | 'hybrid'
  offered_amount: number
  offer_details: string | null
  deliverables: string | null
  message: string | null
  status: 'pending' | 'accepted' | 'rejected' | 'completed' | 'cancelled' | 'disputed'
  requested_at: string
  responded_at: string | null
  deadline: string | null
  business_name?: string
  business_email?: string
  creator_name?: string
  creator_email?: string
}

export interface AgreementRow {
  agreement_id: number
  request_id: number
  version: number
  proposed_by: number
  collab_type: 'paid' | 'barter' | 'hybrid'
  offered_amount: number
  terms_text: string
  guidelines_version: string
  status: 'proposed' | 'changes_requested' | 'signed' | 'superseded'
  change_note: string | null
  business_signed_at: string
  creator_signed_at: string | null
  content_hash: string
  created_at: string
}

export interface AgreementItemRow {
  item_id: number
  agreement_id: number
  item_type: 'reel' | 'story' | 'post' | 'video' | 'other'
  platform: 'instagram' | 'youtube'
  description: string
  sort_order: number
}

export interface DeliverableSubmissionRow {
  submission_id: number
  request_id: number
  item_id: number
  post_url: string
  submitted_at: string
  status: 'submitted' | 'approved' | 'revision_requested'
  reviewed_at: string | null
  reviewer_note: string | null
}

export interface CampaignEventRow {
  event_id: number
  request_id: number
  event_type: string
  actor_user_id: number
  occurred_at: string
  details: Record<string, unknown>
}

export interface DisputeRow {
  dispute_id: number
  request_id: number
  raised_by: number
  respondent_id: number
  reason: string
  evidence_urls: string[]
  respondent_statement: string | null
  respondent_responded_at: string | null
  status: 'open' | 'resolved'
  outcome: 'resume' | 'complete' | 'cancel' | null
  faulty_user_id: number | null
  admin_notes: string | null
  resolved_by: number | null
  raised_at: string
  resolved_at: string | null
}

export interface SanctionRow {
  sanction_id: number
  user_id: number
  dispute_id: number | null
  sanction_type: 'warning' | 'temporary_block' | 'suspension' | 'penalty'
  reason: string
  starts_at: string
  ends_at: string | null
  penalty_amount: number | null
  penalty_status: 'unpaid' | 'settled' | 'waived' | null
  imposed_by: number
  lifted_at: string | null
  lifted_by: number | null
  created_at: string
}

export type SocialMetricRow = CreatorMetricRow

export interface ReviewRow {
  review_id: number
  request_id: number
  reviewer_id: number
  reviewee_id: number
  rating: number
  comment: string | null
  created_at: string
}

export interface ShortlistRow {
  business_id: number
  creator_id: number
  note: string | null
  saved_at: string
}

export interface SessionRow {
  session_id: number
  token: string
  user_id: number
  created_at: string
  expires_at: string
}

export interface PasswordResetTokenRow {
  token_id: number
  user_id: number
  token_hash: string
  expires_at: string
  used_at: string | null
}

export interface AuditLogRow {
  log_id: number
  table_name: string
  record_id: number
  action: 'INSERT' | 'UPDATE' | 'DELETE'
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  changed_by: number | null
  changed_at: string
}
