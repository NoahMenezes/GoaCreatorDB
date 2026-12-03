import { describe, it, expect } from 'bun:test'
import { types } from 'pg'
import { mapDbError, dbErrorResponse, isForeignKeyViolation } from '@/lib/db'

describe('PostgreSQL DATE (OID 1082) parser', () => {
  it('returns DATE values as YYYY-MM-DD strings instead of JS Date objects', () => {
    const parser = types.getTypeParser(1082)
    const parsed = parser('2026-12-25')
    expect(typeof parsed).toBe('string')
    expect(parsed).toBe('2026-12-25')
    expect(parsed instanceof Date).toBe(false)
  })
})

describe('PostgreSQL RESTRICT & workflow error mapping', () => {
  it('maps SQLSTATE 23503 on user history to 409 with block guidance', async () => {
    const fkErr = Object.assign(new Error('update or delete on table "users" violates foreign key constraint'), {
      code: '23503',
      constraint: 'fk_collab_requests_business',
      table: 'collaboration_requests',
    })

    expect(isForeignKeyViolation(fkErr)).toBe(true)
    const mapped = mapDbError(fkErr, { operation: 'delete_user' })
    expect(mapped).toEqual({
      status: 409,
      error: 'has campaign history, use a block instead',
    })

    const res = dbErrorResponse(fkErr)
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.success).toBe(false)
    expect(body.error).toBe('has campaign history, use a block instead')
  })

  it('maps SQLSTATE 23503 on non-history tables to 409 Conflict', () => {
    const fkErr = Object.assign(new Error('violates foreign key constraint'), {
      code: '23503',
      constraint: 'fk_other_table',
      table: 'other_table',
    })
    const mapped = mapDbError(fkErr)
    expect(mapped.status).toBe(409)
  })

  it('maps cancellation-after-submission P0001 message to 409', () => {
    const cancelErr = Object.assign(new Error('work has been submitted, raise a dispute instead'), {
      code: 'P0001',
    })
    const mapped = mapDbError(cancelErr)
    expect(mapped).toEqual({
      status: 409,
      error: 'work has been submitted, raise a dispute instead',
    })
  })
})
