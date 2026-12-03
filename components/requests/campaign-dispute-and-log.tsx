'use client'

import { useEffect, useState } from 'react'
import {
    Activity,
    AlertCircle,
    Clock,
    ExternalLink,
    Gavel,
    Plus,
    ShieldCheck,
    X,
} from 'lucide-react'
import {
    formatHoursCountdown,
    formatIstDate,
    formatIstDateTime,
    validateHttpsUrl,
} from '@/lib/campaign-ui'

export interface DisputeRecord {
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
    raised_at: string
    resolved_at: string | null
    response_due_at?: string
    is_response_window_elapsed?: boolean
    can_resolve_now?: boolean
}

export interface CampaignEventRow {
    event_id: number
    request_id: number
    event_type: string
    actor_user_id: number
    actor_role?: string
    occurred_at: string
    details: Record<string, unknown> | null
}

const EVENT_LABELS: Record<string, string> = {
    request_created: 'Campaign request submitted',
    agreement_proposed: 'Agreement proposed & business signed',
    agreement_changes_requested: 'Creator requested agreement changes',
    agreement_revised: 'Business published revised agreement',
    agreement_signed: 'Creator signed agreement',
    request_accepted: 'Campaign accepted & activated',
    request_rejected: 'Proposal declined by creator',
    request_cancelled: 'Campaign cancelled',
    cancelled_due_to_block: 'Cancelled without fault (counterparty restricted)',
    deadline_set: 'Delivery deadline set by business',
    deadline_set_by_admin: 'Deadline updated by admin resolution',
    deliverable_submitted: 'Deliverable link submitted',
    deliverable_revision_requested: 'Revision requested on deliverable',
    deliverable_approved: 'Deliverable approved',
    campaign_completed: 'Campaign completed',
    dispute_raised: 'Campaign frozen: dispute raised',
    dispute_responded: 'Respondent submitted dispute statement',
    dispute_resolved: 'Dispute resolved by admin',
}

export function CampaignDisputePanel({
    requestId,
    requestStatus,
    currentUserId,
    businessUserId,
    creatorUserId,
    disputes,
    canRaiseDispute,
    raiseOpen,
    onOpenRaise,
    onCloseRaise,
    initialReason,
    onMutated,
}: {
    requestId: number | string
    requestStatus: string
    currentUserId?: number
    businessUserId: number
    creatorUserId: number
    disputes: DisputeRecord[]
    canRaiseDispute: boolean
    raiseOpen: boolean
    onOpenRaise: (prefillReason?: string) => void
    onCloseRaise: () => void
    initialReason: string
    onMutated: (msg: string) => Promise<void>
}) {
    const [reason, setReason] = useState(initialReason)
    const [evidenceInput, setEvidenceInput] = useState('')
    const [statement, setStatement] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        if (raiseOpen && initialReason) {
            setReason(initialReason)
        }
    }, [raiseOpen, initialReason])

    const partyLabel = (userId: number | null) => {
        if (!userId) return 'No fault assigned'
        if (userId === businessUserId) return 'Business Partner'
        if (userId === creatorUserId) return 'Creator Partner'
        return `User #${userId}`
    }

    const handleRaiseSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError(null)
        const text = (reason || initialReason).trim()
        if (!text) {
            setError('A dispute reason is required.')
            return
        }

        const urls = evidenceInput
            .split(/[\n,]+/)
            .map((u) => u.trim())
            .filter(Boolean)

        for (const u of urls) {
            if (!validateHttpsUrl(u)) {
                setError(`Invalid evidence URL: "${u}". Every evidence URL must start with https://`)
                return
            }
        }

        setBusy(true)
        try {
            const res = await fetch(`/api/requests/${requestId}/disputes`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ reason: text, evidence_urls: urls }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to raise dispute')
            }
            setReason('')
            setEvidenceInput('')
            onCloseRaise()
            await onMutated('Dispute opened. Campaign actions are frozen pending admin review.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to raise dispute')
        } finally {
            setBusy(false)
        }
    }

    const handleRespond = async (e: React.FormEvent, disputeId: number) => {
        e.preventDefault()
        setError(null)
        if (!statement.trim()) {
            setError('Please provide your official response statement.')
            return
        }

        setBusy(true)
        try {
            const res = await fetch(`/api/disputes/${disputeId}/respond`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ respondent_statement: statement.trim() }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to submit statement')
            }
            setStatement('')
            await onMutated('Statement recorded. Admin arbitration is now unlocked.')
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to submit response')
        } finally {
            setBusy(false)
        }
    }

    if (disputes.length === 0 && !canRaiseDispute) {
        return null
    }

    return (
        <section className="border border-border bg-card p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                <div className="flex items-center gap-2">
                    <Gavel className="size-4 text-primary" />
                    <h2 className="text-sm font-bold uppercase tracking-wider text-foreground">
                        Disputes &amp; Arbitration
                    </h2>
                </div>

                {canRaiseDispute && (
                    <button
                        type="button"
                        onClick={() => {
                            setReason(initialReason || '')
                            setError(null)
                            onOpenRaise()
                        }}
                        className="border border-destructive/50 bg-destructive/5 hover:bg-destructive/15 text-destructive px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                        <Plus className="size-3.5" />
                        <span>Raise a Dispute</span>
                    </button>
                )}
            </div>

            {error && !raiseOpen && (
                <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{error}</span>
                </div>
            )}

            {disputes.length === 0 ? (
                <div className="border border-dashed border-border p-4 text-xs text-muted-foreground">
                    No disputes raised on this campaign. If deliverables or cooperation break down while {requestStatus}, either party can open a formal dispute using the signed agreement and timeline as evidence.
                </div>
            ) : (
                <div className="space-y-4">
                    {disputes.map((d) => {
                        const sla = formatHoursCountdown(d.response_due_at)
                        const canRespondentReply =
                            d.status === 'open' &&
                            currentUserId === d.respondent_id &&
                            !d.respondent_responded_at &&
                            !d.is_response_window_elapsed &&
                            !sla.expired

                        return (
                            <div
                                key={d.dispute_id}
                                className={`border p-4 space-y-3 ${
                                    d.status === 'open'
                                        ? 'border-destructive/50 bg-destructive/5'
                                        : 'border-border bg-background'
                                }`}
                            >
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
                                    <div className="flex items-center gap-2">
                                        <span className="text-xs font-bold font-mono text-foreground">
                                            DISPUTE #{d.dispute_id}
                                        </span>
                                        <span
                                            className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                                                d.status === 'open'
                                                    ? 'border-destructive text-destructive bg-destructive/10'
                                                    : 'border-primary text-primary bg-primary/10'
                                            }`}
                                        >
                                            {d.status === 'open'
                                                ? 'Open'
                                                : `Resolved (${d.outcome})`}
                                        </span>
                                    </div>
                                    <span className="text-[11px] font-mono text-muted-foreground">
                                        Raised {formatIstDateTime(d.raised_at)} IST
                                    </span>
                                </div>

                                <div className="text-xs space-y-2">
                                    <div>
                                        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                                            Raised by {partyLabel(d.raised_by)}
                                        </span>
                                        <p className="text-foreground font-medium leading-relaxed mt-0.5">
                                            {d.reason}
                                        </p>
                                    </div>

                                    {d.evidence_urls && d.evidence_urls.length > 0 && (
                                        <div className="space-y-1">
                                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                                                Evidence Links
                                            </span>
                                            <div className="flex flex-wrap gap-2">
                                                {d.evidence_urls.map((url, idx) => (
                                                    <a
                                                        key={idx}
                                                        href={url}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="inline-flex items-center gap-1 border border-border bg-card px-2.5 py-1 text-[11px] font-mono text-primary hover:underline"
                                                    >
                                                        <span>Evidence #{idx + 1}</span>
                                                        <ExternalLink className="size-3" />
                                                    </a>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {/* 72-hour Window Countdown */}
                                    {d.status === 'open' && (
                                        <div className="flex items-center gap-2 text-[11px] font-semibold border border-border bg-card px-3 py-2">
                                            <Clock className="size-3.5 text-warning shrink-0" />
                                            <span className="text-foreground">
                                                {d.respondent_responded_at
                                                    ? `Respondent replied ${formatIstDateTime(d.respondent_responded_at)} IST — awaiting admin decision`
                                                    : sla.label}
                                            </span>
                                        </div>
                                    )}

                                    {/* Existing Respondent Statement */}
                                    {d.respondent_statement && (
                                        <div className="border-l-2 border-primary bg-muted/40 p-3 space-y-1">
                                            <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                                Respondent Statement ({partyLabel(d.respondent_id)})
                                            </div>
                                            <p className="text-xs text-foreground leading-relaxed">
                                                {d.respondent_statement}
                                            </p>
                                        </div>
                                    )}

                                    {/* Respondent Reply Form */}
                                    {canRespondentReply && (
                                        <form
                                            onSubmit={(e) => handleRespond(e, d.dispute_id)}
                                            className="border border-border bg-card p-3.5 space-y-2.5"
                                        >
                                            <label className="text-xs font-bold text-foreground block">
                                                Submit Your Statement ({sla.label}) *
                                            </label>
                                            <textarea
                                                rows={3}
                                                required
                                                value={statement}
                                                onChange={(e) => setStatement(e.target.value)}
                                                placeholder="Present your factual response and timeline context for admin arbitration..."
                                                className="w-full border border-border bg-background p-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                                            />
                                            <button
                                                type="submit"
                                                disabled={busy}
                                                className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                                            >
                                                {busy ? 'Submitting...' : 'Submit Respondent Statement'}
                                            </button>
                                        </form>
                                    )}

                                    {/* Resolution Box */}
                                    {d.status === 'resolved' && (
                                        <div className="border border-primary/40 bg-primary/5 p-3.5 space-y-1.5">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-primary">
                                                    <ShieldCheck className="size-3.5" />
                                                    Admin Resolution: {d.outcome}
                                                </span>
                                                <span className="font-mono text-[10px] text-muted-foreground">
                                                    {formatIstDateTime(d.resolved_at)} IST
                                                </span>
                                            </div>
                                            <div className="text-[11px] font-semibold text-foreground">
                                                Fault determination: {partyLabel(d.faulty_user_id)}
                                            </div>
                                            {d.admin_notes && (
                                                <p className="text-xs text-muted-foreground leading-relaxed">
                                                    {d.admin_notes}
                                                </p>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        )
                    })}
                </div>
            )}

            {/* Raise Dispute Modal */}
            {raiseOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
                    <form
                        onSubmit={handleRaiseSubmit}
                        className="w-full max-w-lg border border-border bg-card p-6 space-y-4 shadow-2xl"
                    >
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <div>
                                <h3 className="text-base font-bold text-foreground">
                                    Raise a Campaign Dispute
                                </h3>
                                <p className="text-[11px] text-muted-foreground">
                                    Freezes submissions, approvals, and cancellation while admin reviews (72h response SLA).
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={onCloseRaise}
                                className="size-7 border border-border flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        {error && (
                            <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold">
                                {error}
                            </div>
                        )}

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Dispute Reason *
                            </label>
                            <textarea
                                rows={3}
                                required
                                value={reason || initialReason}
                                onChange={(e) => setReason(e.target.value)}
                                placeholder="Explain clearly what obligation or deadline in the signed agreement was breached..."
                                className="w-full border border-border bg-background p-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Evidence Links (optional, one HTTPS URL per line)
                            </label>
                            <textarea
                                rows={2}
                                value={evidenceInput}
                                onChange={(e) => setEvidenceInput(e.target.value)}
                                placeholder="https://instagram.com/p/...\nhttps://drive.google.com/..."
                                className="w-full border border-border bg-background p-3 text-xs font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                        </div>

                        <div className="flex justify-end gap-2 pt-2">
                            <button
                                type="button"
                                onClick={onCloseRaise}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={busy}
                                className="bg-destructive hover:bg-destructive/90 text-destructive-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {busy ? 'Opening Dispute...' : 'Submit Dispute & Freeze Campaign'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </section>
    )
}

export function CampaignActivityLog({ events }: { events: CampaignEventRow[] }) {
    const formatDetails = (details: Record<string, unknown> | null): string => {
        if (!details) return ''
        const parts: string[] = []
        if (details.version) parts.push(`v${details.version}`)
        if (details.offered_amount !== undefined)
            parts.push(`₹${Number(details.offered_amount).toLocaleString('en-IN')}`)
        if (details.deadline) parts.push(`Deadline ${formatIstDate(String(details.deadline))}`)
        if (details.new_deadline)
            parts.push(`New deadline ${formatIstDate(String(details.new_deadline))}`)
        if (details.outcome) parts.push(`Outcome: ${String(details.outcome)}`)
        if (details.reason) parts.push(`Reason: ${String(details.reason)}`)
        if (details.change_note) parts.push(`Note: ${String(details.change_note)}`)
        return parts.join(' • ')
    }

    return (
        <section className="border border-border bg-card p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
                <div className="flex items-center gap-2">
                    <Activity className="size-4 text-primary" />
                    <h2 className="text-sm font-bold uppercase tracking-wider text-foreground">
                        Activity Log ({events.length})
                    </h2>
                </div>
                <span className="text-[10px] font-mono uppercase text-muted-foreground">
                    Append-Only Audit Trail
                </span>
            </div>

            {events.length === 0 ? (
                <div className="p-4 border border-dashed border-border text-xs text-muted-foreground">
                    No events recorded yet.
                </div>
            ) : (
                <ol className="divide-y divide-border border border-border bg-background">
                    {events.map((ev) => {
                        const extra = formatDetails(ev.details)
                        return (
                            <li
                                key={ev.event_id}
                                className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                            >
                                <div className="space-y-0.5 min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="px-1.5 py-0.5 border border-border bg-muted text-[9px] font-bold uppercase tracking-wider text-foreground">
                                            {ev.actor_role || 'SYSTEM'}
                                        </span>
                                        <span className="font-semibold text-foreground">
                                            {EVENT_LABELS[ev.event_type] || ev.event_type.replace(/_/g, ' ')}
                                        </span>
                                    </div>
                                    {extra && (
                                        <div className="text-[11px] text-muted-foreground truncate">
                                            {extra}
                                        </div>
                                    )}
                                </div>

                                <span className="text-[11px] font-mono text-muted-foreground shrink-0">
                                    {formatIstDateTime(ev.occurred_at)} IST
                                </span>
                            </li>
                        )
                    })}
                </ol>
            )}
        </section>
    )
}
