'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
    AlertCircle,
    AlertTriangle,
    ChevronRight,
    Clock,
    Gavel,
    Loader2,
    MapPin,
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

interface CollaborationRequest extends CampaignSummaryLike {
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
    business_industry?: string
    creator_name: string
}

export default function CreatorRequestsPage() {
    const [requests, setRequests] = useState<CollaborationRequest[]>([])
    const [currentUserId, setCurrentUserId] = useState<number | undefined>(undefined)
    const [filter, setFilter] = useState<
        'all' | 'action_needed' | 'pending' | 'accepted' | 'disputed' | 'rejected'
    >('all')
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [selectedBrief, setSelectedBrief] = useState<CollaborationRequest | null>(null)

    const loadRequests = useCallback(async () => {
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
            setError(err instanceof Error ? err.message : 'Requests load error')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        loadRequests()
    }, [loadRequests])

    const getInitials = (name: string) =>
        name
            .split(' ')
            .map((n) => n[0])
            .slice(0, 2)
            .join('')
            .toUpperCase()

    const actionNeededCount = requests.filter((r) =>
        Boolean(getCampaignActionNeeded(r, 'creator', currentUserId))
    ).length

    const counts = {
        all: requests.length,
        action_needed: actionNeededCount,
        pending: requests.filter((r) => r.status === 'pending').length,
        accepted: requests.filter((r) => r.status === 'accepted').length,
        disputed: requests.filter((r) => r.status === 'disputed').length,
        rejected: requests.filter((r) => r.status === 'rejected').length,
    }

    const tabs = [
        { id: 'all', label: `All Requests (${counts.all})` },
        { id: 'action_needed', label: `Action Needed (${counts.action_needed})` },
        { id: 'pending', label: `Pending Agreement (${counts.pending})` },
        { id: 'accepted', label: `Active (${counts.accepted})` },
        { id: 'disputed', label: `Disputed (${counts.disputed})` },
        { id: 'rejected', label: `Declined (${counts.rejected})` },
    ] as const

    const filtered = requests.filter((r) => {
        if (filter === 'all') return true
        if (filter === 'action_needed') {
            return Boolean(getCampaignActionNeeded(r, 'creator', currentUserId))
        }
        return r.status === filter
    })

    return (
        <main className="space-y-8">
            <div className="border border-border bg-card p-6 rounded-none shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">
                        Collaboration Requests
                    </h1>
                    <p className="text-sm text-muted-foreground">
                        Review agreements, submit post URLs, and track 7-stage managed campaign progress.
                    </p>
                </div>
                <Link
                    href="/creator/collaborations"
                    className="bg-primary hover:bg-primary/90 text-primary-foreground font-medium text-sm px-5 py-3 flex items-center gap-2 transition-colors rounded-none shadow-sm self-start md:self-auto"
                >
                    <Plus className="size-4" />
                    <span>View Collaborations</span>
                </Link>
            </div>

            <div className="flex flex-wrap gap-2 border-b border-border pb-3">
                {tabs.map((tab) => (
                    <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilter(tab.id)}
                        className={`px-4 py-2 text-xs font-bold transition-colors cursor-pointer rounded-none border ${filter === tab.id
                            ? 'bg-primary text-primary-foreground border-primary'
                            : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-muted'
                            }`}
                    >
                        {tab.label}
                    </button>
                ))}
            </div>

            <div className="space-y-4">
                {loading ? (
                    <div className="border border-border bg-card p-12 text-center rounded-none shadow-sm flex flex-col items-center justify-center space-y-3">
                        <Loader2 className="size-8 text-primary animate-spin" />
                        <p className="text-sm text-muted-foreground">Loading collaboration requests...</p>
                    </div>
                ) : error ? (
                    <div className="border border-destructive/20 bg-destructive/5 p-6 rounded-none text-center space-y-3">
                        <AlertCircle className="size-8 text-destructive mx-auto" />
                        <p className="text-sm font-semibold text-destructive">{error}</p>
                        <button
                            type="button"
                            onClick={loadRequests}
                            className="inline-flex items-center gap-2 bg-background border border-border px-4 py-2 text-xs font-bold hover:bg-muted rounded-none transition-colors cursor-pointer"
                        >
                            <RefreshCw className="size-3.5" />
                            <span>Try Again</span>
                        </button>
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="border border-border bg-muted/30 p-12 rounded-none text-center space-y-3">
                        <ShieldCheck className="size-10 text-muted-foreground mx-auto stroke-1" />
                        <h3 className="text-base font-bold text-foreground">No requests found</h3>
                        <p className="text-sm text-muted-foreground max-w-sm mx-auto">
                            {filter === 'all'
                                ? 'No incoming collaboration requests received yet.'
                                : 'No campaigns match the selected filter.'}
                        </p>
                    </div>
                ) : (
                    filtered.map((req) => {
                        const statusInfo = getStatusBadgeStyles(req.status)
                        const actionNeeded = getCampaignActionNeeded(req, 'creator', currentUserId)

                        return (
                            <div
                                key={req.request_id}
                                className="border border-border bg-card p-5 rounded-none shadow-sm space-y-4 hover:border-primary/50 transition-colors"
                            >
                                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-border pb-3">
                                    <div className="flex items-center gap-3">
                                        <div className="size-12 border border-border shrink-0 bg-muted flex items-center justify-center font-bold text-sm text-muted-foreground">
                                            {getInitials(req.business_name)}
                                        </div>
                                        <div>
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Link
                                                    href={`/creator/requests/${req.request_id}`}
                                                    className="text-sm font-bold text-foreground hover:text-primary hover:underline transition-colors"
                                                >
                                                    {req.business_name}
                                                </Link>
                                                <span className="text-[10px] text-muted-foreground font-mono">
                                                    #REQ-{req.request_id}
                                                </span>
                                                {req.agreement_version && (
                                                    <span className="text-[10px] border border-border bg-muted px-1.5 py-0.5 font-mono text-muted-foreground">
                                                        v{req.agreement_version}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="text-xs text-muted-foreground">
                                                {req.deliverables || req.offer_details || 'Collaboration Proposal'}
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

                                        {req.business_is_restricted &&
                                            (req.status === 'pending' || req.status === 'accepted') && (
                                                <span className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase border border-destructive bg-destructive/10 text-destructive">
                                                    <ShieldAlert className="size-3" />
                                                    <span>Partner Restricted</span>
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
                                            {req.offer_details || req.deliverables || 'Collaboration Brief'}
                                        </h4>
                                        {req.message && (
                                            <p className="text-xs text-muted-foreground italic border-l-2 border-primary/30 pl-2">
                                                &ldquo;{req.message}&rdquo;
                                            </p>
                                        )}
                                        <div className="flex flex-wrap gap-2 text-xs">
                                            <span className="border border-border bg-muted px-2.5 py-1 text-muted-foreground font-medium">
                                                Offered: {formatCurrencyInr(req.collab_type, req.offered_amount)}
                                            </span>
                                            <span className="border border-border bg-muted px-2.5 py-1 text-muted-foreground font-medium flex items-center gap-1">
                                                <MapPin className="size-3 text-primary" />
                                                Deadline: {req.deadline ? formatIstDate(req.deadline) : 'Not set yet'}
                                            </span>
                                        </div>
                                    </div>

                                    <div className="md:col-span-4 border border-border bg-background p-3">
                                        <CompactStageProgress item={req} />
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
                                    <button
                                        type="button"
                                        onClick={() => setSelectedBrief(req)}
                                        className="border border-border bg-background hover:bg-muted text-foreground text-xs font-semibold px-3.5 py-2 inline-flex items-center gap-1.5 cursor-pointer"
                                    >
                                        <MessageSquare className="size-3.5 text-primary" />
                                        <span>Quick Brief</span>
                                    </button>

                                    <Link
                                        href={`/creator/requests/${req.request_id}`}
                                        className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs px-4 py-2 inline-flex items-center gap-1.5 transition-colors"
                                    >
                                        <span>
                                            {req.status === 'pending' && req.agreement_status === 'proposed'
                                                ? 'Review & Sign Agreement'
                                                : 'Open Campaign Workspace'}
                                        </span>
                                        <ChevronRight className="size-3.5" />
                                    </Link>
                                </div>
                            </div>
                        )
                    })
                )}
            </div>

            {selectedBrief && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
                    <div className="bg-card border border-border p-6 shadow-xl max-w-lg w-full space-y-4">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="font-bold text-foreground flex items-center gap-2">
                                <MessageSquare className="size-4 text-primary" />
                                <span>Campaign Brief: REQ-{selectedBrief.request_id}</span>
                            </h3>
                            <button
                                type="button"
                                onClick={() => setSelectedBrief(null)}
                                className="text-muted-foreground hover:text-foreground text-sm font-bold cursor-pointer"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="space-y-3 text-sm">
                            <div>
                                <span className="text-muted-foreground text-[10px] uppercase font-bold block">
                                    Business
                                </span>
                                <span className="font-semibold text-foreground text-base">
                                    {selectedBrief.business_name}
                                </span>
                                {selectedBrief.business_industry && (
                                    <span className="text-xs text-muted-foreground block">
                                        {selectedBrief.business_industry}
                                    </span>
                                )}
                            </div>
                            {selectedBrief.deliverables && (
                                <div>
                                    <span className="text-muted-foreground text-[10px] uppercase font-bold block">
                                        Deliverables
                                    </span>
                                    <p className="text-xs text-foreground bg-muted/40 p-2.5 border border-border">
                                        {selectedBrief.deliverables}
                                    </p>
                                </div>
                            )}
                            <div className="grid grid-cols-2 gap-3 pt-2 text-xs">
                                <div>
                                    <span className="text-muted-foreground text-[10px] uppercase font-bold block">
                                        Offer
                                    </span>
                                    <span className="font-bold text-primary">
                                        {formatCurrencyInr(selectedBrief.collab_type, selectedBrief.offered_amount)}
                                    </span>
                                </div>
                                <div>
                                    <span className="text-muted-foreground text-[10px] uppercase font-bold block">
                                        Deadline
                                    </span>
                                    <span className="font-semibold text-foreground">
                                        {selectedBrief.deadline ? formatIstDate(selectedBrief.deadline) : 'Not set yet'}
                                    </span>
                                </div>
                            </div>
                        </div>

                        <div className="pt-3 border-t border-border flex justify-between items-center">
                            <Link
                                href={`/creator/requests/${selectedBrief.request_id}`}
                                className="text-xs font-bold text-primary hover:underline"
                            >
                                Open Campaign Page &rarr;
                            </Link>
                            <button
                                type="button"
                                onClick={() => setSelectedBrief(null)}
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
