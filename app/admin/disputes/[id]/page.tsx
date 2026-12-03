'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import {
    AlertCircle,
    AlertTriangle,
    ArrowLeft,
    Check,
    CheckCircle2,
    Clock,
    Copy,
    ExternalLink,
    FileText,
    Gavel,
    History,
    Loader2,
    Scale,
    ShieldAlert,
} from 'lucide-react'
import {
    formatCurrencyInr,
    formatHoursCountdown,
    formatIstDate,
    formatIstDateTime,
    getTomorrowIstDateString,
} from '@/lib/campaign-ui'

interface DisputeDetailPacket {
    dispute: {
        dispute_id: number
        request_id: number
        raised_by: number
        respondent_id: number
        reason: string
        evidence_urls: string[] | null
        respondent_statement: string | null
        respondent_responded_at: string | null
        status: 'open' | 'resolved'
        outcome: 'resume' | 'complete' | 'cancel' | null
        faulty_user_id: number | null
        admin_notes: string | null
        resolved_by: number | null
        resolved_by_email: string | null
        raised_at: string
        resolved_at: string | null
        response_due_at: string
        is_response_window_elapsed: boolean
        can_resolve_now: boolean
        remaining_hours: number
        age_hours: number
        raised_by_email: string
        raised_by_role: 'business' | 'creator'
        respondent_email: string
        respondent_role: 'business' | 'creator'
    }
    request: {
        request_id: number
        status: string
        collab_type: 'paid' | 'barter' | 'hybrid'
        offered_amount: number
        offer_details: string | null
        message: string | null
        deadline: string | null
        requested_at: string
        business_name: string
        creator_name: string
        business_user_id: number
        creator_user_id: number
        business_email?: string
        creator_email?: string
    } | null
    signed_agreement: {
        agreement_id: number
        version: number
        collab_type: 'paid' | 'barter' | 'hybrid'
        offered_amount: number
        terms_text: string
        guidelines_version: string
        status: string
        business_signed_at: string
        creator_signed_at: string | null
        content_hash: string
        created_at: string
        items: Array<{
            item_id: number
            item_type: string
            platform: string
            description: string
            sort_order: number
        }>
    } | null
    items: Array<{
        item_id: number
        item_type: string
        platform: string
        description: string
        sort_order: number
    }>
    submissions: Array<{
        submission_id: number
        item_id: number
        post_url: string
        submitted_at: string
        status: 'submitted' | 'approved' | 'revision_requested'
        reviewed_at: string | null
        reviewer_note: string | null
    }>
    timeline: Array<{
        event_id: number
        event_type: string
        actor_user_id: number
        actor_role: string
        occurred_at: string
        details: Record<string, unknown> | null
    }>
    raised_by_standing: PartyStanding | null
    respondent_standing: PartyStanding | null
    counterparty_restricted_hint: string | null
    linked_sanctions: Array<{
        sanction_id: number
        user_id: number
        sanction_type: string
        reason: string
        penalty_amount: number | null
        penalty_status: string | null
        ends_at: string | null
        lifted_at: string | null
        created_at: string
    }>
}

interface PartyStanding {
    user_id: number
    email: string
    role: string
    guilty_count: number
    warning_count: number
    is_restricted: boolean
    active_restriction_type: string | null
    needs_sanction_review: boolean
}

function eventTitle(eventType: string): string {
    switch (eventType) {
        case 'request_created':
            return 'Campaign request created'
        case 'agreement_proposed':
            return 'Agreement terms proposed'
        case 'agreement_changes_requested':
            return 'Creator requested changes'
        case 'agreement_signed':
            return 'Creator signed agreement'
        case 'deadline_set':
            return 'Business set deadline'
        case 'deadline_set_by_admin':
            return 'Admin set resolution deadline'
        case 'deliverable_submitted':
            return 'Deliverable link submitted'
        case 'deliverable_revision_requested':
            return 'Revision requested on deliverable'
        case 'deliverable_approved':
            return 'Deliverable approved'
        case 'campaign_completed':
            return 'Campaign marked completed'
        case 'request_cancelled':
            return 'Campaign cancelled'
        case 'request_rejected':
            return 'Campaign rejected'
        case 'dispute_raised':
            return 'Dispute raised'
        case 'dispute_responded':
            return 'Respondent filed statement'
        case 'dispute_resolved':
            return 'Admin resolved dispute'
        case 'sanction_applied':
            return 'Moderation sanction applied'
        default:
            return eventType.replace(/_/g, ' ')
    }
}

export default function AdminDisputeDetailPage() {
    const params = useParams<{ id: string }>()
    const disputeId = params?.id

    const [packet, setPacket] = useState<DisputeDetailPacket | null>(null)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [copiedHash, setCopiedHash] = useState(false)

    // Decision Form State
    const [outcome, setOutcome] = useState<'resume' | 'complete' | 'cancel'>('resume')
    const [faultyParty, setFaultyParty] = useState<'none' | 'business' | 'creator'>('none')
    const [newDeadline, setNewDeadline] = useState('')
    const [adminNotes, setAdminNotes] = useState('')
    const [submitting, setSubmitting] = useState(false)
    const [submitError, setSubmitError] = useState<string | null>(null)
    const [submitSuccess, setSubmitSuccess] = useState<string | null>(null)

    const loadDetail = useCallback(async () => {
        if (!disputeId) return
        setLoading(true)
        setError(null)
        try {
            const res = await fetch(`/api/admin/disputes/${disputeId}`, { credentials: 'include' })
            const json = await res.json()
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Failed to load dispute case')
            }
            setPacket(json.data)
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to load dispute details')
        } finally {
            setLoading(false)
        }
    }, [disputeId])

    useEffect(() => {
        loadDetail()
    }, [loadDetail])

    const handleCopyHash = async (hash: string) => {
        try {
            await navigator.clipboard.writeText(hash)
            setCopiedHash(true)
            setTimeout(() => setCopiedHash(false), 1800)
        } catch {
            // Clipboard unavailable in some contexts
        }
    }

    const handleResolve = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!packet?.dispute.can_resolve_now || !packet.request) return

        if (!adminNotes.trim()) {
            setSubmitError('Admin adjudication notes are required.')
            return
        }

        const faultyUserId =
            faultyParty === 'business'
                ? packet.request.business_user_id
                : faultyParty === 'creator'
                ? packet.request.creator_user_id
                : null

        setSubmitting(true)
        setSubmitError(null)
        setSubmitSuccess(null)
        try {
            const res = await fetch(`/api/admin/disputes/${disputeId}/resolve`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    outcome,
                    faulty_user_id: faultyUserId,
                    admin_notes: adminNotes.trim(),
                    new_deadline: outcome === 'resume' && newDeadline ? newDeadline : null,
                }),
            })
            const json = await res.json()
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Failed to resolve dispute')
            }
            setSubmitSuccess(`Dispute #${disputeId} resolved cleanly (${outcome}).`)
            await loadDetail()
        } catch (err) {
            setSubmitError(err instanceof Error ? err.message : 'Unable to resolve dispute')
        } finally {
            setSubmitting(false)
        }
    }

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center py-24 gap-3">
                <Loader2 className="size-8 text-primary animate-spin" />
                <p className="text-sm text-muted-foreground">Loading dispute arbitration packet…</p>
            </div>
        )
    }

    if (error || !packet) {
        return (
            <div className="border border-border bg-card p-10 text-center space-y-4">
                <AlertCircle className="size-8 text-destructive mx-auto" />
                <div className="space-y-1">
                    <h2 className="text-base font-bold text-destructive">Unable to Load Dispute</h2>
                    <p className="text-xs text-muted-foreground">{error || 'Dispute not found'}</p>
                </div>
                <div className="flex justify-center gap-3">
                    <Link
                        href="/admin/disputes"
                        className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold"
                    >
                        Back to Queue
                    </Link>
                    <button
                        type="button"
                        onClick={loadDetail}
                        className="bg-primary text-primary-foreground px-4 py-2 text-xs font-bold cursor-pointer"
                    >
                        Retry
                    </button>
                </div>
            </div>
        )
    }

    const { dispute, request, signed_agreement: agreement, items, submissions, timeline } = packet
    const remainingText = formatHoursCountdown(dispute.response_due_at).label
    const remainingHoursFormatted = Math.max(0, Number(dispute.remaining_hours) || 0).toFixed(1)

    const businessStanding =
        packet.raised_by_standing?.user_id === request?.business_user_id
            ? packet.raised_by_standing
            : packet.respondent_standing
    const creatorStanding =
        packet.raised_by_standing?.user_id === request?.creator_user_id
            ? packet.raised_by_standing
            : packet.respondent_standing

    const faultyLabel =
        dispute.faulty_user_id === null
            ? 'None (No Fault Assigned)'
            : dispute.faulty_user_id === request?.business_user_id
            ? `Business (${request.business_name})`
            : `Creator (${request?.creator_name || dispute.faulty_user_id})`

    return (
        <main className="space-y-6">
            {/* Top Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <Link
                    href="/admin/disputes"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
                >
                    <ArrowLeft className="size-4" />
                    <span>Back to Disputes Queue</span>
                </Link>

                <div className="flex flex-wrap items-center gap-2">
                    <span className="border border-border bg-muted px-2.5 py-0.5 text-[11px] font-mono font-bold text-foreground">
                        DISPUTE #{dispute.dispute_id}
                    </span>
                    {request && (
                        <Link
                            href={`/requests/${request.request_id}`}
                            className="border border-border bg-background hover:bg-muted px-2.5 py-0.5 text-[11px] font-mono font-bold text-primary"
                        >
                            REQ-{request.request_id}
                        </Link>
                    )}
                    {dispute.status === 'resolved' ? (
                        <span className="border border-primary/40 bg-primary/10 text-primary px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider">
                            RESOLVED ({dispute.outcome})
                        </span>
                    ) : dispute.can_resolve_now ? (
                        <span className="border border-destructive/40 bg-destructive/10 text-destructive px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider">
                            OPEN • READY TO ADJUDICATE
                        </span>
                    ) : (
                        <span className="border border-warning/40 bg-warning/10 text-warning px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider">
                            OPEN • AWAITING RESPONSE ({remainingHoursFormatted}H LEFT)
                        </span>
                    )}
                </div>
            </div>

            {submitSuccess && (
                <div className="flex items-center gap-2 p-3 border border-primary/30 bg-primary/10 text-primary text-xs font-semibold">
                    <CheckCircle2 className="size-4 shrink-0" />
                    <span>{submitSuccess}</span>
                </div>
            )}

            {packet.counterparty_restricted_hint && (
                <div className="border border-destructive bg-destructive/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs">
                        <ShieldAlert className="size-4 text-destructive shrink-0 mt-0.5" />
                        <div>
                            <div className="font-bold uppercase tracking-wider text-destructive">
                                Counterparty Restriction Notice
                            </div>
                            <div className="text-foreground mt-0.5">
                                {packet.counterparty_restricted_hint}
                            </div>
                        </div>
                    </div>
                    <Link
                        href="/admin/sanctions"
                        className="border border-destructive bg-background hover:bg-destructive/10 text-destructive px-3 py-1.5 text-xs font-bold shrink-0"
                    >
                        Manage Sanctions →
                    </Link>
                </div>
            )}

            {/* Case Header Card */}
            <div className="border border-border bg-card p-6 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="space-y-1">
                        <div className="inline-flex items-center gap-1.5 bg-primary/10 border border-primary/20 px-2.5 py-0.5 text-[10px] font-bold text-primary uppercase tracking-wider">
                            <Scale className="size-3" />
                            <span>ARBITRATION DESK</span>
                        </div>
                        <h1 className="text-xl sm:text-2xl font-black text-foreground tracking-tight">
                            {request?.business_name || 'Business'} vs {request?.creator_name || 'Creator'}
                        </h1>
                        <p className="text-xs text-muted-foreground">
                            Raised {formatIstDateTime(dispute.raised_at)} &bull; 72h Response Due{' '}
                            {formatIstDateTime(dispute.response_due_at)}
                            {request?.deadline && (
                                <> &bull; Campaign Deadline: {formatIstDate(request.deadline)} (IST)</>
                            )}
                        </p>
                    </div>

                    {request && (
                        <div className="border border-border bg-background p-4 min-w-[200px] text-left md:text-right">
                            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                Campaign Value ({request.collab_type})
                            </div>
                            <div className="text-xl font-black text-primary">
                                {formatCurrencyInr(request.collab_type, request.offered_amount)}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                                Request status: <strong className="uppercase">{request.status}</strong>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Left 7 Cols: Statements, Signed Agreement, Deliverables, Event Log */}
                <div className="lg:col-span-7 space-y-6">
                    {/* Raiser & Respondent Statements */}
                    <section className="border border-border bg-card p-6 space-y-5">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground border-b border-border pb-3 flex items-center gap-2">
                            <Gavel className="size-4 text-primary" />
                            <span>Dispute Claims &amp; 72-Hour Response</span>
                        </h2>

                        {/* Raiser Block */}
                        <div className="border border-border bg-background p-4 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="font-bold uppercase tracking-wider text-primary text-[10px]">
                                    Raised By ({dispute.raised_by_role}) &bull; {dispute.raised_by_email}
                                </span>
                                <span className="font-mono text-[11px] text-muted-foreground">
                                    {formatIstDateTime(dispute.raised_at)}
                                </span>
                            </div>
                            <p className="text-xs text-foreground leading-relaxed whitespace-pre-wrap">
                                {dispute.reason}
                            </p>
                            <div className="pt-1 space-y-1">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                    Evidence Links
                                </div>
                                {dispute.evidence_urls && dispute.evidence_urls.length > 0 ? (
                                    <div className="flex flex-wrap gap-2">
                                        {dispute.evidence_urls.map((url, idx) => (
                                            <a
                                                key={`${url}-${idx}`}
                                                href={url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1.5 border border-border bg-muted/40 hover:bg-muted px-2.5 py-1 text-[11px] font-mono text-primary"
                                            >
                                                <span>Evidence #{idx + 1}</span>
                                                <ExternalLink className="size-3" />
                                            </a>
                                        ))}
                                    </div>
                                ) : (
                                    <div className="text-[11px] text-muted-foreground italic">
                                        No evidence links attached.
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Respondent Block */}
                        <div className="border border-border bg-background p-4 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="font-bold uppercase tracking-wider text-foreground text-[10px]">
                                    Respondent ({dispute.respondent_role}) &bull; {dispute.respondent_email}
                                </span>
                                {dispute.respondent_responded_at && (
                                    <span className="font-mono text-[11px] text-muted-foreground">
                                        {formatIstDateTime(dispute.respondent_responded_at)}
                                    </span>
                                )}
                            </div>
                            {dispute.respondent_statement ? (
                                <p className="text-xs text-foreground leading-relaxed whitespace-pre-wrap">
                                    {dispute.respondent_statement}
                                </p>
                            ) : (
                                <div
                                    className={`p-3 border text-xs flex items-start gap-2 ${
                                        dispute.is_response_window_elapsed
                                            ? 'border-warning/40 bg-warning/10 text-warning'
                                            : 'border-border bg-muted/40 text-foreground'
                                    }`}
                                >
                                    <Clock className="size-4 shrink-0 mt-0.5 text-warning" />
                                    <div>
                                        <div className="font-bold">No response yet</div>
                                        <div className="text-[11px] text-muted-foreground mt-0.5">
                                            {dispute.is_response_window_elapsed
                                                ? `The 72-hour response window expired on ${formatIstDateTime(dispute.response_due_at)}. You may resolve without a statement.`
                                                : `Approximately ${remainingHoursFormatted} hours remaining (${remainingText}) before admin adjudication opens on ${formatIstDateTime(dispute.response_due_at)}.`}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    </section>

                    {/* Signed Agreement & Hash */}
                    <section className="border border-border bg-card p-6 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                                <FileText className="size-4 text-primary" />
                                <span>
                                    Signed Agreement {agreement ? `v${agreement.version}` : ''}
                                </span>
                            </h2>
                            {agreement && (
                                <span className="text-[10px] font-mono uppercase border border-primary/30 bg-primary/10 text-primary px-2 py-0.5 font-bold">
                                    {agreement.status} &bull; {agreement.guidelines_version}
                                </span>
                            )}
                        </div>

                        {agreement ? (
                            <div className="space-y-4 text-xs">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <div className="border border-border bg-background p-3">
                                        <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                            Business Signed
                                        </div>
                                        <div className="font-mono font-semibold text-foreground mt-0.5">
                                            {formatIstDateTime(agreement.business_signed_at)}
                                        </div>
                                    </div>
                                    <div className="border border-border bg-background p-3">
                                        <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                            Creator Signed
                                        </div>
                                        <div className="font-mono font-semibold text-foreground mt-0.5">
                                            {agreement.creator_signed_at
                                                ? formatIstDateTime(agreement.creator_signed_at)
                                                : 'Not signed'}
                                        </div>
                                    </div>
                                </div>

                                <div className="border border-border bg-background p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                            Agreement SHA-256 Content Hash
                                        </div>
                                        <div className="font-mono text-[11px] text-foreground break-all mt-0.5">
                                            {agreement.content_hash}
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleCopyHash(agreement.content_hash)}
                                        className="inline-flex items-center gap-1 border border-border bg-muted/40 hover:bg-muted px-2.5 py-1 text-[10px] font-bold uppercase cursor-pointer shrink-0"
                                    >
                                        {copiedHash ? (
                                            <>
                                                <Check className="size-3 text-primary" />
                                                <span>Copied</span>
                                            </>
                                        ) : (
                                            <>
                                                <Copy className="size-3" />
                                                <span>Copy</span>
                                            </>
                                        )}
                                    </button>
                                </div>

                                <div className="border border-border bg-background p-3.5 space-y-1.5">
                                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                        Contract Terms Snapshot ({formatCurrencyInr(agreement.collab_type, agreement.offered_amount)})
                                    </div>
                                    <p className="text-xs text-foreground whitespace-pre-wrap leading-relaxed">
                                        {agreement.terms_text}
                                    </p>
                                </div>
                            </div>
                        ) : (
                            <p className="text-xs text-muted-foreground">No agreement record found.</p>
                        )}
                    </section>

                    {/* Deliverable Items & Submissions */}
                    <section className="border border-border bg-card p-6 space-y-4">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground border-b border-border pb-3">
                            Agreed Deliverables &amp; Submissions ({items.length})
                        </h2>

                        {items.length === 0 ? (
                            <p className="text-xs text-muted-foreground">No agreed deliverable items found.</p>
                        ) : (
                            <div className="space-y-3">
                                {items.map((item, idx) => {
                                    const itemSubs = submissions.filter((s) => s.item_id === item.item_id)
                                    return (
                                        <div
                                            key={item.item_id}
                                            className="border border-border bg-background p-4 space-y-3"
                                        >
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="text-xs font-bold text-foreground">
                                                    #{idx + 1} {item.description}
                                                </div>
                                                <span className="border border-border bg-muted px-2 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">
                                                    {item.platform} &bull; {item.item_type}
                                                </span>
                                            </div>

                                            {itemSubs.length === 0 ? (
                                                <div className="text-[11px] text-muted-foreground italic border-t border-border/60 pt-2">
                                                    No link submitted for this deliverable item.
                                                </div>
                                            ) : (
                                                <div className="space-y-2 border-t border-border/60 pt-2">
                                                    {itemSubs.map((sub) => (
                                                        <div
                                                            key={sub.submission_id}
                                                            className="border border-border/80 bg-muted/20 p-2.5 text-[11px] space-y-1"
                                                        >
                                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                                <a
                                                                    href={sub.post_url}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    className="font-mono text-primary hover:underline inline-flex items-center gap-1 break-all"
                                                                >
                                                                    <span>{sub.post_url}</span>
                                                                    <ExternalLink className="size-3 shrink-0" />
                                                                </a>
                                                                <span
                                                                    className={`px-2 py-0.5 text-[10px] font-bold uppercase border ${
                                                                        sub.status === 'approved'
                                                                            ? 'border-primary/40 bg-primary/10 text-primary'
                                                                            : sub.status === 'revision_requested'
                                                                            ? 'border-warning/40 bg-warning/10 text-warning'
                                                                            : 'border-border bg-background text-foreground'
                                                                    }`}
                                                                >
                                                                    {sub.status.replace('_', ' ')}
                                                                </span>
                                                            </div>
                                                            <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-0.5 font-mono">
                                                                <span>Submitted: {formatIstDateTime(sub.submitted_at)}</span>
                                                                {sub.reviewed_at && (
                                                                    <span>Reviewed: {formatIstDateTime(sub.reviewed_at)}</span>
                                                                )}
                                                            </div>
                                                            {sub.reviewer_note && (
                                                                <div className="text-foreground">
                                                                    Reviewer note: &ldquo;{sub.reviewer_note}&rdquo;
                                                                </div>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    )
                                })}
                            </div>
                        )}
                    </section>

                    {/* Full Campaign Event Timeline */}
                    <section className="border border-border bg-card p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                                <History className="size-4 text-primary" />
                                <span>Full Campaign Event Timeline ({timeline.length})</span>
                            </h2>
                            <span className="text-[10px] font-mono uppercase text-muted-foreground">
                                Append-Only Audit
                            </span>
                        </div>

                        {timeline.length === 0 ? (
                            <p className="text-xs text-muted-foreground">No events recorded.</p>
                        ) : (
                            <div className="divide-y divide-border border border-border bg-background">
                                {timeline.map((ev) => (
                                    <div key={ev.event_id} className="p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-xs">
                                        <div className="space-y-0.5">
                                            <div className="flex items-center gap-2">
                                                <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase border border-border bg-muted text-foreground">
                                                    {ev.actor_role}
                                                </span>
                                                <span className="font-bold text-foreground">
                                                    {eventTitle(ev.event_type)}
                                                </span>
                                            </div>
                                            {ev.details && Object.keys(ev.details).length > 0 && (
                                                <div className="text-[11px] font-mono text-muted-foreground break-all">
                                                    {JSON.stringify(ev.details)}
                                                </div>
                                            )}
                                        </div>
                                        <div className="font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                                            {formatIstDateTime(ev.occurred_at)}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </section>
                </div>

                {/* Right 5 Cols: Party Standing & Decision Form / Resolution */}
                <div className="lg:col-span-5 space-y-6">
                    {/* Standing Cards */}
                    <section className="border border-border bg-card p-6 space-y-4">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground border-b border-border pb-3">
                            Parties Disciplinary Standing
                        </h2>
                        <div className="space-y-3 text-xs">
                            {[
                                {
                                    label: `Business: ${request?.business_name || 'Business'}`,
                                    standing: businessStanding,
                                },
                                {
                                    label: `Creator: ${request?.creator_name || 'Creator'}`,
                                    standing: creatorStanding,
                                },
                            ].map(({ label, standing }) => (
                                <div key={label} className="border border-border bg-background p-3.5 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="font-bold text-foreground">{label}</div>
                                        {standing?.is_restricted ? (
                                            <span className="px-2 py-0.5 text-[10px] font-bold uppercase border border-destructive bg-destructive/10 text-destructive">
                                                {standing.active_restriction_type}
                                            </span>
                                        ) : standing?.needs_sanction_review ? (
                                            <span className="px-2 py-0.5 text-[10px] font-bold uppercase border border-warning bg-warning/10 text-warning">
                                                4TH+ STRIKE FLAGGED
                                            </span>
                                        ) : (
                                            <span className="px-2 py-0.5 text-[10px] font-bold uppercase border border-primary/30 bg-primary/10 text-primary">
                                                GOOD STANDING
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-[11px] text-muted-foreground flex flex-wrap gap-4">
                                        <span>
                                            Guilty Findings:{' '}
                                            <strong className="text-foreground">
                                                {standing?.guilty_count ?? 0}
                                            </strong>
                                        </span>
                                        <span>
                                            Warnings:{' '}
                                            <strong className="text-foreground">
                                                {standing?.warning_count ?? 0} / 3
                                            </strong>
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>

                    {/* Decision Form or Resolved Summary */}
                    {dispute.status === 'open' ? (
                        <form onSubmit={handleResolve} className="border border-border bg-card p-6 space-y-4">
                            <h2 className="text-xs font-bold uppercase tracking-wider text-foreground border-b border-border pb-3 flex items-center gap-2">
                                <Gavel className="size-4 text-primary" />
                                <span>Admin Decision Form</span>
                            </h2>

                            {!dispute.can_resolve_now && (
                                <div className="p-3.5 border border-warning/40 bg-warning/10 text-xs space-y-1">
                                    <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-warning text-[10px]">
                                        <AlertTriangle className="size-3.5" />
                                        <span>Decision Temporarily Locked</span>
                                    </div>
                                    <p className="text-foreground leading-relaxed">
                                        Cannot resolve yet: awaiting the respondent&apos;s statement. The 72-hour response window ends on{' '}
                                        <strong>{formatIstDateTime(dispute.response_due_at)}</strong> (~{remainingHoursFormatted} hours remaining). Resolution unlocks automatically once the respondent replies or the window expires.
                                    </p>
                                </div>
                            )}

                            {submitError && (
                                <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold flex items-start gap-2">
                                    <AlertCircle className="size-4 shrink-0 mt-0.5" />
                                    <span>{submitError}</span>
                                </div>
                            )}

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Resolution Outcome *
                                </label>
                                <div className="grid grid-cols-3 border border-border">
                                    {(['resume', 'complete', 'cancel'] as const).map((opt) => (
                                        <button
                                            key={opt}
                                            type="button"
                                            disabled={!dispute.can_resolve_now || submitting}
                                            onClick={() => setOutcome(opt)}
                                            className={`py-2 text-xs font-bold uppercase tracking-wider border-r last:border-r-0 border-border cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                                outcome === opt
                                                    ? 'bg-primary text-primary-foreground'
                                                    : 'bg-background text-muted-foreground hover:text-foreground hover:bg-muted'
                                            }`}
                                        >
                                            {opt}
                                        </button>
                                    ))}
                                </div>
                                <p className="text-[11px] text-muted-foreground">
                                    {outcome === 'resume'
                                        ? 'Unfreezes campaign back to accepted state so deliverables can continue.'
                                        : outcome === 'complete'
                                        ? 'Marks campaign completed immediately and unlocks verified reviews.'
                                        : 'Closes campaign permanently as cancelled.'}
                                </p>
                            </div>

                            {outcome === 'resume' && (
                                <div className="space-y-1.5">
                                    <label className="text-xs font-bold text-foreground block">
                                        Set / Extend Deadline (Optional, Asia/Kolkata)
                                    </label>
                                    <input
                                        type="date"
                                        min={getTomorrowIstDateString()}
                                        disabled={!dispute.can_resolve_now || submitting}
                                        value={newDeadline}
                                        onChange={(e) => setNewDeadline(e.target.value)}
                                        className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50"
                                    />
                                    <p className="text-[11px] text-muted-foreground">
                                        Leave blank to keep existing deadline{request?.deadline ? ` (${formatIstDate(request.deadline)})` : ' unset'}.
                                    </p>
                                </div>
                            )}

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Faulty Party *
                                </label>
                                <select
                                    aria-label="Faulty Party"
                                    disabled={!dispute.can_resolve_now || submitting}
                                    value={faultyParty}
                                    onChange={(e) =>
                                        setFaultyParty(e.target.value as 'none' | 'business' | 'creator')
                                    }
                                    className="w-full border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer disabled:opacity-50"
                                >
                                    <option value="none">None (No Fault Assigned)</option>
                                    <option value="business">
                                        Business — {request?.business_name || 'Business'} (Guilty: {businessStanding?.guilty_count ?? 0})
                                    </option>
                                    <option value="creator">
                                        Creator — {request?.creator_name || 'Creator'} (Guilty: {creatorStanding?.guilty_count ?? 0})
                                    </option>
                                </select>
                                <p className="text-[11px] text-muted-foreground">
                                    Faulty findings 1–3 automatically issue an account warning. A 4th finding flags the user for manual sanction review.
                                </p>
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Admin Adjudication Notes *
                                </label>
                                <textarea
                                    rows={4}
                                    required
                                    disabled={!dispute.can_resolve_now || submitting}
                                    value={adminNotes}
                                    onChange={(e) => setAdminNotes(e.target.value)}
                                    placeholder="Summarize evidence reviewed, contractual findings, and reason for resolution..."
                                    className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50"
                                />
                            </div>

                            <button
                                type="submit"
                                disabled={!dispute.can_resolve_now || submitting}
                                className="w-full bg-primary hover:bg-primary/90 text-primary-foreground py-2.5 text-xs font-bold uppercase tracking-wider cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                                {submitting
                                    ? 'Submitting Resolution...'
                                    : dispute.can_resolve_now
                                    ? `Resolve Dispute (${outcome})`
                                    : 'Resolve Disabled (Awaiting 72h Window / Reply)'}
                            </button>
                        </form>
                    ) : (
                        <section className="border border-primary/30 bg-card p-6 space-y-4">
                            <div className="flex items-center justify-between border-b border-border pb-3">
                                <h2 className="text-xs font-bold uppercase tracking-wider text-primary flex items-center gap-2">
                                    <CheckCircle2 className="size-4" />
                                    <span>Recorded Adjudication</span>
                                </h2>
                                <span className="text-[11px] font-mono text-muted-foreground">
                                    {dispute.resolved_at ? formatIstDateTime(dispute.resolved_at) : ''}
                                </span>
                            </div>

                            <div className="space-y-2.5 text-xs">
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Outcome</span>
                                    <span className="font-bold uppercase text-foreground">
                                        {dispute.outcome}
                                    </span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-muted-foreground">Faulty Party</span>
                                    <span className="font-bold text-foreground">{faultyLabel}</span>
                                </div>
                                {dispute.resolved_by_email && (
                                    <div className="flex justify-between">
                                        <span className="text-muted-foreground">Resolved By</span>
                                        <span className="font-mono text-foreground">
                                            {dispute.resolved_by_email}
                                        </span>
                                    </div>
                                )}
                                {dispute.admin_notes && (
                                    <div className="border border-border bg-background p-3 space-y-1">
                                        <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                            Admin Notes
                                        </div>
                                        <p className="text-foreground leading-relaxed whitespace-pre-wrap">
                                            {dispute.admin_notes}
                                        </p>
                                    </div>
                                )}
                            </div>

                            {packet.linked_sanctions && packet.linked_sanctions.length > 0 && (
                                <div className="space-y-2 pt-2 border-t border-border">
                                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                        Linked Sanctions ({packet.linked_sanctions.length})
                                    </div>
                                    {packet.linked_sanctions.map((s) => (
                                        <div
                                            key={s.sanction_id}
                                            className="border border-warning/40 bg-warning/10 p-2.5 text-[11px] space-y-0.5"
                                        >
                                            <div className="font-bold uppercase text-warning">
                                                {s.sanction_type.replace('_', ' ')}
                                                {s.penalty_amount ? ` • ₹${s.penalty_amount.toLocaleString('en-IN')}` : ''}
                                            </div>
                                            <div className="text-foreground">{s.reason}</div>
                                        </div>
                                    ))}
                                </div>
                            )}

                            <Link
                                href="/admin/sanctions"
                                className="inline-flex items-center justify-center w-full border border-border bg-background hover:bg-muted py-2 text-xs font-bold text-foreground"
                            >
                                Open Sanctions Console →
                            </Link>
                        </section>
                    )}
                </div>
            </div>
        </main>
    )
}
