import { test, expect } from '@playwright/test'
import { createIsolatedPair, loginViaUi, seedCampaignAtStage } from './helpers'

test.describe('Flow (b): Agreement Changes-Requested & Revision Loop', () => {
  test('creator requests changes on v1 -> business publishes v2 -> creator inspects history and signs v2', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const pair = await createIsolatedPair('flow_b')
    const { requestId } = await seedCampaignAtStage({
      bizUserId: pair.bizUserId,
      creatorId: pair.creatorId,
      creatorUserId: pair.creatorUserId,
      stage: 'pending',
      suffix: pair.suffix,
    })

    const creatorCtx = await browser.newContext()
    const creatorPage = await creatorCtx.newPage()
    const bizCtx = await browser.newContext()
    const bizPage = await bizCtx.newPage()

    try {
      // 1. Creator logs in and requests changes on v1
      await loginViaUi(creatorPage, pair.creatorEmail, 'password123', /\/creator\/dashboard/)
      await creatorPage.goto(`/creator/requests/${requestId}`)
      await expect(creatorPage.locator('button:has-text("Request Changes")')).toBeVisible({
        timeout: 10000,
      })
      await creatorPage.click('button:has-text("Request Changes")')

      const noteBox = creatorPage.locator('.fixed textarea').first()
      await noteBox.fill('Please increase fee to INR 14,500 and include a second Instagram Story item.')
      await creatorPage.click('button:has-text("Send Change Note")')

      await expect(creatorPage.locator('text=Requested changes on agreement')).toBeVisible({
        timeout: 10000,
      })

      // 2. Business revises agreement to v2 with updated budget & extra deliverable
      await loginViaUi(bizPage, pair.bizEmail, 'password123', /\/business\/dashboard/)
      await bizPage.goto(`/business/requests/${requestId}`)
      await expect(
        bizPage.locator('button:has-text("Revise Agreement (Create v2)")')
      ).toBeVisible({ timeout: 10000 })
      await bizPage.click('button:has-text("Revise Agreement (Create v2)")')

      const modal = bizPage.locator('.fixed form')
      await modal.locator('input[type="number"]').fill('14500')
      await modal.locator('button:has-text("Add Row")').click()
      const revDescInputs = modal.locator('input[type="text"]')
      await expect(revDescInputs).toHaveCount(2)
      await revDescInputs.nth(1).fill('2 Instagram Stories tagging property handle')

      await modal.locator('button:has-text("Publish Agreement v2")').click()
      await expect(bizPage.locator('text=Agreement v2 sent to creator.')).toBeVisible({
        timeout: 10000,
      })
      await expect(bizPage.locator('text=₹14,500').first()).toBeVisible()

      // 3. Creator views v2 + Version History (2), signs v2
      await creatorPage.reload()
      await expect(creatorPage.locator('button:has-text("Sign Agreement v2")')).toBeVisible({
        timeout: 10000,
      })
      await creatorPage.click('button:has-text("Version History (2)")')
      await expect(creatorPage.locator('text=v1 • SUPERSEDED')).toBeVisible()

      await creatorPage.click('button:has-text("Sign Agreement v2")')
      await creatorPage.locator('.fixed input[type="checkbox"]').check()
      await creatorPage.click('button:has-text("Confirm & Sign")')

      await expect(creatorPage.locator('text=Agreement v2 signed.')).toBeVisible({ timeout: 10000 })
      await expect(creatorPage.locator('text=ACTIVE CAMPAIGN').first()).toBeVisible()
    } finally {
      await creatorCtx.close()
      await bizCtx.close()
    }
  })
})
