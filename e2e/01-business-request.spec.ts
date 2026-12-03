import { test, expect } from '@playwright/test'
import { createIsolatedPair, loginViaUi } from './helpers'

test.describe('Flow 01: Business Booking Brief Request', () => {
  test('business discovers creators, opens Booking Brief dialog, accepts guidelines, and submits request', async ({
    page,
  }) => {
    const pair = await createIsolatedPair('flow01')

    await loginViaUi(page, pair.bizEmail, 'password123', /\/business\/dashboard/)
    await expect(page.locator('h1')).toContainText('Welcome back')

    await page.goto(`/business/discover?q=${encodeURIComponent(pair.creatorName)}`)
    await expect(page.locator('h1')).toContainText('Discover Goan Creators')
    await expect(page.locator('div[data-creator-card]').first()).toBeVisible({ timeout: 15000 })
    await expect(page.locator(`text=${pair.creatorName}`).first()).toBeVisible({ timeout: 10000 })

    await page.locator('button:has-text("Book Brief")').first().click()
    await expect(page.locator('h2:has-text("Booking Brief")')).toBeVisible()

    // Add a second deliverable row and fill its description
    await page.click('button:has-text("Add Deliverable")')
    const descInputs = page.locator('[role="dialog"] input[placeholder*="Describe exact post"]')
    await expect(descInputs).toHaveCount(2)
    await descInputs.nth(1).fill('Instagram Story with location tag')

    await page.check('#booking-accept-guidelines')
    await page.click('button:has-text("Send Booking Brief")')

    await expect(page.locator('h3:has-text("Booking Brief Submitted")')).toBeVisible({
      timeout: 10000,
    })
  })
})
