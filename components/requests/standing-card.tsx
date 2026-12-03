'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
    AlertCircle,
    AlertTriangle,
    ChevronRight,
    Loader2,
    RefreshCw,
    ShieldAlert,
    ShieldCheck,
} from 'lucide-react'
import { formatIstDateTime } from '@/lib/campaign-ui'

interface StandingSummary {
    user_id: number
    guilty_count: number
    warning_count: number
    cancelled_after_signing_count: number
    active_restriction_type: 'temporary_block' | 'suspension' | null
    restriction_reason: string | null
    restriction_ends_at: string | null
    is_restricted: boolean
    unpaid_penalty_count: number
    unpaid_penalty_total: number
    needs_sanction_review: boolean
}

interface SanctionItem {
    sanction_id: number
    dispute_id: number | null
    sanction_type: 'warning' | 'temporary_block' | 'suspension' | 'penalty'
    reason: string
    starts_at: string
    ends_at: string | null
    penalty_amount: number | null
    penalty_status: 'unpaid' | 'settled' | 'waived' | null
    lifted_at: string | null
    created_at: string
}

interface NotificationAlert {
    id: string
    type: string
    request_id?: number
    title: string
    message: string
    link: string
    severity?: 'info' | 'warning' | 'danger'
}

export function AccountStandingCard({ role }: { role: 'creator' | 'business' }) {
    const [standing, setStanding] = useState<StandingSummary | null>(null)
    const [warnings, setWarnings] = useState<SanctionItem[]>([])
    const [penalties, setPenalties] = useState<SanctionItem[]>([])
    const [alerts, setAlerts] = useState<NotificationAlert[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    const loadStanding = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const [standRes, notifRes] = await Promise.all([
                fetch('/api/account/standing', { credentials: 'include' }),
                fetch('/api/notifications', { credentials: 'include' }),
            ])

            if (!standRes.ok) {
                const body = await standRes.json().catch(() => ({}))
                throw new Error(body.error || 'Failed to load account standing')
            }

            const standJson = await standRes.json()
            setStanding(standJson.data?.standing || null)
            setWarnings(standJson.data?.warnings || [])
            setPenalties(standJson.data?.penalties || [])

            if (notifRes.ok) {
                const notifJson = await notifRes.json()
                const rawAlerts: NotificationAlert[] = notifJson.data || []
                const actionable = rawAlerts.filter((a) =>
                    [
                        'counterparty_restricted',
                        'dispute_awaiting_response',
                        'agreement_awaiting_signature',
                        'changes_requested',
                        'request_accepted',
                        'campaign_overdue',
                        'missing_deadline_escalation',
                        'unreviewed_submission_escalation',
                        'submission_awaiting_review',
                        'revision_requested',
                    ].includes(a.type)
                )
                setAlerts(actionable.slice(0, 4))
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to load standing')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        loadStanding()
    }, [loadStanding])

    if (loading) {
        return (
            <section className="border border-border bg-card p-5 flex items-center gap-3 text-xs text-muted-foreground">
                <Loader2 className="size-4 text-primary animate-spin shrink-0" />
                <span>Checking account standing and policy alerts&hellip;</span>
            </section>
        )
    }

    if (error || !standing) {
        return (
            <section className="border border-destructive/40 bg-destructive/5 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 text-destructive font-semibold">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{error || 'Account standing unavailable'}</span>
                </div>
                <button
                    type="button"
                    onClick={loadStanding}
                    className="border border-border bg-background hover:bg-muted px-3 py-1.5 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                    <RefreshCw className="size-3" />
                    <span>Retry</span>
                </button>
            </section>
        )
    }

    const warningCount = Math.min(3, Number(standing.warning_count || 0))
    const unpaidPenalties = penalties.filter((p) => p.penalty_status === 'unpaid')
    const blockedAlerts = alerts.filter((a) => a.type === 'counterparty_restricted')

    return (
        <section className="border border-border bg-card p-5 space-y-4">
            {/* Header Row */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-3">
                <div className="flex items-center gap-2.5">
                    {standing.is_restricted || standing.needs_sanction_review ? (
                        <ShieldAlert className="size-4 text-destructive shrink-0" />
                    ) : warningCount > 0 || unpaidPenalties.length > 0 ? (
                        <AlertTriangle className="size-4 text-warning shrink-0" />
                    ) : (
                        <ShieldCheck className="size-4 text-primary shrink-0" />
                    )}
                    <div>
                        <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                            Account Standing &amp; Policy Status
                        </h2>
                        <p className="text-[11px] text-muted-foreground">
                            3-strike warning counter, active moderation notices, and off-platform penalty obligations
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-3">
                    <div className="flex items-center gap-1" aria-label={`Warnings ${warningCount} of 3`}>
                        {[0, 1, 2].map((idx) => (
                            <span
                                key={idx}
                                className={`h-2.5 w-5 border ${
                                    idx < warningCount
                                        ? warningCount >= 3
                                            ? 'bg-destructive border-destructive'
                                            : 'bg-warning border-warning'
                                        : 'bg-muted border-border'
                                }`}
                            />
                        ))}
                    </div>
                    <span
                        className={`border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                            standing.needs_sanction_review || warningCount >= 3
                                ? 'border-destructive bg-destructive/10 text-destructive'
                                : warningCount > 0
                                ? 'border-warning bg-warning/10 text-warning'
                                : 'border-primary/40 bg-primary/10 text-primary'
                        }`}
                    >
                        Warnings {warningCount} of 3
                    </span>
                </div>
            </div>

            {/* Active Restriction Notice */}
            {standing.is_restricted && (
                <div className="border border-destructive bg-destructive/10 p-3.5 text-xs space-y-1">
                    <div className="font-bold uppercase tracking-wider text-destructive">
                        Active {standing.active_restriction_type === 'temporary_block' ? 'Temporary Block' : 'Suspension'}
                    </div>
                    <p className="text-foreground font-semibold">
                        Reason: {standing.restriction_reason || 'Policy enforcement'}
                    </p>
                    <p className="text-muted-foreground font-mono text-[11px]">
                        {standing.restriction_ends_at
                            ? `Ends: ${formatIstDateTime(standing.restriction_ends_at)} IST`
                            : 'End date: No end date'}
                    </p>
                </div>
            )}

            {/* Restricted Counterparty Quick Action Banner */}
            {blockedAlerts.map((ba) => (
                <div
                    key={ba.id}
                    className="border border-destructive/50 bg-destructive/5 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                    <div className="space-y-0.5">
                        <div className="font-bold text-destructive uppercase tracking-wider text-[10px]">
                            Counterparty Restricted Alert
                        </div>
                        <p className="text-foreground">{ba.message}</p>
                    </div>
                    <Link
                        href={ba.link}
                        className="bg-destructive hover:bg-destructive/90 text-destructive-foreground px-3.5 py-2 text-xs font-bold shrink-0 inline-flex items-center gap-1"
                    >
                        <span>Cancel without fault</span>
                        <ChevronRight className="size-3.5" />
                    </Link>
                </div>
            ))}

            {/* 4th Strike Review Notice */}
            {standing.needs_sanction_review && (
                <div className="border border-destructive/50 bg-destructive/5 p-3 text-xs text-destructive font-semibold">
                    Account flagged for admin sanction review ({standing.guilty_count} guilty dispute findings recorded).
                </div>
            )}

            {/* Grid: Warnings + Unpaid Penalties */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="border border-border bg-background p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            Recorded Warnings ({warnings.length})
                        </span>
                        <Link
                            href="/guidelines"
                            className="text-[10px] font-bold text-primary hover:underline"
                        >
                            Rules &rarr;
                        </Link>
                    </div>
                    {warnings.length === 0 ? (
                        <p className="text-muted-foreground">
                            No warnings on file. Good standing maintained.
                        </p>
                    ) : (
                        <ul className="space-y-1.5">
                            {warnings.slice(0, 3).map((w) => (
                                <li
                                    key={w.sanction_id}
                                    className="border-l-2 border-warning pl-2.5 py-0.5"
                                >
                                    <div className="font-semibold text-foreground">{w.reason}</div>
                                    <div className="text-[10px] font-mono text-muted-foreground">
                                        {formatIstDateTime(w.created_at)} IST
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>

                <div className="border border-border bg-background p-3.5 space-y-2">
                    <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                            Penalty Notes
                        </span>
                        {unpaidPenalties.length > 0 && (
                            <span className="font-mono font-bold text-warning">
                                ₹{Number(standing.unpaid_penalty_total || 0).toLocaleString('en-IN')} unpaid
                            </span>
                        )}
                    </div>
                    {unpaidPenalties.length === 0 ? (
                        <p className="text-muted-foreground">
                            No unpaid penalties. Cancelled after signing: {standing.cancelled_after_signing_count}.
                        </p>
                    ) : (
                        <ul className="space-y-1.5">
                            {unpaidPenalties.map((p) => (
                                <li
                                    key={p.sanction_id}
                                    className="border-l-2 border-warning pl-2.5 py-0.5"
                                >
                                    <div className="font-semibold text-foreground">
                                        ₹{Number(p.penalty_amount || 0).toLocaleString('en-IN')} &mdash; {p.reason}
                                    </div>
                                    <div className="text-[10px] text-muted-foreground">
                                        Unpaid obligation (does not restrict login access)
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>

            {/* Actionable Workflow Alerts */}
            {alerts.filter((a) => a.type !== 'counterparty_restricted').length > 0 && (
                <div className="border-t border-border pt-3 space-y-2">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        {role === 'creator' ? 'Creator Actions Required' : 'Business Actions Required'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {alerts
                            .filter((a) => a.type !== 'counterparty_restricted')
                            .map((al) => (
                                <Link
                                    key={al.id}
                                    href={al.link}
                                    className="border border-border bg-background hover:border-primary px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors"
                                >
                                    <div className="min-w-0">
                                        <div className="font-bold text-foreground truncate">
                                            {al.title}
                                        </div>
                                        <div className="text-[11px] text-muted-foreground truncate">
                                            {al.message}
                                        </div>
                                    </div>
                                    <ChevronRight className="size-3.5 text-primary shrink-0" />
                                </Link>
                            ))}
                    </div>
                </div>
            )}
        </section>
    )
}
