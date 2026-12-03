import { Page, expect } from '@playwright/test'
import bcrypt from 'bcrypt'
import { query, withTransaction } from '@/lib/db'

let cachedPasswordHash: string | null = null

async function getPasswordHash(): Promise<string> {
  if (!cachedPasswordHash) {
    cachedPasswordHash = await bcrypt.hash('password123', 10)
  }
  return cachedPasswordHash
}

export function futureDateIst(daysFromNow: number): string {
  const target = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target)
}

export interface TestActorPair {
  suffix: string
  bizUserId: number
  bizId: number
  bizEmail: string
  bizName: string
  creatorUserId: number
  creatorId: number
  creatorEmail: string
  creatorName: string
}

export async function createIsolatedPair(prefix: string): Promise<TestActorPair> {
  const suffix = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 100000)}`
  const passHash = await getPasswordHash()

  const locRes = await query<{ location_id: number }>('SELECT location_id FROM locations LIMIT 1')
  const locationId = locRes.rows[0].location_id
  const catRes = await query<{ category_id: number }>('SELECT category_id FROM categories LIMIT 1')
  const categoryId = catRes.rows[0]?.category_id

  const bizEmail = `e2e_biz_${suffix}@example.com`
  const bizName = `E2E Venue ${suffix}`
  const creatorEmail = `e2e_creator_${suffix}@example.com`
  const creatorName = `E2E Creator ${suffix}`

  const bizUserRes = await query<{ user_id: number }>(
    `INSERT INTO users (email, password_hash, role, is_verified, terms_accepted_at)
     VALUES ($1, $2, 'business', true, now())
     RETURNING user_id`,
    [bizEmail, passHash]
  )
  const bizUserId = bizUserRes.rows[0].user_id

  const bizRes = await query<{ business_id: number }>(
    `INSERT INTO businesses (user_id, location_id, business_name, industry, description, contact_phone, instagram_handle)
     VALUES ($1, $2, $3, 'Food & Beach Dining', 'E2E test venue', '+91 98221 00001', $4)
     RETURNING business_id`,
    [bizUserId, locationId, bizName, `@e2e_${suffix}`]
  )
  const bizId = bizRes.rows[0].business_id

  const creatorUserRes = await query<{ user_id: number }>(
    `INSERT INTO users (email, password_hash, role, is_verified, terms_accepted_at)
     VALUES ($1, $2, 'creator', true, now())
     RETURNING user_id`,
    [creatorEmail, passHash]
  )
  const creatorUserId = creatorUserRes.rows[0].user_id

  const creatorRes = await query<{ creator_id: number }>(
    `INSERT INTO creators (user_id, location_id, full_name, bio, accepts_barter, min_paid_rate)
     VALUES ($1, $2, $3, 'E2E isolated test creator', true, 10000)
     RETURNING creator_id`,
    [creatorUserId, locationId, creatorName]
  )
  const creatorId = creatorRes.rows[0].creator_id

  if (categoryId) {
    await query(
      `INSERT INTO creator_categories (creator_id, category_id, is_primary)
       VALUES ($1, $2, true)`,
      [creatorId, categoryId]
    )
  }

  const saRes = await query<{ account_id: number }>(
    `INSERT INTO social_accounts (creator_id, platform, handle, profile_url)
     VALUES ($1, 'instagram', $2, $3)
     RETURNING account_id`,
    [creatorId, `@ig_${suffix}`, `https://instagram.com/ig_${suffix}`]
  )
  await query(
    `INSERT INTO creator_metrics (account_id, follower_count, avg_likes, avg_views, avg_comments, engagement_rate, audience_goa_pct, data_source)
     VALUES ($1, 45000, 1800, 12000, 95, 4.2, 72.0, 'self_reported')`,
    [saRes.rows[0].account_id]
  )

  return {
    suffix,
    bizUserId,
    bizId,
    bizEmail,
    bizName,
    creatorUserId,
    creatorId,
    creatorEmail,
    creatorName,
  }
}

export async function getAdminUserId(): Promise<number> {
  const res = await query<{ user_id: number }>(
    `SELECT user_id FROM users WHERE role = 'admin' ORDER BY user_id ASC LIMIT 1`
  )
  return res.rows[0].user_id
}

export async function seedCampaignAtStage(params: {
  bizUserId: number
  creatorId: number
  creatorUserId: number
  stage: 'pending' | 'accepted_deadline' | 'submitted'
  suffix: string
}): Promise<{ requestId: number; itemId: number }> {
  const requestId = await withTransaction(params.bizUserId, async (client) => {
    const res = await client.query<{ request_id: number }>(
      `SELECT request_id FROM fn_create_campaign_request($1, $2, 'paid', 12000, $3, $4, $5, '2026-12-v1', $6::jsonb)`,
      [
        params.bizUserId,
        params.creatorId,
        `E2E Campaign ${params.suffix}`,
        'Structured deliverables for E2E verification.',
        'INR 12,000 for 1 Instagram Reel delivered cleanly before deadline.',
        JSON.stringify([
          {
            item_type: 'reel',
            platform: 'instagram',
            description: `Showcase Reel ${params.suffix}`,
            sort_order: 1,
          },
        ]),
      ]
    )
    return res.rows[0].request_id
  })

  const itemRes = await query<{ item_id: number }>(
    `SELECT ai.item_id
     FROM agreement_items ai
     JOIN agreements a ON ai.agreement_id = a.agreement_id
     WHERE a.request_id = $1 AND a.status <> 'superseded'
     ORDER BY ai.sort_order ASC LIMIT 1`,
    [requestId]
  )
  const itemId = itemRes.rows[0].item_id

  if (params.stage === 'pending') {
    return { requestId, itemId }
  }

  await withTransaction(params.creatorUserId, async (client) => {
    await client.query(`SELECT fn_sign_agreement($1, $2)`, [requestId, params.creatorUserId])
  })
  await withTransaction(params.bizUserId, async (client) => {
    await client.query(`SELECT fn_set_campaign_deadline($1, $2, $3::date)`, [
      requestId,
      params.bizUserId,
      futureDateIst(10),
    ])
  })

  if (params.stage === 'accepted_deadline') {
    return { requestId, itemId }
  }

  await withTransaction(params.creatorUserId, async (client) => {
    await client.query(`SELECT fn_submit_deliverable($1, $2, $3, $4)`, [
      requestId,
      itemId,
      params.creatorUserId,
      `https://www.instagram.com/reel/e2e_${params.suffix}/`,
    ])
  })

  return { requestId, itemId }
}

export async function loginViaUi(
  page: Page,
  email: string,
  password: string,
  expectedUrlRegex: RegExp
) {
  await page.goto('/login')
  await page.fill('input[type="email"]', email)
  await page.fill('input[type="password"]', password)
  await page.click('button:has-text("Sign In to GoaConnect")')
  await expect(page).toHaveURL(expectedUrlRegex, { timeout: 15000 })
}
