import { test, expect } from '@playwright/test'
import { withTransaction } from '@/lib/db'
import {
  createIsolatedPair,
  futureDateIst,
  getAdminUserId,
  loginViaUi,
  seedCampaignAtStage,
} from './helpers'

test.describe('Flow (d): Flagged User Blocked & Cannot Log In Until Admin Lifts It', () => {
  test('flags 4th-strike creator -> admin blocks from /admin/sanctions -> login fails -> admin lifts -> login succeeds', async ({
    browser,
  }) => {
    const pair = await createIsolatedPair('flow_d')
    const adminUserId = await getAdminUserId()

    // Create 4 guilty findings for pair.creatorUserId so v_user_standing flags needs_sanction_review = true
    for (let strike = 1; strike <= 4; strike++) {
      const { requestId } = await seedCampaignAtStage({
        bizUserId: pair.bizUserId,
        creatorId: pair.creatorId,
        creatorUserId: pair.creatorUserId,
        stage: 'accepted_deadline',
        suffix: `${pair.suffix}_s${strike}`,
      })

      const disputeId = await withTransaction(pair.bizUserId, async (client) => {
        const res = await client.query<{ dispute_id: number }>(
          `SELECT dispute_id FROM fn_raise_dispute($1, $2, $3, ARRAY[]::text[])`,
          [requestId, pair.bizUserId, `Strike ${strike} breach for moderation flow`]
        )
        return res.rows[0].dispute_id
      })

      await withTransaction(pair.creatorUserId, async (client) => {
        await client.query(`SELECT fn_respond_to_dispute($1, $2, $3)`, [
          disputeId,
          pair.creatorUserId,
          `Acknowledging strike ${strike} context`,
        ])
      })

      await withTransaction(adminUserId, async (client) => {
        await client.query(`SELECT fn_resolve_dispute($1, $2, 'cancel', $3, $4, NULL)`, [
          disputeId,
          adminUserId,
          pair.creatorUserId,
          `Admin confirmed strike ${strike} fault.`,
        ])
      })
    }

    const adminCtx = await browser.newContext()
    const adminPage = await adminCtx.newPage()
    const userCtx = await browser.newContext()
    const userPage = await userCtx.newPage()

    try {
      // 1. Admin navigates to /admin/sanctions and sees flagged user at top
      await loginViaUi(adminPage, 'admin@goaconnect.in', 'admin123', /\/admin/)
      await adminPage.goto('/admin/sanctions')

      const userRow = adminPage.locator('tr', { hasText: pair.creatorEmail }).first()
      await expect(userRow).toBeVisible({ timeout: 10000 })
      await expect(userRow.locator('text=Needs Sanction Review')).toBeVisible()

      // 2. Admin applies a Temporary Block with required reason & future end date
      await userRow.locator('button:has-text("Temp Block")').click()
      const dialog = adminPage.locator('.fixed form')
      await expect(dialog).toBeVisible()
      await dialog.locator('input[type="date"]').fill(futureDateIst(7))
      await dialog
        .locator('textarea')
        .fill('Blocked after 4th guilty dispute finding pending compliance review.')
      await dialog.locator('button:has-text("Confirm & Apply Sanction")').click()

      await expect(adminPage.locator('text=temporary block applied successfully')).toBeVisible({
        timeout: 10000,
      })
      await expect(userRow.locator('button:has-text("Lift")')).toBeVisible({ timeout: 10000 })

      // 3. Flagged & blocked creator tries to log in -> blocked cleanly (403)
      await userPage.goto('/login')
      await userPage.fill('input[type="email"]', pair.creatorEmail)
      await userPage.fill('input[type="password"]', 'password123')
      await userPage.click('button:has-text("Sign In to GoaConnect")')

      await expect(userPage.locator('text=Account Temporarily Blocked')).toBeVisible({
        timeout: 10000,
      })
      await expect(userPage.locator('text=Blocked after 4th guilty dispute finding')).toBeVisible()
      await expect(userPage).toHaveURL(/\/login/)

      // 4. Admin clicks Lift and enters lift reason
      await userRow.locator('button:has-text("Lift")').click()
      const liftModal = adminPage.locator('.fixed form')
      await liftModal.locator('textarea').fill('Creator completed compliance call; access restored.')
      await liftModal.locator('button:has-text("Confirm Lift")').click()

      await expect(adminPage.locator('text=Restriction lifted')).toBeVisible({ timeout: 10000 })

      // 5. Creator retries /login -> succeeds and enters /creator/dashboard
      await loginViaUi(userPage, pair.creatorEmail, 'password123', /\/creator\/dashboard/)
    } finally {
      await adminCtx.close()
      await userCtx.close()
    }
  })
})
