import { Client } from 'pg'
import { closePool } from '@/lib/db'
import {
  TEST_DATABASE_URL,
  MAINTENANCE_DATABASE_URL,
  TEST_DB_NAME,
  API_TEMPLATE_DB_NAME,
  setupTestDatabase,
} from '@/scripts/setup-test-db'

export async function ensureApiTestDatabase() {
  process.env.DATABASE_URL = TEST_DATABASE_URL
}

/**
 * Resets `goa_test` by cloning the clean seeded template database rather than
 * deleting campaign/user rows (prevented by ON DELETE RESTRICT and append-only triggers).
 */
export async function resetApiTestDatabase() {
  process.env.DATABASE_URL = TEST_DATABASE_URL
  await closePool()

  const adminClient = new Client({ connectionString: MAINTENANCE_DATABASE_URL })
  await adminClient.connect()
  try {
    const res = await adminClient.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [API_TEMPLATE_DB_NAME]
    )
    if (res.rows.length === 0) {
      await adminClient.end()
      await setupTestDatabase()
      return
    }
    await adminClient.query(`DROP DATABASE IF EXISTS ${TEST_DB_NAME} WITH (FORCE);`)
    await adminClient.query(`CREATE DATABASE ${TEST_DB_NAME} TEMPLATE ${API_TEMPLATE_DB_NAME};`)
    await adminClient.query(`ALTER DATABASE ${TEST_DB_NAME} SET timezone TO 'Asia/Kolkata';`)
  } finally {
    try {
      await adminClient.end()
    } catch {
      // Ignore if already closed above
    }
  }
}
