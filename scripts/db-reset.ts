import { Client } from 'pg'
import { runMigrations } from './db-migrate'

function getDatabaseUrl(): string {
  return (
    process.env.DATABASE_URL ||
    'postgresql://goacreator:goacreator_secret_password@localhost:5433/goacreatordb'
  )
}

export async function resetDatabase() {
  const dbUrl = getDatabaseUrl()
  console.log(`Resetting database schema on ${dbUrl}...`)
  const client = new Client({ connectionString: dbUrl })
  await client.connect()

  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE;')
    await client.query('CREATE SCHEMA public;')
    await client.query('GRANT ALL ON SCHEMA public TO public;')
    await client.query('GRANT ALL ON SCHEMA public TO CURRENT_USER;')
    console.log('Public schema dropped and recreated.')
  } finally {
    await client.end()
  }

  console.log('Running migrations from clean slate...')
  await runMigrations()

  const tzClient = new Client({ connectionString: dbUrl })
  await tzClient.connect()
  try {
    const dbRes = await tzClient.query<{ name: string }>('SELECT current_database() AS name')
    const dbName = dbRes.rows[0].name
    if (dbName) {
      await tzClient.query(`ALTER DATABASE "${dbName.replace(/"/g, '""')}" SET timezone TO 'Asia/Kolkata';`)
    }
  } catch {
    // Managed environments may restrict ALTER DATABASE
  } finally {
    await tzClient.end()
  }

  console.log('Database reset complete.')
}

if (import.meta.main || require.main === module) {
  resetDatabase()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Database reset failed:', err)
      process.exit(1)
    })
}

