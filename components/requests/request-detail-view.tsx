'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
    AlertCircle,
    AlertTriangle,
    ArrowLeft,
    Calendar,
    CheckCircle2,
    FileText,
    Gavel,
    Loader2,
    MapPin,
    MessageSquare,
    Phone,
    ShieldAlert,
    Star,
    X,
} from 'lucide-react'
import {
    CampaignStage,
    formatCurrencyInr,
    formatDeadlineCountdown,
    formatIstDate,
    getStatusBadgeStyles,
    getTomorrowIstDateString,
} from '@/lib/campaign-ui'
import { CampaignTimeline } from '@/components/requests/campaign-timeline'
import {
    AgreementVersion,
    CampaignAgreementPanel,
} from '@/components/requests/campaign-agreement-panel'
import {
    CampaignDeliverableItem,
    CampaignDeliverablesPanel,
} from '@/components/requests/campaign-deliverables-panel'
import {
    CampaignActivityLog,
    CampaignEventRow,
    CampaignDisputePanel,
    DisputeRecord,
} from '@/components/requests/campaign-dispute-and-log'

export interface RequestReview {
    review_id: number
    request_id: number
    reviewer_id: number
    reviewee_id: number
    rating: number
    comment: string | null
    created_at: string
    reviewer_role?: string
}

export interface ManagedRequestDetail {
    request_id: number
    business_id: number
    creator_id: number
    collab_type: 'paid' | 'barter' | 'hybrid'
    offered_amount: number
    offer_details: string | null
    deliverables: string | null
    message: string | null
    status: 'pending' | 'accepted' | 'disputed' | 'rejected' | 'completed' | 'cancelled'
    requested_at: string
    responded_at: string | null
    deadline: string | null
    business_name: string
    industry?: string
    contact_phone?: string | null
    business_instagram?: string | null
    business_area?: string | null
    business_taluka?: string | null
    business_district?: string | null
    creator_name: string
    creator_instagram?: string | null
    creator_primary_category?: string | null
    creator_area?: string | null
    creator_taluka?: string | null
    creator_district?: string | null
    business_user_id: number
    creator_user_id: number
    business_is_restricted?: boolean | null
    creator_is_restricted?: boolean | null
    is_overdue?: boolean | null
    can_escalate_missing_deadline?: boolean | null
    can_escalate_unreviewed_submission?: boolean | null
    has_open_dispute?: boolean | null
    total_items?: number | null
    approved_items?: number | null
    submitted_items?: number | null
    revision_requested_items?: number | null
    agreement_status?: string | null
    agreement_version?: number | null
    business_signed_at?: string | null
    creator_signed_at?: string | null
    deadline_set_at?: string | null
    work_submitted_at?: string | null
    work_approved_at?: string | null
    completed_at?: string | null
    current_agreement: AgreementVersion | null
    agreements: AgreementVersion[]
    items: CampaignDeliverableItem[]
    submissions: unknown[]
    timeline: CampaignEventRow[]
    stages: CampaignStage[]
    disputes: DisputeRecord[]
    active_dispute: DisputeRecord | null
    reviews: RequestReview[]
}

interface UserAuth {
    authenticated: boolean
    user?: {
        user_id: number
        email: string
        role: 'business' | 'creator' | 'admin'
    }
}

export function RequestDetailView({
    requestId,
    backHref,
}: {
    requestId: number | string
    backHref?: string
}) {
    const [request, setRequest] = useState<ManagedRequestDetail | null>(null)
    const [auth, setAuth] = useState<UserAuth | null>(null)
    const [loading, setLoading] = useState(true)
    const [notFound, setNotFound] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const [actionLoading, setActionLoading] = useState(false)
    const [actionError, setActionError] = useState<string | null>(null)
    const [actionSuccess, setActionSuccess] = useState<string | null>(null)

    // Deadline setter state
    const [deadlineInput, setDeadlineInput] = useState(getTomorrowIstDateString())
    const [deadlineBusy, setDeadlineBusy] = useState(false)

    // Cancel / cancel_due_to_block modal state
    const [cancelModalMode, setCancelModalMode] = useState<'cancel' | 'cancel_due_to_block' | null>(
        null
    )
    const [cancelReason, setCancelReason] = useState('')

    // Raise dispute modal state (supports 7-day escalation pre-fill)
    const [raiseDisputeOpen, setRaiseDisputeOpen] = useState(false)
    const [disputePrefillReason, setDisputePrefillReason] = useState('')

    // Review form state
    const [rating, setRating] = useState<number>(5)
    const [hoverRating, setHoverRating] = useState<number>(0)
    const [reviewComment, setReviewComment] = useState('')
    const [reviewSubmitting, setReviewSubmitting] = useState(false)
    const [reviewSuccess, setReviewSuccess] = useState(false)
    const [reviewError, setReviewError] = useState<string | null>(null)

    const loadData = useCallback(async () => {
        setLoading(true)
        setError(null)
        setNotFound(false)
        try {
            const [authRes, reqRes] = await Promise.all([
                fetch('/api/auth/me', { credentials: 'include' }),
                fetch(`/api/requests/${requestId}`, { credentials: 'include' }),
            ])

            if (authRes.ok) {
                setAuth(await authRes.json())
            }
            if (reqRes.status === 404) {
                setNotFound(true)
                return
            }

            const data = await reqRes.json()
            if (!reqRes.ok || !data.success) {
                throw new Error(data.error || 'Failed to load campaign details')
            }
            setRequest(data.data)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Error loading campaign')
        } finally {
            setLoading(false)
        }
    }, [requestId])

    useEffect(() => {
        loadData()
    }, [loadData])

    const handleMutated = async (msg: string) => {
        setActionError(null)
        setActionSuccess(msg)
        await loadData()
    }

    const handleSetDeadline = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!deadlineInput) return
        setDeadlineBusy(true)
        setActionError(null)
        setActionSuccess(null)
        try {
            const res = await fetch(`/api/requests/${requestId}/deadline`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ deadline: deadlineInput }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to set deadline')
            }
            await handleMutated(`Delivery deadline locked to ${formatIstDate(deadlineInput)} (Asia/Kolkata).`)
        } catch (err) {
            setActionError(err instanceof Error ? err.message : 'Unable to set deadline')
        } finally {
            setDeadlineBusy(false)
        }
    }

    const handleCompleteCampaign = async () => {
        setActionLoading(true)
        setActionError(null)
        setActionSuccess(null)
        try {
            const res = await fetch(`/api/requests/${requestId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ action: 'complete' }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to complete campaign')
            }
            await handleMutated('Campaign marked completed. Verified reviews are now unlocked!')
        } catch (err) {
            setActionError(err instanceof Error ? err.message : 'Completion failed')
        } finally {
            setActionLoading(false)
        }
    }

    const handleCancelSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!cancelModalMode) return

        const isAcceptedOrBlock =
            request?.status === 'accepted' || cancelModalMode === 'cancel_due_to_block'
        if (isAcceptedOrBlock && !cancelReason.trim()) {
            setActionError('A cancellation reason is required.')
            return
        }

        setActionLoading(true)
        setActionError(null)
        setActionSuccess(null)
        try {
            const res = await fetch(`/api/requests/${requestId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    action: cancelModalMode,
                    reason: cancelReason.trim() || 'Withdrawn prior to signature',
                }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Cancellation failed')
            }
            const mode = cancelModalMode
            setCancelModalMode(null)
            setCancelReason('')
            await handleMutated(
                mode === 'cancel_due_to_block'
                    ? 'Campaign cancelled without fault due to counterparty restriction.'
                    : 'Campaign cancelled.'
            )
        } catch (err) {
            setActionError(err instanceof Error ? err.message : 'Cancellation failed')
        } finally {
            setActionLoading(false)
        }
    }

    const handleReviewSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setReviewSubmitting(true)
        setReviewError(null)
        setReviewSuccess(false)
        try {
            const res = await fetch('/api/reviews', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    request_id: Number(requestId),
                    rating: Number(rating),
                    comment: reviewComment.trim() || null,
                }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to submit review')
            }
            setReviewSuccess(true)
            setReviewComment('')
            await loadData()
        } catch (err) {
            setReviewError(err instanceof Error ? err.message : 'Failed to post review')
        } finally {
            setReviewSubmitting(false)
        }
    }

    const currentUserId = auth?.user?.user_id
    const currentUserRole = auth?.user?.role
    const isCreator =
        currentUserRole === 'creator' ||
        (Boolean(currentUserId) && currentUserId === request?.creator_user_id)
    const isBusiness =
        currentUserRole === 'business' ||
        (Boolean(currentUserId) && currentUserId === request?.business_user_id)

    const effectiveBackHref =
        backHref ||
        (isCreator ? '/creator/requests' : isBusiness ? '/business/requests' : '/admin')

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center py-24 gap-3 border border-border bg-card">
                <Loader2 className="size-8 text-primary animate-spin" />
                <p className="text-sm text-muted-foreground font-medium">
                    Loading managed campaign console&hellip;
                </p>
            </div>
        )
    }

    if (notFound) {
        return (
            <div className="border border-border bg-card p-10 text-center space-y-4 max-w-lg mx-auto my-12">
                <div className="size-12 bg-muted flex items-center justify-center mx-auto">
                    <AlertCircle className="size-6 text-destructive" />
                </div>
                <div className="space-y-1">
                    <h2 className="text-lg font-bold text-foreground">Campaign Not Found</h2>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                        Campaign #{requestId} does not exist or is restricted to its contracting parties.
                    </p>
                </div>
                <Link
                    href={effectiveBackHref}
                    className="inline-flex items-center gap-2 bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold px-4 py-2"
                >
                    <ArrowLeft className="size-3.5" />
                    <span>Return to Campaigns</span>
                </Link>
            </div>
        )
    }

    if (error || !request) {
        return (
            <div className="border border-destructive/40 bg-destructive/5 p-8 text-center space-y-4 max-w-lg mx-auto my-12">
                <AlertCircle className="size-8 text-destructive mx-auto" />
                <div className="space-y-1">
                    <h2 className="text-base font-bold text-destructive">Unable to Load Campaign</h2>
                    <p className="text-xs text-muted-foreground">{error || 'Unexpected error'}</p>
                </div>
                <button
                    type="button"
                    onClick={loadData}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold px-4 py-2 cursor-pointer"
                >
                    Retry
                </button>
            </div>
        )
    }

    const counterpartName = isCreator ? request.business_name : request.creator_name
    const counterpartLocation = isCreator
        ? [request.business_area, request.business_taluka, request.business_district]
              .filter(Boolean)
              .join(', ') || 'Goa'
        : [request.creator_area, request.creator_taluka, request.creator_district]
              .filter(Boolean)
              .join(', ') || 'Goa'

    const contactRevealed =
        request.status === 'accepted' ||
        request.status === 'disputed' ||
        request.status === 'completed'

    const statusBadge = getStatusBadgeStyles(request.status)
    const countdown = formatDeadlineCountdown(request.deadline)
    const totalItems = request.items.length
    const approvedItems = request.items.filter(
        (it) => it.latest_submission?.status === 'approved'
    ).length
    const allItemsApproved = totalItems > 0 && approvedItems === totalItems
    const hasAnySubmissions = (request.submissions || []).length > 0

    const counterpartyRestricted = isCreator
        ? Boolean(request.business_is_restricted)
        : isBusiness
        ? Boolean(request.creator_is_restricted)
        : false

    const canCancelWithoutFault =
        counterpartyRestricted &&
        (request.status === 'pending' || request.status === 'accepted') &&
        (isCreator || isBusiness)

    const canSetDeadline =
        isBusiness &&
        request.status === 'accepted' &&
        !request.deadline &&
        request.current_agreement?.status === 'signed'

    const canComplete = isBusiness && request.status === 'accepted'
    const canCancel =
        (isBusiness && request.status === 'pending') ||
        ((isBusiness || isCreator) && request.status === 'accepted' && !hasAnySubmissions)

    const canRaiseDispute = (isBusiness || isCreator) && request.status === 'accepted'
    const showEscalationBanner =
        (isBusiness || isCreator) &&
        request.status === 'accepted' &&
        !request.has_open_dispute &&
        (Boolean(request.can_escalate_missing_deadline) ||
            Boolean(request.can_escalate_unreviewed_submission))

    const alreadyReviewed = (request.reviews || []).some(
        (r) => r.reviewer_id === currentUserId
    )
    const formattedAmount = formatCurrencyInr(request.collab_type, request.offered_amount)

    return (
        <main className="space-y-6">
            {/* Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <Link
                    href={effectiveBackHref}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
                >
                    <ArrowLeft className="size-4" />
                    <span>Back to Campaigns</span>
                </Link>

                <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-mono text-muted-foreground border border-border bg-muted px-2 py-0.5">
                        REQ-{request.request_id}
                    </span>
                    <span className="px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border border-primary/30 text-primary bg-primary/5">
                        {request.collab_type}
                    </span>
                    <span
                        className={`px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${statusBadge.className}`}
                    >
                        {statusBadge.label}
                    </span>
                </div>
            </div>

            {/* Action Feedback Banners */}
            {actionSuccess && (
                <div className="flex items-center gap-2 p-3 border border-primary bg-primary/10 text-primary text-xs font-semibold">
                    <CheckCircle2 className="size-4 shrink-0" />
                    <span>{actionSuccess}</span>
                </div>
            )}
            {actionError && (
                <div className="flex items-center gap-2 p-3 border border-destructive bg-destructive/10 text-destructive text-xs font-semibold">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{actionError}</span>
                </div>
            )}

            {/* Restricted Counterparty Banner */}
            {canCancelWithoutFault && (
                <div className="border border-destructive bg-destructive/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                        <ShieldAlert className="size-5 text-destructive shrink-0 mt-0.5" />
                        <div className="space-y-0.5 text-xs">
                            <div className="font-bold uppercase tracking-wider text-destructive">
                                Counterparty Account Restricted
                            </div>
                            <p className="text-foreground">
                                {counterpartName}&apos;s account is currently under a moderation restriction. You may cancel this open campaign cleanly without fault.
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            setCancelReason('Counterparty account restricted by platform moderation')
                            setCancelModalMode('cancel_due_to_block')
                        }}
                        className="bg-destructive hover:bg-destructive/90 text-destructive-foreground px-4 py-2 text-xs font-bold shrink-0 cursor-pointer"
                    >
                        Cancel without fault
                    </button>
                </div>
            )}

            {/* 7-Day Escalation Banner */}
            {showEscalationBanner && (
                <div className="border border-warning bg-warning/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                        <AlertTriangle className="size-5 text-warning shrink-0 mt-0.5" />
                        <div className="space-y-0.5 text-xs">
                            <div className="font-bold uppercase tracking-wider text-warning">
                                7-Day Inactivity Escalation Available
                            </div>
                            <p className="text-foreground">
                                {request.can_escalate_missing_deadline
                                    ? 'More than 7 days have passed since agreement signing without a set deadline.'
                                    : 'Submitted deliverables have awaited business review for more than 7 days.'}
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            setDisputePrefillReason(
                                request.can_escalate_missing_deadline
                                    ? 'Escalation: Agreement signed over 7 days ago with no delivery deadline set by business.'
                                    : 'Escalation: Submitted deliverables awaited review for over 7 days.'
                            )
                            setRaiseDisputeOpen(true)
                        }}
                        className="border border-warning bg-background hover:bg-warning/20 text-foreground px-4 py-2 text-xs font-bold shrink-0 cursor-pointer inline-flex items-center gap-1.5"
                    >
                        <Gavel className="size-3.5 text-warning" />
                        <span>Escalate to admin</span>
                    </button>
                </div>
            )}

            {/* Campaign Header + 7-Stage Progress Timeline */}
            <div className="border border-border bg-card p-6 space-y-6">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                    <div className="space-y-1.5 flex-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            {isCreator ? 'Business Partner' : isBusiness ? 'Creator Partner' : 'Campaign Parties'}
                        </div>
                        <h1 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight">
                            {counterpartName}
                        </h1>
                        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                            <span className="inline-flex items-center gap-1 font-medium text-foreground">
                                <MapPin className="size-3.5 text-primary" />
                                {counterpartLocation}
                            </span>
                            {isCreator ? (
                                <>
                                    {request.industry && (
                                        <span className="border-l border-border pl-3">{request.industry}</span>
                                    )}
                                    {request.business_instagram && (
                                        <span className="border-l border-border pl-3 font-mono text-primary">
                                            @{request.business_instagram.replace(/^@/, '')}
                                        </span>
                                    )}
                                    {contactRevealed ? (
                                        request.contact_phone && (
                                            <span className="border-l border-border pl-3 inline-flex items-center gap-1 font-semibold text-foreground font-mono">
                                                <Phone className="size-3 text-primary" />
                                                {request.contact_phone}
                                            </span>
                                        )
                                    ) : (
                                        <span className="border-l border-border pl-3 text-[11px] italic">
                                            Contact phone reveals after agreement is signed
                                        </span>
                                    )}
                                </>
                            ) : (
                                <>
                                    {request.creator_primary_category && (
                                        <span className="border-l border-border pl-3">
                                            {request.creator_primary_category}
                                        </span>
                                    )}
                                    {request.creator_instagram && (
                                        <span className="border-l border-border pl-3 font-mono text-primary">
                                            @{request.creator_instagram.replace(/^@/, '')}
                                        </span>
                                    )}
                                </>
                            )}
                        </div>
                    </div>

                    <div className="border border-border bg-background p-4 min-w-[210px] text-left md:text-right space-y-1">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            Agreed Budget
                        </div>
                        <div className="text-2xl font-black text-primary tracking-tight">
                            {formattedAmount}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                            Paid off-platform &bull; Agreement v{request.current_agreement?.version || 1}
                        </div>
                    </div>
                </div>

                <CampaignTimeline
                    stages={request.stages}
                    status={request.status}
                    isOverdue={request.is_overdue}
                    hasOpenDispute={request.has_open_dispute}
                    campaignSummary={request}
                />
            </div>

            {/* Main 2-Column Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left 8 Columns: Brief, Agreement, Deliverables, Disputes, Activity Log */}
                <div className="lg:col-span-8 space-y-6">
                    {/* Brief & Original Message */}
                    <section className="border border-border bg-card p-6 space-y-3">
                        <div className="flex items-center gap-2 border-b border-border pb-3">
                            <FileText className="size-4 text-primary" />
                            <h2 className="text-sm font-bold uppercase tracking-wider text-foreground">
                                Booking Brief
                            </h2>
                        </div>
                        <p className="text-sm font-medium text-foreground leading-relaxed">
                            {request.offer_details || 'Managed Goan creator collaboration campaign.'}
                        </p>
                        {request.message && (
                            <div className="border-l-2 border-primary bg-muted/40 p-3.5 space-y-1">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                                    <MessageSquare className="size-3 text-primary" />
                                    <span>Message</span>
                                </div>
                                <p className="text-xs text-foreground italic leading-relaxed">
                                    &ldquo;{request.message}&rdquo;
                                </p>
                            </div>
                        )}
                    </section>

                    {/* Versioned Agreement Panel */}
                    <CampaignAgreementPanel
                        requestId={request.request_id}
                        requestStatus={request.status}
                        isCreator={isCreator}
                        isBusiness={isBusiness}
                        currentAgreement={request.current_agreement}
                        agreements={request.agreements}
                        onMutated={handleMutated}
                    />

                    {/* Deliverables Submission & Review Panel */}
                    <CampaignDeliverablesPanel
                        requestId={request.request_id}
                        requestStatus={request.status}
                        deadline={request.deadline}
                        isCreator={isCreator}
                        isBusiness={isBusiness}
                        items={request.items}
                        onMutated={handleMutated}
                    />

                    {/* Dispute & 72h Arbitration Panel */}
                    <CampaignDisputePanel
                        requestId={request.request_id}
                        requestStatus={request.status}
                        currentUserId={currentUserId}
                        businessUserId={request.business_user_id}
                        creatorUserId={request.creator_user_id}
                        disputes={request.disputes}
                        canRaiseDispute={canRaiseDispute}
                        raiseOpen={raiseDisputeOpen}
                        onOpenRaise={(prefill) => {
                            if (prefill) setDisputePrefillReason(prefill)
                            setRaiseDisputeOpen(true)
                        }}
                        onCloseRaise={() => {
                            setRaiseDisputeOpen(false)
                            setDisputePrefillReason('')
                        }}
                        initialReason={disputePrefillReason}
                        onMutated={handleMutated}
                    />

                    {/* Chronological Activity Log */}
                    <CampaignActivityLog events={request.timeline || []} />
                </div>

                {/* Right 4 Columns: Deadline Panel, Completion & Cancel Actions */}
                <div className="lg:col-span-4 space-y-6">
                    {/* Deadline Panel */}
                    <section className="border border-border bg-card p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-1.5">
                                <Calendar className="size-4 text-primary" />
                                <span>Delivery Deadline (IST)</span>
                            </h2>
                        </div>

                        {request.deadline ? (
                            <div className="space-y-3">
                                <div className="border border-border bg-background p-4 space-y-1">
                                    <div className="text-lg font-black text-foreground">
                                        {formatIstDate(request.deadline)}
                                    </div>
                                    <div className="text-[11px] font-mono text-muted-foreground">
                                        Ends 23:59 Asia/Kolkata
                                    </div>
                                </div>

                                {request.status !== 'completed' &&
                                    request.status !== 'cancelled' &&
                                    request.status !== 'rejected' && (
                                        <div
                                            className={`border px-3 py-2 text-xs font-bold ${
                                                countdown.tone === 'danger'
                                                    ? 'border-destructive bg-destructive/10 text-destructive'
                                                    : countdown.tone === 'warning'
                                                    ? 'border-warning bg-warning/10 text-warning'
                                                    : 'border-primary/40 bg-primary/10 text-primary'
                                            }`}
                                        >
                                            {countdown.label}
                                        </div>
                                    )}
                            </div>
                        ) : canSetDeadline ? (
                            <form onSubmit={handleSetDeadline} className="space-y-3">
                                <p className="text-xs text-muted-foreground leading-relaxed">
                                    Agreement is signed! Choose a future IST calendar date once to unlock creator deliverable uploads.
                                </p>
                                <input
                                    type="date"
                                    required
                                    min={getTomorrowIstDateString()}
                                    value={deadlineInput}
                                    onChange={(e) => setDeadlineInput(e.target.value)}
                                    className="w-full border border-border bg-background px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                                />
                                <button
                                    type="submit"
                                    disabled={deadlineBusy}
                                    className="w-full bg-primary hover:bg-primary/90 text-primary-foreground py-2.5 text-xs font-bold cursor-pointer disabled:opacity-50"
                                >
                                    {deadlineBusy ? 'Locking Deadline...' : 'Set Deadline (One-Time)'}
                                </button>
                            </form>
                        ) : (
                            <div className="border border-dashed border-border p-4 text-xs text-muted-foreground">
                                {request.status === 'pending'
                                    ? 'Deadline can be set by the business once the creator signs the agreement.'
                                    : 'No deadline set.'}
                            </div>
                        )}
                    </section>

                    {/* Contact & Deal Summary */}
                    <section className="border border-border bg-card p-6 space-y-3 text-xs">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground border-b border-border pb-3">
                            Campaign Summary
                        </h2>
                        <div className="flex justify-between py-1 border-b border-border/60">
                            <span className="text-muted-foreground">Compensation</span>
                            <span className="font-bold text-foreground">{formattedAmount}</span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-border/60">
                            <span className="text-muted-foreground">Requested</span>
                            <span className="font-mono text-foreground">
                                {formatIstDate(request.requested_at)}
                            </span>
                        </div>
                        <div className="flex justify-between py-1 border-b border-border/60">
                            <span className="text-muted-foreground">Deliverables Approved</span>
                            <span className="font-mono font-bold text-foreground">
                                {approvedItems} / {totalItems}
                            </span>
                        </div>
                        <div className="flex justify-between py-1">
                            <span className="text-muted-foreground">
                                {isCreator ? 'Business Phone' : 'Shared Venue Phone'}
                            </span>
                            <span className="font-mono font-bold text-foreground">
                                {contactRevealed
                                    ? request.contact_phone || 'Not provided'
                                    : 'Locked until signed'}
                            </span>
                        </div>
                    </section>

                    {/* Campaign Lifecycle Controls (Complete + Cancel) */}
                    {(canComplete || canCancel) && (
                        <section className="border border-border bg-card p-6 space-y-3">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                Campaign Controls
                            </div>

                            {canComplete && (
                                <div className="space-y-1.5">
                                    <button
                                        type="button"
                                        disabled={actionLoading || !allItemsApproved}
                                        onClick={handleCompleteCampaign}
                                        className="w-full bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs py-2.5 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                                    >
                                        <CheckCircle2 className="size-4" />
                                        <span>
                                            {actionLoading
                                                ? 'Completing...'
                                                : 'Complete Campaign'}
                                        </span>
                                    </button>
                                    {!allItemsApproved && (
                                        <p className="text-[11px] text-muted-foreground">
                                            Enabled once all deliverables are approved ({approvedItems}/{totalItems} approved).
                                        </p>
                                    )}
                                </div>
                            )}

                            {canCancel && (
                                <button
                                    type="button"
                                    disabled={actionLoading}
                                    onClick={() => {
                                        setActionError(null)
                                        setCancelReason('')
                                        setCancelModalMode('cancel')
                                    }}
                                    className="w-full border border-destructive/40 bg-background hover:bg-destructive/10 text-destructive font-bold text-xs py-2.5 flex items-center justify-center gap-2 cursor-pointer"
                                >
                                    <X className="size-4" />
                                    <span>
                                        {request.status === 'pending'
                                            ? 'Withdraw Proposal'
                                            : 'Cancel Campaign'}
                                    </span>
                                </button>
                            )}

                            {request.status === 'accepted' && hasAnySubmissions && !canCancel && (
                                <p className="text-[11px] text-muted-foreground border-t border-border pt-2">
                                    Deliverables already submitted — direct cancellation is disabled. Raise a dispute if issues cannot be resolved.
                                </p>
                            )}
                        </section>
                    )}
                </div>
            </div>

            {/* Completed Mutual Reviews Panel */}
            {request.status === 'completed' && (
                <section className="border border-border bg-card p-6 space-y-6">
                    <div className="flex items-center gap-2 border-b border-border pb-3">
                        <Star className="size-4 text-primary fill-primary" />
                        <h2 className="text-sm font-bold uppercase tracking-wider text-foreground">
                            Verified Campaign Reviews ({request.reviews.length})
                        </h2>
                    </div>

                    {request.reviews.length === 0 ? (
                        <div className="p-6 border border-dashed border-border text-center text-xs text-muted-foreground">
                            No reviews submitted yet for this completed campaign.
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            {request.reviews.map((rev) => (
                                <div
                                    key={rev.review_id}
                                    className="border border-border bg-background p-4 space-y-2"
                                >
                                    <div className="flex items-center justify-between text-xs">
                                        <div className="flex items-center gap-1">
                                            {[1, 2, 3, 4, 5].map((star) => (
                                                <Star
                                                    key={star}
                                                    className={`size-3.5 ${
                                                        star <= rev.rating
                                                            ? 'text-primary fill-primary'
                                                            : 'text-muted-foreground/30'
                                                    }`}
                                                />
                                            ))}
                                            <span className="font-bold ml-1.5">{rev.rating}/5</span>
                                        </div>
                                        <span className="text-[10px] font-bold uppercase text-primary">
                                            {rev.reviewer_role}
                                        </span>
                                    </div>
                                    <p className="text-xs text-foreground">
                                        {rev.comment || 'Smooth collaboration.'}
                                    </p>
                                </div>
                            ))}
                        </div>
                    )}

                    {reviewSuccess && (
                        <div className="p-3 border border-primary bg-primary/10 text-primary text-xs font-semibold max-w-xl">
                            Review submitted!
                        </div>
                    )}

                    {!alreadyReviewed && (isCreator || isBusiness) && (
                        <form
                            onSubmit={handleReviewSubmit}
                            className="border-t border-border pt-5 space-y-4 max-w-xl"
                        >
                            <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                                Leave a Review for {counterpartName}
                            </h3>

                            {reviewError && (
                                <div className="p-3 border border-destructive bg-destructive/10 text-destructive text-xs font-semibold">
                                    {reviewError}
                                </div>
                            )}

                            <div className="flex items-center gap-1.5">
                                {[1, 2, 3, 4, 5].map((star) => {
                                    const active = (hoverRating || rating) >= star
                                    return (
                                        <button
                                            key={star}
                                            type="button"
                                            onMouseEnter={() => setHoverRating(star)}
                                            onMouseLeave={() => setHoverRating(0)}
                                            onClick={() => setRating(star)}
                                            className="p-1 cursor-pointer"
                                        >
                                            <Star
                                                className={`size-5 ${
                                                    active
                                                        ? 'text-primary fill-primary'
                                                        : 'text-muted-foreground/30'
                                                }`}
                                            />
                                        </button>
                                    )
                                })}
                                <span className="text-xs font-bold ml-2">{rating}/5</span>
                            </div>

                            <textarea
                                rows={3}
                                value={reviewComment}
                                onChange={(e) => setReviewComment(e.target.value)}
                                placeholder={`Share your experience collaborating with ${counterpartName}...`}
                                className="w-full border border-border bg-background p-3 text-xs text-foreground"
                            />

                            <button
                                type="submit"
                                disabled={reviewSubmitting}
                                className="bg-primary hover:bg-primary/90 text-primary-foreground px-5 py-2.5 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {reviewSubmitting ? 'Submitting...' : 'Submit Review'}
                            </button>
                        </form>
                    )}
                </section>
            )}

            {/* Cancel / Cancel Without Fault Dialog */}
            {cancelModalMode && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
                    <form
                        onSubmit={handleCancelSubmit}
                        className="w-full max-w-md border border-border bg-card p-6 space-y-4 shadow-2xl"
                    >
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="text-base font-bold text-foreground">
                                {cancelModalMode === 'cancel_due_to_block'
                                    ? 'Cancel Without Fault (Restricted Partner)'
                                    : request.status === 'pending'
                                    ? 'Withdraw Pending Request'
                                    : 'Cancel Active Campaign'}
                            </h3>
                            <button
                                type="button"
                                onClick={() => setCancelModalMode(null)}
                                className="size-7 border border-border flex items-center justify-center cursor-pointer"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        {(request.status === 'accepted' ||
                            cancelModalMode === 'cancel_due_to_block') && (
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Cancellation Reason *
                                </label>
                                <textarea
                                    rows={3}
                                    required
                                    value={cancelReason}
                                    onChange={(e) => setCancelReason(e.target.value)}
                                    placeholder="State clearly why the campaign is being cancelled..."
                                    className="w-full border border-border bg-background p-3 text-xs text-foreground"
                                />
                            </div>
                        )}

                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setCancelModalMode(null)}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Keep Campaign
                            </button>
                            <button
                                type="submit"
                                disabled={actionLoading}
                                className="bg-destructive hover:bg-destructive/90 text-destructive-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {actionLoading ? 'Cancelling...' : 'Confirm Cancel'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </main>
    )
}
