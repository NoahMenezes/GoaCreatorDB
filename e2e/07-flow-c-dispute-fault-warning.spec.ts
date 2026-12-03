import { test, expect } from '@playwright/test'
import { query } from '@/lib/db'
import { createIsolatedPair, loginViaUi, seedCampaignAtStage } from './helpers'

test.describe('Flow (c): Dispute Raised, Responded To, Resolved With Fault & Warning Shown', () => {
  test('enforces early-resolve lock before reply -> unlocks on reply -> resolves with fault -> shows Warning 1 of 3 to user', async ({
    browser,
  }) => {
    test.setTimeout(90_000)
    const pair = await createIsolatedPair('flow_c')
    const { requestId } = await seedCampaignAtStage({
      bizUserId: pair.bizUserId,
      creatorId: pair.creatorId,
      creatorUserId: pair.creatorUserId,
      stage: 'accepted_deadline',
      suffix: pair.suffix,
    })

    const bizCtx = await browser.newContext()
    const bizPage = await bizCtx.newPage()
    const creatorCtx = await browser.newContext()
    const creatorPage = await creatorCtx.newPage()
    const adminCtx = await browser.newContext()
    const adminPage = await adminCtx.newPage()

    try {
      // 1. Business raises dispute
      await loginViaUi(bizPage, pair.bizEmail, 'password123', /\/business\/dashboard/)
      await bizPage.goto(`/business/requests/${requestId}`)
      await expect(bizPage.locator('button:has-text("Raise a Dispute")')).toBeVisible({
        timeout: 10000,
      })
      await bizPage.click('button:has-text("Raise a Dispute")')

      const disputeModal = bizPage.locator('.fixed form')
      await disputeModal
        .locator('textarea')
        .first()
        .fill('Creator failed to attend scheduled sunrise shoot without notice.')
      await disputeModal
        .locator('textarea')
        .nth(1)
        .fill(`https://instagram.com/p/e2e_evidence_${pair.suffix}`)
      await disputeModal.locator('button:has-text("Submit Dispute & Freeze Campaign")').click()

      await expect(bizPage.locator('text=Dispute opened')).toBeVisible({ timeout: 10000 })

      const dispRes = await query<{ dispute_id: number }>(
        `SELECT dispute_id FROM disputes WHERE request_id = $1 ORDER BY dispute_id DESC LIMIT 1`,
        [requestId]
      )
      const disputeId = dispRes.rows[0].dispute_id

      // 2. Admin visits /admin/disputes/[id]: decision must be disabled while awaiting reply
      await loginViaUi(adminPage, 'admin@goaconnect.in', 'admin123', /\/admin/)
      await adminPage.goto(`/admin/disputes/${disputeId}`)
      await expect(adminPage.locator('text=No response yet')).toBeVisible({ timeout: 10000 })
      await expect(adminPage.locator('text=Decision Temporarily Locked')).toBeVisible()
      const resolveBtn = adminPage.locator('button[type="submit"]')
      await expect(resolveBtn).toBeDisabled()

      // 3. Creator submits respondent statement
      await loginViaUi(creatorPage, pair.creatorEmail, 'password123', /\/creator\/dashboard/)
      await creatorPage.goto(`/creator/requests/${requestId}`)
      const respBox = creatorPage.locator('textarea[placeholder*="factual response"]')
      await expect(respBox).toBeVisible({ timeout: 10000 })
      await respBox.fill('Heavy coastal rain delayed transit to the venue.')
      await creatorPage.click('button:has-text("Submit Respondent Statement")')
      await expect(creatorPage.locator('text=Statement recorded')).toBeVisible({ timeout: 10000 })

      // 4. Admin reloads /admin/disputes/[id], decision is enabled, resolves with creator fault
      await adminPage.reload()
      await expect(adminPage.locator('text=Heavy coastal rain delayed transit')).toBeVisible({
        timeout: 10000,
      })
      await expect(adminPage.locator('button[type="submit"]')).toBeEnabled()

      await adminPage.click('button:has-text("cancel")')
      await adminPage.selectOption('select[aria-label="Faulty Party"]', 'creator')
      await adminPage
        .locator('textarea[placeholder*="Summarize evidence"]')
        .fill('Missed scheduled production shoot without timely notice.')
      await adminPage.click('button:has-text("Resolve Dispute (cancel)")')

      await expect(adminPage.locator('text=RESOLVED (cancel)').first()).toBeVisible({
        timeout: 10000,
      })

      // 5. Creator sees Warning 1 of 3 in /creator/dashboard Account Standing card
      await creatorPage.goto('/creator/dashboard')
      await expect(creatorPage.locator('text=WARNINGS 1 OF 3')).toBeVisible({ timeout: 10000 })
      await expect(creatorPage.locator(`text=dispute #${disputeId}`).first()).toBeVisible()
    } finally {
      await bizCtx.close()
      await creatorCtx.close()
      await adminCtx.close()
    }
  })
})
