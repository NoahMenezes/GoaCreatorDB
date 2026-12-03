import { describe, it, expect, beforeAll, afterAll } from 'bun:test'
import { query, closePool } from '@/lib/db'
import { resetApiTestDatabase } from '@/tests/helpers/test-db'
import {
  loginUser,
  registerUser,
  setTestSessionToken,
  clearAllRateLimits,
} from '@/lib/auth'
import { POST as createRequestHandler, GET as listRequestsHandler } from '@/app/api/requests/route'
import {
  GET as getRequestDetailHandler,
  PATCH as patchRequestHandler,
} from '@/app/api/requests/[id]/route'
import {
  GET as getAgreementsHandler,
  POST as reviseAgreementHandler,
} from '@/app/api/requests/[id]/agreements/route'
import { POST as requestChangesHandler } from '@/app/api/requests/[id]/agreements/request-changes/route'
import { POST as setDeadlineHandler } from '@/app/api/requests/[id]/deadline/route'
import {
  GET as getSubmissionsHandler,
  POST as submitDeliverableHandler,
} from '@/app/api/requests/[id]/submissions/route'
import { PATCH as reviewSubmissionHandler } from '@/app/api/requests/[id]/submissions/[submissionId]/route'
import { GET as getTimelineHandler } from '@/app/api/requests/[id]/timeline/route'
import { POST as createReviewHandler } from '@/app/api/reviews/route'
import { GET as getNotificationsHandler } from '@/app/api/notifications/route'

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

describe('Managed Campaign Collaboration Workflow Suite', () => {
  let bizToken: string
  let secondBizToken: string
  let creatorToken: string
  let thirdPartyToken: string
  let creatorId: number

  beforeAll(async () => {
    clearAllRateLimits()
    setTestSessionToken(null)
    await resetApiTestDatabase()

    const locRes = await query<{ location_id: number }>('SELECT location_id FROM locations LIMIT 1')
    const validLocationId = locRes.rows[0].location_id

    const bizLogin = await loginUser('palmeira@goaconnect.in', 'business123')
    bizToken = bizLogin.token

    const creatorLogin = await loginUser('rahul@goaconnect.in', 'creator123')
    creatorToken = creatorLogin.token

    const creatorRow = await query<{ creator_id: number }>(
      'SELECT creator_id FROM creators WHERE user_id = $1',
      [creatorLogin.user.user_id]
    )
    creatorId = creatorRow.rows[0].creator_id

    const secondBizReg = await registerUser({
      email: 'second_biz_collab@collabtest.com',
      password: 'password123',
      role: 'business',
      location_id: validLocationId,
      accept_terms: true,
      businessData: {
        business_name: 'Collab Test Bistro',
        contact_phone: '+91 98220 55555',
      },
    })
    secondBizToken = secondBizReg.token

    const thirdPartyReg = await registerUser({
      email: 'thirdparty_collab@collabtest.com',
      password: 'password123',
      role: 'creator',
      location_id: validLocationId,
      accept_terms: true,
      creatorData: {
        full_name: 'Third Party Collab Creator',
        bio: 'Unauthorized snooper creator',
      },
    })
    thirdPartyToken = thirdPartyReg.token
  }, 30000)

  afterAll(async () => {
    setTestSessionToken(null)
    clearAllRateLimits()
    await closePool()
  })

  // ---------------------------------------------------------------------------
  // 1. Booking Validation & Role Checks
  // ---------------------------------------------------------------------------
  describe('POST /api/requests validation & authorization', () => {
    it('rejects unaccepted guidelines, missing terms/items, and deadline in booking payload with 400', async () => {
      const noGuidelines = await createRequestHandler(
        authedJsonRequest('http://localhost:3000/api/requests', 'POST', bizToken, {
          creator_id: creatorId,
          collab_type: 'paid',
          offered_amount: 10000,
          terms_text: 'Post within timeline with #GoaConnect.',
          items: [{ item_type: 'reel', platform: 'instagram', description: 'Main venue reel' }],
          guidelines_accepted: false,
        })
      )
      expect(noGuidelines.status).toBe(400)

      const withDeadline = await createRequestHandler(
        authedJsonRequest('http://localhost:3000/api/requests', 'POST', bizToken, {
          creator_id: creatorId,
          collab_type: 'paid',
          offered_amount: 10000,
          terms_text: 'Post within timeline.',
          items: [{ item_type: 'reel', platform: 'instagram', description: 'Main venue reel' }],
          guidelines_accepted: true,
          deadline: futureDateIST(10),
        })
      )
      expect(withDeadline.status).toBe(400)

      const noItems = await createRequestHandler(
        authedJsonRequest('http://localhost:3000/api/requests', 'POST', bizToken, {
          creator_id: creatorId,
          collab_type: 'barter',
          offered_amount: 0,
          terms_text: 'Lunch tasting in exchange for coverage.',
          items: [],
          guidelines_accepted: true,
        })
      )
      expect(noItems.status).toBe(400)

      const creatorTryingBook = await createRequestHandler(
        authedJsonRequest('http://localhost:3000/api/requests', 'POST', creatorToken, {
          creator_id: creatorId,
          collab_type: 'paid',
          offered_amount: 10000,
          terms_text: 'Self booking attempt.',
          items: [{ item_type: 'reel', platform: 'instagram', description: 'Reel' }],
          guidelines_accepted: true,
        })
      )
      expect(creatorTryingBook.status).toBe(403)
    })
  })

  // ---------------------------------------------------------------------------
  // 2. Full Managed Campaign Lifecycle: v1 -> Request Changes -> v2 -> Sign -> Deadline -> Submissions -> Revisions -> Complete -> Reviews
  // ---------------------------------------------------------------------------
  describe('Full managed campaign lifecycle & state enforcement', () => {
    it('executes complete two-party negotiation, signing, deadline, deliverables, completion, and review flow', async () => {
      // A. Business books creator with Agreement v1 (acceptance of guidelines via acceptGuidelines alias)
      const createRes = await createRequestHandler(
        authedJsonRequest('http://localhost:3000/api/requests', 'POST', bizToken, {
          creator_id: creatorId,
          collab_type: 'paid',
          offered_amount: 12000,
          offer_details: 'Weekend dinner + studio fee',
          message: 'Looking for sunset launch campaign coverage.',
          terms_text: 'Creator delivers 1 Instagram Reel and 1 Story within deadline.',
          items: [
            { item_type: 'reel', platform: 'instagram', description: '60s sunset courtyard reel' },
            { item_type: 'story', platform: 'instagram', description: '3-frame story tag' },
          ],
          acceptGuidelines: true,
        })
      )
      expect(createRes.status).toBe(201)
      const createBody = await createRes.json()
      expect(createBody.success).toBe(true)
      const requestId = Number(createBody.data.request_id)
      expect(requestId).toBeGreaterThan(0)
      expect(createBody.data.status).toBe('pending')
      expect(createBody.data.deadline).toBeNull()

      // B. Inspect GET /api/requests/[id] as creator: v1 proposed, deadline null, contact masked, emails omitted
      const initialDetailRes = await getRequestDetailHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}`, creatorToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(initialDetailRes.status).toBe(200)
      const initialDetail = (await initialDetailRes.json()).data
      expect(initialDetail.status).toBe('pending')
      expect(initialDetail.deadline).toBeNull()
      expect(initialDetail.contact_phone).toBeNull()
      expect(initialDetail).not.toHaveProperty('business_email')
      expect(initialDetail.creator_email).toBe('rahul@goaconnect.in')
      expect(initialDetail.current_agreement.version).toBe(1)
      expect(initialDetail.current_agreement.status).toBe('proposed')
      expect(initialDetail.current_agreement.business_signed_at).toBeTruthy()
      expect(initialDetail.current_agreement.creator_signed_at).toBeNull()
      expect(initialDetail.items.length).toBe(2)
      expect(initialDetail.stages.length).toBe(7)
      expect(initialDetail.timeline.map((e: { event_type: string }) => e.event_type)).toEqual([
        'request_created',
        'agreement_proposed',
      ])

      // Creator notifications should show awaiting signature
      const creatorNotifBeforeRes = await getNotificationsHandler(
        authedGetRequest('http://localhost:3000/api/notifications', creatorToken)
      )
      expect(creatorNotifBeforeRes.status).toBe(200)
      const creatorNotifsBefore = (await creatorNotifBeforeRes.json()).data as Array<{
        type: string
        request_id: number | null
      }>
      expect(
        creatorNotifsBefore.some(
          (n) => n.request_id === requestId && n.type === 'agreement_awaiting_signature'
        )
      ).toBe(true)

      // Third-party access -> 404 (not leaked)
      const thirdPartyDetailRes = await getRequestDetailHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}`, thirdPartyToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(thirdPartyDetailRes.status).toBe(404)

      const thirdPartyTimelineRes = await getTimelineHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}/timeline`, thirdPartyToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(thirdPartyTimelineRes.status).toBe(404)

      // C. Wrong-party / wrong-state enforcement before signing
      const bizSignRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', bizToken, {
          action: 'sign',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(bizSignRes.status).toBe(403)

      const earlyDeadlineRes = await setDeadlineHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/deadline`,
          'POST',
          bizToken,
          { deadline: futureDateIST(14) }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(earlyDeadlineRes.status).toBe(409)

      // D. Creator requests changes (empty note -> 400, valid note -> 200)
      const emptyChangesRes = await requestChangesHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/agreements/request-changes`,
          'POST',
          creatorToken,
          { change_note: '' }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(emptyChangesRes.status).toBe(400)

      const changesRes = await requestChangesHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/agreements/request-changes`,
          'POST',
          creatorToken,
          { change_note: 'Increase payout to 15000 and replace story with YouTube Short' }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(changesRes.status).toBe(200)

      // Cannot sign while status is changes_requested -> 409
      const signDuringChangesRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', creatorToken, {
          action: 'sign',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(signDuringChangesRes.status).toBe(409)

      // E. Business revises agreement -> creates v2, supersedes v1, updates mirrored request fields
      const creatorReviseRes = await reviseAgreementHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/agreements`,
          'POST',
          creatorToken,
          {
            collab_type: 'paid',
            offered_amount: 99999,
            terms_text: 'Creator trying to revise',
            items: [{ item_type: 'reel', platform: 'instagram', description: 'Reel' }],
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(creatorReviseRes.status).toBe(403)

      const reviseRes = await reviseAgreementHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/agreements`,
          'POST',
          bizToken,
          {
            collab_type: 'paid',
            offered_amount: 15000,
            terms_text: 'Updated terms: Rs 15000 paid after both deliverables go live.',
            items: [
              { item_type: 'reel', platform: 'instagram', description: '60s courtyard reel' },
              { item_type: 'video', platform: 'youtube', description: '45s YouTube Short tour' },
            ],
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(reviseRes.status).toBe(201)

      const agreementsRes = await getAgreementsHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}/agreements`, bizToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(agreementsRes.status).toBe(200)
      const agreementsBody = await agreementsRes.json()
      expect(agreementsBody.data.length).toBe(2)
      expect(agreementsBody.data[0].version).toBe(2)
      expect(agreementsBody.data[0].offered_amount).toBe(15000)
      expect(agreementsBody.data[0].status).toBe('proposed')
      expect(agreementsBody.data[1].version).toBe(1)
      expect(agreementsBody.data[1].status).toBe('superseded')

      // F. Creator signs Agreement v2 -> request becomes accepted, hash generated, contact revealed
      const signRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', creatorToken, {
          action: 'sign',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(signRes.status).toBe(200)

      const signedDetailAsBiz = (
        await (
          await getRequestDetailHandler(
            authedGetRequest(`http://localhost:3000/api/requests/${requestId}`, bizToken),
            { params: Promise.resolve({ id: String(requestId) }) }
          )
        ).json()
      ).data
      expect(signedDetailAsBiz).not.toHaveProperty('creator_email')

      const signedDetailRes = await getRequestDetailHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}`, creatorToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(signedDetailRes.status).toBe(200)
      const signedDetail = (await signedDetailRes.json()).data
      expect(signedDetail.status).toBe('accepted')
      expect(signedDetail.offered_amount).toBe(15000)
      expect(signedDetail.current_agreement.status).toBe('signed')
      expect(signedDetail.current_agreement.content_hash).toHaveLength(64)
      expect(signedDetail.contact_phone).toBeTruthy()
      expect(signedDetail).not.toHaveProperty('business_email')

      const v2Items = signedDetail.items as Array<{
        item_id: number
        item_type: string
        platform: string
      }>
      expect(v2Items.length).toBe(2)
      const igItem = v2Items.find((i) => i.platform === 'instagram')!
      const ytItem = v2Items.find((i) => i.platform === 'youtube')!

      // Creator cannot submit before deadline is set -> 409
      const subBeforeDeadlineRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          creatorToken,
          {
            item_id: igItem.item_id,
            post_url: 'https://www.instagram.com/reel/early-attempt/',
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(subBeforeDeadlineRes.status).toBe(409)

      // G. Deadline: creator forbidden (403), past/today rejected (400), business sets future date once (200), repeat fails (409)
      const creatorDeadlineRes = await setDeadlineHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/deadline`,
          'POST',
          creatorToken,
          { deadline: futureDateIST(14) }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(creatorDeadlineRes.status).toBe(403)

      const pastDeadlineRes = await setDeadlineHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/deadline`,
          'POST',
          bizToken,
          { deadline: futureDateIST(0) }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(pastDeadlineRes.status).toBe(400)

      const chosenDeadline = futureDateIST(14)
      const setDeadlineRes = await setDeadlineHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/deadline`,
          'POST',
          bizToken,
          { deadline: chosenDeadline }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(setDeadlineRes.status).toBe(200)
      const deadlineSetBody = await setDeadlineRes.json()
      expect(deadlineSetBody.data.deadline).toBe(chosenDeadline)

      const secondDeadlineRes = await setDeadlineHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/deadline`,
          'POST',
          bizToken,
          { deadline: futureDateIST(21) }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(secondDeadlineRes.status).toBe(409)

      // H. Deliverable Submissions & Domain Validation & Cross-Campaign URL Uniqueness
      const badSchemeRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          creatorToken,
          {
            item_id: igItem.item_id,
            post_url: 'http://www.instagram.com/reel/not-https/',
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(badSchemeRes.status).toBe(400)

      const wrongPlatformRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          creatorToken,
          {
            item_id: igItem.item_id,
            post_url: 'https://www.youtube.com/watch?v=wrongPlatform123',
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(wrongPlatformRes.status).toBe(400)

      const bizSubmitRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          bizToken,
          {
            item_id: igItem.item_id,
            post_url: 'https://www.instagram.com/reel/biz-cannot-submit/',
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(bizSubmitRes.status).toBe(403)

      const igUrl = 'https://www.instagram.com/reel/goaconnect-test-reel-v2/'
      const igSubmitRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          creatorToken,
          {
            item_id: igItem.item_id,
            post_url: igUrl,
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(igSubmitRes.status).toBe(201)
      const igSubId1 = Number((await igSubmitRes.json()).data.submission_id)

      // Duplicate submission for the same active item -> 409
      const dupItemSubmitRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          creatorToken,
          {
            item_id: igItem.item_id,
            post_url: 'https://www.instagram.com/reel/another-reel-url/',
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(dupItemSubmitRes.status).toBe(409)

      // Cancellation blocked once any submission exists ("work has been submitted, raise a dispute instead")
      const cancelAfterWorkRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', bizToken, {
          action: 'cancel',
          reason: 'Trying to cancel after creator uploaded post',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(cancelAfterWorkRes.status).toBe(409)
      const cancelAfterWorkBody = await cancelAfterWorkRes.json()
      expect(cancelAfterWorkBody.error).toContain('work has been submitted, raise a dispute instead')

      // Partial unique index on post_url prevents reusing active URL in a second campaign (409)
      const secondReqRes = await createRequestHandler(
        authedJsonRequest('http://localhost:3000/api/requests', 'POST', secondBizToken, {
          creator_id: creatorId,
          collab_type: 'barter',
          offered_amount: 0,
          terms_text: 'Separate brunch collaboration',
          items: [{ item_type: 'reel', platform: 'instagram', description: 'Brunch reel' }],
          guidelines_accepted: true,
        })
      )
      expect(secondReqRes.status).toBe(201)
      const secondReqId = Number((await secondReqRes.json()).data.request_id)
      await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${secondReqId}`, 'PATCH', creatorToken, {
          action: 'sign',
        }),
        { params: Promise.resolve({ id: String(secondReqId) }) }
      )
      await setDeadlineHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${secondReqId}/deadline`,
          'POST',
          secondBizToken,
          { deadline: futureDateIST(12) }
        ),
        { params: Promise.resolve({ id: String(secondReqId) }) }
      )
      const secondDetailBody = await (
        await getRequestDetailHandler(
          authedGetRequest(`http://localhost:3000/api/requests/${secondReqId}`, creatorToken),
          { params: Promise.resolve({ id: String(secondReqId) }) }
        )
      ).json()
      const secondIgItemId = Number(secondDetailBody.data.items[0].item_id)

      const dupCrossCampaignUrlRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${secondReqId}/submissions`,
          'POST',
          creatorToken,
          {
            item_id: secondIgItemId,
            post_url: igUrl,
          }
        ),
        { params: Promise.resolve({ id: String(secondReqId) }) }
      )
      expect(dupCrossCampaignUrlRes.status).toBe(409)

      // Cancel second campaign cleanly (no submissions exist there) -> 200 after testing reason requirement (400)
      const cancelNoReasonRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${secondReqId}`, 'PATCH', secondBizToken, {
          action: 'cancel',
        }),
        { params: Promise.resolve({ id: String(secondReqId) }) }
      )
      expect(cancelNoReasonRes.status).toBe(400)

      const cancelValidRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${secondReqId}`, 'PATCH', secondBizToken, {
          action: 'cancel',
          reason: 'Schedule conflict prior to filming',
        }),
        { params: Promise.resolve({ id: String(secondReqId) }) }
      )
      expect(cancelValidRes.status).toBe(200)
      const cancelledDetail = (
        await (
          await getRequestDetailHandler(
            authedGetRequest(`http://localhost:3000/api/requests/${secondReqId}`, creatorToken),
            { params: Promise.resolve({ id: String(secondReqId) }) }
          )
        ).json()
      ).data
      expect(cancelledDetail.status).toBe('cancelled')
      expect(cancelledDetail.contact_phone).toBeNull()

      // I. Business reviews item 1 -> revision_requested (requires note), creator resubmits SAME URL, then approve both
      const creatorReviewAttempt = await reviewSubmissionHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions/${igSubId1}`,
          'PATCH',
          creatorToken,
          { decision: 'approve' }
        ),
        { params: Promise.resolve({ id: String(requestId), submissionId: String(igSubId1) }) }
      )
      expect(creatorReviewAttempt.status).toBe(403)

      const revNoNoteRes = await reviewSubmissionHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions/${igSubId1}`,
          'PATCH',
          bizToken,
          { decision: 'revision_requested' }
        ),
        { params: Promise.resolve({ id: String(requestId), submissionId: String(igSubId1) }) }
      )
      expect(revNoNoteRes.status).toBe(400)

      const revReqRes = await reviewSubmissionHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions/${igSubId1}`,
          'PATCH',
          bizToken,
          {
            decision: 'revision_requested',
            note: 'Please add venue tag @palmeirabistro in the caption.',
          }
        ),
        { params: Promise.resolve({ id: String(requestId), submissionId: String(igSubId1) }) }
      )
      expect(revReqRes.status).toBe(200)

      // Creator can resubmit the exact same URL after revision_requested!
      const igResubmitRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          creatorToken,
          {
            item_id: igItem.item_id,
            post_url: igUrl,
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(igResubmitRes.status).toBe(201)
      const igSubId2 = Number((await igResubmitRes.json()).data.submission_id)
      expect(igSubId2).not.toBe(igSubId1)

      // Also submit YouTube item 2
      const ytSubmitRes = await submitDeliverableHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions`,
          'POST',
          creatorToken,
          {
            item_id: ytItem.item_id,
            post_url: 'https://youtu.be/goaSunsetTour1',
          }
        ),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(ytSubmitRes.status).toBe(201)
      const ytSubId = Number((await ytSubmitRes.json()).data.submission_id)

      // Approve item 1 -> still cannot complete campaign while item 2 is unapproved (409)
      const approveIgRes = await reviewSubmissionHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions/${igSubId2}`,
          'PATCH',
          bizToken,
          { decision: 'approve', note: 'Caption updated cleanly' }
        ),
        { params: Promise.resolve({ id: String(requestId), submissionId: String(igSubId2) }) }
      )
      expect(approveIgRes.status).toBe(200)

      const incompleteCompleteRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', bizToken, {
          action: 'complete',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(incompleteCompleteRes.status).toBe(409)

      // Approve item 2
      const approveYtRes = await reviewSubmissionHandler(
        authedJsonRequest(
          `http://localhost:3000/api/requests/${requestId}/submissions/${ytSubId}`,
          'PATCH',
          bizToken,
          { decision: 'approve' }
        ),
        { params: Promise.resolve({ id: String(requestId), submissionId: String(ytSubId) }) }
      )
      expect(approveYtRes.status).toBe(200)

      // Verify GET /api/requests/[id]/submissions shows all items + submissions
      const subsListRes = await getSubmissionsHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}/submissions`, creatorToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(subsListRes.status).toBe(200)
      const subsListBody = await subsListRes.json()
      expect(subsListBody.data.items.length).toBe(2)

      // J. Creator cannot complete -> 403; Business completes -> 200
      const creatorCompleteRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', creatorToken, {
          action: 'complete',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(creatorCompleteRes.status).toBe(403)

      const bizCompleteRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', bizToken, {
          action: 'complete',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(bizCompleteRes.status).toBe(200)

      // Check final timeline & list endpoint
      const timelineRes = await getTimelineHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}/timeline`, bizToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(timelineRes.status).toBe(200)
      const timelineBody = await timelineRes.json()
      const eventTypes = timelineBody.data.events.map((e: { event_type: string }) => e.event_type)
      expect(eventTypes).toEqual([
        'request_created',
        'agreement_proposed',
        'agreement_changes_requested',
        'agreement_revised',
        'agreement_signed',
        'request_accepted',
        'deadline_set',
        'deliverable_submitted',
        'deliverable_revision_requested',
        'deliverable_submitted',
        'deliverable_submitted',
        'deliverable_approved',
        'deliverable_approved',
        'campaign_completed',
      ])

      const listRes = await listRequestsHandler(
        authedGetRequest(`http://localhost:3000/api/requests?status=completed`, creatorToken)
      )
      expect(listRes.status).toBe(200)
      const listRows = (await listRes.json()).data as Array<{
        request_id: number
        contact_phone: string | null
        approved_items: number
      }>
      const listed = listRows.find((r) => r.request_id === requestId)
      expect(listed).toBeDefined()
      expect(listed!.contact_phone).toBeTruthy()
      expect(listed!.approved_items).toBe(2)

      // K. Mutual reviews succeed on completed campaign
      const bizReviewRes = await createReviewHandler(
        authedJsonRequest('http://localhost:3000/api/reviews', 'POST', bizToken, {
          request_id: requestId,
          rating: 5,
          comment: 'Delivered polished reel and YouTube Short cleanly on schedule.',
        })
      )
      expect(bizReviewRes.status).toBe(201)

      const creatorReviewRes = await createReviewHandler(
        authedJsonRequest('http://localhost:3000/api/reviews', 'POST', creatorToken, {
          request_id: requestId,
          rating: 5,
          comment: 'Smooth negotiation and prompt approvals.',
        })
      )
      expect(creatorReviewRes.status).toBe(201)
    })

    it('supports creator rejection of pending agreement and hides contact phone', async () => {
      const createRes = await createRequestHandler(
        authedJsonRequest('http://localhost:3000/api/requests', 'POST', secondBizToken, {
          creator_id: creatorId,
          collab_type: 'hybrid',
          offered_amount: 5000,
          offer_details: 'Rs 5000 + complimentary spa pass',
          terms_text: 'Standard hybrid deliverable terms.',
          items: [{ item_type: 'post', platform: 'instagram', description: 'Carousel review post' }],
          guidelines_accepted: true,
        })
      )
      expect(createRes.status).toBe(201)
      const requestId = Number((await createRes.json()).data.request_id)

      const bizRejectRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', secondBizToken, {
          action: 'reject',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(bizRejectRes.status).toBe(403)

      const creatorRejectRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', creatorToken, {
          action: 'reject',
          note: 'Dates conflict with travel',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(creatorRejectRes.status).toBe(200)

      // Cannot sign after rejection -> 409
      const signRejectedRes = await patchRequestHandler(
        authedJsonRequest(`http://localhost:3000/api/requests/${requestId}`, 'PATCH', creatorToken, {
          action: 'sign',
        }),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(signRejectedRes.status).toBe(409)

      const detailRes = await getRequestDetailHandler(
        authedGetRequest(`http://localhost:3000/api/requests/${requestId}`, creatorToken),
        { params: Promise.resolve({ id: String(requestId) }) }
      )
      expect(detailRes.status).toBe(200)
      const detail = (await detailRes.json()).data
      expect(detail.status).toBe('rejected')
      expect(detail.contact_phone).toBeNull()
    })
  })
})
