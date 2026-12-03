import { test, expect } from '@playwright/test'
import { createIsolatedPair, loginViaUi, seedCampaignAtStage } from './helpers'

test.describe('Flow 03: Business Deliverable Approval, Completion & Review', () => {
  test('business approves submitted deliverable, completes campaign, and leaves verified review', async ({
    page,
  }) => {
    test.setTimeout(60_000)
    const pair = await createIsolatedPair('flow03')
    const { requestId } = await seedCampaignAtStage({
      bizUserId: pair.bizUserId,
      creatorId: pair.creatorId,
      creatorUserId: pair.creatorUserId,
      stage: 'submitted',
      suffix: pair.suffix,
    })

    await loginViaUi(page, pair.bizEmail, 'password123', /\/business\/dashboard/)
    await page.goto(`/business/requests/${requestId}`)

    await expect(page.locator('button:has-text("Approve")').first()).toBeVisible({ timeout: 10000 })
    await page.click('button:has-text("Approve")')
    await expect(page.locator('text=Approved').first()).toBeVisible({ timeout: 10000 })

    const completeBtn = page.locator('button:has-text("Complete Campaign")')
    await expect(completeBtn).toBeEnabled({ timeout: 5000 })
    await completeBtn.click()
    await expect(page.locator('text=Campaign marked completed')).toBeVisible({ timeout: 10000 })

    const reviewArea = page.locator('textarea[placeholder*="collaborating"]')
    await expect(reviewArea).toBeVisible({ timeout: 10000 })
    await reviewArea.fill('Timely delivery and great Instagram Reel storytelling.')
    await page.click('button:has-text("Submit Review")')

    await expect(page.locator('text=Review submitted!')).toBeVisible({
      timeout: 10000,
    })
  })
})
