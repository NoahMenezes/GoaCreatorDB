export const GUIDELINES_VERSION = '2026-12-v1'

export const DEFAULT_CAMPAIGN_TERMS_TEMPLATE =
  '1. Deliverables listed above will be produced as original content and submitted as live HTTPS Instagram/YouTube links before the post-signature IST deadline.\n' +
  '2. Revisions requested with written notes will be addressed promptly.\n' +
  '3. Compensation is governed by the agreed collab type and INR amount; payout settlement occurs directly off-platform upon completion.\n' +
  '4. Both parties agree to abide by GoaConnect Collaboration Guidelines (v2026-12-v1), including the 72-hour dispute response window.'

export type CampaignStatus =
  | 'pending'
  | 'accepted'
  | 'disputed'
  | 'completed'
  | 'rejected'
  | 'cancelled'

export type AgreementStatus =
  | 'proposed'
  | 'changes_requested'
  | 'signed'
  | 'superseded'

export interface CampaignStage {
  key: string
  label: string
  timestamp: string | null
}

export interface CampaignSummaryLike {
  request_id: number
  status: CampaignStatus | string
  agreement_status?: AgreementStatus | string | null
  agreement_version?: number | null
  business_signed_at?: string | null
  creator_signed_at?: string | null
  deadline?: string | null
  deadline_set_at?: string | null
  work_submitted_at?: string | null
  work_approved_at?: string | null
  completed_at?: string | null
  total_items?: number | null
  submitted_items?: number | null
  approved_items?: number | null
  revision_requested_items?: number | null
  open_disputes?: number | null
  awaiting_dispute_respondent_id?: number | null
  is_overdue?: boolean | null
  can_escalate_missing_deadline?: boolean | null
  can_escalate_unreviewed_submission?: boolean | null
  business_is_restricted?: boolean | null
  creator_is_restricted?: boolean | null
}

export const CAMPAIGN_STAGE_LABELS = [
  'Request sent',
  'Terms proposed',
  'Agreement signed',
  'Deadline set',
  'Work submitted',
  'Work approved',
  'Completed',
] as const

export function getTodayIstDateString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

export function getTomorrowIstDateString(): string {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(tomorrow)
}

export function formatIstDate(value: string | null | undefined): string {
  if (!value) return 'Not set'
  const dateObj = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T12:00:00+05:30`)
    : new Date(value)
  if (Number.isNaN(dateObj.getTime())) return value
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(dateObj)
}

export function formatIstDateTime(value: string | null | undefined): string {
  if (!value) return 'Pending'
  const dateObj = new Date(value)
  if (Number.isNaN(dateObj.getTime())) return value
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(dateObj)
}

export function formatDeadlineCountdown(deadline: string | null | undefined): {
  label: string
  tone: 'neutral' | 'warning' | 'danger' | 'success'
  daysRemaining: number | null
} {
  if (!deadline) {
    return { label: 'Deadline not set', tone: 'neutral', daysRemaining: null }
  }
  const todayStr = getTodayIstDateString()
  const todayUtc = Date.parse(`${todayStr}T00:00:00Z`)
  const targetUtc = Date.parse(`${deadline.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(todayUtc) || Number.isNaN(targetUtc)) {
    return { label: deadline, tone: 'neutral', daysRemaining: null }
  }
  const diffDays = Math.round((targetUtc - todayUtc) / 86400000)
  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays)
    return {
      label: `Overdue by ${overdueDays} day${overdueDays === 1 ? '' : 's'}`,
      tone: 'danger',
      daysRemaining: diffDays,
    }
  }
  if (diffDays === 0) {
    return { label: 'Due today (ends 23:59 IST)', tone: 'warning', daysRemaining: 0 }
  }
  if (diffDays <= 2) {
    return {
      label: `${diffDays} day${diffDays === 1 ? '' : 's'} left`,
      tone: 'warning',
      daysRemaining: diffDays,
    }
  }
  return {
    label: `${diffDays} days remaining`,
    tone: 'success',
    daysRemaining: diffDays,
  }
}

export function formatHoursCountdown(dueIso: string | null | undefined): {
  label: string
  expired: boolean
} {
  if (!dueIso) return { label: '72h SLA window', expired: false }
  const dueMs = new Date(dueIso).getTime()
  const diffMs = dueMs - Date.now()
  if (diffMs <= 0) {
    return { label: '72h response window elapsed', expired: true }
  }
  const hours = Math.floor(diffMs / 3600000)
  const minutes = Math.floor((diffMs % 3600000) / 60000)
  return {
    label: `${hours}h ${minutes}m remaining to respond`,
    expired: false,
  }
}

export function validateDeliverableUrl(
  platform: string,
  rawUrl: string
): { valid: boolean; error?: string } {
  const url = rawUrl.trim()
  if (!url) {
    return { valid: false, error: 'Enter the live post URL.' }
  }
  if (!url.startsWith('https://')) {
    return { valid: false, error: 'URL must start with https://' }
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { valid: false, error: 'Enter a valid URL.' }
  }
  const host = parsed.hostname.toLowerCase()
  if (platform === 'instagram') {
    const ok = host === 'instagram.com' || host.endsWith('.instagram.com')
    if (!ok || parsed.pathname.length < 2) {
      return {
        valid: false,
        error: 'Instagram deliverables require an instagram.com HTTPS post/reel link.',
      }
    }
  } else if (platform === 'youtube') {
    const ok =
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be'
    if (!ok || parsed.pathname.length < 2) {
      return {
        valid: false,
        error: 'YouTube deliverables require a youtube.com or youtu.be HTTPS video link.',
      }
    }
  }
  return { valid: true }
}

export function validateHttpsUrl(rawUrl: string): boolean {
  const url = rawUrl.trim()
  if (!url.startsWith('https://')) return false
  try {
    const u = new URL(url)
    return u.hostname.includes('.')
  } catch {
    return false
  }
}

export function formatCurrencyInr(collabType: string, amount: number | null | undefined): string {
  if (collabType === 'barter') return 'Barter Experience'
  const val = `₹${Number(amount || 0).toLocaleString('en-IN')}`
  return collabType === 'hybrid' ? `${val} + Barter` : val
}

export function computeCampaignProgress(item: CampaignSummaryLike): {
  completedStages: number
  currentLabel: string
} {
  if (item.status === 'completed') {
    return { completedStages: 7, currentLabel: 'Completed' }
  }
  const totalItems = Number(item.total_items || 0)
  const approvedItems = Number(item.approved_items || 0)
  const submittedItems = Number(item.submitted_items || 0)

  if (totalItems > 0 && approvedItems >= totalItems) {
    return { completedStages: 6, currentLabel: 'Work approved' }
  }
  if (item.work_submitted_at || submittedItems > 0 || approvedItems > 0) {
    return { completedStages: 5, currentLabel: 'Work submitted' }
  }
  if (item.deadline || item.deadline_set_at) {
    return { completedStages: 4, currentLabel: 'Deadline set' }
  }
  if (item.creator_signed_at || item.agreement_status === 'signed' || item.status === 'accepted' || item.status === 'disputed') {
    return { completedStages: 3, currentLabel: 'Agreement signed' }
  }
  if (item.agreement_status === 'changes_requested' || item.agreement_status === 'proposed') {
    return {
      completedStages: 2,
      currentLabel: item.agreement_status === 'changes_requested' ? 'Changes requested' : 'Terms proposed',
    }
  }
  return { completedStages: 1, currentLabel: 'Request sent' }
}

export function getCampaignActionNeeded(
  item: CampaignSummaryLike,
  role: 'creator' | 'business',
  currentUserId?: number
): { label: string; tone: 'warning' | 'danger' | 'info' } | null {
  if (item.status === 'completed' || item.status === 'rejected' || item.status === 'cancelled') {
    return null
  }

  if (item.status === 'disputed') {
    if (currentUserId && item.awaiting_dispute_respondent_id === currentUserId) {
      return { label: 'Reply to Dispute (72h)', tone: 'danger' }
    }
    return { label: 'Dispute Open', tone: 'warning' }
  }

  const totalItems = Number(item.total_items || 0)
  const submittedItems = Number(item.submitted_items || 0)
  const approvedItems = Number(item.approved_items || 0)
  const revItems = Number(item.revision_requested_items || 0)

  if (role === 'creator') {
    if (item.business_is_restricted && (item.status === 'pending' || item.status === 'accepted')) {
      return { label: 'Partner Restricted', tone: 'danger' }
    }
    if (item.status === 'pending' && item.agreement_status === 'proposed') {
      return { label: 'Sign Agreement', tone: 'warning' }
    }
    if (item.status === 'accepted') {
      if (item.can_escalate_missing_deadline || item.can_escalate_unreviewed_submission) {
        return { label: 'Can Escalate (7d+)', tone: 'warning' }
      }
      if (revItems > 0) {
        return { label: 'Revision Needed', tone: 'danger' }
      }
      if (item.deadline && submittedItems + approvedItems < totalItems) {
        return { label: 'Submit Deliverables', tone: 'info' }
      }
    }
  } else {
    if (item.creator_is_restricted && (item.status === 'pending' || item.status === 'accepted')) {
      return { label: 'Creator Restricted', tone: 'danger' }
    }
    if (item.status === 'pending' && item.agreement_status === 'changes_requested') {
      return { label: 'Revise Agreement', tone: 'warning' }
    }
    if (item.status === 'accepted') {
      if (!item.deadline) {
        return { label: 'Set Deadline', tone: 'warning' }
      }
      if (submittedItems > 0) {
        return { label: `Review ${submittedItems} Submission${submittedItems > 1 ? 's' : ''}`, tone: 'info' }
      }
      if (totalItems > 0 && approvedItems === totalItems) {
        return { label: 'Ready to Complete', tone: 'info' }
      }
    }
  }

  return null
}

export function getStatusBadgeStyles(status: string): {
  label: string
  className: string
} {
  switch (status) {
    case 'pending':
      return {
        label: 'Pending Agreement',
        className: 'border-border text-muted-foreground bg-muted/40',
      }
    case 'accepted':
      return {
        label: 'Active Campaign',
        className: 'border-primary/40 text-primary bg-primary/10',
      }
    case 'disputed':
      return {
        label: 'Disputed (Frozen)',
        className: 'border-destructive text-destructive bg-destructive/10',
      }
    case 'completed':
      return {
        label: 'Completed',
        className: 'border-primary text-primary bg-primary/10',
      }
    case 'rejected':
      return {
        label: 'Declined',
        className: 'border-destructive/40 text-destructive bg-destructive/5',
      }
    case 'cancelled':
      return {
        label: 'Cancelled',
        className: 'border-border text-muted-foreground bg-muted',
      }
    default:
      return {
        label: status.toUpperCase(),
        className: 'border-border text-muted-foreground bg-background',
      }
  }
}
