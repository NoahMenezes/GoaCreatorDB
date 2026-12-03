export const dynamic = 'force-dynamic'
import { NextResponse } from 'next/server'
import { query } from '@/lib/db'
import { requireAuth } from '@/lib/api-auth'

interface ComputedNotification {
  id: string
  type: string
  request_id?: number
  title: string
  message: string
  created_at: string
  link: string
  is_read: boolean
  severity?: 'info' | 'warning' | 'danger'
}

// Computed notifications feed (GET-only, no notifications table per design doc §11.1)
export async function GET(request: Request) {
  const auth = await requireAuth(request)
  if (auth instanceof Response) return auth

  const userId = Number(auth.user.user_id)
  const role = auth.role

  try {
    const notifications: ComputedNotification[] = []

    if (role === 'creator') {
      const [progRes, revSubsRes, revRes, dispRes, sancRes] = await Promise.all([
        query(
          `SELECT
             vp.request_id,
             vp.status,
             vp.agreement_status,
             vp.agreement_version,
             vp.deadline,
             vp.is_overdue,
             vp.can_escalate_missing_deadline,
             vp.can_escalate_unreviewed_submission,
             vp.request_sent_at,
             vp.terms_proposed_at,
             vp.agreement_signed_at,
             vp.deadline_set_at,
             vp.completed_at,
             vp.business_is_restricted,
             b.business_name
           FROM v_campaign_progress vp
           JOIN businesses b ON vp.business_id = b.business_id
           JOIN creators c ON vp.creator_id = c.creator_id
           WHERE c.user_id = $1
           ORDER BY vp.request_sent_at DESC
           LIMIT 30`,
          [userId]
        ),
        query(
          `SELECT
             ds.submission_id,
             ds.request_id,
             ds.reviewed_at,
             ds.reviewer_note,
             b.business_name
           FROM deliverable_submissions ds
           JOIN collaboration_requests cr ON ds.request_id = cr.request_id
           JOIN businesses b ON cr.business_id = b.business_id
           JOIN creators c ON cr.creator_id = c.creator_id
           WHERE c.user_id = $1
             AND ds.status = 'revision_requested'
             AND cr.status = 'accepted'
           ORDER BY ds.reviewed_at DESC
           LIMIT 15`,
          [userId]
        ),
        query(
          `SELECT r.review_id, r.rating, r.created_at, b.business_name
           FROM reviews r
           JOIN collaboration_requests cr ON r.request_id = cr.request_id
           JOIN businesses b ON cr.business_id = b.business_id
           WHERE r.reviewee_id = $1
           ORDER BY r.created_at DESC
           LIMIT 10`,
          [userId]
        ),
        query(
          `SELECT
             d.dispute_id,
             d.request_id,
             d.status,
             d.outcome,
             d.raised_by,
             d.respondent_id,
             d.respondent_responded_at,
             d.raised_at,
             d.resolved_at,
             b.business_name
           FROM disputes d
           JOIN collaboration_requests cr ON d.request_id = cr.request_id
           JOIN businesses b ON cr.business_id = b.business_id
           WHERE d.raised_by = $1 OR d.respondent_id = $1
           ORDER BY COALESCE(d.resolved_at, d.raised_at) DESC
           LIMIT 15`,
          [userId]
        ),
        query(
          `SELECT sanction_id, sanction_type, reason, penalty_amount, penalty_status, created_at
           FROM sanctions
           WHERE user_id = $1 AND lifted_at IS NULL
           ORDER BY created_at DESC
           LIMIT 10`,
          [userId]
        ),
      ])

      for (const r of progRes.rows) {
        if (r.status === 'pending' && r.agreement_status === 'proposed') {
          notifications.push({
            id: `cr-sign-${r.request_id}-v${r.agreement_version}`,
            type: 'agreement_awaiting_signature',
            request_id: r.request_id,
            title: 'Agreement Awaiting Your Signature',
            message: `${r.business_name} sent agreement v${r.agreement_version} for review and signature.`,
            created_at: r.terms_proposed_at || r.request_sent_at,
            link: `/creator/requests/${r.request_id}`,
            is_read: false,
            severity: 'info',
          })
        }
        if (r.status === 'accepted' && r.deadline && r.deadline_set_at) {
          notifications.push({
            id: `cr-dl-${r.request_id}`,
            type: 'deadline_set',
            request_id: r.request_id,
            title: 'Campaign Deadline Set',
            message: `${r.business_name} set the delivery deadline to ${r.deadline}.`,
            created_at: r.deadline_set_at,
            link: `/creator/requests/${r.request_id}`,
            is_read: false,
          })
        }
        if (r.can_escalate_missing_deadline) {
          notifications.push({
            id: `cr-esc-dl-${r.request_id}`,
            type: 'missing_deadline_escalation',
            request_id: r.request_id,
            title: 'No Deadline After 7 Days',
            message: `${r.business_name} has not set a deadline 7+ days after signing. You may escalate to admin.`,
            created_at: r.agreement_signed_at || r.request_sent_at,
            link: `/creator/requests/${r.request_id}`,
            is_read: false,
            severity: 'warning',
          })
        }
        if (r.can_escalate_unreviewed_submission) {
          notifications.push({
            id: `cr-esc-rev-${r.request_id}`,
            type: 'unreviewed_submission_escalation',
            request_id: r.request_id,
            title: 'Deliverable Awaiting Review 7+ Days',
            message: `Your submission for ${r.business_name} has waited over 7 days for review. You may escalate to admin.`,
            created_at: r.request_sent_at,
            link: `/creator/requests/${r.request_id}`,
            is_read: false,
            severity: 'warning',
          })
        }
        if (r.is_overdue) {
          notifications.push({
            id: `cr-overdue-${r.request_id}`,
            type: 'campaign_overdue',
            request_id: r.request_id,
            title: 'Campaign Past Deadline',
            message: `Campaign with ${r.business_name} is past its ${r.deadline} deadline.`,
            created_at: r.deadline_set_at || r.request_sent_at,
            link: `/creator/requests/${r.request_id}`,
            is_read: false,
            severity: 'warning',
          })
        }
        if (r.business_is_restricted && (r.status === 'pending' || r.status === 'accepted')) {
          notifications.push({
            id: `cr-blocked-${r.request_id}`,
            type: 'counterparty_restricted',
            request_id: r.request_id,
            title: 'Counterparty Account Restricted',
            message: `${r.business_name} is currently restricted. You can cancel this campaign without fault.`,
            created_at: r.request_sent_at,
            link: `/creator/requests/${r.request_id}`,
            is_read: false,
            severity: 'danger',
          })
        }
        if (r.status === 'completed') {
          notifications.push({
            id: `cr-done-${r.request_id}`,
            type: 'collaboration_completed',
            request_id: r.request_id,
            title: 'Campaign Completed',
            message: `Campaign with ${r.business_name} is completed. Leave a review!`,
            created_at: r.completed_at || r.request_sent_at,
            link: `/creator/requests/${r.request_id}`,
            is_read: true,
          })
        }
      }

      for (const s of revSubsRes.rows) {
        notifications.push({
          id: `cr-revreq-${s.submission_id}`,
          type: 'revision_requested',
          request_id: s.request_id,
          title: 'Deliverable Revision Requested',
          message: `${s.business_name} requested changes: ${s.reviewer_note}`,
          created_at: s.reviewed_at,
          link: `/creator/requests/${s.request_id}`,
          is_read: false,
          severity: 'warning',
        })
      }

      for (const d of dispRes.rows) {
        if (d.status === 'open') {
          const awaitingMe = d.respondent_id === userId && !d.respondent_responded_at
          notifications.push({
            id: `cr-disp-${d.dispute_id}`,
            type: awaitingMe ? 'dispute_awaiting_response' : 'dispute_opened',
            request_id: d.request_id,
            title: awaitingMe ? 'Dispute Awaiting Your Response (72h SLA)' : 'Dispute Open',
            message: awaitingMe
              ? `${d.business_name} raised a dispute on campaign #${d.request_id}. Submit your statement within 72 hours.`
              : `Dispute #${d.dispute_id} on campaign #${d.request_id} (${d.business_name}) is under review.`,
            created_at: d.raised_at,
            link: `/creator/requests/${d.request_id}`,
            is_read: false,
            severity: awaitingMe ? 'danger' : 'warning',
          })
        } else {
          notifications.push({
            id: `cr-disp-res-${d.dispute_id}`,
            type: 'dispute_resolved',
            request_id: d.request_id,
            title: 'Dispute Resolved',
            message: `Dispute #${d.dispute_id} with ${d.business_name} resolved (${d.outcome}).`,
            created_at: d.resolved_at || d.raised_at,
            link: `/creator/requests/${d.request_id}`,
            is_read: false,
          })
        }
      }

      for (const s of sancRes.rows) {
        notifications.push({
          id: `sanc-${s.sanction_id}`,
          type: 'sanction_notice',
          title: s.sanction_type === 'penalty' ? 'Unpaid Platform Penalty' : 'Account Warning Notice',
          message:
            s.sanction_type === 'penalty'
              ? `Penalty of INR ${s.penalty_amount} (${s.penalty_status}): ${s.reason}`
              : s.reason,
          created_at: s.created_at,
          link: '/creator/dashboard',
          is_read: false,
          severity: 'danger',
        })
      }

      for (const rev of revRes.rows) {
        notifications.push({
          id: `rev-${rev.review_id}`,
          type: 'review_received',
          title: 'New Review Received',
          message: `You received a ${rev.rating}-star review from ${rev.business_name}.`,
          created_at: rev.created_at,
          link: '/creator/reviews',
          is_read: false,
        })
      }
    } else if (role === 'business') {
      const [progRes, pendingSubsRes, revRes, dispRes, sancRes] = await Promise.all([
        query(
          `SELECT
             vp.request_id,
             vp.status,
             vp.agreement_status,
             vp.agreement_version,
             vp.deadline,
             vp.is_overdue,
             vp.request_sent_at,
             vp.terms_proposed_at,
             vp.agreement_signed_at,
             vp.rejected_at,
             vp.completed_at,
             vp.creator_is_restricted,
             c.full_name AS creator_name
           FROM v_campaign_progress vp
           JOIN businesses b ON vp.business_id = b.business_id
           JOIN creators c ON vp.creator_id = c.creator_id
           WHERE b.user_id = $1
           ORDER BY vp.request_sent_at DESC
           LIMIT 30`,
          [userId]
        ),
        query(
          `SELECT
             ds.submission_id,
             ds.request_id,
             ds.submitted_at,
             c.full_name AS creator_name
           FROM deliverable_submissions ds
           JOIN collaboration_requests cr ON ds.request_id = cr.request_id
           JOIN businesses b ON cr.business_id = b.business_id
           JOIN creators c ON cr.creator_id = c.creator_id
           WHERE b.user_id = $1
             AND ds.status = 'submitted'
             AND cr.status = 'accepted'
           ORDER BY ds.submitted_at DESC
           LIMIT 15`,
          [userId]
        ),
        query(
          `SELECT r.review_id, r.rating, r.created_at, c.full_name AS creator_name
           FROM reviews r
           JOIN collaboration_requests cr ON r.request_id = cr.request_id
           JOIN creators c ON cr.creator_id = c.creator_id
           WHERE r.reviewee_id = $1
           ORDER BY r.created_at DESC
           LIMIT 10`,
          [userId]
        ),
        query(
          `SELECT
             d.dispute_id,
             d.request_id,
             d.status,
             d.outcome,
             d.raised_by,
             d.respondent_id,
             d.respondent_responded_at,
             d.raised_at,
             d.resolved_at,
             c.full_name AS creator_name
           FROM disputes d
           JOIN collaboration_requests cr ON d.request_id = cr.request_id
           JOIN creators c ON cr.creator_id = c.creator_id
           WHERE d.raised_by = $1 OR d.respondent_id = $1
           ORDER BY COALESCE(d.resolved_at, d.raised_at) DESC
           LIMIT 15`,
          [userId]
        ),
        query(
          `SELECT sanction_id, sanction_type, reason, penalty_amount, penalty_status, created_at
           FROM sanctions
           WHERE user_id = $1 AND lifted_at IS NULL
           ORDER BY created_at DESC
           LIMIT 10`,
          [userId]
        ),
      ])

      for (const r of progRes.rows) {
        if (r.status === 'pending' && r.agreement_status === 'changes_requested') {
          notifications.push({
            id: `biz-chg-${r.request_id}-v${r.agreement_version}`,
            type: 'changes_requested',
            request_id: r.request_id,
            title: 'Agreement Changes Requested',
            message: `${r.creator_name} requested changes to agreement v${r.agreement_version}. Revise terms to proceed.`,
            created_at: r.terms_proposed_at || r.request_sent_at,
            link: `/business/requests/${r.request_id}`,
            is_read: false,
            severity: 'warning',
          })
        }
        if (r.status === 'accepted' && !r.deadline) {
          notifications.push({
            id: `biz-need-dl-${r.request_id}`,
            type: 'request_accepted',
            request_id: r.request_id,
            title: 'Agreement Signed — Set Deadline',
            message: `${r.creator_name} signed the agreement. Set a campaign deadline to unlock submissions.`,
            created_at: r.agreement_signed_at || r.request_sent_at,
            link: `/business/requests/${r.request_id}`,
            is_read: false,
            severity: 'info',
          })
        }
        if (r.status === 'rejected') {
          notifications.push({
            id: `biz-rej-${r.request_id}`,
            type: 'request_declined',
            request_id: r.request_id,
            title: 'Request Declined',
            message: `${r.creator_name} declined your collaboration proposal.`,
            created_at: r.rejected_at || r.request_sent_at,
            link: `/business/requests/${r.request_id}`,
            is_read: true,
          })
        }
        if (r.is_overdue) {
          notifications.push({
            id: `biz-overdue-${r.request_id}`,
            type: 'campaign_overdue',
            request_id: r.request_id,
            title: 'Campaign Overdue',
            message: `Campaign with ${r.creator_name} passed its ${r.deadline} deadline.`,
            created_at: r.request_sent_at,
            link: `/business/requests/${r.request_id}`,
            is_read: false,
            severity: 'warning',
          })
        }
        if (r.creator_is_restricted && (r.status === 'pending' || r.status === 'accepted')) {
          notifications.push({
            id: `biz-blocked-${r.request_id}`,
            type: 'counterparty_restricted',
            request_id: r.request_id,
            title: 'Counterparty Account Restricted',
            message: `${r.creator_name} is currently restricted. You can cancel this campaign without fault.`,
            created_at: r.request_sent_at,
            link: `/business/requests/${r.request_id}`,
            is_read: false,
            severity: 'danger',
          })
        }
        if (r.status === 'completed') {
          notifications.push({
            id: `biz-done-${r.request_id}`,
            type: 'collaboration_completed',
            request_id: r.request_id,
            title: 'Campaign Completed',
            message: `Campaign with ${r.creator_name} is marked completed.`,
            created_at: r.completed_at || r.request_sent_at,
            link: `/business/requests/${r.request_id}`,
            is_read: true,
          })
        }
      }

      for (const s of pendingSubsRes.rows) {
        notifications.push({
          id: `biz-sub-${s.submission_id}`,
          type: 'submission_awaiting_review',
          request_id: s.request_id,
          title: 'Submission Awaiting Review',
          message: `${s.creator_name} submitted a deliverable link for campaign #${s.request_id}.`,
          created_at: s.submitted_at,
          link: `/business/requests/${s.request_id}`,
          is_read: false,
          severity: 'info',
        })
      }

      for (const d of dispRes.rows) {
        if (d.status === 'open') {
          const awaitingMe = d.respondent_id === userId && !d.respondent_responded_at
          notifications.push({
            id: `biz-disp-${d.dispute_id}`,
            type: awaitingMe ? 'dispute_awaiting_response' : 'dispute_opened',
            request_id: d.request_id,
            title: awaitingMe ? 'Dispute Awaiting Your Response (72h SLA)' : 'Dispute Open',
            message: awaitingMe
              ? `${d.creator_name} raised a dispute on campaign #${d.request_id}. Reply within 72 hours.`
              : `Dispute #${d.dispute_id} on campaign #${d.request_id} (${d.creator_name}) is open.`,
            created_at: d.raised_at,
            link: `/business/requests/${d.request_id}`,
            is_read: false,
            severity: awaitingMe ? 'danger' : 'warning',
          })
        } else {
          notifications.push({
            id: `biz-disp-res-${d.dispute_id}`,
            type: 'dispute_resolved',
            request_id: d.request_id,
            title: 'Dispute Resolved',
            message: `Dispute #${d.dispute_id} with ${d.creator_name} resolved (${d.outcome}).`,
            created_at: d.resolved_at || d.raised_at,
            link: `/business/requests/${d.request_id}`,
            is_read: false,
          })
        }
      }

      for (const s of sancRes.rows) {
        notifications.push({
          id: `biz-sanc-${s.sanction_id}`,
          type: 'sanction_notice',
          title: s.sanction_type === 'penalty' ? 'Unpaid Platform Penalty' : 'Account Warning Notice',
          message:
            s.sanction_type === 'penalty'
              ? `Penalty of INR ${s.penalty_amount} (${s.penalty_status}): ${s.reason}`
              : s.reason,
          created_at: s.created_at,
          link: '/business/dashboard',
          is_read: false,
          severity: 'danger',
        })
      }

      for (const rev of revRes.rows) {
        notifications.push({
          id: `biz-rev-${rev.review_id}`,
          type: 'review_received',
          title: 'New Review Received',
          message: `You received a ${rev.rating}-star review from ${rev.creator_name}.`,
          created_at: rev.created_at,
          link: '/business/reviews',
          is_read: false,
        })
      }
    } else if (role === 'admin') {
      const [dispRes, flaggedRes] = await Promise.all([
        query(
          `SELECT dispute_id, request_id, raised_at, respondent_responded_at
           FROM disputes
           WHERE status = 'open'
           ORDER BY raised_at ASC
           LIMIT 15`
        ),
        query(
          `SELECT user_id, email, guilty_count, created_at
           FROM v_user_standing
           JOIN users USING (user_id, email, role)
           WHERE needs_sanction_review = true
           LIMIT 15`
        ),
      ])

      for (const d of dispRes.rows) {
        notifications.push({
          id: `adm-disp-${d.dispute_id}`,
          type: 'dispute_opened',
          request_id: d.request_id,
          title: 'Open Campaign Dispute',
          message: `Dispute #${d.dispute_id} on campaign #${d.request_id} (${d.respondent_responded_at ? 'ready for arbitration' : 'awaiting response / 72h window'
            }).`,
          created_at: d.raised_at,
          link: `/admin/disputes/${d.dispute_id}`,
          is_read: false,
          severity: 'warning',
        })
      }

      for (const f of flaggedRes.rows) {
        notifications.push({
          id: `adm-flag-${f.user_id}`,
          type: 'sanction_notice',
          title: 'User Flagged for Sanction Review',
          message: `${f.email} has reached ${f.guilty_count} guilty findings and awaits admin sanction review.`,
          created_at: f.created_at,
          link: '/admin/sanctions',
          is_read: false,
          severity: 'danger',
        })
      }
    }

    notifications.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    )

    return NextResponse.json({
      success: true,
      data: notifications,
    })
  } catch (err) {
    console.error('Failed to load notifications:', err)
    return NextResponse.json(
      { success: false, error: 'Failed to load notifications' },
      { status: 500 }
    )
  }
}

export async function PATCH() {
  return NextResponse.json({
    success: true,
    message: 'Notifications updated',
  })
}
