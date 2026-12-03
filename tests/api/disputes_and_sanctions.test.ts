import { describe, it, expect, beforeAll, afterAll } from 'bun:test'
import { query, pool, closePool } from '@/lib/db'
import { resetApiTestDatabase } from '@/tests/helpers/test-db'
import {
  loginUser,
  registerUser,
  setTestSessionToken,
  clearAllRateLimits,
} from '@/lib/auth'
import { POST as loginHandler } from '@/app/api/auth/login/route'
import { POST as createRequestHandler } from '@/app/api/requests/route'
import {
  GET as getRequestDetailHandler,
  PATCH as patchRequestHandler,
} from '@/app/api/requests/[id]/route'
import { POST as setDeadlineHandler } from '@/app/api/requests/[id]/deadline/route'
import { POST as submitDeliverableHandler } from '@/app/api/requests/[id]/submissions/route'
import { PATCH as reviewSubmissionHandler } from '@/app/api/requests/[id]/submissions/[submissionId]/route'
import {
  GET as getRequestDisputesHandler,
  POST as raiseDisputeHandler,
} from '@/app/api/requests/[id]/disputes/route'
import { POST as respondDisputeHandler } from '@/app/api/disputes/[id]/respond/route'
import { GET as listAdminDisputesHandler } from '@/app/api/admin/disputes/route'
import { GET as getAdminDisputeDetailHandler } from '@/app/api/admin/disputes/[id]/route'
import { POST as resolveDisputeHandler } from '@/app/api/admin/disputes/[id]/resolve/route'
import {
  GET as listAdminSanctionsHandler,
  POST as imposeSanctionHandler,
} from '@/app/api/admin/sanctions/route'
import { PATCH as updateSanctionHandler } from '@/app/api/admin/sanctions/[id]/route'
import { GET as getAdminDashboardHandler } from '@/app/api/admin/dashboard/route'
import { GET as getAccountStandingHandler } from '@/app/api/account/standing/route'
import { GET as getNotificationsHandler } from '@/app/api/notifications/route'
import { GET as listCreatorsHandler } from '@/app/api/creators/route'
import { GET as getCreatorByIdHandler } from '@/app/api/creators/[id]/route'

function authedJsonRequest(
  url: string,
  method: string,
  token: string,
  body?: unknown
): Request {
  return new Request(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      cookie: `goa_session=${token}`,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

function authedGetRequest(url: string, token: string): Request {
  return new Request(url, {
    method: 'GET',
    headers: {
      cookie: `goa_session=${token}`,
    },
  })
}

function futureDateIST(daysFromNow: number): string {
  const target = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target)
}

async function createSignedDeadlineCampaign(params: {
  bizToken: string
  creatorToken: string
  creatorId: number
  amount?: number
  deadlineDays?: number
}) {
  const createRes = await createRequestHandler(
    authedJsonRequest('http://localhost:3000/api/requests', 'POST', params.bizToken, {
      creator_id: params.creatorId,
      collab_type: 'paid',
      offered_amount: params.amount ?? 10000,
      terms_text: 'Standard managed campaign deliverables & timelines apply.',
      items: [
        {
          item_type: 'reel',
          platform: 'instagram',
          description: 'Deliver 1 vertical reel tagging business handle',
        },
      ],
      guidelines_accepted: true,
    })
  )
  expect(createRes.status).toBe(201)
  const requestId = Number((await createRes.json()).data.request_id)

  const signRes = await patchRequestHandler(
    authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', params.creatorToken, {
      action: 'sign',
    }),
    { params: Promise.resolve({ id: String(requestId) }) }
  )
  expect(signRes.status).toBe(200)

  const deadlineRes = await setDeadlineHandler(
    authedJsonRequest(
      `http://localhost:3000/api/requests/${requestId}/deadline`,
      'POST',
      params.bizToken,
      { deadline: futureDateIST(params.deadlineDays ?? 14) }
    ),
    { params: Promise.resolve({ id: String(requestId) }) }
  )
  expect(deadlineRes.status).toBe(200)

  const detailRes = await getRequestDetailHandler(
    authedGetRequest(`http://localhost:3000/api/requests/${requestId}`, params.creatorToken),
    { params: Promise.resolve({ id: String(requestId) }) }
  )
  expect(detailRes.status).toBe(200)
  const detail = (await detailRes.json()).data
  const itemId = Number(detail.items[0].item_id)

  return { requestId, itemId }
}

async function backdateDisputeOver72Hours(disputeId: number) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query("SET LOCAL session_replication_role = 'replica'")
    await client.query(
      `UPDATE disputes SET raised_at = now() - interval '73 hours' WHERE dispute_id = $1`,
      [disputeId]
    )
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally {
    client.release()
  }
}

describe('Disputes, SLA Windows, Warnings & Sanctions Suite', () => {
  let adminToken: string
  let bizToken: string
  let bizUserId: number
  let secondBizToken: string
  let creatorToken: string
  let creatorUserId: number
  let creatorId: number
  let offenderCreatorToken: string
  let offenderCreatorUserId: number
  let offenderCreatorId: number

  beforeAll(async () => {
    clearAllRateLimits()
    setTestSessionToken(null)
    await resetApiTestDatabase()

    const locRes = await query<{ location_id: number }>('SELECT location_id FROM locations LIMIT 1')
    const validLocationId = locRes.rows[0].location_id

    const adminLogin = await loginUser('admin@goaconnect.in', 'admin123')
    adminToken = adminLogin.token

    const bizReg = await registerUser({
      email: 'disp_biz@disputetest.com',
      password: 'password123',
      role: 'business',
      location_id: validLocationId,
      accept_terms: true,
      businessData: {
        business_name: 'Dispute Suite Villa',
        contact_phone: '+91 98220 77777',
      },
    })
    bizToken = bizReg.token
    bizUserId = Number(bizReg.user.user_id)

    const secondBizReg = await registerUser({
      email: 'second_disp_biz@disputetest.com',
      password: 'password123',
      role: 'business',
      location_id: validLocationId,
      accept_terms: true,
      businessData: {
        business_name: 'Second Dispute Cafe',
        contact_phone: '+91 98220 88888',
      },
    })
    secondBizToken = secondBizReg.token

    const creatorReg = await registerUser({
      email: 'disp_creator@disputetest.com',
      password: 'password123',
      role: 'creator',
      location_id: validLocationId,
      accept_terms: true,
      creatorData: {
        full_name: 'Dispute Test Creator',
        bio: 'Testing campaign disputes cleanly',
        min_paid_rate: 2000,
      },
    })
    creatorToken = creatorReg.token
    creatorUserId = Number(creatorReg.user.user_id)
    const cRow = await query<{ creator_id: number }>(
      'SELECT creator_id FROM creators WHERE user_id = $1',
      [creatorUserId]
    )
    creatorId = cRow.rows[0].creator_id

    const offenderReg = await registerUser({
      email: 'repeat_offender_creator@disputetest.com',
      password: 'password123',
      role: 'creator',
      location_id: validLocationId,
      accept_terms: true,
      creatorData: {
        full_name: 'Repeat Offender Creator',
        bio: 'Used for 4-strike escalation testing',
        min_paid_rate: 1500,
      },
    })
    offenderCreatorToken = offenderReg.token
    offenderCreatorUserId = Number(offenderReg.user.user_id)
    const ocRow = await query<{ creator_id: number }>(
      'SELECT creator_id FROM creators WHERE user_id = $1',
      [offenderCreatorUserId]
    )
    offenderCreatorId = ocRow.rows[0].creator_id
  }, 30000)

  afterAll(async () => {
    setTestSessionToken(null)
    clearAllRateLimits()
    await closePool()
  })

  // ---------------------------------------------------------------------------
  // 1. Dispute Lifecycle: Freeze, Contact Privacy, SLA Window, Admin Resolve & Resume with New Deadline
  // ---------------------------------------------------------------------------
  describe('Dispute lifecycle, campaign freeze & admin arbitration', () => {
    it('freezes campaign actions during dispute, blocks early resolve, accepts respondent statement, and resolves with resume + new_deadline', async () => {
      const { requestId, itemId } = await createSignedDeadlineCampaign({
        bizToken,
        creatorToken,
        creatorId,
      })

      const subUrl = 'https://www.instagram.com/reel/dispute-freeze-check-1/'
      const subRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          creatorToken,
          { item_id: itemId, post_url: subUrl }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(subRes.status).toBe(201)
      const subId = Number((await subRes.json()).data.submission_id)

      // Raise dispute with valid https evidence
      const raiseRes = await raiseDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/disputes`,
          'POST',
          bizToken,
          {
            reason: 'Reel missed mandatory product close-up specified in agreement.',
            evidence_urls: ['https://example.com/evidence/brief-comparison.png'],
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(raiseRes.status).toBe(201)
      const disputeId = Number((await raiseRes.json()).data.dispute_id)

      // Second open dispute on same request rejected -> 409
      const dupDisputeRes = await raiseDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/disputes`,
          'POST',
          creatorToken,
          {
            reason: 'Counter dispute while open dispute exists',
            evidence_urls: [],
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(dupDisputeRes.status).toBe(409)

      // Campaign is now 'disputed' AND contact_phone remains visible (Addendum 3)
      const dispDetailRes = await getRequestDetailHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}`, creatorToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(dispDetailRes.status).toBe(200)
      const dispDetail = (await dispDetailRes.json()).data
      expect(dispDetail.status).toBe('disputed')
      expect(dispDetail.contact_phone).toBeTruthy()
      expect(dispDetail.active_dispute?.dispute_id).toBe(disputeId)

      // Campaign freeze: submission, review, complete, cancel, cancel_due_to_block all rejected (409)
      const frozenSubmit = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          creatorToken,
          { item_id: itemId, post_url: 'https://www.instagram.com/reel/frozen-check/' }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(frozenSubmit.status).toBe(409)

      const frozenReview = await reviewSubmissionHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions/${subId}`,
          'PATCH',
          bizToken,
          { decision: 'approve' }
        ),
        { params: Promise.resolve({ id: String(requestId), submissionId: String(subId) }) }
      )
      expect(frozenReview.status).toBe(409)

      const frozenComplete = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', bizToken, {
          action: 'complete',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(frozenComplete.status).toBe(409)

      const frozenCancel = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', bizToken, {
          action: 'cancel',
          reason: 'Trying to bypass dispute',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(frozenCancel.status).toBe(409)

      const frozenBlockCancel = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', bizToken, {
          action: 'cancel_due_to_block',
          reason: 'Trying block cancel while disputed',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(frozenBlockCancel.status).toBe(409)

      // Wrong-party respond -> 403
      const wrongRespondentRes = await respondDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/disputes/${disputeId}/respond`,
          'POST',
          bizToken,
          { statement: 'Raiser cannot respond as respondent' }
        ),
        { params: Promise.resolve({ id: String(disputeId) }) }
      )
      expect(wrongRespondentRes.status).toBe(403)

      // Non-admin resolve -> 403
      const nonAdminResolve = await resolveDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/admin/disputes/${disputeId}/resolve`,
          'POST',
          bizToken,
          { outcome: 'cancel', faulty_user_id: creatorUserId, notes: 'Self resolve attempt' }
        ),
        { params: Promise.resolve({ id: String(disputeId) }) }
      )
      expect(nonAdminResolve.status).toBe(403)

      // Admin cannot resolve BEFORE respondent replies AND before 72h -> 409
      const earlyResolveRes = await resolveDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/admin/disputes/${disputeId}/resolve`,
          'POST',
          adminToken,
          { outcome: 'resume', faulty_user_id: null, admin_notes: 'Trying early resolve' }
        ),
        { params: Promise.resolve({ id: String(disputeId) }) }
      )
      expect(earlyResolveRes.status).toBe(409)

      // Admin list (including ?status=awaiting_response) & packet inspection work cleanly
      const adminListRes = await listAdminDisputesHandler(
        authedGetRequest('http://localhost:3000/api/admin/disputes?status=awaiting_response', adminToken)
      )
      expect(adminListRes.status).toBe(200)
      const adminDisputes = (await adminListRes.json()).data as Array<{
        dispute_id: number
        can_resolve_now: boolean
      }>
      const listedOpen = adminDisputes.find((d) => d.dispute_id === disputeId)
      expect(listedOpen).toBeDefined()
      expect(listedOpen!.can_resolve_now).toBe(false)

      const packetRes = await getAdminDisputeDetailHandler(
        authedGetRequest(`http://localhost:3000/api/admin/disputes/${disputeId}`, adminToken),
        { params: Promise.resolve({ id: String(disputeId) }) }
      )
      expect(packetRes.status).toBe(200)
      const packet = (await packetRes.json()).data
      expect(packet.dispute.dispute_id).toBe(disputeId)
      expect(packet.signed_agreement.status).toBe('signed')
      expect(packet.submissions.length).toBe(1)
      expect(packet.raised_by_standing.user_id).toBe(bizUserId)
      expect(packet.respondent_standing.user_id).toBe(creatorUserId)

      // Creator (respondent) replies -> unlocks immediate admin resolution
      const respondRes = await respondDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/disputes/${disputeId}/respond`,
          'POST',
          creatorToken,
          { respondent_statement: 'Will re-shoot macro shot within extended deadline.' }
        ),
        { params: Promise.resolve({ id: String(disputeId) }) }
      )
      expect(respondRes.status).toBe(200)

      // Admin resolves with outcome = 'resume', faulty_user_id = null, and new_deadline
      const extendedDeadline = futureDateIST(25)
      const resolveResumeRes = await resolveDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/admin/disputes/${disputeId}/resolve`,
          'POST',
          adminToken,
          {
            outcome: 'resume',
            faulty_user_id: null,
            admin_notes: 'No fault assigned; granted 25-day deadline extension to re-film close-up.',
            new_deadline: extendedDeadline,
          }
        ),
        { params: Promise.resolve({ id: String(disputeId) }) }
      )
      expect(resolveResumeRes.status).toBe(200)

      // Verify campaign resumed to 'accepted' with new deadline & timeline contains deadline_set_by_admin
      const resumedRes = await getRequestDetailHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}`, bizToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(resumedRes.status).toBe(200)
      const resumed = (await resumedRes.json()).data
      expect(resumed.status).toBe('accepted')
      expect(resumed.deadline).toBe(extendedDeadline)
      const timelineTypes = resumed.timeline.map((e: { event_type: string }) => e.event_type)
      expect(timelineTypes).toContain('dispute_resolved')
      expect(timelineTypes).toContain('deadline_set_by_admin')

      // Notifications show dispute_resolved for parties
      const creatorNotifRes = await getNotificationsHandler(
        authedGetRequest('http://localhost:3000/api/notifications', creatorToken)
      )
      expect(creatorNotifRes.status).toBe(200)
      const creatorNotifs = (await creatorNotifRes.json()).data as Array<{
        type: string
        request_id: number | null
      }>
      expect(
        creatorNotifs.some((n) => n.request_id === requestId && n.type === 'dispute_resolved')
      ).toBe(true)
    })

    it('rejects respondent reply after 72 hours (409) and allows admin resolution after 72h', async () => {
      const { requestId } = await createSignedDeadlineCampaign({
        bizToken,
        creatorToken,
        creatorId,
      })

      const raiseRes = await raiseDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/disputes`,
          'POST',
          creatorToken,
          {
            reason: 'Business unresponsive regarding shoot location access.',
            evidence_urls: [],
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(raiseRes.status).toBe(201)
      const disputeId = Number((await raiseRes.json()).data.dispute_id)

      await backdateDisputeOver72Hours(disputeId)

      // Respondent trying to respond past 72h -> 409
      const lateRespondRes = await respondDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/disputes/${disputeId}/respond`,
          'POST',
          bizToken,
          { statement: 'Late explanation after 72 hours' }
        ),
        { params: Promise.resolve({ id: String(disputeId) }) }
      )
      expect(lateRespondRes.status).toBe(409)

      // Admin can resolve after 72h even without respondent reply
      const resolveRes = await resolveDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/admin/disputes/${disputeId}/resolve`,
          'POST',
          adminToken,
          {
            outcome: 'cancel',
            faulty_user_id: bizUserId,
            notes: 'Business did not respond within 72h and denied access.',
          }
        ),
        { params: Promise.resolve({ id: String(disputeId) }) }
      )
      expect(resolveRes.status).toBe(200)

      // Verify GET /api/requests/[id]/disputes shows resolved dispute & business standing reflects 1 guilty + 1 auto-warning
      const reqDisputesRes = await getRequestDisputesHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}/disputes`, creatorToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(reqDisputesRes.status).toBe(200)
      const reqDisputes = (await reqDisputesRes.json()).data
      expect(reqDisputes[0].status).toBe('resolved')
      expect(reqDisputes[0].faulty_user_id).toBe(bizUserId)

      const bizStandingRes = await getAccountStandingHandler(
        authedGetRequest('http://localhost:3000/api/account/standing', bizToken)
      )
      expect(bizStandingRes.status).toBe(200)
      const bizStandingBody = await bizStandingRes.json()
      expect(bizStandingBody.data.standing.guilty_count).toBe(1)
      expect(bizStandingBody.data.standing.warning_count).toBe(1)
      expect(bizStandingBody.data.standing.needs_sanction_review).toBe(false)
    })
  })

  // ---------------------------------------------------------------------------
  // 2. Three-Strike Auto-Warnings, 4th-Strike Escalation, Sanctions, Discovery Filtering & Cancel-Due-To-Block
  // ---------------------------------------------------------------------------
  describe('Warnings, 4th-strike sanction review escalation & enforcement', () => {
    it('issues auto-warnings for strikes 1..3, flags 4th guilty finding for sanction review, hides restricted creator, and allows cancel_due_to_block', async () => {
      let lastDisputeId = 0

      // Strikes 1..4 on offenderCreatorUserId
      for (let strike = 1; strike <= 4; strike++) {
        const { requestId } = await createSignedDeadlineCampaign({
          bizToken: secondBizToken,
          creatorToken: offenderCreatorToken,
          creatorId: offenderCreatorId,
          amount: 8000,
        })

        const raiseRes = await raiseDisputeHandler(
          authedJsonRequest(
            `http://localhost:3000/api/requests/${requestId}/disputes`,
            'POST',
            secondBizToken,
            {
              reason: `Offense #${strike}: creator failed to film agreed deliverables.`,
              evidence_urls: [],
            }
          ),
          { params: Promise.resolve({ id: String(requestId) }) }
        )
        expect(raiseRes.status).toBe(201)
        const disputeId = Number((await raiseRes.json()).data.dispute_id)
        lastDisputeId = disputeId

        const respRes = await respondDisputeHandler(
          authedJsonRequest(
            `http://localhost:3000/api/disputes/${disputeId}/respond`,
            'POST',
            offenderCreatorToken,
            { statement: `Response to strike #${strike}` }
          ),
          { params: Promise.resolve({ id: String(disputeId) }) }
        )
        expect(respRes.status).toBe(200)

        const resRes = await resolveDisputeHandler(
          authedJsonRequest(
            `http://localhost:3000/api/admin/disputes/${disputeId}/resolve`,
            'POST',
            adminToken,
            {
              outcome: 'cancel',
              faulty_user_id: offenderCreatorUserId,
              notes: `Confirmed strike #${strike} breach.`,
            }
          ),
          { params: Promise.resolve({ id: String(disputeId) }) }
        )
        expect(resRes.status).toBe(200)

        const standingRes = await getAccountStandingHandler(
          authedGetRequest('http://localhost:3000/api/account/standing', offenderCreatorToken)
        )
        expect(standingRes.status).toBe(200)
        const standingData = (await standingRes.json()).data
        expect(standingData.standing.guilty_count).toBe(strike)

        if (strike <= 3) {
          expect(standingData.standing.warning_count).toBe(strike)
          expect(standingData.standing.needs_sanction_review).toBe(false)
        } else {
          // 4th guilty finding stops auto-warning (stays 3) and flags user for manual sanction review!
          expect(standingData.standing.warning_count).toBe(3)
          expect(standingData.standing.needs_sanction_review).toBe(true)
          expect(standingData.standing.is_restricted).toBe(false)
        }
      }

      // Admin sanctions queue puts flagged users FIRST
      const sanctionsQueueRes = await listAdminSanctionsHandler(
        authedGetRequest('http://localhost:3000/api/admin/sanctions', adminToken)
      )
      expect(sanctionsQueueRes.status).toBe(200)
      const queueBody = (await sanctionsQueueRes.json()).data
      expect(
        queueBody.users_needing_review.some(
          (u: { user_id: number }) => u.user_id === offenderCreatorUserId
        )
      ).toBe(true)
      const flaggedIdx = queueBody.user_standings.findIndex(
        (u: { user_id: number }) => u.user_id === offenderCreatorUserId
      )
      const firstNonFlaggedIdx = queueBody.user_standings.findIndex(
        (u: { needs_sanction_review: boolean }) => !u.needs_sanction_review
      )
      expect(flaggedIdx).toBeGreaterThanOrEqual(0)
      if (firstNonFlaggedIdx !== -1) {
        expect(flaggedIdx).toBeLessThan(firstNonFlaggedIdx)
      }

      // Admin notifications include sanction review alert
      const adminNotifRes = await getNotificationsHandler(
        authedGetRequest('http://localhost:3000/api/notifications', adminToken)
      )
      expect(adminNotifRes.status).toBe(200)
      const adminNotifs = (await adminNotifRes.json()).data as Array<{ type: string }>
      expect(adminNotifs.some((n) => n.type === 'sanction_notice')).toBe(true)

      // Offender creator notifications include warning/sanction notices
      const offenderNotifRes = await getNotificationsHandler(
        authedGetRequest('http://localhost:3000/api/notifications', offenderCreatorToken)
      )
      expect(offenderNotifRes.status).toBe(200)
      const offenderNotifs = (await offenderNotifRes.json()).data as Array<{ type: string }>
      expect(offenderNotifs.some((n) => n.type === 'sanction_notice')).toBe(true)

      // Sanctions cannot be applied without a reason (400)
      const missingReasonRes = await imposeSanctionHandler(
        authedJsonRequest('http://localhost:3000/api/admin/sanctions', 'POST', adminToken, {
          user_id: offenderCreatorUserId,
          sanction_type: 'warning',
          reason: '   ',
        })
      )
      expect(missingReasonRes.status).toBe(400)

      // Impose monetary penalty -> shows in standing, does NOT restrict account
      const imposePenaltyRes = await imposeSanctionHandler(
        authedJsonRequest('http://localhost:3000/api/admin/sanctions', 'POST', adminToken, {
          user_id: offenderCreatorUserId,
          type: 'penalty',
          reason: '4th strike administrative fee',
          penalty_amount: 4000,
          dispute_id: lastDisputeId,
        })
      )
      expect(imposePenaltyRes.status).toBe(201)
      const penaltyId = Number((await imposePenaltyRes.json()).data.sanction.sanction_id)

      const afterPenaltyStanding = (
        await (
          await getAccountStandingHandler(
            authedGetRequest('http://localhost:3000/api/account/standing', offenderCreatorToken)
          )
        ).json()
      ).data
      expect(afterPenaltyStanding.standing.unpaid_penalty_count).toBe(1)
      expect(afterPenaltyStanding.standing.unpaid_penalty_total).toBe(4000)
      expect(afterPenaltyStanding.standing.is_restricted).toBe(false)

      // Mark penalty settled
      const settleRes = await updateSanctionHandler(
        authedJsonRequest(
          `http://localhost:3000/api/admin/sanctions/${penaltyId}`,
          'PATCH',
          adminToken,
          { penalty_status: 'settled' }
        ),
        { params: Promise.resolve({ id: String(penaltyId) }) }
      )
      expect(settleRes.status).toBe(200)

      // Open an active accepted campaign + one disputed campaign BEFORE restricting offenderCreator
      const activeCampaignBeforeBlock = await createSignedDeadlineCampaign({
        bizToken: secondBizToken,
        creatorToken: offenderCreatorToken,
        creatorId: offenderCreatorId,
        amount: 6000,
      })

      const disputedCampaignBeforeBlock = await createSignedDeadlineCampaign({
        bizToken: secondBizToken,
        creatorToken: offenderCreatorToken,
        creatorId: offenderCreatorId,
        amount: 7000,
      })
      const dispForHintRes = await raiseDisputeHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${disputedCampaignBeforeBlock.requestId}/disputes`,
          'POST',
          secondBizToken,
          { reason: 'Testing admin counterparty restricted hint', evidence_urls: [] }
        ),
        { params: Promise.resolve({ id: String(disputedCampaignBeforeBlock.requestId) }) }
      )
      expect(dispForHintRes.status).toBe(201)
      const dispForHintId = Number((await dispForHintRes.json()).data.dispute_id)

      // Now impose temporary_block (7 days) on offenderCreator
      const blockRes = await imposeSanctionHandler(
        authedJsonRequest('http://localhost:3000/api/admin/sanctions', 'POST', adminToken, {
          user_id: offenderCreatorUserId,
          sanction_type: 'temporary_block',
          reason: 'Escalated 7-day temporary block after 4th offense',
          ends_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
          dispute_id: lastDisputeId,
        })
      )
      expect(blockRes.status).toBe(201)
      const blockId = Number((await blockRes.json()).data.sanction.sanction_id)

      // 1) Restricted creator's active session is immediately revoked (401) AND HTTP login fails with 403
      const blockedStandingRes = await getAccountStandingHandler(
        authedGetRequest('http://localhost:3000/api/account/standing', offenderCreatorToken)
      )
      expect(blockedStandingRes.status).toBe(401)

      const blockedLoginRes = await loginHandler(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'repeat_offender_creator@disputetest.com',
            password: 'password123',
          }),
        })
      )
      expect(blockedLoginRes.status).toBe(403)
      const blockedLoginBody = await blockedLoginRes.json()
      expect(blockedLoginBody.data?.restriction_type).toBe('temporary_block')

      // 2) Restricted creator is hidden from discovery list & detail endpoint
      const discoveryListRes = await listCreatorsHandler(
        new Request('http://localhost:3000/api/creators?search=Repeat%20Offender')
      )
      expect(discoveryListRes.status).toBe(200)
      const discoveryList = (await discoveryListRes.json()).data as Array<{ creator_id: number }>
      expect(discoveryList.some((c) => c.creator_id === offenderCreatorId)).toBe(false)

      const discoveryOneRes = await getCreatorByIdHandler(
        new Request(`http://localhost:3000/api/creators/${offenderCreatorId}`),
        { params: Promise.resolve({ id: String(offenderCreatorId) }) }
      )
      expect(discoveryOneRes.status).toBe(404)

      // 3) Booking restricted creator fails with 403
      const bookRestrictedRes = await createRequestHandler(
        authedJsonRequest('http://localhost:3000/api/requests', 'POST', secondBizToken, {
          creator_id: offenderCreatorId,
          collab_type: 'barter',
          offered_amount: 0,
          terms_text: 'Attempt to book blocked creator',
          items: [{ item_type: 'reel', platform: 'instagram', description: 'Reel' }],
          guidelines_accepted: true,
        })
      )
      expect(bookRestrictedRes.status).toBe(403)

      // 4) Admin dispute detail shows counterparty_restricted_hint for open dispute with restricted party
      const hintPacketRes = await getAdminDisputeDetailHandler(
        authedGetRequest(
          `http://localhost:3000/api/admin/disputes/${dispForHintId}`,
          adminToken
        ),
        { params: Promise.resolve({ id: String(dispForHintId) }) }
      )
      expect(hintPacketRes.status).toBe(200)
      const hintPacket = (await hintPacketRes.json()).data
      expect(hintPacket.counterparty_restricted_hint).toContain('repeat_offender_creator@disputetest.com')
      expect(hintPacket.counterparty_restricted_hint).toContain('temporary_block')

      // 5) Counterparty can cancel active non-disputed campaign via cancel_due_to_block (200)
      const cancelBlockRes = await patchRequestHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${activeCampaignBeforeBlock.requestId}`,
          'PATCH',
          secondBizToken,
          {
            action: 'cancel_due_to_block',
            reason: 'Creator account is temporarily restricted by platform moderation',
          }
        ),
        { params: Promise.resolve({ id: String(activeCampaignBeforeBlock.requestId) }) }
      )
      expect(cancelBlockRes.status).toBe(200)

      // 6) Admin dashboard KPIs include disputed & restricted metrics
      const dashRes = await getAdminDashboardHandler(
        authedGetRequest('http://localhost:3000/api/admin/dashboard', adminToken)
      )
      expect(dashRes.status).toBe(200)
      const dashKpis = (await dashRes.json()).data.kpis
      expect(dashKpis.open_disputes).toBeGreaterThanOrEqual(1)
      expect(dashKpis.restricted_users).toBeGreaterThanOrEqual(1)

      // 7) Lifting sanction restores creator visibility and HTTP login access (200)
      const liftRes = await updateSanctionHandler(
        authedJsonRequest(
          `http://localhost:3000/api/admin/sanctions/${blockId}`,
          'PATCH',
          adminToken,
          { action: 'lift', reason: 'Restored for verification check' }
        ),
        { params: Promise.resolve({ id: String(blockId) }) }
      )
      expect(liftRes.status).toBe(200)

      const restoredLoginRes = await loginHandler(
        new Request('http://localhost:3000/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: 'repeat_offender_creator@disputetest.com',
            password: 'password123',
          }),
        })
      )
      expect(restoredLoginRes.status).toBe(200)

      const restoredCreatorRes = await getCreatorByIdHandler(
        new Request(`http://localhost:3000/api/creators/${offenderCreatorId}`),
        { params: Promise.resolve({ id: String(offenderCreatorId) }) }
      )
      expect(restoredCreatorRes.status).toBe(200)
    })
  })
})
