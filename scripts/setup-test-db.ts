import { Client } from 'pg'
import { resetDatabase } from './db-reset'
import { seedDatabase } from './seed'
import { closePool } from '../lib/db'

export const TEST_DB_NAME = 'goa_test'
export const REF_TEMPLATE_DB_NAME = 'goa_test_template'
export const API_TEMPLATE_DB_NAME = 'goa_api_test_template'

const DEFAULT_BASE_URL =
  'postgresql://goacreator:goacreator_secret_password@localhost:5433/goacreatordb'

function buildDbUrl(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl)
  parsed.pathname = `/${dbName}`
  return parsed.toString()
}

function getMaintenanceBaseUrl(): string {
  return process.env.DATABASE_URL_BASE || DEFAULT_BASE_URL
}

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL || buildDbUrl(getMaintenanceBaseUrl(), TEST_DB_NAME)

export const MAINTENANCE_DATABASE_URL = buildDbUrl(getMaintenanceBaseUrl(), 'postgres')

/**
 * Sets up:
 * 1) `goa_test_template` containing schema + reference data only (004_reference_data.sql)
 * 2) `goa_test` cloned from `goa_test_template` and seeded cleanly
 * 3) `goa_api_test_template` cloned from seeded `goa_test` for fast per-suite resets
 */
export async function setupTestDatabase() {
  const refTemplateUrl = buildDbUrl(getMaintenanceBaseUrl(), REF_TEMPLATE_DB_NAME)
  const testDbUrl = TEST_DATABASE_URL

  console.log(`Preparing reference-data-only template '${REF_TEMPLATE_DB_NAME}' and test DB '${TEST_DB_NAME}'...`)
  const adminClient = new Client({ connectionString: MAINTENANCE_DATABASE_URL })
  await adminClient.connect()
  try {
    await adminClient.query(`DROP DATABASE IF EXISTS ${TEST_DB_NAME} WITH (FORCE);`)
    await adminClient.query(`DROP DATABASE IF EXISTS ${API_TEMPLATE_DB_NAME} WITH (FORCE);`)
    await adminClient.query(`DROP DATABASE IF EXISTS ${REF_TEMPLATE_DB_NAME} WITH (FORCE);`)
    await adminClient.query(`CREATE DATABASE ${REF_TEMPLATE_DB_NAME};`)
    await adminClient.query(`ALTER DATABASE ${REF_TEMPLATE_DB_NAME} SET timezone TO 'Asia/Kolkata';`)
  } finally {
    await adminClient.end()
  }

  // 1. Migrate reference-data-only template database
  process.env.DATABASE_URL = refTemplateUrl
  await resetDatabase()

  // 2. Clone goa_test from reference-data-only template, set Asia/Kolkata, and seed
  const cloneClient = new Client({ connectionString: MAINTENANCE_DATABASE_URL })
  await cloneClient.connect()
  try {
    await cloneClient.query(`CREATE DATABASE ${TEST_DB_NAME} TEMPLATE ${REF_TEMPLATE_DB_NAME};`)
    await cloneClient.query(`ALTER DATABASE ${TEST_DB_NAME} SET timezone TO 'Asia/Kolkata';`)
  } finally {
    await cloneClient.end()
  }

  process.env.DATABASE_URL = testDbUrl
  console.log(`Seeding '${TEST_DB_NAME}' with deterministic test fixtures...`)
  await seedDatabase()
  await closePool()

  // 3. Snapshot seeded goa_test into goa_api_test_template so API suites reset without deleting rows
  const snapClient = new Client({ connectionString: MAINTENANCE_DATABASE_URL })
  await snapClient.connect()
  try {
    await snapClient.query(`CREATE DATABASE ${API_TEMPLATE_DB_NAME} TEMPLATE ${TEST_DB_NAME};`)
    await snapClient.query(`ALTER DATABASE ${API_TEMPLATE_DB_NAME} SET timezone TO 'Asia/Kolkata';`)
  } finally {
    await snapClient.end()
  }

  console.log(`Test database '${TEST_DB_NAME}' is ready for test execution!`)
}

if (import.meta.main || require.main === module) {
  setupTestDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Failed to setup test database:', err)
      process.exit(1)
    })
}
