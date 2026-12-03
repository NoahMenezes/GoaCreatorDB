'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
    AlertCircle,
    ArrowRight,
    CheckCircle2,
    Clock,
    Gavel,
    Loader2,
    ShieldAlert,
} from 'lucide-react'
import { formatCurrencyInr, formatHoursCountdown, formatIstDateTime } from '@/lib/campaign-ui'

interface AdminDisputeQueueRow {
    dispute_id: number
    request_id: number
    status: 'open' | 'resolved'
    outcome: 'resume' | 'complete' | 'cancel' | null
    reason: string
    raised_at: string
    resolved_at: string | null
    respondent_responded_at: string | null
    response_due_at: string
    is_response_window_elapsed: boolean
    can_resolve_now: boolean
    remaining_hours: number
    age_hours: number
    request_status: string
    collab_type: 'paid' | 'barter' | 'hybrid'
    offered_amount: number
    deliverables: string | null
    business_name: string
    creator_name: string
    raised_by_email: string
    raised_by_role: string
    respondent_email: string
    respondent_role: string
    raised_by_is_restricted: boolean
    respondent_is_restricted: boolean
    has_restricted_counterparty: boolean
}

interface DisputeCounts {
    all_count: number
    open_count: number
    awaiting_response_count: number
    resolved_count: number
}

function formatAge(hoursRaw: number, raisedAt: string): string {
    const h = Math.max(0, Number(hoursRaw) || 0)
    if (h < 1) {
        const mins = Math.max(1, Math.round(h * 60))
        return `${mins}m ago`
    }
    if (h < 24) {
        return `${Math.floor(h)}h ago`
    }
    const days = Math.floor(h / 24)
    const remH = Math.floor(h % 24)
    if (days <= 30) {
        return remH > 0 ? `${days}d ${remH}h ago` : `${days}d ago`
    }
    return formatIstDateTime(raisedAt)
}

export default function AdminDisputesPage() {
    const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'awaiting_response' | 'resolved'>('open')
    const [disputes, setDisputes] = useState<AdminDisputeQueueRow[]>([])
    const [counts, setCounts] = useState<DisputeCounts>({
        all_count: 0,
        open_count: 0,
        awaiting_response_count: 0,
        resolved_count: 0,
    })
    const [page, setPage] = useState(1)
    const [totalPages, setTotalPages] = useState(1)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    const loadDisputes = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const params = new URLSearchParams({
                status: statusFilter,
                page: String(page),
                limit: '20',
            })
            const res = await fetch(`/api/admin/disputes?${params}`, { credentials: 'include' })
            const json = await res.json()
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Failed to load disputes')
            }
            setDisputes(json.data || [])
            if (json.meta?.counts) {
                setCounts(json.meta.counts)
            }
            setTotalPages(Math.max(1, Number(json.pagination?.totalPages) || 1))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to load dispute queue')
        } finally {
            setLoading(false)
        }
    }, [statusFilter, page])

    useEffect(() => {
        loadDisputes()
    }, [loadDisputes])

    const tabs = [
        { id: 'open' as const, label: `Open (${counts.open_count})` },
        { id: 'awaiting_response' as const, label: `Awaiting Response (${counts.awaiting_response_count})` },
        { id: 'resolved' as const, label: `Resolved (${counts.resolved_count})` },
        { id: 'all' as const, label: `All (${counts.all_count})` },
    ]

    return (
        <main className="space-y-8">
            {/* Page Header */}
            <div className="space-y-1">
                <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 bg-primary/10 border border-primary/20 px-2.5 py-0.5 text-[10px] font-bold text-primary uppercase tracking-wider">
                        <Gavel className="size-3" />
                        DISPUTE ARBITRATION
                    </span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight">
                    Disputes Queue
                </h1>
                <p className="text-sm text-muted-foreground">
                    Inspect frozen campaigns, review 72-hour respondent replies, and adjudicate outcomes cleanly.
                </p>
            </div>

            {/* Filter Tabs */}
            <div className="flex flex-wrap gap-2 border-b border-border pb-3">
                {tabs.map((tab) => (
                    <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                            setStatusFilter(tab.id)
                            setPage(1)
                        }}
                        className={`px-4 py-2 text-xs font-bold border transition-colors cursor-pointer ${
                            statusFilter === tab.id
                                ? 'bg-primary text-primary-foreground border-primary'
                                : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-muted'
                        }`}
                    >
                        {tab.label}
                    </button>
                ))}
            </div>

            {/* Table Card */}
            <div className="border border-border bg-card">
                {loading ? (
                    <div className="flex items-center justify-center py-20 gap-3">
                        <Loader2 className="size-6 text-primary animate-spin" />
                        <span className="text-sm text-muted-foreground">Loading disputes queue…</span>
                    </div>
                ) : error ? (
                    <div className="flex flex-col items-center justify-center py-20 gap-3">
                        <AlertCircle className="size-6 text-destructive" />
                        <p className="text-sm font-semibold text-destructive">{error}</p>
                        <button
                            type="button"
                            onClick={loadDisputes}
                            className="text-xs font-bold text-primary hover:underline cursor-pointer"
                        >
                            Retry
                        </button>
                    </div>
                ) : disputes.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-20 gap-3 border border-dashed border-border m-6">
                        <CheckCircle2 className="size-8 text-muted-foreground" />
                        <p className="text-sm font-semibold text-foreground">No disputes in this queue</p>
                        <p className="text-xs text-muted-foreground">
                            Try switching status filters or checking all disputes.
                        </p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                            <thead>
                                <tr className="border-b border-border text-muted-foreground">
                                    <th className="py-2.5 px-4 font-semibold">Dispute / Status</th>
                                    <th className="py-2.5 px-4 font-semibold">Age / 72h Window</th>
                                    <th className="py-2.5 px-4 font-semibold">Parties</th>
                                    <th className="py-2.5 px-4 font-semibold">Campaign Request</th>
                                    <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                                {disputes.map((d) => {
                                    const awaitingReply =
                                        d.status === 'open' &&
                                        !d.respondent_responded_at &&
                                        !d.is_response_window_elapsed

                                    return (
                                        <tr key={d.dispute_id} className="hover:bg-muted/30 align-top">
                                            <td className="py-3.5 px-4 space-y-1.5">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="font-mono font-bold text-foreground">
                                                        #{d.dispute_id}
                                                    </span>
                                                    {d.status === 'resolved' ? (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border border-primary/30 bg-primary/10 text-primary">
                                                            <CheckCircle2 className="size-3" />
                                                            RESOLVED{d.outcome ? ` (${d.outcome})` : ''}
                                                        </span>
                                                    ) : awaitingReply ? (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border border-warning/40 bg-warning/10 text-warning">
                                                            <Clock className="size-3" />
                                                            AWAITING RESPONSE
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border border-destructive/40 bg-destructive/10 text-destructive">
                                                            <Gavel className="size-3" />
                                                            OPEN • READY
                                                        </span>
                                                    )}
                                                </div>
                                                {d.has_restricted_counterparty && (
                                                    <div className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border border-destructive/40 bg-destructive/10 text-destructive">
                                                        <ShieldAlert className="size-3" />
                                                        Counterparty Restricted
                                                    </div>
                                                )}
                                                <p className="text-[11px] text-muted-foreground line-clamp-2 max-w-xs">
                                                    {d.reason}
                                                </p>
                                            </td>

                                            <td className="py-3.5 px-4 space-y-1 whitespace-nowrap">
                                                <div className="font-semibold text-foreground">
                                                    {formatAge(d.age_hours, d.raised_at)}
                                                </div>
                                                <div className="text-[11px] text-muted-foreground font-mono">
                                                    {formatIstDateTime(d.raised_at)}
                                                </div>
                                                {d.status === 'open' && (
                                                    <div className="text-[11px] font-semibold">
                                                        {d.respondent_responded_at ? (
                                                            <span className="text-primary">
                                                                Respondent replied
                                                            </span>
                                                        ) : d.is_response_window_elapsed ? (
                                                            <span className="text-warning">
                                                                72h window elapsed (no reply)
                                                            </span>
                                                        ) : (
                                                            <span className="text-warning">
                                                                {formatHoursCountdown(d.response_due_at).label}
                                                            </span>
                                                        )}
                                                    </div>
                                                )}
                                            </td>

                                            <td className="py-3.5 px-4 space-y-1.5">
                                                <div>
                                                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                                        Raised by ({d.raised_by_role}):
                                                    </span>{' '}
                                                    <span className="font-semibold text-foreground">
                                                        {d.raised_by_role === 'business'
                                                            ? d.business_name
                                                            : d.creator_name}
                                                    </span>
                                                    <div className="text-[11px] text-muted-foreground">
                                                        {d.raised_by_email}
                                                    </div>
                                                </div>
                                                <div>
                                                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                                        Respondent ({d.respondent_role}):
                                                    </span>{' '}
                                                    <span className="font-semibold text-foreground">
                                                        {d.respondent_role === 'business'
                                                            ? d.business_name
                                                            : d.creator_name}
                                                    </span>
                                                    <div className="text-[11px] text-muted-foreground">
                                                        {d.respondent_email}
                                                    </div>
                                                </div>
                                            </td>

                                            <td className="py-3.5 px-4 space-y-1">
                                                <div className="flex items-center gap-2">
                                                    <Link
                                                        href={`/requests/${d.request_id}`}
                                                        className="font-mono font-bold text-primary hover:underline"
                                                    >
                                                        REQ-{d.request_id}
                                                    </Link>
                                                    <span className="text-[10px] uppercase font-bold border border-border bg-muted px-1.5 py-0.5 text-muted-foreground">
                                                        {d.collab_type}
                                                    </span>
                                                </div>
                                                <div className="font-semibold text-foreground">
                                                    {formatCurrencyInr(d.collab_type, d.offered_amount)}
                                                </div>
                                                {d.deliverables && (
                                                    <div className="text-[11px] text-muted-foreground line-clamp-2 max-w-xs">
                                                        {d.deliverables}
                                                    </div>
                                                )}
                                            </td>

                                            <td className="py-3.5 px-4 text-right">
                                                <Link
                                                    href={`/admin/disputes/${d.dispute_id}`}
                                                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold transition-colors ${
                                                        d.status === 'open'
                                                            ? 'bg-primary hover:bg-primary/90 text-primary-foreground'
                                                            : 'border border-border bg-background hover:bg-muted text-foreground'
                                                    }`}
                                                >
                                                    <span>{d.status === 'open' ? 'Adjudicate' : 'Inspect'}</span>
                                                    <ArrowRight className="size-3.5" />
                                                </Link>
                                            </td>
                                        </tr>
                                    )
                                })}
                            </tbody>
                        </table>
                    </div>
                )}

                {totalPages > 1 && (
                    <div className="flex items-center justify-between px-4 py-3 border-t border-border">
                        <span className="text-xs text-muted-foreground">
                            Page {page} of {totalPages}
                        </span>
                        <div className="flex gap-2">
                            <button
                                type="button"
                                disabled={page <= 1}
                                onClick={() => setPage((p) => p - 1)}
                                className="border border-border bg-background text-xs font-semibold px-3 py-1.5 hover:bg-muted cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                ← Prev
                            </button>
                            <button
                                type="button"
                                disabled={page >= totalPages}
                                onClick={() => setPage((p) => p + 1)}
                                className="border border-border bg-background text-xs font-semibold px-3 py-1.5 hover:bg-muted cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                Next →
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </main>
    )
}
