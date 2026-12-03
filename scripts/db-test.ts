import fs from 'fs'
import path from 'path'
import { Client } from 'pg'
import { resetDatabase } from './db-reset'

const DEFAULT_LOCAL_BASE = 'postgresql://goacreator:goacreator_secret_password@localhost:5433/goacreatordb'

function buildDbUrl(baseUrl: string, dbName: string): string {
  const parsed = new URL(baseUrl)
  parsed.pathname = `/${dbName}`
  return parsed.toString()
}

function getLocalBaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) {
    return process.env.TEST_DATABASE_URL
  }
  if (process.env.DATABASE_URL_BASE) {
    return process.env.DATABASE_URL_BASE
  }
  const envUrl = process.env.DATABASE_URL
  if (envUrl && (envUrl.includes('localhost') || envUrl.includes('127.0.0.1'))) {
    return envUrl
  }
  return DEFAULT_LOCAL_BASE
}

export async function runTests() {
  const baseUrl = getLocalBaseUrl()
  const templateDbName = 'goa_test_template'
  const testDbName = 'goa_test'
  const adminUrl = buildDbUrl(baseUrl, 'postgres')
  const templateUrl = buildDbUrl(baseUrl, templateDbName)
  const testDbUrl = buildDbUrl(baseUrl, testDbName)

  console.log(`Preparing isolated template DB '${templateDbName}' for GoaCreatorDB Test Suite...\n`)

  const adminClient = new Client({ connectionString: adminUrl })
  await adminClient.connect()

  let totalTests = 0
  let passedTests = 0
  let failedTests = 0

  try {
    // Drop and recreate reference-data-only template database, then run migrations once on it
    await adminClient.query(`DROP DATABASE IF EXISTS ${testDbName} WITH (FORCE);`)
    await adminClient.query(`DROP DATABASE IF EXISTS ${templateDbName} WITH (FORCE);`)
    await adminClient.query(`CREATE DATABASE ${templateDbName};`)
    await adminClient.query(`ALTER DATABASE ${templateDbName} SET timezone TO 'Asia/Kolkata';`)

    const prevDbUrl = process.env.DATABASE_URL
    process.env.DATABASE_URL = templateUrl
    try {
      await resetDatabase()
    } finally {
      if (prevDbUrl === undefined) {
        delete process.env.DATABASE_URL
      } else {
        process.env.DATABASE_URL = prevDbUrl
      }
    }

    const testsDir = path.join(process.cwd(), 'db', 'tests')
    if (!fs.existsSync(testsDir)) {
      console.log('No db/tests directory found.')
      return
    }

    const testFiles = fs
      .readdirSync(testsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()

    for (const file of testFiles) {
      console.log(`\n--- Running: ${file} ---`)

      // Clone clean reference-data-only template database for each suite (no campaign row deletions)
      await adminClient.query(`DROP DATABASE IF EXISTS ${testDbName} WITH (FORCE);`)
      await adminClient.query(`CREATE DATABASE ${testDbName} TEMPLATE ${templateDbName};`)
      await adminClient.query(`ALTER DATABASE ${testDbName} SET timezone TO 'Asia/Kolkata';`)

      const filePath = path.join(testsDir, file)
      const sql = fs.readFileSync(filePath, 'utf-8')
      const client = new Client({ connectionString: testDbUrl })
      await client.connect()

      try {
        const res = await client.query(sql)
        const rows = Array.isArray(res) ? res[res.length - 1].rows : res.rows

        if (rows && rows.length > 0) {
          for (const row of rows) {
            totalTests++
            if (row.status === 'PASS') {
              passedTests++
              console.log(`  [PASS] ${row.test_name}: ${row.message || 'OK'}`)
            } else {
              failedTests++
              console.error(`  [FAIL] ${row.test_name}: ${row.message || 'FAILED'}`)
            }
          }
        } else {
          console.log(`  [INFO] File ${file} completed without returning test rows.`)
        }
      } catch (err) {
        failedTests++
        totalTests++
        console.error(`  [FAIL] Uncaught execution error in ${file}:`, err)
      } finally {
        await client.end()
      }
    }

    // Leave goa_test clean and remove temporary template
    await adminClient.query(`DROP DATABASE IF EXISTS ${testDbName} WITH (FORCE);`)
    await adminClient.query(`CREATE DATABASE ${testDbName} TEMPLATE ${templateDbName};`)
    await adminClient.query(`DROP DATABASE IF EXISTS ${templateDbName} WITH (FORCE);`)

    console.log('\n======================================================')
    console.log(`Test Execution Summary:`)
    console.log(`  Total Tests Run : ${totalTests}`)
    console.log(`  Passed          : ${passedTests}`)
    console.log(`  Failed          : ${failedTests}`)
    console.log('======================================================\n')

    if (failedTests > 0) {
      throw new Error(`${failedTests} test(s) failed.`)
    }
  } finally {
    await adminClient.end()
  }
}

if (import.meta.main || require.main === module) {
  runTests()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err.message || err)
      process.exit(1)
    })
}
