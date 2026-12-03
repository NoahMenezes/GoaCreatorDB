import { test, expect } from '@playwright/test'
import { createIsolatedPair, futureDateIst, loginViaUi } from './helpers'

test.describe('Flow (a): Full Managed Campaign From Booking to Completion', () => {
  test('executes booking brief -> sign -> post-sign deadline -> submission -> approval -> completion -> review', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const pair = await createIsolatedPair('flow_a')

    const bizCtx = await browser.newContext()
    const bizPage = await bizCtx.newPage()
    const creatorCtx = await browser.newContext()
    const creatorPage = await creatorCtx.newPage()

    try {
      // 1. Business creates Booking Brief v1
      await loginViaUi(bizPage, pair.bizEmail, 'password123', /\/business\/dashboard/)
      await bizPage.goto(`/business/discover?q=${encodeURIComponent(pair.creatorName)}`)
      await expect(bizPage.locator(`text=${pair.creatorName}`).first()).toBeVisible({ timeout: 10000 })

      await bizPage.locator('button:has-text("Book Brief")').first().click()
      await expect(bizPage.locator('h2:has-text("Booking Brief")')).toBeVisible()
      await bizPage.check('#booking-accept-guidelines')
      await bizPage.click('button:has-text("Send Booking Brief")')

      const openCampaignLink = bizPage.locator('a:has-text("Open Campaign REQ-")')
      await expect(openCampaignLink).toBeVisible({ timeout: 10000 })
      const href = (await openCampaignLink.getAttribute('href')) || ''
      const requestId = Number(href.split('/').pop())
      expect(requestId).toBeGreaterThan(0)

      await openCampaignLink.click()
      await expect(bizPage).toHaveURL(new RegExp(`/business/requests/${requestId}$`))
      await expect(bizPage.locator('text=Stage 2 of 7')).toBeVisible()

      // 2. Creator reviews & signs Agreement v1 (contact phone hidden prior to sign, revealed after)
      await loginViaUi(creatorPage, pair.creatorEmail, 'password123', /\/creator\/dashboard/)
      await creatorPage.goto(`/creator/requests/${requestId}`)
      await expect(
        creatorPage.locator('text=Contact phone reveals after agreement is signed')
      ).toBeVisible({ timeout: 10000 })

      await creatorPage.click('button:has-text("Sign Agreement v1")')
      await expect(creatorPage.locator('h3:has-text("Sign Agreement v1")')).toBeVisible()
      await creatorPage.locator('.fixed input[type="checkbox"]').check()
      await creatorPage.click('button:has-text("Confirm & Sign")')

      await expect(creatorPage.locator('text=Agreement v1 signed.')).toBeVisible({ timeout: 10000 })
      await expect(creatorPage.locator('text=+91 98221 00001').first()).toBeVisible()

      // 3. Business sets future IST delivery deadline once
      await bizPage.reload()
      const deadlineInput = bizPage.locator('input[type="date"]').first()
      await expect(deadlineInput).toBeVisible({ timeout: 10000 })
      await deadlineInput.fill(futureDateIst(12))
      await bizPage.click('button:has-text("Set Deadline (One-Time)")')
      await expect(bizPage.locator('text=Delivery deadline locked')).toBeVisible({ timeout: 10000 })

      // 4. Creator submits live Instagram URL
      await creatorPage.reload()
      const urlInput = creatorPage.locator('input[type="url"]').first()
      await expect(urlInput).toBeVisible({ timeout: 10000 })
      await urlInput.fill(`https://www.instagram.com/reel/e2e_flow_a_${pair.suffix}/`)
      await creatorPage.click('button:has-text("Submit Link")')
      await expect(creatorPage.locator('text=Deliverable link submitted').first()).toBeVisible({
        timeout: 10000,
      })

      // 5. Business approves deliverable and marks campaign completed
      await bizPage.reload()
      await expect(bizPage.locator('button:has-text("Approve")').first()).toBeVisible({
        timeout: 10000,
      })
      await bizPage.click('button:has-text("Approve")')
      await expect(bizPage.locator('text=Approved').first()).toBeVisible({ timeout: 10000 })

      const completeBtn = bizPage.locator('button:has-text("Complete Campaign")')
      await expect(completeBtn).toBeEnabled({ timeout: 5000 })
      await completeBtn.click()
      await expect(bizPage.locator('text=Campaign marked completed')).toBeVisible({ timeout: 10000 })
      await expect(bizPage.locator('text=Stage 7 of 7')).toBeVisible()
    } finally {
      await bizCtx.close()
      await creatorCtx.close()
    }
  })
})
