import { test, expect } from '@playwright/test'
import { createIsolatedPair, loginViaUi, seedCampaignAtStage } from './helpers'

test.describe('Flow 02: Creator Sign Agreement Flow', () => {
  test('creator logs in, opens pending campaign, and signs Agreement v1', async ({ page }) => {
    const pair = await createIsolatedPair('flow02')
    const { requestId } = await seedCampaignAtStage({
      bizUserId: pair.bizUserId,
      creatorId: pair.creatorId,
      creatorUserId: pair.creatorUserId,
      stage: 'pending',
      suffix: pair.suffix,
    })

    await loginViaUi(page, pair.creatorEmail, 'password123', /\/creator\/dashboard/)

    await page.goto('/creator/requests')
    await expect(page.locator('h1')).toContainText('Collaboration Requests')
    await expect(page.locator(`text=#REQ-${requestId}`).first()).toBeVisible({ timeout: 10000 })

    await page.goto(`/creator/requests/${requestId}`)
    await expect(page.locator('button:has-text("Sign Agreement v1")')).toBeVisible({
      timeout: 10000,
    })
    await page.click('button:has-text("Sign Agreement v1")')

    await expect(page.locator('h3:has-text("Sign Agreement v1")')).toBeVisible()
    await page.locator('.fixed input[type="checkbox"]').check()
    await page.click('button:has-text("Confirm & Sign")')

    await expect(page.locator('text=Agreement v1 signed.')).toBeVisible({ timeout: 10000 })
    await expect(page.locator('text=Stage 3 of 7')).toBeVisible()
  })
})
