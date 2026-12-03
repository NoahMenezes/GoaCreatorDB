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
    RefreshCw,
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

interface CollaborationItem extends CampaignSummaryLike {
    request_id: number
    business_id: number
    business_name: string
    creator_id: number
    creator_name: string
    business_area: string
    business_taluka: string
    creator_area: string
    creator_taluka: string
    collab_type: 'paid' | 'barter' | 'hybrid'
    offered_amount: number
    offer_details: string
    deliverables: string | null
    message: string | null
    status: 'accepted' | 'disputed' | 'completed'
    requested_at: string
    responded_at: string | null
    deadline: string | null
}

export default function CreatorCollaborationsPage() {
    const [collaborations, setCollaborations] = useState<CollaborationItem[]>([])
    const [currentUserId, setCurrentUserId] = useState<number | undefined>(undefined)
    const [filter, setFilter] = useState<
        'all' | 'action_needed' | 'accepted' | 'disputed' | 'completed'
    >('all')
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    const loadCollaborations = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const [meRes, res] = await Promise.all([
                fetch('/api/auth/me', { credentials: 'include' }),
                fetch('/api/collaborations', { credentials: 'include' }),
            ])
            if (meRes.ok) {
                const meData = await meRes.json()
                setCurrentUserId(meData.user?.user_id)
            }
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to load collaborations')
            }
            setCollaborations(data.data || [])
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Collaborations load error')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        loadCollaborations()
    }, [loadCollaborations])

    const getInitials = (name: string) =>
        name
            .split(' ')
            .map((n) => n[0])
            .slice(0, 2)
            .join('')
            .toUpperCase()

    const actionNeededCount = collaborations.filter((c) =>
        Boolean(getCampaignActionNeeded(c, 'creator', currentUserId))
    ).length

    const counts = {
        all: collaborations.length,
        action_needed: actionNeededCount,
        accepted: collaborations.filter((c) => c.status === 'accepted').length,
        disputed: collaborations.filter((c) => c.status === 'disputed').length,
        completed: collaborations.filter((c) => c.status === 'completed').length,
    }

    const tabs = [
        { id: 'all', label: `All (${counts.all})` },
        { id: 'action_needed', label: `Action Needed (${counts.action_needed})` },
        { id: 'accepted', label: `Active (${counts.accepted})` },
        ...(counts.disputed > 0
            ? [{ id: 'disputed' as const, label: `Disputed (${counts.disputed})` }]
            : []),
        { id: 'completed', label: `Completed (${counts.completed})` },
    ] as const

    const filtered = collaborations.filter((c) => {
        if (filter === 'all') return true
        if (filter === 'action_needed') {
            return Boolean(getCampaignActionNeeded(c, 'creator', currentUserId))
        }
        return c.status === filter
    })

    return (
        <main className="space-y-8">
            <div className="border border-border bg-card p-6 rounded-none shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h1 className="text-xl sm:text-2xl font-bold text-foreground tracking-tight">
                        Collaborations
                    </h1>
                    <p className="text-sm text-muted-foreground">
                        Monitor live campaign stages, post-submission reviews, deadlines, and disputes.
                    </p>
                </div>
            </div>

            <div className="flex flex-wrap gap-2 border-b border-border pb-3">
                {tabs.map((tab) => (
                    <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilter(tab.id)}
                        className={`px-4 py-2 text-xs font-bold transition-colors cursor-pointer rounded-none border ${
                            filter === tab.id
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
                        <p className="text-sm text-muted-foreground">Loading collaborations...</p>
                    </div>
                ) : error ? (
                    <div className="border border-destructive/20 bg-destructive/5 p-6 rounded-none text-center space-y-3">
                        <AlertCircle className="size-8 text-destructive mx-auto" />
                        <p className="text-sm font-semibold text-destructive">{error}</p>
                        <button
                            type="button"
                            onClick={loadCollaborations}
                            className="inline-flex items-center gap-2 bg-background border border-border px-4 py-2 text-xs font-bold hover:bg-muted rounded-none transition-colors cursor-pointer"
                        >
                            <RefreshCw className="size-3.5" />
                            <span>Try Again</span>
                        </button>
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="border border-border bg-muted/30 p-12 rounded-none text-center space-y-3">
                        <ShieldCheck className="size-10 text-muted-foreground mx-auto stroke-1" />
                        <h3 className="text-base font-bold text-foreground">No collaborations found</h3>
                        <p className="text-sm text-muted-foreground max-w-sm mx-auto">
                            {filter === 'all'
                                ? 'Signed, disputed, and completed collaborations appear here.'
                                : 'No collaborations match the active filter.'}
                        </p>
                    </div>
                ) : (
                    <div className="overflow-x-auto border border-border bg-card">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="border-b border-border bg-muted/50">
                                    <th className="px-4 py-3.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                                        Campaign
                                    </th>
                                    <th className="px-4 py-3.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                                        Progress
                                    </th>
                                    <th className="px-4 py-3.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                                        Status &amp; Alerts
                                    </th>
                                    <th className="px-4 py-3.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                                        Budget
                                    </th>
                                    <th className="px-4 py-3.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                                        Deadline
                                    </th>
                                    <th className="px-4 py-3.5 text-[10px] font-bold text-muted-foreground uppercase tracking-wider text-right">
                                        Action
                                    </th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                                {filtered.map((col) => {
                                    const badge = getStatusBadgeStyles(col.status)
                                    const actionNeeded = getCampaignActionNeeded(
                                        col,
                                        'creator',
                                        currentUserId
                                    )

                                    return (
                                        <tr
                                            key={col.request_id}
                                            className="hover:bg-muted/40 transition-colors"
                                        >
                                            <td className="px-4 py-4">
                                                <div className="flex items-center gap-3">
                                                    <div className="size-10 border border-border bg-muted flex items-center justify-center font-bold text-xs text-muted-foreground shrink-0">
                                                        {getInitials(col.business_name)}
                                                    </div>
                                                    <div className="min-w-0">
                                                        <Link
                                                            href={`/creator/requests/${col.request_id}`}
                                                            className="text-xs font-bold text-foreground hover:text-primary hover:underline block truncate max-w-[220px]"
                                                        >
                                                            {col.business_name}
                                                        </Link>
                                                        <div className="text-[11px] text-muted-foreground truncate max-w-[220px]">
                                                            {col.offer_details || `REQ-${col.request_id}`}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>

                                            <td className="px-4 py-4">
                                                <CompactStageProgress item={col} />
                                            </td>

                                            <td className="px-4 py-4">
                                                <div className="flex flex-wrap gap-1.5">
                                                    <span
                                                        className={`text-[10px] font-bold px-2 py-0.5 uppercase tracking-wider border ${badge.className}`}
                                                    >
                                                        {badge.label}
                                                    </span>
                                                    {actionNeeded && (
                                                        <span
                                                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border ${
                                                                actionNeeded.tone === 'danger'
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
                                                    {col.is_overdue && col.status === 'accepted' && (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border border-warning bg-warning/10 text-warning">
                                                            <AlertTriangle className="size-3" />
                                                            <span>Overdue</span>
                                                        </span>
                                                    )}
                                                    {col.status === 'disputed' && (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border border-destructive bg-destructive/10 text-destructive">
                                                            <Gavel className="size-3" />
                                                            <span>Frozen</span>
                                                        </span>
                                                    )}
                                                </div>
                                            </td>

                                            <td className="px-4 py-4 text-xs text-foreground font-semibold whitespace-nowrap">
                                                {formatCurrencyInr(col.collab_type, col.offered_amount)}
                                            </td>

                                            <td className="px-4 py-4 text-xs font-mono text-muted-foreground whitespace-nowrap">
                                                {col.deadline ? formatIstDate(col.deadline) : 'Not set yet'}
                                            </td>

                                            <td className="px-4 py-4 text-right whitespace-nowrap">
                                                <Link
                                                    href={`/creator/requests/${col.request_id}`}
                                                    className="inline-flex items-center gap-1 text-xs font-bold text-primary hover:underline"
                                                >
                                                    <span>Manage</span>
                                                    <ChevronRight className="size-3.5" />
                                                </Link>
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </main>
    )
}
