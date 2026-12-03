'use client'

import { useState } from 'react'
import {
    AlertCircle,
    CheckCircle2,
    Clock,
    ExternalLink,
    RotateCcw,
    Send,
    ShieldCheck,
    X,
} from 'lucide-react'
import {
    formatIstDateTime,
    validateDeliverableUrl,
} from '@/lib/campaign-ui'

export interface DeliverableSubmissionRow {
    submission_id: number
    request_id: number
    item_id: number
    post_url: string
    submitted_at: string
    status: 'submitted' | 'approved' | 'revision_requested'
    reviewed_at: string | null
    reviewer_note: string | null
}

export interface CampaignDeliverableItem {
    item_id: number
    agreement_id: number
    item_type: 'reel' | 'story' | 'post' | 'video' | 'other'
    platform: 'instagram' | 'youtube'
    description: string
    sort_order: number
    latest_submission: DeliverableSubmissionRow | null
    submissions: DeliverableSubmissionRow[]
}

export function CampaignDeliverablesPanel({
    requestId,
    requestStatus,
    deadline,
    isCreator,
    isBusiness,
    items,
    onMutated,
}: {
    requestId: number | string
    requestStatus: string
    deadline: string | null
    isCreator: boolean
    isBusiness: boolean
    items: CampaignDeliverableItem[]
    onMutated: (msg: string) => Promise<void>
}) {
    const [urlInputs, setUrlInputs] = useState<Record<number, string>>({})
    const [urlTouched, setUrlTouched] = useState<Record<number, boolean>>({})
    const [busyItemId, setBusyItemId] = useState<number | null>(null)
    const [busySubId, setBusySubId] = useState<number | null>(null)
    const [panelError, setPanelError] = useState<string | null>(null)

    const [revisionModalSub, setRevisionModalSub] = useState<DeliverableSubmissionRow | null>(null)
    const [revisionNote, setRevisionNote] = useState('')

    const approvedCount = items.filter(
        (it) => it.latest_submission?.status === 'approved'
    ).length

    const handleSubmitUrl = async (e: React.FormEvent, item: CampaignDeliverableItem) => {
        e.preventDefault()
        setPanelError(null)
        setUrlTouched((prev) => ({ ...prev, [item.item_id]: true }))

        const rawUrl = urlInputs[item.item_id] || ''
        const check = validateDeliverableUrl(item.platform, rawUrl)
        if (!check.valid) {
            return
        }

        setBusyItemId(item.item_id)
        try {
            const res = await fetch(`/api/requests/${requestId}/submissions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    item_id: item.item_id,
                    post_url: rawUrl.trim(),
                }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to submit deliverable link')
            }
            setUrlInputs((prev) => ({ ...prev, [item.item_id]: '' }))
            setUrlTouched((prev) => ({ ...prev, [item.item_id]: false }))
            await onMutated('Deliverable link submitted for review.')
        } catch (err) {
            setPanelError(err instanceof Error ? err.message : 'Submission failed')
        } finally {
            setBusyItemId(null)
        }
    }

    const handleReviewSubmission = async (
        submissionId: number,
        decision: 'approve' | 'revision_requested',
        note?: string
    ) => {
        setPanelError(null)
        setBusySubId(submissionId)
        try {
            const res = await fetch(
                `/api/requests/${requestId}/submissions/${submissionId}`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({
                        decision,
                        reviewer_note: note?.trim() || null,
                    }),
                }
            )
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to review submission')
            }
            setRevisionModalSub(null)
            setRevisionNote('')
            await onMutated(
                decision === 'approve'
                    ? 'Deliverable approved.'
                    : 'Revision requested on deliverable.'
            )
        } catch (err) {
            setPanelError(err instanceof Error ? err.message : 'Review failed')
        } finally {
            setBusySubId(null)
        }
    }

    const statusBadge = (sub: DeliverableSubmissionRow | null) => {
        if (!sub) {
            return {
                label: 'Not Submitted',
                className: 'border-border bg-muted text-muted-foreground',
                icon: Clock,
            }
        }
        if (sub.status === 'approved') {
            return {
                label: 'Approved',
                className: 'border-primary bg-primary/10 text-primary',
                icon: CheckCircle2,
            }
        }
        if (sub.status === 'revision_requested') {
            return {
                label: 'Revision Requested',
                className: 'border-destructive bg-destructive/10 text-destructive',
                icon: RotateCcw,
            }
        }
        return {
            label: 'Awaiting Business Review',
            className: 'border-warning bg-warning/10 text-warning',
            icon: Clock,
        }
    }

    return (
        <section className="border border-border bg-card p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                <div className="flex items-center gap-2">
                    <ShieldCheck className="size-4 text-primary" />
                    <h2 className="text-sm font-bold uppercase tracking-wider text-foreground">
                        Deliverables Checklist ({approvedCount}/{items.length} Approved)
                    </h2>
                </div>

                {requestStatus === 'accepted' && !deadline && (
                    <span className="text-[11px] font-semibold text-warning">
                        Waiting for business to set post-signature deadline
                    </span>
                )}
            </div>

            {panelError && (
                <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{panelError}</span>
                </div>
            )}

            {items.length === 0 ? (
                <div className="p-6 border border-dashed border-border text-center text-xs text-muted-foreground">
                    No deliverables found for this agreement.
                </div>
            ) : (
                <div className="space-y-4">
                    {items.map((item, idx) => {
                        const latest = item.latest_submission
                        const badge = statusBadge(latest)
                        const BadgeIcon = badge.icon

                        const canCreatorSubmit =
                            isCreator &&
                            requestStatus === 'accepted' &&
                            Boolean(deadline) &&
                            (!latest || latest.status === 'revision_requested')

                        const canBusinessReview =
                            isBusiness &&
                            requestStatus === 'accepted' &&
                            latest?.status === 'submitted'

                        const currentUrl = urlInputs[item.item_id] || ''
                        const domainCheck = validateDeliverableUrl(item.platform, currentUrl)
                        const showInlineError =
                            (urlTouched[item.item_id] || currentUrl.trim().length > 0) &&
                            !domainCheck.valid

                        return (
                            <div
                                key={item.item_id}
                                className="border border-border bg-background p-4 space-y-3"
                            >
                                {/* Row Header */}
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div className="space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <span className="font-mono text-[10px] font-bold text-muted-foreground">
                                                #{idx + 1}
                                            </span>
                                            <span className="border border-border bg-muted px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-foreground">
                                                {item.platform} &bull; {item.item_type}
                                            </span>
                                        </div>
                                        <p className="text-xs sm:text-sm font-bold text-foreground">
                                            {item.description}
                                        </p>
                                    </div>

                                    <span
                                        className={`inline-flex items-center gap-1.5 border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${badge.className}`}
                                    >
                                        <BadgeIcon className="size-3" />
                                        <span>{badge.label}</span>
                                    </span>
                                </div>

                                {/* Submitted Post URL + Reviewer Note */}
                                {latest && (
                                    <div className="border border-border bg-card p-3 space-y-2 text-xs">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <a
                                                href={latest.post_url}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-1.5 font-mono text-primary font-semibold hover:underline break-all"
                                            >
                                                <span>{latest.post_url}</span>
                                                <ExternalLink className="size-3.5 shrink-0" />
                                            </a>
                                            <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                                                Submitted {formatIstDateTime(latest.submitted_at)} IST
                                            </span>
                                        </div>

                                        {latest.reviewer_note && (
                                            <div
                                                className={`p-2.5 border text-xs ${
                                                    latest.status === 'revision_requested'
                                                        ? 'border-destructive/30 bg-destructive/5 text-foreground'
                                                        : 'border-border bg-muted/40 text-muted-foreground'
                                                }`}
                                            >
                                                <span className="text-[10px] font-bold uppercase tracking-wider block text-muted-foreground">
                                                    Reviewer Note ({formatIstDateTime(latest.reviewed_at)} IST)
                                                </span>
                                                <p className="mt-0.5 font-medium">{latest.reviewer_note}</p>
                                            </div>
                                        )}

                                        {/* Business Review Buttons */}
                                        {canBusinessReview && (
                                            <div className="flex flex-wrap gap-2 pt-1">
                                                <button
                                                    type="button"
                                                    disabled={busySubId === latest.submission_id}
                                                    onClick={() =>
                                                        handleReviewSubmission(latest.submission_id, 'approve')
                                                    }
                                                    className="bg-primary hover:bg-primary/90 text-primary-foreground px-3.5 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                                >
                                                    <CheckCircle2 className="size-3.5" />
                                                    <span>
                                                        {busySubId === latest.submission_id
                                                            ? 'Saving...'
                                                            : 'Approve'}
                                                    </span>
                                                </button>
                                                <button
                                                    type="button"
                                                    disabled={busySubId === latest.submission_id}
                                                    onClick={() => {
                                                        setPanelError(null)
                                                        setRevisionNote('')
                                                        setRevisionModalSub(latest)
                                                    }}
                                                    className="border border-destructive/40 bg-background hover:bg-destructive/10 text-destructive px-3.5 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                                                >
                                                    <RotateCcw className="size-3.5" />
                                                    <span>Request Revision</span>
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {/* Creator Inline URL Submission Form */}
                                {canCreatorSubmit && (
                                    <form
                                        onSubmit={(e) => handleSubmitUrl(e, item)}
                                        className="space-y-2 pt-1"
                                    >
                                        <div className="flex flex-col sm:flex-row gap-2">
                                            <input
                                                type="url"
                                                value={currentUrl}
                                                onBlur={() =>
                                                    setUrlTouched((prev) => ({
                                                        ...prev,
                                                        [item.item_id]: true,
                                                    }))
                                                }
                                                onChange={(e) =>
                                                    setUrlInputs((prev) => ({
                                                        ...prev,
                                                        [item.item_id]: e.target.value,
                                                    }))
                                                }
                                                placeholder={
                                                    item.platform === 'instagram'
                                                        ? 'https://www.instagram.com/reel/...'
                                                        : 'https://youtu.be/... or https://www.youtube.com/watch?v=...'
                                                }
                                                className="flex-1 border border-border bg-card px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                                            />
                                            <button
                                                type="submit"
                                                disabled={busyItemId === item.item_id || !domainCheck.valid}
                                                className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                                            >
                                                <Send className="size-3.5" />
                                                <span>
                                                    {busyItemId === item.item_id
                                                        ? 'Submitting...'
                                                        : latest?.status === 'revision_requested'
                                                        ? 'Resubmit Link'
                                                        : 'Submit Link'}
                                                </span>
                                            </button>
                                        </div>

                                        {showInlineError && domainCheck.error && (
                                            <p className="text-[11px] font-semibold text-destructive">
                                                {domainCheck.error}
                                            </p>
                                        )}
                                    </form>
                                )}

                                {/* Earlier submission attempts if > 1 */}
                                {item.submissions.length > 1 && (
                                    <div className="text-[10px] text-muted-foreground font-mono">
                                        {item.submissions.length} total submission attempts recorded for this deliverable.
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>
            )}

            {/* Business Request Revision Dialog */}
            {revisionModalSub && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
                    <form
                        onSubmit={(e) => {
                            e.preventDefault()
                            if (!revisionNote.trim()) {
                                setPanelError('Revision note is required.')
                                return
                            }
                            handleReviewSubmission(
                                revisionModalSub.submission_id,
                                'revision_requested',
                                revisionNote
                            )
                        }}
                        className="w-full max-w-md border border-border bg-card p-6 space-y-4 shadow-2xl"
                    >
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="text-base font-bold text-foreground">
                                Request Deliverable Revision
                            </h3>
                            <button
                                type="button"
                                onClick={() => setRevisionModalSub(null)}
                                className="size-7 border border-border flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Revision Instructions *
                            </label>
                            <textarea
                                rows={3}
                                required
                                value={revisionNote}
                                onChange={(e) => setRevisionNote(e.target.value)}
                                placeholder="Specify what needs updating cleanly (e.g. add @handle tag, fix audio cut)..."
                                className="w-full border border-border bg-background p-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                        </div>

                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setRevisionModalSub(null)}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={busySubId === revisionModalSub.submission_id}
                                className="bg-destructive hover:bg-destructive/90 text-destructive-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {busySubId === revisionModalSub.submission_id
                                    ? 'Sending...'
                                    : 'Send Revision Request'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </section>
    )
}
