'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
    AlertCircle,
    AlertTriangle,
    Clock,
    Gavel,
    Loader2,
    Mail,
    MessageSquare,
    Plus,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
} from 'lucide-react'
import {
    CampaignSummaryLike,
    formatCurrencyInr,
    formatIstDate,
    getCampaignActionNeeded,
    getStatusBadgeStyles,
} from '@/lib/campaign-ui'
import { CompactStageProgress } from '@/components/requests/campaign-timeline'

interface RequestItem extends CampaignSummaryLike {
    request_id: number
    business_id: number
    creator_id: number
    collab_type: 'paid' | 'barter' | 'hybrid'
    offered_amount: number
    offer_details: string
    deliverables: string | null
    message: string | null
    status: 'pending' | 'accepted' | 'disputed' | 'rejected' | 'completed' | 'cancelled'
    requested_at: string
    responded_at: string | null
    deadline: string | null
    business_name: string
    creator_name: string
    creator_handle: string | null
    contact_phone?: string | null
}

export default function BusinessRequestsPage() {
    const [requests, setRequests] = useState<RequestItem[]>([])
    const [currentUserId, setCurrentUserId] = useState<number | undefined>(undefined)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [statusFilter, setStatusFilter] = useState<
        'all' | 'action_needed' | 'pending' | 'accepted' | 'disputed' | 'completed' | 'rejected'
    >('all')
    const [contactModalItem, setContactModalItem] = useState<RequestItem | null>(null)

    const fetchRequests = async () => {
        setLoading(true)
        setError(null)
        try {
            const [meRes, reqRes] = await Promise.all([
                fetch('/api/auth/me', { credentials: 'include' }),
                fetch('/api/requests?limit=100', { credentials: 'include' }),
            ])
            if (meRes.ok) {
                const meData = await meRes.json()
                setCurrentUserId(meData.user?.user_id)
            }
            const data = await reqRes.json()
            if (!reqRes.ok || !data.success) {
                throw new Error(data.error || 'Failed to load requests')
            }
            setRequests(data.data || [])
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to fetch collaboration requests')
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        fetchRequests()
    }, [])

    const getInitials = (name: string) =>
        name
            .split(' ')
            .map((n) => n[0])
            .slice(0, 2)
            .join('')
            .toUpperCase()

    const parseDeliverables = (raw: string | null) => {
        if (!raw) return ['Structured Deliverables']
        return raw
            .split(/[\n,]+/)
            .map((s) => s.trim())
            .filter(Boolean)
    }

    const actionNeededCount = requests.filter((r) =>
        Boolean(getCampaignActionNeeded(r, 'business', currentUserId))
    ).length

    const counts = {
        all: requests.length,
        action_needed: actionNeededCount,
        pending: requests.filter((r) => r.status === 'pending').length,
        accepted: requests.filter((r) => r.status === 'accepted').length,
        disputed: requests.filter((r) => r.status === 'disputed').length,
        completed: requests.filter((r) => r.status === 'completed').length,
        rejected: requests.filter((r) => r.status === 'rejected').length,
    }

    const filteredRequests = requests.filter((r) => {
        if (statusFilter === 'all') return true
        if (statusFilter === 'action_needed') {
            return Boolean(getCampaignActionNeeded(r, 'business', currentUserId))
        }
        return r.status === statusFilter
    })

    return (
        <main className="space-y-8">
            <div className="border border-border bg-card p-6 rounded-none shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">
                        Collaboration Requests &amp; Campaigns
                    </h1>
                    <p className="text-sm text-muted-foreground">
                        Track agreement signatures, post-sign deadlines, submitted links, and milestone progress.
                    </p>
                </div>

                <Link
                    href="/business/discover"
                    className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium text-sm px-5 py-3 flex items-center gap-2 transition-colors rounded-none shadow-sm self-start md:self-auto"
                >
                    <Plus className="size-4" />
                    <span>New Booking Brief</span>
                </Link>
            </div>

            <div className="flex flex-wrap gap-2 border-b border-border pb-3">
                {[
                    { id: 'all', label: `All Campaigns (${counts.all})` },
                    { id: 'action_needed', label: `Action Needed (${counts.action_needed})` },
                    { id: 'pending', label: `Pending Agreement (${counts.pending})` },
                    { id: 'accepted', label: `Active (${counts.accepted})` },
                    { id: 'disputed', label: `Disputed (${counts.disputed})` },
                    { id: 'completed', label: `Completed (${counts.completed})` },
                    ...(counts.rejected > 0
                        ? [{ id: 'rejected', label: `Declined (${counts.rejected})` }]
                        : []),
                ].map((tab) => (
                    <button
                        key={tab.id}
                        type="button"
                        onClick={() => setStatusFilter(tab.id as typeof statusFilter)}
                        className={`px-4 py-2 text-xs font-bold transition-colors cursor-pointer rounded-none border ${statusFilter === tab.id
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-muted'
                            }`}
                    >
                        {tab.label}
                    </button>
                ))}
            </div>

            {loading ? (
                <div className="border border-border bg-card p-12 text-center rounded-none shadow-sm flex flex-col items-center justify-center space-y-3">
                    <Loader2 className="size-8 text-primary animate-spin" />
                    <p className="text-sm text-muted-foreground">Loading campaigns...</p>
                </div>
            ) : error ? (
                <div className="border border-destructive/20 bg-destructive/5 p-6 rounded-none text-center space-y-3">
                    <AlertCircle className="size-8 text-destructive mx-auto" />
                    <p className="text-sm font-semibold text-destructive">{error}</p>
                    <button
                        type="button"
                        onClick={fetchRequests}
                        className="inline-flex items-center gap-2 bg-background border border-border px-4 py-2 text-xs font-bold hover:bg-muted rounded-none transition-colors cursor-pointer"
                    >
                        <RefreshCw className="size-3.5" />
                        <span>Try Again</span>
                    </button>
                </div>
            ) : filteredRequests.length === 0 ? (
                <div className="border border-border bg-card p-12 text-center rounded-none shadow-sm space-y-3">
                    <ShieldCheck className="size-10 text-muted-foreground mx-auto stroke-1" />
                    <h3 className="text-base font-bold text-foreground">No campaigns found</h3>
                    <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                        {statusFilter === 'all'
                            ? "You haven't sent any booking briefs yet. Discover Goan creators to start collaborating."
                            : 'No campaigns match the active filter.'}
                    </p>
                    {statusFilter === 'all' && (
                        <Link
                            href="/business/discover"
                            className="inline-flex items-center gap-2 bg-primary text-primary-foreground px-4 py-2 text-xs font-bold rounded-none hover:bg-primary/90 transition-colors mt-2"
                        >
                            <Plus className="size-3.5" />
                            <span>Browse Creators</span>
                        </Link>
                    )}
                </div>
            ) : (
                <div className="space-y-4">
                    {filteredRequests.map((req) => {
                        const statusInfo = getStatusBadgeStyles(req.status)
                        const actionNeeded = getCampaignActionNeeded(req, 'business', currentUserId)

                        return (
                            <div
                                key={req.request_id}
                                className="border border-border bg-card p-5 rounded-none shadow-sm space-y-4 hover:border-primary/50 transition-colors"
                            >
                                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-border pb-3">
                                    <div className="flex items-center gap-3">
                                        <div className="size-12 border border-border shrink-0 bg-muted flex items-center justify-center font-bold text-sm text-muted-foreground">
                                            {getInitials(req.creator_name)}
                                        </div>
                                        <div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Link
                                                    href={`/business/requests/${req.request_id}`}
                                                    className="text-sm font-bold text-foreground hover:text-primary hover:underline transition-colors"
                                                >
                                                    {req.creator_name}
                                                </Link>
                                                <span className="text-xs text-muted-foreground font-mono">
                                                    {req.creator_handle
                                                        ? `@${req.creator_handle.replace(/^@/, '')}`
                                                        : `@creator_${req.creator_id}`}
                                                </span>
                                                <Link
                                                    href={`/business/requests/${req.request_id}`}
                                                    className="text-[10px] text-muted-foreground border border-border px-1.5 py-0.5 font-mono hover:border-primary hover:text-primary transition-colors"
                                                >
                                                    REQ-{req.request_id}
                                                </Link>
                                            </div>
                                            <div className="text-xs text-muted-foreground">
                                                Collab:{' '}
                                                <strong className="text-foreground capitalize">
                                                    {req.collab_type}
                                                </strong>{' '}
                                                &bull; Offer:{' '}
                                                <strong className="text-foreground">
                                                    {formatCurrencyInr(req.collab_type, req.offered_amount)}
                                                </strong>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2">
                                        {actionNeeded && (
                                            <span
                                                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider border ${actionNeeded.tone === 'danger'
                                                    ? 'border-destructive bg-destructive/10 text-destructive'
                                                    : actionNeeded.tone === 'warning'
                                                        ? 'border-warning bg-warning/10 text-warning'
                                                        : 'border-primary bg-primary/10 text-primary'
                                                    }`}
                                            >
                                                <Clock className="size-3" />
                                                <span>Action needed: {actionNeeded.label}</span>
                                            </span>
                                        )}

                                        {req.is_overdue && req.status === 'accepted' && (
                                            <span className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase border border-warning bg-warning/10 text-warning">
                                                <AlertTriangle className="size-3" />
                                                <span>Overdue</span>
                                            </span>
                                        )}

                                        {req.creator_is_restricted &&
                                            (req.status === 'pending' || req.status === 'accepted') && (
                                                <span className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase border border-destructive bg-destructive/10 text-destructive">
                                                    <ShieldAlert className="size-3" />
                                                    <span>Creator Restricted</span>
                                                </span>
                                            )}

                                        {req.status === 'disputed' && (
                                            <span className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase border border-destructive bg-destructive/10 text-destructive">
                                                <Gavel className="size-3" />
                                                <span>Disputed</span>
                                            </span>
                                        )}

                                        <span
                                            className={`text-[10px] font-bold px-2.5 py-1 uppercase tracking-wider border ${statusInfo.className}`}
                                        >
                                            {statusInfo.label}
                                        </span>
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                                    <div className="md:col-span-8 space-y-2">
                                        <h4 className="text-sm font-bold text-foreground">
                                            {req.offer_details || 'Collaboration Proposal'}
                                        </h4>
                                        <div className="flex flex-wrap gap-2 text-xs">
                                            {parseDeliverables(req.deliverables).map((deliv, i) => (
                                                <span
                                                    key={`${deliv}-${i}`}
                                                    className="border border-border bg-muted px-2.5 py-1 text-muted-foreground font-medium"
                                                >
                                                    {deliv}
                                                </span>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="md:col-span-4 border border-border bg-background p-3">
                                        <CompactStageProgress item={req} />
                                    </div>
                                </div>

                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-border text-xs">
                                    <div className="flex flex-wrap items-center gap-4 text-muted-foreground">
                                        <span>Requested: {formatIstDate(req.requested_at)}</span>
                                        <span className="font-medium text-foreground">
                                            Deadline:{' '}
                                            {req.deadline ? formatIstDate(req.deadline) : 'Set after signing'}
                                        </span>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2">
                                        <Link
                                            href={`/business/requests/${req.request_id}`}
                                            className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs px-3.5 py-1.5 transition-colors"
                                        >
                                            Open Campaign &rarr;
                                        </Link>
                                        <Link
                                            href={`/business/creators/${req.creator_id}`}
                                            className="border border-border bg-background hover:bg-muted font-medium text-xs px-3 py-1.5 text-foreground transition-colors"
                                        >
                                            Profile
                                        </Link>
                                        {(req.status === 'accepted' ||
                                            req.status === 'disputed' ||
                                            req.status === 'completed') && (
                                                <button
                                                    type="button"
                                                    onClick={() => setContactModalItem(req)}
                                                    className="border border-border bg-background hover:bg-muted text-foreground font-medium text-xs px-3 py-1.5 transition-colors cursor-pointer inline-flex items-center gap-1.5"
                                                >
                                                    <MessageSquare className="size-3.5 text-primary" />
                                                    <span>Contact</span>
                                                </button>
                                            )}
                                    </div>
                                </div>
                            </div>
                        )
                    })}
                </div>
            )}

            {contactModalItem && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
                    <div className="bg-card border border-border p-6 shadow-xl max-w-md w-full space-y-4">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="font-bold text-foreground flex items-center gap-2">
                                <Mail className="size-4 text-primary" />
                                <span>Counterpart Contact Info</span>
                            </h3>
                            <button
                                type="button"
                                onClick={() => setContactModalItem(null)}
                                className="text-muted-foreground hover:text-foreground text-sm font-bold cursor-pointer"
                            >
                                ✕
                            </button>
                        </div>
                        <div className="space-y-2 text-sm">
                            <p>
                                <span className="text-muted-foreground text-xs uppercase font-bold block">
                                    Creator Name
                                </span>
                                <span className="font-semibold text-foreground">
                                    {contactModalItem.creator_name}
                                </span>
                            </p>
                            {contactModalItem.creator_handle && (
                                <p>
                                    <span className="text-muted-foreground text-xs uppercase font-bold block">
                                        Instagram Handle
                                    </span>
                                    <span className="font-mono text-primary font-semibold">
                                        @{contactModalItem.creator_handle.replace(/^@/, '')}
                                    </span>
                                </p>
                            )}
                            <div className="p-3 bg-muted/50 text-xs text-muted-foreground border border-border">
                                Contact details remain unlocked for active, disputed, and completed collaborations.
                            </div>
                        </div>
                        <div className="pt-2 flex justify-end">
                            <button
                                type="button"
                                onClick={() => setContactModalItem(null)}
                                className="bg-primary text-primary-foreground font-medium text-xs px-4 py-2 cursor-pointer"
                            >
                                Close
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </main>
    )
}
