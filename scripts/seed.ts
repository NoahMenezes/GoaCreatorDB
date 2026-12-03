import bcrypt from 'bcrypt'
import { faker } from '@faker-js/faker'
import { query, withTransaction, closePool } from '../lib/db'
import { resetDatabase } from './db-reset'

// Fix the seed for deterministic generation across runs
faker.seed(42)

interface LocationRow {
  location_id: number
  area_name: string
  taluka: string
}

interface CategoryRow {
  category_id: number
  category_name: string
}

interface CampaignItemInput {
  item_type: 'reel' | 'story' | 'post' | 'video' | 'other'
  platform: 'instagram' | 'youtube'
  description: string
  sort_order: number
}

const GUIDELINES_VERSION = '2026-12-v1'

/**
 * NOTE ON BACKDATING IN SEED ONLY:
 * Production triggers strictly forbid updating `campaign_events`, setting a past
 * `deadline`, backdating `disputes.raised_at`, or modifying historical `requested_at`/
 * `submitted_at` timestamps. To seed authentic overdue, 8-day escalation, and 72-hour
 * dispute window fixtures plus a 6-month timeline spread, these helpers temporarily set
 * `SET LOCAL session_replication_role = replica` strictly inside a single seed-only
 * transaction (automatically reverted at COMMIT). Application code never uses this.
 */
async function backdateCampaignTimestamps(
  requestId: number,
  daysAgo: number,
  overrideDeadlineDaysFromNow?: number,
  includeSubmissions: boolean = true
) {
  await withTransaction(async (client) => {
    // SEED-ONLY: bypass append-only / past-date triggers while backdating seeded fixtures
    await client.query("SET LOCAL session_replication_role = 'replica'")

    await client.query(
      `UPDATE collaboration_requests
       SET requested_at = now() - ($2::int * interval '1 day'),
           responded_at = CASE
             WHEN responded_at IS NOT NULL THEN now() - (GREATEST(0, $2::int - 1) * interval '1 day')
             ELSE NULL
           END,
           deadline = CASE
             WHEN $3::int IS NOT NULL THEN (now() AT TIME ZONE 'Asia/Kolkata')::date + $3::int
             ELSE deadline
           END
       WHERE request_id = $1`,
      [requestId, daysAgo, overrideDeadlineDaysFromNow ?? null]
    )

    await client.query(
      `UPDATE agreements
       SET created_at = now() - ($2::int * interval '1 day'),
           business_signed_at = now() - ($2::int * interval '1 day'),
           creator_signed_at = CASE
             WHEN creator_signed_at IS NOT NULL THEN now() - (GREATEST(0, $2::int - 1) * interval '1 day')
             ELSE NULL
           END
       WHERE request_id = $1`,
      [requestId, daysAgo]
    )

    if (includeSubmissions) {
      await client.query(
        `UPDATE deliverable_submissions
         SET submitted_at = now() - (GREATEST(0, $2::int - 2) * interval '1 day'),
             reviewed_at = CASE
               WHEN reviewed_at IS NOT NULL THEN now() - (GREATEST(0, $2::int - 3) * interval '1 day')
               ELSE NULL
             END
         WHERE request_id = $1`,
        [requestId, daysAgo]
      )
    }

    await client.query(
      `UPDATE campaign_events
       SET occurred_at = now() - ($2::int * interval '1 day')
       WHERE request_id = $1`,
      [requestId, daysAgo]
    )

    await client.query("SET LOCAL session_replication_role = 'origin'")
  })
}

async function backdateSubmissionSubmittedAt(submissionId: number, requestId: number, daysAgo: number) {
  await withTransaction(async (client) => {
    // SEED-ONLY: backdate submission age for the 8-day waiting-for-review fixture
    await client.query("SET LOCAL session_replication_role = 'replica'")
    await client.query(
      `UPDATE deliverable_submissions
       SET submitted_at = now() - ($2::int * interval '1 day')
       WHERE submission_id = $1`,
      [submissionId, daysAgo]
    )
    await client.query(
      `UPDATE campaign_events
       SET occurred_at = now() - ($2::int * interval '1 day')
       WHERE request_id = $1 AND event_type = 'deliverable_submitted'`,
      [requestId, daysAgo]
    )
    await client.query("SET LOCAL session_replication_role = 'origin'")
  })
}

async function backdateDisputeRaisedAt(disputeId: number, requestId: number, hoursAgo: number) {
  await withTransaction(async (client) => {
    // SEED-ONLY: backdate dispute raised_at to exercise the 72-hour response window
    await client.query("SET LOCAL session_replication_role = 'replica'")
    await client.query(
      `UPDATE disputes
       SET raised_at = now() - ($2::int * interval '1 hour')
       WHERE dispute_id = $1`,
      [disputeId, hoursAgo]
    )
    await client.query(
      `UPDATE campaign_events
       SET occurred_at = now() - ($2::int * interval '1 hour')
       WHERE request_id = $1 AND event_type = 'dispute_raised'`,
      [requestId, hoursAgo]
    )
    await client.query("SET LOCAL session_replication_role = 'origin'")
  })
}

export async function seedDatabase() {
  console.log('🌱 Starting database seed for GoaCreatorDB...')

  // Because campaign_events strictly forbids TRUNCATE/DELETE and campaign FKs use
  // ON DELETE RESTRICT, reset cleanly via schema drop+migrate whenever users already exist.
  const existingUsers = await query<{ count: number }>('SELECT COUNT(*)::int AS count FROM users')
  if ((existingUsers.rows[0]?.count ?? 0) > 0) {
    console.log('🔄 Existing data detected; resetting schema cleanly before seeding...')
    await resetDatabase()
  }

  // 1. Fetch reference data
  const locationsRes = await query<LocationRow>('SELECT location_id, area_name, taluka FROM locations')
  const categoriesRes = await query<CategoryRow>('SELECT category_id, category_name FROM categories')
  const locations = locationsRes.rows
  const categories = categoriesRes.rows

  if (locations.length === 0 || categories.length === 0) {
    throw new Error('Reference data missing! Please run migrations first (bun run db:migrate).')
  }

  const findLocation = (areaName: string): number => {
    const loc = locations.find((l) => l.area_name.toLowerCase() === areaName.toLowerCase())
    return loc ? loc.location_id : locations[0].location_id
  }

  const findCategory = (categoryName: string): number => {
    const cat = categories.find((c) => c.category_name.toLowerCase().includes(categoryName.toLowerCase()))
    return cat ? cat.category_id : categories[0].category_id
  }

  // 2. Hash passwords (demo logins + ONE shared hash for bulk users)
  console.log('🔐 Computing bcrypt hashes (12 rounds)...')
  const [adminHash, businessHash, creatorHash, bulkHash] = await Promise.all([
    bcrypt.hash('admin123', 12),
    bcrypt.hash('business123', 12),
    bcrypt.hash('creator123', 12),
    bcrypt.hash('password123', 12),
  ])

  // 3. Create Admin Demo Account (must remain active/unrestricted)
  console.log('👤 Seeding Admin account...')
  const adminRes = await query<{ user_id: number }>(
    `INSERT INTO users (email, password_hash, role, is_verified, terms_accepted_at)
     VALUES ($1, $2, 'admin', true, now()) RETURNING user_id`,
    ['admin@goaconnect.in', adminHash]
  )
  const adminUserId = adminRes.rows[0].user_id

  // 4. Seed Hand-curated Businesses & Creators
  console.log('🏢 Seeding hand-curated and demo accounts...')

  // Demo Business: Café Palmeira (Demo Fictional)
  const palmeiraLocId = findLocation('Calangute')
  const palmeiraUserRes = await query<{ user_id: number }>(
    `INSERT INTO users (email, password_hash, role, is_verified, terms_accepted_at)
     VALUES ($1, $2, 'business', true, now()) RETURNING user_id`,
    ['palmeira@goaconnect.in', businessHash]
  )
  const palmeiraUserId = palmeiraUserRes.rows[0].user_id

  const palmeiraBizRes = await query<{ business_id: number }>(
    `INSERT INTO businesses (
       user_id, location_id, business_name, industry, description,
       contact_phone, instagram_handle
     ) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING business_id`,
    [
      palmeiraUserId,
      palmeiraLocId,
      'Café Palmeira (Demo Fictional)',
      'Food & Beach Dining',
      'Fictional Portuguese-Goan bistro in Calangute with artisan sourdough & coffee (Demo Data).',
      '+91 98221 44556',
      '@cafepalmeira_demo',
    ]
  )
  const palmeiraBizId = palmeiraBizRes.rows[0].business_id

  // Demo Creator: Rahul Naik (Demo Fictional)
  const rahulLocId = findLocation('Panjim')
  const rahulUserRes = await query<{ user_id: number }>(
    `INSERT INTO users (email, password_hash, role, is_verified, terms_accepted_at)
     VALUES ($1, $2, 'creator', true, now()) RETURNING user_id`,
    ['rahul@goaconnect.in', creatorHash]
  )
  const rahulUserId = rahulUserRes.rows[0].user_id

  const rahulCreatorRes = await query<{ creator_id: number }>(
    `INSERT INTO creators (
       user_id, location_id, full_name, bio, accepts_barter, min_paid_rate
     ) VALUES ($1, $2, $3, $4, true, 8500) RETURNING creator_id`,
    [
      rahulUserId,
      rahulLocId,
      'Rahul Naik (Demo Fictional)',
      'Fictional food creator documenting Goan tavernas, bakeries, and coastal culinary bars (Demo Data).',
    ]
  )
  const rahulCreatorId = rahulCreatorRes.rows[0].creator_id

  await query(
    `INSERT INTO creator_categories (creator_id, category_id, is_primary) VALUES ($1, $2, true)`,
    [rahulCreatorId, findCategory('Food')]
  )
  await query(
    `INSERT INTO creator_categories (creator_id, category_id, is_primary) VALUES ($1, $2, false)`,
    [rahulCreatorId, findCategory('Heritage')]
  )
  const rahulInstaRes = await query<{ account_id: number }>(
    `INSERT INTO social_accounts (creator_id, platform, handle, profile_url)
     VALUES ($1, 'instagram', '@rahul_demo', 'https://instagram.com/rahul_demo')
     RETURNING account_id`,
    [rahulCreatorId]
  )
  const rahulYoutubeRes = await query<{ account_id: number }>(
    `INSERT INTO social_accounts (creator_id, platform, handle, profile_url)
     VALUES ($1, 'youtube', '@RahulDemoBites', 'https://youtube.com/@RahulDemoBites')
     RETURNING account_id`,
    [rahulCreatorId]
  )

  interface CuratedCreator {
    name: string
    email: string
    area: string
    bio: string
    minRate: number
    barter: boolean
    primaryCat: string
    secondaryCat?: string
    handle: string
    followers: number
    er: number
  }

  const curatedCreators: CuratedCreator[] = [
    {
      name: 'Sneha Ferns (Demo Fictional)',
      email: 'sneha@goaconnect.in',
      area: 'Assagao',
      bio: 'Fictional creator highlighting private Portuguese estates, heritage villas, and luxury tropical interiors (Demo Data).',
      minRate: 14000,
      barter: false,
      primaryCat: 'Travel',
      secondaryCat: 'Fashion',
      handle: '@sneha_demo',
      followers: 120000,
      er: 7.8,
    },
    {
      name: 'Rohan Tide (Demo Fictional)',
      email: 'rohan@goaconnect.in',
      area: 'Morjim',
      bio: 'Fictional surf instructor, coastal filmmaker, and backwater trail guide across North Goa (Demo Data).',
      minRate: 6000,
      barter: true,
      primaryCat: 'Wellness',
      secondaryCat: 'Travel',
      handle: '@rohan_demo',
      followers: 62000,
      er: 8.1,
    },
    {
      name: 'Ananya Vogue (Demo Fictional)',
      email: 'ananya@goaconnect.in',
      area: 'Panjim',
      bio: 'Fictional curator of resort fashion, bohemian aesthetics, and luxury brand pop-ups in Panaji (Demo Data).',
      minRate: 10000,
      barter: true,
      primaryCat: 'Fashion',
      secondaryCat: 'Nightlife',
      handle: '@ananya_demo',
      followers: 94000,
      er: 5.9,
    },
    {
      name: 'Kabir Skyscape (Demo Fictional)',
      email: 'kabir@goaconnect.in',
      area: 'Siolim',
      bio: 'Fictional drone cinema specialist capturing luxury villas, clifftops, and river backwaters (Demo Data).',
      minRate: 12500,
      barter: false,
      primaryCat: 'Travel',
      handle: '@kabir_demo',
      followers: 110000,
      er: 8.5,
    },
    {
      name: 'Zoya Beats (Demo Fictional)',
      email: 'zoya@goaconnect.in',
      area: 'Vagator',
      bio: 'Fictional electronic music DJ, sunset festival curator, and music culture storyteller in Goa (Demo Data).',
      minRate: 9000,
      barter: true,
      primaryCat: 'Nightlife',
      handle: '@zoya_demo',
      followers: 78000,
      er: 7.2,
    },
  ]

  interface CreatorEntry {
    creatorId: number
    userId: number
    fullName: string
    minRate: number
    accounts: number[]
  }

  interface BusinessEntry {
    businessId: number
    userId: number
    businessName: string
  }

  const allCreators: CreatorEntry[] = [
    {
      creatorId: rahulCreatorId,
      userId: rahulUserId,
      fullName: 'Rahul Naik (Demo Fictional)',
      minRate: 8500,
      accounts: [rahulInstaRes.rows[0].account_id, rahulYoutubeRes.rows[0].account_id],
    },
  ]

  const allBusinesses: BusinessEntry[] = [
    {
      businessId: palmeiraBizId,
      userId: palmeiraUserId,
      businessName: 'Café Palmeira (Demo Fictional)',
    },
  ]

  for (const c of curatedCreators) {
    const locId = findLocation(c.area)
    const uRes = await query<{ user_id: number }>(
      `INSERT INTO users (email, password_hash, role, is_verified, terms_accepted_at)
       VALUES ($1, $2, 'creator', true, now()) RETURNING user_id`,
      [c.email, bulkHash]
    )
    const uId = uRes.rows[0].user_id

    const crRes = await query<{ creator_id: number }>(
      `INSERT INTO creators (user_id, location_id, full_name, bio, accepts_barter, min_paid_rate)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING creator_id`,
      [uId, locId, c.name, c.bio, c.barter, c.minRate]
    )
    const crId = crRes.rows[0].creator_id

    await query(
      `INSERT INTO creator_categories (creator_id, category_id, is_primary) VALUES ($1, $2, true)`,
      [crId, findCategory(c.primaryCat)]
    )
    if (c.secondaryCat) {
      await query(
        `INSERT INTO creator_categories (creator_id, category_id, is_primary) VALUES ($1, $2, false)`,
        [crId, findCategory(c.secondaryCat)]
      )
    }

    const saRes = await query<{ account_id: number }>(
      `INSERT INTO social_accounts (creator_id, platform, handle, profile_url)
       VALUES ($1, 'instagram', $2, $3) RETURNING account_id`,
      [crId, c.handle, `https://instagram.com/${c.handle.replace('@', '')}`]
    )
    allCreators.push({
      creatorId: crId,
      userId: uId,
      fullName: c.name,
      minRate: c.minRate,
      accounts: [saRes.rows[0].account_id],
    })
  }

  const curatedBusinesses = [
    {
      name: 'Sol & Mirage Beach Club (Fictional)',
      email: 'solmirage@goaconnect.in',
      area: 'Vagator',
      industry: 'Nightlife & Sunsets',
      desc: 'Fictional clifftop beach club offering fusion coastal dining and sunset sundowners (Demo Data).',
      phone: '+91 98221 11223',
      handle: '@solmirage_demo',
    },
    {
      name: 'Spice Pavilion Assagao (Fictional)',
      email: 'spicepavilion@goaconnect.in',
      area: 'Assagao',
      industry: 'Food & Beach Dining',
      desc: 'Fictional peninsular coastal recipes served in a vibrant heritage villa in Assagao (Demo Data).',
      phone: '+91 98221 33445',
      handle: '@spicepavilion_demo',
    },
    {
      name: 'Villa Terra Ficticia (Fictional)',
      email: 'villaterra@goaconnect.in',
      area: 'Anjuna',
      industry: 'Travel & Villas',
      desc: 'Fictional ultra-luxury private pool estates and Portuguese restored mansions (Demo Data).',
      phone: '+91 98221 55667',
      handle: '@villaterra_demo',
    },
    {
      name: 'Sourdough & Cinnamon Deli (Fictional)',
      email: 'sourdough@goaconnect.in',
      area: 'Anjuna',
      industry: 'Food & Beach Dining',
      desc: 'Fictional European patisserie and artisanal sourdough bakery (Demo Data).',
      phone: '+91 98221 77889',
      handle: '@sourdough_demo',
    },
  ]

  for (const b of curatedBusinesses) {
    const locId = findLocation(b.area)
    const uRes = await query<{ user_id: number }>(
      `INSERT INTO users (email, password_hash, role, is_verified, terms_accepted_at)
       VALUES ($1, $2, 'business', true, now()) RETURNING user_id`,
      [b.email, bulkHash]
    )
    const uId = uRes.rows[0].user_id

    const bRes = await query<{ business_id: number }>(
      `INSERT INTO businesses (
         user_id, location_id, business_name, industry, description,
         contact_phone, instagram_handle
       ) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING business_id`,
      [uId, locId, b.name, b.industry, b.desc, b.phone, b.handle]
    )
    allBusinesses.push({
      businessId: bRes.rows[0].business_id,
      userId: uId,
      businessName: b.name,
    })
  }

  // 5. Bulk Generation: ~120 creators total, ~40 businesses total
  console.log('👥 Generating 114 bulk creators and 35 bulk businesses...')
  const businessIndustries = [
    'Food & Beach Dining',
    'Travel & Villas',
    'Nightlife & Sunsets',
    'Resort Fashion',
    'Wellness & Surf',
    'Goan Heritage',
  ]

  for (let i = 1; i <= 35; i++) {
    const bizName = `${faker.company.name()} (Demo Fictional)`
    const email = `biz_${i}_${faker.internet.username().toLowerCase()}@example.com`
    const loc = faker.helpers.arrayElement(locations)
    const industry = faker.helpers.arrayElement(businessIndustries)

    const uRes = await query<{ user_id: number }>(
      `INSERT INTO users (email, password_hash, role, is_verified, terms_accepted_at)
       VALUES ($1, $2, 'business', $3, now()) RETURNING user_id`,
      [email, bulkHash, faker.datatype.boolean(0.85)]
    )
    const uId = uRes.rows[0].user_id

    const bRes = await query<{ business_id: number }>(
      `INSERT INTO businesses (
         user_id, location_id, business_name, industry, description,
         contact_phone, instagram_handle
       ) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING business_id`,
      [
        uId,
        loc.location_id,
        bizName,
        industry,
        faker.company.catchPhrase(),
        `+91 9${faker.string.numeric(9)}`,
        `@${faker.helpers.slugify(bizName).toLowerCase().replace(/[^a-z0-9_]/g, '')}`,
      ]
    )
    allBusinesses.push({
      businessId: bRes.rows[0].business_id,
      userId: uId,
      businessName: bizName,
    })
  }

  for (let i = 1; i <= 114; i++) {
    const fullName = `${faker.person.firstName()} ${faker.person.lastName()} (Demo Fictional)`
    const email = `creator_${i}_${faker.internet.username().toLowerCase()}@example.com`
    const loc = faker.helpers.arrayElement(locations)
    const minRate = faker.helpers.arrayElement([0, 3000, 5000, 7500, 10000, 15000, 20000, 25000])
    const acceptsBarter = faker.datatype.boolean(0.7)
    const isVerified = faker.datatype.boolean(0.65)

    const uRes = await query<{ user_id: number }>(
      `INSERT INTO users (email, password_hash, role, is_verified, terms_accepted_at)
       VALUES ($1, $2, 'creator', $3, now()) RETURNING user_id`,
      [email, bulkHash, isVerified]
    )
    const uId = uRes.rows[0].user_id

    const cRes = await query<{ creator_id: number }>(
      `INSERT INTO creators (
         user_id, location_id, full_name, bio, accepts_barter, min_paid_rate
       ) VALUES ($1, $2, $3, $4, $5, $6) RETURNING creator_id`,
      [uId, loc.location_id, fullName, faker.person.bio(), acceptsBarter, minRate]
    )
    const crId = cRes.rows[0].creator_id

    const cat1 = faker.helpers.arrayElement(categories)
    await query(
      `INSERT INTO creator_categories (creator_id, category_id, is_primary) VALUES ($1, $2, true)`,
      [crId, cat1.category_id]
    )

    if (faker.datatype.boolean(0.4)) {
      const remainingCats = categories.filter((c) => c.category_id !== cat1.category_id)
      const cat2 = faker.helpers.arrayElement(remainingCats)
      await query(
        `INSERT INTO creator_categories (creator_id, category_id, is_primary) VALUES ($1, $2, false)`,
        [crId, cat2.category_id]
      )
    }

    const accounts: number[] = []
    const cleanHandle = `@${faker.helpers.slugify(fullName).toLowerCase().replace(/[^a-z0-9_]/g, '')}_${i}`
    const sa1Res = await query<{ account_id: number }>(
      `INSERT INTO social_accounts (creator_id, platform, handle, profile_url)
       VALUES ($1, 'instagram', $2, $3) RETURNING account_id`,
      [crId, cleanHandle, `https://instagram.com/${cleanHandle.replace('@', '')}`]
    )
    accounts.push(sa1Res.rows[0].account_id)

    if (faker.datatype.boolean(0.4)) {
      const ytHandle = `@${faker.helpers.slugify(fullName).toLowerCase().replace(/[^a-z0-9_]/g, '')}_yt_${i}`
      const sa2Res = await query<{ account_id: number }>(
        `INSERT INTO social_accounts (creator_id, platform, handle, profile_url)
         VALUES ($1, 'youtube', $2, $3) RETURNING account_id`,
        [crId, ytHandle, `https://youtube.com/${ytHandle}`]
      )
      accounts.push(sa2Res.rows[0].account_id)
    }

    allCreators.push({
      creatorId: crId,
      userId: uId,
      fullName,
      minRate,
      accounts,
    })
  }

  // 6. Creator Metrics: 3-6 monthly snapshots per social account
  console.log('📈 Seeding 3-6 months of metrics snapshots per social account...')
  const now = new Date()

  for (const cr of allCreators) {
    for (const accId of cr.accounts) {
      const snapshotCount = faker.number.int({ min: 3, max: 6 })
      let baseFollowers = faker.number.int({ min: 3000, max: 250000 })
      const isAdminVerified = faker.datatype.boolean(0.35)

      for (let s = snapshotCount; s >= 1; s--) {
        const monthsAgo = s - 1
        const recordedAt = new Date(
          now.getTime() - monthsAgo * 30 * 24 * 60 * 60 * 1000 - faker.number.int({ min: 1, max: 5 }) * 86400000
        )
        baseFollowers = Math.round(baseFollowers * (1 + faker.number.float({ min: 0.01, max: 0.06 })))

        const er = Math.round(faker.number.float({ min: 1.5, max: 12.5 }) * 10) / 10
        const goaPct = Math.round(faker.number.float({ min: 20.0, max: 80.0 }) * 10) / 10
        const avgLikes = Math.max(1, Math.round((baseFollowers * er) / 100))
        const avgComments = Math.max(1, Math.round(avgLikes * 0.08))
        const avgViews = Math.round(baseFollowers * faker.number.float({ min: 0.15, max: 0.9 }))

        const dataSource = isAdminVerified ? 'admin_verified' : 'self_reported'
        const verifiedBy = isAdminVerified ? adminUserId : null

        await query(
          `INSERT INTO creator_metrics (
             account_id, recorded_at, follower_count, avg_views, avg_likes,
             avg_comments, engagement_rate, audience_goa_pct, data_source, verified_by
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            accId,
            recordedAt.toISOString(),
            baseFollowers,
            avgViews,
            avgLikes,
            avgComments,
            er,
            goaPct,
            dataSource,
            verifiedBy,
          ]
        )
      }
    }
  }

  // =========================================================================
  // 7. Managed Campaign Workflow Helper Utilities (calls PL/pgSQL functions!)
  // =========================================================================
  let urlCounter = 1
  const nextPostUrl = (platform: 'instagram' | 'youtube', tag: string) => {
    const seq = urlCounter++
    return platform === 'instagram'
      ? `https://instagram.com/p/goa_${tag}_${seq}`
      : `https://youtube.com/watch?v=goa_${tag}_${seq}`
  }

  const futureDateStr = (daysAhead: number) => {
    const d = new Date(Date.now() + daysAhead * 86400000)
    return d.toISOString().split('T')[0]
  }

  async function createBooking(
    bizUserId: number,
    creatorId: number,
    collabType: 'paid' | 'barter' | 'hybrid',
    offeredAmount: number,
    offerDetails: string,
    message: string,
    termsText: string,
    items: CampaignItemInput[]
  ): Promise<number> {
    return withTransaction(bizUserId, async (client) => {
      const res = await client.query<{ request_id: number }>(
        `SELECT request_id FROM fn_create_campaign_request($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
        [
          bizUserId,
          creatorId,
          collabType,
          offeredAmount,
          offerDetails,
          message,
          termsText,
          GUIDELINES_VERSION,
          JSON.stringify(items),
        ]
      )
      return res.rows[0].request_id
    })
  }

  async function getActiveItems(requestId: number) {
    const res = await query<{ item_id: number; platform: 'instagram' | 'youtube'; item_type: string }>(
      `SELECT ai.item_id, ai.platform, ai.item_type
       FROM agreement_items ai
       JOIN agreements a ON ai.agreement_id = a.agreement_id
       WHERE a.request_id = $1 AND a.status <> 'superseded'
       ORDER BY ai.sort_order ASC`,
      [requestId]
    )
    return res.rows
  }

  async function signAgreement(requestId: number, creatorUserId: number) {
    await withTransaction(creatorUserId, async (client) => {
      await client.query(`SELECT fn_sign_agreement($1, $2)`, [requestId, creatorUserId])
    })
  }

  async function requestChanges(requestId: number, creatorUserId: number, note: string) {
    await withTransaction(creatorUserId, async (client) => {
      await client.query(`SELECT fn_request_agreement_changes($1, $2, $3)`, [requestId, creatorUserId, note])
    })
  }

  async function reviseAgreement(
    requestId: number,
    bizUserId: number,
    collabType: 'paid' | 'barter' | 'hybrid',
    offeredAmount: number,
    termsText: string,
    items: CampaignItemInput[]
  ) {
    await withTransaction(bizUserId, async (client) => {
      await client.query(`SELECT fn_revise_agreement($1, $2, $3, $4, $5, $6, $7::jsonb)`, [
        requestId,
        bizUserId,
        collabType,
        offeredAmount,
        termsText,
        GUIDELINES_VERSION,
        JSON.stringify(items),
      ])
    })
  }

  async function rejectRequest(requestId: number, creatorId: number, creatorUserId: number) {
    await withTransaction(creatorUserId, async (client) => {
      await client.query(`SELECT fn_respond_to_request($1, $2, 'reject')`, [requestId, creatorId])
    })
  }

  async function setDeadline(requestId: number, bizUserId: number, deadlineDate: string) {
    await withTransaction(bizUserId, async (client) => {
      await client.query(`SELECT fn_set_campaign_deadline($1, $2, $3::date)`, [requestId, bizUserId, deadlineDate])
    })
  }

  async function submitDeliverable(
    requestId: number,
    itemId: number,
    creatorUserId: number,
    postUrl: string
  ): Promise<number> {
    return withTransaction(creatorUserId, async (client) => {
      const res = await client.query<{ submission_id: number }>(
        `SELECT submission_id FROM fn_submit_deliverable($1, $2, $3, $4)`,
        [requestId, itemId, creatorUserId, postUrl]
      )
      return res.rows[0].submission_id
    })
  }

  async function reviewDeliverable(
    submissionId: number,
    bizUserId: number,
    decision: 'approve' | 'revision_requested',
    note?: string
  ) {
    await withTransaction(bizUserId, async (client) => {
      await client.query(`SELECT fn_review_deliverable($1, $2, $3, $4)`, [
        submissionId,
        bizUserId,
        decision,
        note ?? null,
      ])
    })
  }

  async function completeRequest(requestId: number, bizId: number, bizUserId: number) {
    await withTransaction(bizUserId, async (client) => {
      await client.query(`SELECT fn_complete_request($1, $2)`, [requestId, bizId])
    })
  }

  async function cancelRequest(requestId: number, actorUserId: number, reason?: string) {
    await withTransaction(actorUserId, async (client) => {
      await client.query(`SELECT fn_cancel_request($1, $2, $3)`, [requestId, actorUserId, reason ?? null])
    })
  }

  async function raiseDispute(
    requestId: number,
    actorUserId: number,
    reason: string,
    evidenceUrls: string[] = []
  ): Promise<number> {
    return withTransaction(actorUserId, async (client) => {
      const res = await client.query<{ dispute_id: number }>(
        `SELECT dispute_id FROM fn_raise_dispute($1, $2, $3, $4::text[])`,
        [requestId, actorUserId, reason, evidenceUrls]
      )
      return res.rows[0].dispute_id
    })
  }

  async function respondDispute(disputeId: number, respondentUserId: number, statement: string) {
    await withTransaction(respondentUserId, async (client) => {
      await client.query(`SELECT fn_respond_to_dispute($1, $2, $3)`, [disputeId, respondentUserId, statement])
    })
  }

  async function resolveDispute(
    disputeId: number,
    outcome: 'resume' | 'complete' | 'cancel',
    faultyUserId: number | null,
    adminNotes: string,
    newDeadline?: string
  ) {
    await withTransaction(adminUserId, async (client) => {
      await client.query(`SELECT fn_resolve_dispute($1, $2, $3, $4, $5, $6::date)`, [
        disputeId,
        adminUserId,
        outcome,
        faultyUserId,
        adminNotes,
        newDeadline ?? null,
      ])
    })
  }

  // Track active pending (businessId, creatorId) pairs to respect uq_requests_pending_pair
  const pendingPairs = new Set<string>()
  interface SeededRequest {
    requestId: number
    businessUserId: number
    creatorUserId: number
  }
  const completedRequests: SeededRequest[] = []
  const mustReviewBothDirections = new Set<number>()

  // =========================================================================
  // 8. Dedicated Workflow Fixtures (all required stages, disputes & sanctions)
  // =========================================================================
  console.log('📜 Seeding deterministic campaign workflow stages, disputes & sanctions...')

  const palmeira = allBusinesses[0] // Café Palmeira (Demo)
  const solMirage = allBusinesses[1]
  const spicePavilion = allBusinesses[2]
  const villaTerra = allBusinesses[3]
  const sourdough = allBusinesses[4]

  const rahul = allCreators[0] // Rahul Naik (Demo)
  const sneha = allCreators[1]
  const rohan = allCreators[2]
  const ananya = allCreators[3]
  const kabir = allCreators[4]
  const zoya = allCreators[5]

  // Special disciplinary cohort (non-demo users)
  const penaltyCreator = allCreators[9] // Creator with an unpaid monetary penalty (still unrestricted)
  const threeStrikesCreator = allCreators[10] // Creator with exactly 3 guilty findings (warnings 1..3)
  const fourStrikesBusiness = allBusinesses[10] // Business with 4 guilty findings and NO linked non-warning sanction (flagged)
  const tempBlockedCreator = allCreators[11] // Currently temp-blocked user

  // Stage 1: Awaiting signature (pending + proposed v1) — Café Palmeira -> Sneha
  await createBooking(
    palmeira.userId,
    sneha.creatorId,
    'paid',
    16000,
    'Monsoon Estate Brunch Campaign',
    'Would love to feature your coastal aesthetic for our Sunday brunch launch.',
    'Creator will publish 1 Reel and 2 Stories within the agreed deadline with full brand tags.',
    [
      { item_type: 'reel', platform: 'instagram', description: '60s Sunday brunch tour Reel', sort_order: 1 },
      { item_type: 'story', platform: 'instagram', description: '2 menu highlight Stories with location tag', sort_order: 2 },
    ]
  )
  pendingPairs.add(`${palmeira.businessId}-${sneha.creatorId}`)

  // Stage 2: Changes requested (pending + changes_requested v1) — Café Palmeira -> Rohan
  const changesReqId = await createBooking(
    palmeira.userId,
    rohan.creatorId,
    'hybrid',
    8000,
    'Sunrise Surf & Coffee Feature',
    'Hybrid surf-club morning coffee barter + paid shoot.',
    'Includes complimentary breakfast for two plus INR 8,000 fee for 1 Reel.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Morning surf & espresso Reel', sort_order: 1 }]
  )
  await requestChanges(changesReqId, rohan.userId, 'Please revise offered_amount to 10000 and add 1 Story item.')
  pendingPairs.add(`${palmeira.businessId}-${rohan.creatorId}`)

  // Stage 2b: Changes requested then revised to v2 with different amount (awaiting signature on v2) — Café Palmeira -> Ananya
  const revisedPendingReqId = await createBooking(
    palmeira.userId,
    ananya.creatorId,
    'paid',
    10000,
    'Coastal Resort Pop-Up Preview',
    'Showcase our new Sunday pastry cart collaboration.',
    'Initial v1 terms: INR 10,000 for 1 Reel.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Resort pastry pop-up Reel', sort_order: 1 }]
  )
  await requestChanges(revisedPendingReqId, ananya.userId, 'Adjust amount to INR 13,500 to include 1 launch Story.')
  await reviseAgreement(
    revisedPendingReqId,
    palmeira.userId,
    'paid',
    13500,
    'Revised v2 terms: INR 13,500 for 1 Instagram Reel and 1 launch Story.',
    [
      { item_type: 'reel', platform: 'instagram', description: 'Resort pastry pop-up Reel', sort_order: 1 },
      { item_type: 'story', platform: 'instagram', description: 'Launch announcement Story', sort_order: 2 },
    ]
  )
  pendingPairs.add(`${palmeira.businessId}-${ananya.creatorId}`)

  // Stage 2c + 3: Changes requested -> revised v2 -> Signed with NO deadline & 8 days old (escalate prompt) — Sol & Mirage -> Rahul
  const noDeadlineReqId = await createBooking(
    solMirage.userId,
    rahul.creatorId,
    'paid',
    12000,
    'Sunset Sundowner Tasting',
    'Capturing golden hour cocktails and seafood platter.',
    'Initial v1 terms for sunset tasting coverage.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Sunset tasting Reel', sort_order: 1 }]
  )
  await requestChanges(noDeadlineReqId, rahul.userId, 'Add a YouTube Shorts deliverable and update rate to 15000.')
  await reviseAgreement(
    noDeadlineReqId,
    solMirage.userId,
    'paid',
    15000,
    'Revised v2 terms: INR 15,000 for 1 Instagram Reel and 1 YouTube Short.',
    [
      { item_type: 'reel', platform: 'instagram', description: 'Sunset tasting Reel', sort_order: 1 },
      { item_type: 'video', platform: 'youtube', description: 'YouTube Short seafood tasting', sort_order: 2 },
    ]
  )
  await signAgreement(noDeadlineReqId, rahul.userId)
  // SEED-ONLY backdate to 8 days ago so creator sees the 7-day missing-deadline escalate prompt
  await backdateCampaignTimestamps(noDeadlineReqId, 8)

  // Stage 3b: Signed with NO deadline (fresh) — Villa Terra -> Kabir
  const freshNoDeadlineReqId = await createBooking(
    villaTerra.userId,
    kabir.creatorId,
    'paid',
    22000,
    'Heritage Pool Villa Drone Showcase',
    'Looking for aerial cinematography of our Assagao villa.',
    'INR 22,000 for 1 drone Reel and 1 YouTube tour video.',
    [
      { item_type: 'reel', platform: 'instagram', description: 'Aerial villa twilight Reel', sort_order: 1 },
      { item_type: 'video', platform: 'youtube', description: '2-minute villa walkthrough', sort_order: 2 },
    ]
  )
  await signAgreement(freshNoDeadlineReqId, kabir.userId)

  // Stage 4/5: In progress with some items approved — Café Palmeira -> Rahul
  const inProgressReqId = await createBooking(
    palmeira.userId,
    rahul.creatorId,
    'paid',
    18000,
    'Artisan Sourdough & Cold Brew Series',
    'Multi-platform launch across Instagram and YouTube.',
    'INR 18,000 for 1 Instagram Reel (approved), 1 Instagram Story (submitted), and 1 YouTube Video (pending).',
    [
      { item_type: 'reel', platform: 'instagram', description: 'Artisan sourdough baking Reel', sort_order: 1 },
      { item_type: 'story', platform: 'instagram', description: 'Cold brew pouring Story set', sort_order: 2 },
      { item_type: 'video', platform: 'youtube', description: 'Full cafe review YouTube Short', sort_order: 3 },
    ]
  )
  await signAgreement(inProgressReqId, rahul.userId)
  await setDeadline(inProgressReqId, palmeira.userId, futureDateStr(14))
  const inProgItems = await getActiveItems(inProgressReqId)
  const sub1 = await submitDeliverable(
    inProgressReqId,
    inProgItems[0].item_id,
    rahul.userId,
    nextPostUrl('instagram', 'palmeira_reel')
  )
  await reviewDeliverable(sub1, palmeira.userId, 'approve', 'Crisp transitions and great lighting!')
  const sub2 = await submitDeliverable(
    inProgressReqId,
    inProgItems[1].item_id,
    rahul.userId,
    nextPostUrl('instagram', 'palmeira_story_rev')
  )
  await reviewDeliverable(sub2, palmeira.userId, 'revision_requested', 'Please add swipe-up reservation link.')
  // Resubmit the SAME URL after revision_requested (exercises partial unique index)
  await submitDeliverable(
    inProgressReqId,
    inProgItems[1].item_id,
    rahul.userId,
    `https://instagram.com/p/goa_palmeira_story_rev_${urlCounter - 1}`
  )

  // Stage 5a: Submission waiting 8 days for review (escalate prompt, future deadline) — Sourdough Deli -> Rahul
  const waitingReviewReqId = await createBooking(
    sourdough.userId,
    rahul.creatorId,
    'paid',
    11500,
    'Monsoon Bakehouse Tasting Reel',
    'Cover our rainy-day pastry tasting table.',
    'INR 11,500 for 1 Instagram Reel reviewed within 7 days of upload.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Bakehouse tasting Reel', sort_order: 1 }]
  )
  await signAgreement(waitingReviewReqId, rahul.userId)
  await setDeadline(waitingReviewReqId, sourdough.userId, futureDateStr(12))
  const waitingItems = await getActiveItems(waitingReviewReqId)
  const waitingSubId = await submitDeliverable(
    waitingReviewReqId,
    waitingItems[0].item_id,
    rahul.userId,
    nextPostUrl('instagram', 'waiting_review')
  )
  // SEED-ONLY backdate to 10 days ago for campaign + 8 days ago for unreviewed submission
  await backdateCampaignTimestamps(waitingReviewReqId, 10, 12, false)
  await backdateSubmissionSubmittedAt(waitingSubId, waitingReviewReqId, 8)

  // Stage 5b: Overdue campaign (accepted, past Asia/Kolkata deadline) — Spice Pavilion -> Rahul
  const overdueReqId = await createBooking(
    spicePavilion.userId,
    rahul.creatorId,
    'paid',
    14000,
    'Konkani Seafood Thali Launch',
    'Weekend seafood tasting showcase.',
    'INR 14,000 for 1 Reel and 1 Post by the set deadline.',
    [
      { item_type: 'reel', platform: 'instagram', description: 'Seafood thali Reel', sort_order: 1 },
      { item_type: 'post', platform: 'instagram', description: 'Carousel of 5 signature dishes', sort_order: 2 },
    ]
  )
  await signAgreement(overdueReqId, rahul.userId)
  await setDeadline(overdueReqId, spicePavilion.userId, futureDateStr(10))
  const overdueItems = await getActiveItems(overdueReqId)
  await submitDeliverable(overdueReqId, overdueItems[0].item_id, rahul.userId, nextPostUrl('instagram', 'overdue'))
  // SEED-ONLY backdate campaign & set deadline to 3 days ago in Asia/Kolkata
  await backdateCampaignTimestamps(overdueReqId, 18, -3, false)

  // Stage 6/7: Completed campaign (with approved deliverables & GUARANTEED mutual reviews) — Café Palmeira -> Rahul
  const completedDemoReqId = await createBooking(
    palmeira.userId,
    rahul.creatorId,
    'paid',
    15000,
    'Monsoon Coffee Pairing Campaign',
    'Highlight our single-origin Chikmagalur pour-overs.',
    'INR 15,000 paid upon approval of 1 Reel and 1 YouTube video.',
    [
      { item_type: 'reel', platform: 'instagram', description: 'Pour-over coffee Reel', sort_order: 1 },
      { item_type: 'video', platform: 'youtube', description: 'Cafe tasting mini-vlog', sort_order: 2 },
    ]
  )
  await signAgreement(completedDemoReqId, rahul.userId)
  await setDeadline(completedDemoReqId, palmeira.userId, futureDateStr(12))
  for (const item of await getActiveItems(completedDemoReqId)) {
    const subId = await submitDeliverable(
      completedDemoReqId,
      item.item_id,
      rahul.userId,
      nextPostUrl(item.platform, 'done')
    )
    await reviewDeliverable(subId, palmeira.userId, 'approve', 'Delivered cleanly and on brand.')
  }
  await completeRequest(completedDemoReqId, palmeira.businessId, palmeira.userId)
  completedRequests.push({
    requestId: completedDemoReqId,
    businessUserId: palmeira.userId,
    creatorUserId: rahul.userId,
  })
  mustReviewBothDirections.add(completedDemoReqId)
  await backdateCampaignTimestamps(completedDemoReqId, 25)

  // Stage 8a: Cancelled (pending withdrawn by business) — Sourdough Deli -> Ananya
  const withdrawnReqId = await createBooking(
    sourdough.userId,
    ananya.creatorId,
    'barter',
    0,
    'Weekend Bakery Barter Pop-Up',
    'Complimentary brunch box in exchange for 1 Story.',
    'Barter arrangement for 1 Instagram Story.',
    [{ item_type: 'story', platform: 'instagram', description: 'Pastry box unboxing Story', sort_order: 1 }]
  )
  await cancelRequest(withdrawnReqId, sourdough.userId)

  // Stage 8b: Cancelled after signing (accepted cancelled with reason) — Café Palmeira -> Zoya
  const cancelAcceptedReqId = await createBooking(
    palmeira.userId,
    zoya.creatorId,
    'paid',
    11000,
    'Evening Acoustic Session Reel',
    'Capture Friday night live acoustics.',
    'INR 11,000 for 1 Reel.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Acoustic night highlight Reel', sort_order: 1 }]
  )
  await signAgreement(cancelAcceptedReqId, zoya.userId)
  await cancelRequest(cancelAcceptedReqId, zoya.userId, 'Scheduling conflict with festival set in Vagator')

  // Stage 9: Rejected campaign — Café Palmeira -> Kabir & Spice Pavilion -> Ananya
  const rejectedDemoBizReqId = await createBooking(
    palmeira.userId,
    kabir.creatorId,
    'paid',
    9000,
    'Monsoon Patio Drone Clip',
    'Short vertical drone reel.',
    'INR 9,000 for 1 Reel.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Patio aerial Reel', sort_order: 1 }]
  )
  await rejectRequest(rejectedDemoBizReqId, kabir.creatorId, kabir.userId)

  const rejectedDemoReqId = await createBooking(
    spicePavilion.userId,
    ananya.creatorId,
    'paid',
    9500,
    'Festive Lookbook Shoot',
    'Heritage villa shoot in Assagao.',
    'INR 9,500 for 1 Reel.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Festive lookbook Reel', sort_order: 1 }]
  )
  await rejectRequest(rejectedDemoReqId, ananya.creatorId, ananya.userId)

  // =========================================================================
  // 9. Disputes & Sanctions Scenarios (exact prompt requirements)
  // =========================================================================

  // Two OPEN disputes:
  // Open Dispute #1: Few hours left in the 72-hour response window (68h elapsed = 4h left, no response yet) — Villa Terra -> Zoya
  const openDispReq1 = await createBooking(
    villaTerra.userId,
    zoya.creatorId,
    'paid',
    19000,
    'Poolside DJ Sunset Session',
    'Live poolside set and coverage.',
    'INR 19,000 for 1 Reel and 1 Story.',
    [
      { item_type: 'reel', platform: 'instagram', description: 'Poolside DJ Reel', sort_order: 1 },
      { item_type: 'story', platform: 'instagram', description: 'Live set Story sequence', sort_order: 2 },
    ]
  )
  await signAgreement(openDispReq1, zoya.userId)
  await setDeadline(openDispReq1, villaTerra.userId, futureDateStr(7))
  const openDispId1 = await raiseDispute(
    openDispReq1,
    villaTerra.userId,
    'Creator has not confirmed shoot attendance 48 hours before event.',
    ['https://instagram.com/p/villa_terra_schedule_note']
  )
  await backdateCampaignTimestamps(openDispReq1, 5)
  await backdateDisputeRaisedAt(openDispId1, openDispReq1, 68)

  // Open Dispute #2: Past 72 hours with NO response (80h elapsed, respondent_responded_at IS NULL) — Sol & Mirage -> Ananya
  const openDispReq2 = await createBooking(
    solMirage.userId,
    ananya.creatorId,
    'paid',
    13000,
    'Resort Wear Sunset Showcase',
    'Golden hour shoot at Vagator cliff.',
    'INR 13,000 for 1 Reel.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Resort wear sunset Reel', sort_order: 1 }]
  )
  await signAgreement(openDispReq2, ananya.userId)
  await setDeadline(openDispReq2, solMirage.userId, futureDateStr(10))
  const disp2Items = await getActiveItems(openDispReq2)
  await submitDeliverable(openDispReq2, disp2Items[0].item_id, ananya.userId, nextPostUrl('instagram', 'disp2'))
  const openDispId2 = await raiseDispute(
    openDispReq2,
    ananya.userId,
    'Business requested off-scope edits not listed in signed agreement.',
    ['https://instagram.com/p/ananya_scope_evidence']
  )
  await backdateCampaignTimestamps(openDispReq2, 6)
  await backdateDisputeRaisedAt(openDispId2, openDispReq2, 80)

  // One resolved dispute that issued a warning (Warning 1 of 3) — allBusinesses[8] vs allCreators[8]
  const warnBiz = allBusinesses[8]
  const warnCreator = allCreators[8]
  const warnReqId = await createBooking(
    warnBiz.userId,
    warnCreator.creatorId,
    'paid',
    8500,
    'Coastal Cafe Tasting',
    'Weekend tasting campaign.',
    'INR 8,500 for 1 Reel.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Coastal tasting Reel', sort_order: 1 }]
  )
  await signAgreement(warnReqId, warnCreator.userId)
  await setDeadline(warnReqId, warnBiz.userId, futureDateStr(9))
  const warnDispId = await raiseDispute(
    warnReqId,
    warnBiz.userId,
    'Deliverable missed agreed brand mention in audio/caption.',
    ['https://instagram.com/p/warn_evidence_1']
  )
  await respondDispute(warnDispId, warnCreator.userId, 'Oversight during final export; acknowledged.')
  await resolveDispute(
    warnDispId,
    'cancel',
    warnCreator.userId,
    'Creator acknowledged omission of mandatory brand disclosure.'
  )

  // One creator with EXACTLY 3 guilty findings (warnings 1..3, NOT flagged)
  for (let k = 1; k <= 3; k++) {
    const b = allBusinesses[12 + k]
    const reqId = await createBooking(
      b.userId,
      threeStrikesCreator.creatorId,
      'paid',
      7000 + k * 500,
      `Three-Strikes Creator Campaign #${k}`,
      'Campaign subject to dispute tracking.',
      `Contract terms for three-strikes test campaign #${k}.`,
      [{ item_type: 'reel', platform: 'instagram', description: `Deliverable Reel #${k}`, sort_order: 1 }]
    )
    await signAgreement(reqId, threeStrikesCreator.userId)
    await setDeadline(reqId, b.userId, futureDateStr(10 + k))
    const dId = await raiseDispute(
      reqId,
      b.userId,
      `Failure to deliver agreed Reel #${k} before shoot wrap`,
      [`https://instagram.com/p/three_strikes_ev_${k}`]
    )
    await respondDispute(dId, threeStrikesCreator.userId, `Delay explanation for finding #${k}`)
    await resolveDispute(
      dId,
      'cancel',
      threeStrikesCreator.userId,
      `Guilty finding ${k} of 3 recorded for missed delivery.`
    )
  }

  // One business with 4 guilty findings and NO non-warning sanction (flagged: needs_sanction_review = true)
  for (let k = 1; k <= 4; k++) {
    const c = allCreators[12 + k]
    const reqId = await createBooking(
      fourStrikesBusiness.userId,
      c.creatorId,
      'paid',
      9000 + k * 500,
      `Four-Strikes Business Campaign #${k}`,
      'Campaign subject to repeat-offender review.',
      `Contract terms for four-strikes business campaign #${k}.`,
      [{ item_type: 'reel', platform: 'instagram', description: `Sponsored Reel #${k}`, sort_order: 1 }]
    )
    await signAgreement(reqId, c.userId)
    await setDeadline(reqId, fourStrikesBusiness.userId, futureDateStr(12 + k))
    const items = await getActiveItems(reqId)
    await submitDeliverable(reqId, items[0].item_id, c.userId, nextPostUrl('instagram', `biz4_${k}`))
    const dId = await raiseDispute(
      reqId,
      c.userId,
      `Business refused to review submitted work and demanded free extra edits (#${k})`,
      [`https://instagram.com/p/four_strikes_ev_${k}`]
    )
    await respondDispute(dId, fourStrikesBusiness.userId, `Business response on dispute #${k}`)
    await resolveDispute(
      dId,
      'complete',
      fourStrikesBusiness.userId,
      `Guilty finding #${k}: business withheld approval despite compliant submission.`
    )
    completedRequests.push({
      requestId: reqId,
      businessUserId: fourStrikesBusiness.userId,
      creatorUserId: c.userId,
    })
  }

  // One unpaid penalty (recorded obligation; user remains unrestricted!) — allBusinesses[9] vs penaltyCreator
  const penaltyBiz = allBusinesses[9]
  const penaltyReqId = await createBooking(
    penaltyBiz.userId,
    penaltyCreator.creatorId,
    'paid',
    12500,
    'Heritage Courtyard Launch Reel',
    'Timed promotional launch campaign.',
    'INR 12,500 for 1 launch Reel with agreed turnaround.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Courtyard launch Reel', sort_order: 1 }]
  )
  await signAgreement(penaltyReqId, penaltyCreator.userId)
  await setDeadline(penaltyReqId, penaltyBiz.userId, futureDateStr(8))
  const penaltyDispId = await raiseDispute(
    penaltyReqId,
    penaltyBiz.userId,
    'Creator missed timed launch campaign window after prop shipping.',
    ['https://instagram.com/p/penalty_prop_receipt']
  )
  await respondDispute(penaltyDispId, penaltyCreator.userId, 'Accepted responsibility for missed launch window.')
  await resolveDispute(
    penaltyDispId,
    'cancel',
    penaltyCreator.userId,
    'Resolved with contractual reimbursement penalty recorded.'
  )
  await withTransaction(adminUserId, async (client) => {
    await client.query(
      `SELECT fn_impose_sanction($1, $2, 'penalty', $3, $4, NULL, 2500)`,
      [
        penaltyCreator.userId,
        adminUserId,
        'Unpaid penalty of INR 2,500 for missed timed launch window.',
        penaltyDispId,
      ]
    )
  })

  // One pending campaign AND one accepted campaign whose counterpart is temporarily blocked
  await createBooking(
    villaTerra.userId,
    tempBlockedCreator.creatorId,
    'paid',
    9800,
    'Boutique Stay Reel (Pending Counterpart Blocked)',
    'Proposal sent before creator restriction took effect.',
    'INR 9,800 for 1 Instagram Reel.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Boutique stay Reel', sort_order: 1 }]
  )
  pendingPairs.add(`${villaTerra.businessId}-${tempBlockedCreator.creatorId}`)

  const blockedOpenCampaignReqId = await createBooking(
    palmeira.userId,
    tempBlockedCreator.creatorId,
    'paid',
    10500,
    'Coastal Tasting Reel (Blocked Counterpart Demo)',
    'Accepted campaign prior to creator temporary block.',
    'INR 10,500 for 1 Instagram Reel.',
    [{ item_type: 'reel', platform: 'instagram', description: 'Tasting Reel', sort_order: 1 }]
  )
  await signAgreement(blockedOpenCampaignReqId, tempBlockedCreator.userId)
  await setDeadline(blockedOpenCampaignReqId, palmeira.userId, futureDateStr(15))

  await withTransaction(adminUserId, async (client) => {
    await client.query(
      `SELECT fn_impose_sanction($1, $2, 'temporary_block', $3, NULL, now() + interval '14 days', NULL)`,
      [
        tempBlockedCreator.userId,
        adminUserId,
        'Temporary 14-day block due to repeated off-platform solicitation.',
      ]
    )
  })

  // =========================================================================
  // 10. Bulk Managed Campaigns (~360 historical/active requests via PL/pgSQL)
  // =========================================================================
  console.log('🤝 Seeding ~360 additional managed campaigns across all lifecycle stages...')
  const targetBulkCount = 360

  // Keep special disciplinary/blocked/curated accounts out of random bulk noise where helpful
  const bulkBusinesses = allBusinesses.filter((b) => b.businessId !== fourStrikesBusiness.businessId)
  const bulkCreators = allCreators.filter(
    (c) =>
      c.creatorId !== tempBlockedCreator.creatorId &&
      c.creatorId !== threeStrikesCreator.creatorId &&
      c.creatorId !== penaltyCreator.creatorId
  )

  for (let r = 0; r < targetBulkCount; r++) {
    const biz = faker.helpers.arrayElement(bulkBusinesses)
    const creator = faker.helpers.arrayElement(bulkCreators)
    const pairKey = `${biz.businessId}-${creator.creatorId}`

    const statusRoll = faker.number.float({ min: 0, max: 100 })
    let targetStatus: 'pending' | 'accepted' | 'completed' | 'rejected' | 'cancelled'
    if (statusRoll < 35) targetStatus = 'completed'
    else if (statusRoll < 60) targetStatus = 'accepted'
    else if (statusRoll < 75) targetStatus = 'pending'
    else if (statusRoll < 88) targetStatus = 'rejected'
    else targetStatus = 'cancelled'

    // Skip if this would create a second pending request for the same (business, creator)
    if (pendingPairs.has(pairKey)) {
      continue
    }

    const collabType = faker.helpers.arrayElement(['paid', 'paid', 'barter', 'hybrid']) as 'paid' | 'barter' | 'hybrid'
    const offeredAmount =
      collabType === 'barter'
        ? 0
        : Math.max(creator.minRate || 5000, faker.number.int({ min: 5000, max: 35000 }))

    const items: CampaignItemInput[] =
      r % 3 === 0
        ? [
            { item_type: 'reel', platform: 'instagram', description: 'Primary brand showcase Reel', sort_order: 1 },
            { item_type: 'story', platform: 'instagram', description: 'Behind-the-scenes Stories', sort_order: 2 },
          ]
        : [{ item_type: 'reel', platform: 'instagram', description: 'Dedicated promotional Reel', sort_order: 1 }]

    const reqId = await createBooking(
      biz.userId,
      creator.creatorId,
      collabType,
      offeredAmount,
      `GoaConnect Campaign #${r + 1}`,
      'Structured campaign proposal generated for GoaConnect marketplace.',
      `Standard campaign terms for ${biz.businessName} x ${creator.fullName}.`,
      items
    )

    const daysAgo = faker.number.int({ min: 4, max: 165 })

    if (targetStatus === 'pending') {
      pendingPairs.add(pairKey)
      if (r % 4 === 0) {
        await requestChanges(reqId, creator.userId, 'Could we shift the deliverable format slightly?')
      }
      await backdateCampaignTimestamps(reqId, daysAgo)
    } else if (targetStatus === 'rejected') {
      await rejectRequest(reqId, creator.creatorId, creator.userId)
      await backdateCampaignTimestamps(reqId, daysAgo)
    } else if (targetStatus === 'cancelled') {
      if (r % 2 === 0) {
        await cancelRequest(reqId, biz.userId)
      } else {
        await signAgreement(reqId, creator.userId)
        await cancelRequest(reqId, creator.userId, 'Rescheduled seasonal campaign window')
      }
      await backdateCampaignTimestamps(reqId, daysAgo)
    } else if (targetStatus === 'accepted') {
      await signAgreement(reqId, creator.userId)
      await setDeadline(reqId, biz.userId, futureDateStr(faker.number.int({ min: 7, max: 45 })))
      const reqItems = await getActiveItems(reqId)
      if (reqItems.length > 0 && r % 2 === 0) {
        const subId = await submitDeliverable(
          reqId,
          reqItems[0].item_id,
          creator.userId,
          nextPostUrl(reqItems[0].platform, `bulk_${r}`)
        )
        if (r % 4 === 0) {
          await reviewDeliverable(subId, biz.userId, 'approve', 'Looks great!')
        }
      }
      await backdateCampaignTimestamps(reqId, daysAgo, undefined, false)
    } else {
      // completed
      await signAgreement(reqId, creator.userId)
      await setDeadline(reqId, biz.userId, futureDateStr(faker.number.int({ min: 7, max: 45 })))
      for (const item of await getActiveItems(reqId)) {
        const subId = await submitDeliverable(
          reqId,
          item.item_id,
          creator.userId,
          nextPostUrl(item.platform, `bulk_done_${r}`)
        )
        await reviewDeliverable(subId, biz.userId, 'approve', 'Approved deliverable.')
      }
      await completeRequest(reqId, biz.businessId, biz.userId)
      await backdateCampaignTimestamps(reqId, daysAgo)
      completedRequests.push({
        requestId: reqId,
        businessUserId: biz.userId,
        creatorUserId: creator.userId,
      })
    }
  }

  // 11. Reviews: Insert ONLY on completed requests between matching business and creator
  console.log(`⭐ Seeding reviews on ${completedRequests.length} completed requests...`)
  const reviewCommentsBiz = [
    'Exceptional content quality! Drove massive footfall to our weekend event.',
    'Very professional, delivered ahead of schedule and the aesthetic was on point.',
    'Great engagement from local Goan audience. Will definitely collaborate again!',
    'Authentic storytelling that represented our heritage beautifully.',
    'Flawless communication and high-converting Reels. Highly recommended.',
  ]

  const reviewCommentsCreator = [
    'Wonderful experience working with the team. Very hospitable and clear brief.',
    'Loved shooting at the venue! Smooth collaboration from start to finish.',
    'Prompt coordination and great creative freedom given.',
    'Fantastic brand to work with in Goa. Looking forward to future projects!',
  ]

  for (const req of completedRequests) {
    const forceBoth = mustReviewBothDirections.has(req.requestId)
    if (forceBoth || faker.datatype.boolean(0.7)) {
      const rating = forceBoth ? 5 : faker.helpers.arrayElement([4, 5, 5, 5, 4, 3])
      const comment = faker.helpers.arrayElement(reviewCommentsBiz)
      await query(
        `INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (request_id, reviewer_id) DO NOTHING`,
        [req.requestId, req.businessUserId, req.creatorUserId, rating, comment]
      )
    }

    if (forceBoth || faker.datatype.boolean(0.5)) {
      const rating = forceBoth ? 5 : faker.helpers.arrayElement([4, 5, 5, 4])
      const comment = faker.helpers.arrayElement(reviewCommentsCreator)
      await query(
        `INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (request_id, reviewer_id) DO NOTHING`,
        [req.requestId, req.creatorUserId, req.businessUserId, rating, comment]
      )
    }
  }

  // 12. Shortlists: Businesses shortlisting creators
  console.log('📌 Seeding business shortlists...')
  for (let s = 0; s < 150; s++) {
    const biz = faker.helpers.arrayElement(allBusinesses)
    const creator = faker.helpers.arrayElement(bulkCreators)
    await query(
      `INSERT INTO shortlists (business_id, creator_id)
       VALUES ($1, $2)
       ON CONFLICT (business_id, creator_id) DO NOTHING`,
      [biz.businessId, creator.creatorId]
    )
  }

  // 13. Print row counts for all 20 tables
  console.log('\n📊 Seeding complete! Verification Table Counts:')
  console.log('====================================================')
  const tables = [
    'users',
    'businesses',
    'creators',
    'creator_categories',
    'social_accounts',
    'creator_metrics',
    'collaboration_requests',
    'agreements',
    'agreement_items',
    'deliverable_submissions',
    'campaign_events',
    'disputes',
    'sanctions',
    'reviews',
    'shortlists',
    'locations',
    'categories',
    'sessions',
    'password_reset_tokens',
    'audit_log',
  ]

  for (const table of tables) {
    const countRes = await query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM ${table}`)
    console.log(`  - ${table.padEnd(25)} : ${countRes.rows[0].count} rows`)
  }
  console.log('====================================================\n')
}

// CLI entry point
if (import.meta.main || (typeof require !== 'undefined' && require.main === module)) {
  seedDatabase()
    .then(async () => {
      console.log('✅ Database seeded successfully!')
      await closePool()
      process.exit(0)
    })
    .catch(async (err) => {
      console.error('❌ Seeding failed with error:', err)
      await closePool()
      process.exit(1)
    })
}
