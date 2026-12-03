'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
    AlertCircle,
    AlertTriangle,
    Ban,
    CheckCircle2,
    Gavel,
    History,
    Loader2,
    Plus,
    ShieldAlert,
    ShieldCheck,
    X,
} from 'lucide-react'
import { formatIstDateTime, getTomorrowIstDateString } from '@/lib/campaign-ui'

interface PendingDisputeRef {
    dispute_id: number
    request_id: number
    resolved_at: string
}

interface UserStandingRow {
    user_id: number
    email: string
    role: string
    creator_name?: string | null
    business_name?: string | null
    guilty_count: number
    warning_count: number
    cancelled_after_signing_count: number
    active_sanction_id: number | null
    active_restriction_type: 'temporary_block' | 'suspension' | null
    restriction_reason: string | null
    restriction_starts_at: string | null
    restriction_ends_at: string | null
    is_restricted: boolean
    unpaid_penalty_count: number
    unpaid_penalty_total: number
    needs_sanction_review: boolean
    pending_review_dispute_count: number
    pending_review_disputes?: PendingDisputeRef[]
}

interface SanctionHistoryRow {
    sanction_id: number
    user_id: number
    dispute_id: number | null
    sanction_type: 'warning' | 'temporary_block' | 'suspension' | 'penalty'
    reason: string
    starts_at: string
    ends_at: string | null
    penalty_amount: number | null
    penalty_status: 'unpaid' | 'settled' | 'waived' | null
    imposed_by: number
    imposed_by_email: string
    lifted_at: string | null
    lifted_by: number | null
    lifted_by_email: string | null
    created_at: string
    user_email: string
    user_role: string
    creator_name?: string | null
    business_name?: string | null
    user_needs_sanction_review: boolean
}

interface LookupUser {
    user_id: number
    email: string
    role: string
    creator_name?: string | null
    business_name?: string | null
}

type QueueFilter = 'all' | 'flagged' | 'restricted' | 'unpaid_penalties'
type HistoryFilter = 'all' | 'active' | 'warning' | 'temporary_block' | 'suspension' | 'penalty' | 'lifted'

export default function AdminSanctionsPage() {
    const [standings, setStandings] = useState<UserStandingRow[]>([])
    const [sanctions, setSanctions] = useState<SanctionHistoryRow[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [toast, setToast] = useState<{ type: 'success' | 'error'; msg: string } | null>(null)

    const [queueFilter, setQueueFilter] = useState<QueueFilter>('all')
    const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all')

    // Impose Sanction Modal State
    const [imposeOpen, setImposeOpen] = useState(false)
    const [imposeUserId, setImposeUserId] = useState<number | ''>('')
    const [imposeUserLabel, setImposeUserLabel] = useState('')
    const [imposeType, setImposeType] = useState<'warning' | 'temporary_block' | 'suspension' | 'penalty'>('temporary_block')
    const [imposeReason, setImposeReason] = useState('')
    const [imposeEndDate, setImposeEndDate] = useState('')
    const [imposeAmount, setImposeAmount] = useState('2500')
    const [imposeDisputeId, setImposeDisputeId] = useState<string>('')
    const [imposeDisputeOptions, setImposeDisputeOptions] = useState<PendingDisputeRef[]>([])
    const [lookupUsers, setLookupUsers] = useState<LookupUser[]>([])
    const [lookupQuery, setLookupQuery] = useState('')
    const [modalBusy, setModalBusy] = useState(false)
    const [modalError, setModalError] = useState<string | null>(null)

    // Lift Sanction Modal State
    const [liftTarget, setLiftTarget] = useState<{
        sanctionId: number
        userName: string
        typeLabel: string
    } | null>(null)
    const [liftReason, setLiftReason] = useState('')

    // Penalty Status Confirm State
    const [penaltyTarget, setPenaltyTarget] = useState<{
        sanctionId: number
        userName: string
        amount: number
        nextStatus: 'settled' | 'waived'
    } | null>(null)

    const showToast = (type: 'success' | 'error', msg: string) => {
        setToast({ type, msg })
        setTimeout(() => setToast(null), 4000)
    }

    const loadSanctionsData = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const res = await fetch('/api/admin/sanctions', { credentials: 'include' })
            const json = await res.json()
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Failed to load sanctions queue')
            }
            setStandings(json.data?.user_standings || [])
            setSanctions(json.data?.sanctions || [])
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to load sanctions data')
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        loadSanctionsData()
    }, [loadSanctionsData])

    const loadLookupUsers = useCallback(async (qStr: string) => {
        try {
            const params = new URLSearchParams({ limit: '50' })
            if (qStr.trim()) params.set('q', qStr.trim())
            const res = await fetch(`/api/admin/users?${params}`, { credentials: 'include' })
            const json = await res.json()
            if (res.ok && json.success) {
                setLookupUsers((json.data || []).filter((u: LookupUser) => u.role !== 'admin'))
            }
        } catch {
            // Optional user lookup fallback
        }
    }, [])

    const openImposeForUser = (
        user: UserStandingRow | null,
        presetType: 'warning' | 'temporary_block' | 'suspension' | 'penalty' = 'temporary_block'
    ) => {
        setModalError(null)
        setImposeType(presetType)
        setImposeReason('')
        const tomorrow = getTomorrowIstDateString()
        const sevenDaysLater = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
        const defaultEnd = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }).format(sevenDaysLater)
        setImposeEndDate(defaultEnd || tomorrow)
        setImposeAmount('2500')

        if (user) {
            const name = user.creator_name || user.business_name || user.email
            setImposeUserId(user.user_id)
            setImposeUserLabel(`${name} (${user.email})`)
            const pendingRefs = user.pending_review_disputes || []
            setImposeDisputeOptions(pendingRefs)
            setImposeDisputeId(pendingRefs[0] ? String(pendingRefs[0].dispute_id) : '')
        } else {
            setImposeUserId('')
            setImposeUserLabel('')
            setImposeDisputeOptions([])
            setImposeDisputeId('')
            loadLookupUsers('')
        }
        setImposeOpen(true)
    }

    const handleImposeSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setModalError(null)

        const userIdNum = Number(imposeUserId)
        if (!userIdNum) {
            setModalError('Select a target business or creator account.')
            return
        }
        if (!imposeReason.trim()) {
            setModalError('Every sanction requires an explicit written reason.')
            return
        }
        if (imposeType === 'temporary_block' && !imposeEndDate) {
            setModalError('Temporary block requires an end date.')
            return
        }
        const amt = parseInt(imposeAmount, 10) || 0
        if (imposeType === 'penalty' && amt <= 0) {
            setModalError('Penalty amount must be greater than ₹0.')
            return
        }

        const endsAtIso =
            imposeType === 'temporary_block' ? `${imposeEndDate}T23:59:59+05:30` : null

        setModalBusy(true)
        try {
            const res = await fetch('/api/admin/sanctions', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    user_id: userIdNum,
                    sanction_type: imposeType,
                    reason: imposeReason.trim(),
                    ends_at: endsAtIso,
                    penalty_amount: imposeType === 'penalty' ? amt : null,
                    dispute_id:
                        imposeType !== 'warning' && imposeDisputeId
                            ? Number(imposeDisputeId)
                            : null,
                }),
            })
            const json = await res.json()
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Failed to apply sanction')
            }
            setImposeOpen(false)
            showToast('success', `${imposeType.replace('_', ' ')} applied successfully.`)
            await loadSanctionsData()
        } catch (err) {
            setModalError(err instanceof Error ? err.message : 'Unable to apply sanction')
        } finally {
            setModalBusy(false)
        }
    }

    const handleLiftConfirm = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!liftTarget) return
        if (!liftReason.trim()) {
            setModalError('Please provide a reason for lifting this sanction.')
            return
        }
        setModalBusy(true)
        setModalError(null)
        try {
            const res = await fetch(`/api/admin/sanctions/${liftTarget.sanctionId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    action: 'lift',
                    reason: liftReason.trim(),
                }),
            })
            const json = await res.json()
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Failed to lift sanction')
            }
            const label = liftTarget.userName
            setLiftTarget(null)
            setLiftReason('')
            showToast('success', `Restriction lifted for ${label}; login restored cleanly.`)
            await loadSanctionsData()
        } catch (err) {
            setModalError(err instanceof Error ? err.message : 'Unable to lift sanction')
        } finally {
            setModalBusy(false)
        }
    }

    const handlePenaltyStatusUpdate = async () => {
        if (!penaltyTarget) return
        setModalBusy(true)
        try {
            const res = await fetch(`/api/admin/sanctions/${penaltyTarget.sanctionId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ penalty_status: penaltyTarget.nextStatus }),
            })
            const json = await res.json()
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Failed to update penalty status')
            }
            showToast(
                'success',
                `Penalty ₹${penaltyTarget.amount.toLocaleString('en-IN')} marked ${penaltyTarget.nextStatus}.`
            )
            setPenaltyTarget(null)
            await loadSanctionsData()
        } catch (err) {
            showToast('error', err instanceof Error ? err.message : 'Failed to update penalty')
            setPenaltyTarget(null)
        } finally {
            setModalBusy(false)
        }
    }

    const displayName = (row: { creator_name?: string | null; business_name?: string | null; email?: string; user_email?: string }) =>
        row.creator_name || row.business_name || row.email || row.user_email || 'Unknown User'

    const filteredStandings = standings.filter((u) => {
        if (queueFilter === 'flagged') return u.needs_sanction_review
        if (queueFilter === 'restricted') return u.is_restricted
        if (queueFilter === 'unpaid_penalties') return u.unpaid_penalty_count > 0
        return true
    })

    const filteredHistory = sanctions.filter((s) => {
        if (historyFilter === 'all') return true
        if (historyFilter === 'lifted') return Boolean(s.lifted_at)
        if (historyFilter === 'active') {
            return (
                (s.sanction_type === 'temporary_block' || s.sanction_type === 'suspension') &&
                !s.lifted_at
            )
        }
        return s.sanction_type === historyFilter
    })

    const flaggedCount = standings.filter((s) => s.needs_sanction_review).length
    const restrictedCount = standings.filter((s) => s.is_restricted).length
    const unpaidPenaltyUsersCount = standings.filter((s) => s.unpaid_penalty_count > 0).length

    return (
        <main className="space-y-8">
            {/* Page Header */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                <div className="space-y-1">
                    <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 bg-primary/10 border border-primary/20 px-2.5 py-0.5 text-[10px] font-bold text-primary uppercase tracking-wider">
                            <ShieldAlert className="size-3" />
                            SANCTIONS &amp; MODERATION
                        </span>
                    </div>
                    <h1 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight">
                        Sanctions &amp; Standing Review
                    </h1>
                    <p className="text-sm text-muted-foreground">
                        Review 4th-strike flagged accounts first, enforce timed blocks or penalties with written reasons, and manage active restrictions.
                    </p>
                </div>

                <button
                    type="button"
                    onClick={() => openImposeForUser(null, 'warning')}
                    className="inline-flex items-center gap-2 bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2.5 text-xs font-bold cursor-pointer self-start sm:self-auto"
                >
                    <Plus className="size-4" />
                    <span>Impose Sanction</span>
                </button>
            </div>

            {toast && (
                <div
                    className={`flex items-center gap-2 p-3 border text-xs font-semibold ${
                        toast.type === 'success'
                            ? 'bg-primary/10 border-primary/30 text-primary'
                            : 'bg-destructive/10 border-destructive/30 text-destructive'
                    }`}
                >
                    {toast.type === 'success' ? (
                        <CheckCircle2 className="size-4 shrink-0" />
                    ) : (
                        <AlertCircle className="size-4 shrink-0" />
                    )}
                    <span>{toast.msg}</span>
                </div>
            )}

            {/* Queue Summary Strip */}
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="border border-border bg-card p-5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Users Flagged (4th+ Strike)
                    </div>
                    <div className="text-2xl font-black text-warning mt-1">{flaggedCount}</div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                        Awaiting admin sanction decision
                    </div>
                </div>
                <div className="border border-border bg-card p-5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Active Restrictions
                    </div>
                    <div className="text-2xl font-black text-destructive mt-1">{restrictedCount}</div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                        Temporary blocks &amp; suspensions
                    </div>
                </div>
                <div className="border border-border bg-card p-5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Accounts With Unpaid Penalties
                    </div>
                    <div className="text-2xl font-black text-foreground mt-1">
                        {unpaidPenaltyUsersCount}
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-0.5">
                        Non-blocking obligations
                    </div>
                </div>
            </section>

            {loading ? (
                <div className="border border-border bg-card flex items-center justify-center py-20 gap-3">
                    <Loader2 className="size-6 text-primary animate-spin" />
                    <span className="text-sm text-muted-foreground">Loading moderation queue…</span>
                </div>
            ) : error ? (
                <div className="border border-border bg-card flex flex-col items-center justify-center py-20 gap-3">
                    <AlertCircle className="size-6 text-destructive" />
                    <p className="text-sm font-semibold text-destructive">{error}</p>
                    <button
                        type="button"
                        onClick={loadSanctionsData}
                        className="text-xs font-bold text-primary hover:underline cursor-pointer"
                    >
                        Retry
                    </button>
                </div>
            ) : (
                <>
                    {/* Section 1: Flagged & Standing Users Queue */}
                    <section className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <h2 className="text-sm font-bold uppercase tracking-wider text-foreground">
                                Disciplinary Queue &amp; User Standing ({filteredStandings.length})
                            </h2>
                            <div className="flex flex-wrap gap-2">
                                {[
                                    { id: 'all' as const, label: `All Standing (${standings.length})` },
                                    { id: 'flagged' as const, label: `Needs Review (${flaggedCount})` },
                                    { id: 'restricted' as const, label: `Restricted (${restrictedCount})` },
                                    { id: 'unpaid_penalties' as const, label: `Unpaid Penalties (${unpaidPenaltyUsersCount})` },
                                ].map((tab) => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setQueueFilter(tab.id)}
                                        className={`px-3 py-1.5 text-xs font-bold border cursor-pointer transition-colors ${
                                            queueFilter === tab.id
                                                ? 'bg-primary text-primary-foreground border-primary'
                                                : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-muted'
                                        }`}
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="border border-border bg-card">
                            {filteredStandings.length === 0 ? (
                                <div className="p-10 text-center text-xs text-muted-foreground border border-dashed border-border m-5">
                                    No users match the selected standing filter.
                                </div>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-xs border-collapse">
                                        <thead>
                                            <tr className="border-b border-border text-muted-foreground">
                                                <th className="py-2.5 px-4 font-semibold">User</th>
                                                <th className="py-2.5 px-4 font-semibold">Guilty Findings</th>
                                                <th className="py-2.5 px-4 font-semibold">Warnings</th>
                                                <th className="py-2.5 px-4 font-semibold">Active Restriction</th>
                                                <th className="py-2.5 px-4 font-semibold">Unpaid Penalties</th>
                                                <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-border">
                                            {filteredStandings.map((u) => (
                                                <tr
                                                    key={u.user_id}
                                                    className={`hover:bg-muted/30 align-top ${
                                                        u.needs_sanction_review ? 'bg-warning/5' : ''
                                                    }`}
                                                >
                                                    <td className="py-3.5 px-4 space-y-1">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="font-bold text-foreground">
                                                                {displayName(u)}
                                                            </span>
                                                            <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase border border-border bg-muted text-muted-foreground">
                                                                {u.role}
                                                            </span>
                                                        </div>
                                                        <div className="text-[11px] text-muted-foreground">
                                                            {u.email}
                                                        </div>
                                                        {u.needs_sanction_review && (
                                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border border-warning bg-warning/15 text-warning">
                                                                <AlertTriangle className="size-3" />
                                                                Needs Sanction Review ({u.pending_review_dispute_count} pending)
                                                            </span>
                                                        )}
                                                    </td>

                                                    <td className="py-3.5 px-4 font-mono">
                                                        <span className="font-bold text-foreground">
                                                            {u.guilty_count}
                                                        </span>
                                                        {u.cancelled_after_signing_count > 0 && (
                                                            <div className="text-[11px] text-muted-foreground mt-0.5">
                                                                Post-sign cancels: {u.cancelled_after_signing_count}
                                                            </div>
                                                        )}
                                                    </td>

                                                    <td className="py-3.5 px-4 font-mono font-semibold text-foreground">
                                                        {u.warning_count} / 3
                                                    </td>

                                                    <td className="py-3.5 px-4 space-y-1">
                                                        {u.is_restricted ? (
                                                            <>
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border border-destructive bg-destructive/10 text-destructive">
                                                                    <Ban className="size-3" />
                                                                    {u.active_restriction_type?.replace('_', ' ')}
                                                                </span>
                                                                <div className="text-[11px] text-muted-foreground font-mono">
                                                                    {u.restriction_ends_at
                                                                        ? `Until ${formatIstDateTime(u.restriction_ends_at)}`
                                                                        : 'Indefinite suspension'}
                                                                </div>
                                                            </>
                                                        ) : (
                                                            <span className="text-muted-foreground">None</span>
                                                        )}
                                                    </td>

                                                    <td className="py-3.5 px-4">
                                                        {u.unpaid_penalty_count > 0 ? (
                                                            <div>
                                                                <div className="font-bold text-warning">
                                                                    ₹{u.unpaid_penalty_total.toLocaleString('en-IN')}
                                                                </div>
                                                                <div className="text-[11px] text-muted-foreground">
                                                                    {u.unpaid_penalty_count} unpaid
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <span className="text-muted-foreground">None</span>
                                                        )}
                                                    </td>

                                                    <td className="py-3.5 px-4 text-right">
                                                        <div className="flex flex-wrap justify-end gap-1.5">
                                                            <button
                                                                type="button"
                                                                onClick={() => openImposeForUser(u, 'warning')}
                                                                className="border border-border bg-background hover:bg-muted px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                                                            >
                                                                Warning
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => openImposeForUser(u, 'temporary_block')}
                                                                className="border border-warning/50 bg-background hover:bg-warning/10 text-warning px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                                                            >
                                                                Temp Block
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => openImposeForUser(u, 'suspension')}
                                                                className="border border-destructive/50 bg-background hover:bg-destructive/10 text-destructive px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                                                            >
                                                                Suspension
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => openImposeForUser(u, 'penalty')}
                                                                className="border border-border bg-background hover:bg-muted px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                                                            >
                                                                Penalty
                                                            </button>
                                                            {u.is_restricted && u.active_sanction_id && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setModalError(null)
                                                                        setLiftReason('')
                                                                        setLiftTarget({
                                                                            sanctionId: u.active_sanction_id!,
                                                                            userName: displayName(u),
                                                                            typeLabel:
                                                                                u.active_restriction_type?.replace(
                                                                                    '_',
                                                                                    ' '
                                                                                ) || 'restriction',
                                                                        })
                                                                    }}
                                                                    className="bg-primary hover:bg-primary/90 text-primary-foreground px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                                                                >
                                                                    Lift
                                                                </button>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </section>

                    {/* Section 2: All Sanctions History */}
                    <section className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <h2 className="text-sm font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                                <History className="size-4 text-primary" />
                                <span>All Sanctions History ({filteredHistory.length})</span>
                            </h2>
                            <div className="flex flex-wrap gap-2">
                                {[
                                    { id: 'all' as const, label: 'All' },
                                    { id: 'active' as const, label: 'Active Blocks' },
                                    { id: 'warning' as const, label: 'Warnings' },
                                    { id: 'temporary_block' as const, label: 'Temp Blocks' },
                                    { id: 'suspension' as const, label: 'Suspensions' },
                                    { id: 'penalty' as const, label: 'Penalties' },
                                    { id: 'lifted' as const, label: 'Lifted' },
                                ].map((tab) => (
                                    <button
                                        key={tab.id}
                                        type="button"
                                        onClick={() => setHistoryFilter(tab.id)}
                                        className={`px-3 py-1.5 text-xs font-bold border cursor-pointer transition-colors ${
                                            historyFilter === tab.id
                                                ? 'bg-primary text-primary-foreground border-primary'
                                                : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-muted'
                                        }`}
                                    >
                                        {tab.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="border border-border bg-card">
                            {filteredHistory.length === 0 ? (
                                <div className="p-10 text-center text-xs text-muted-foreground border border-dashed border-border m-5">
                                    No sanction records match this filter.
                                </div>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-xs border-collapse">
                                        <thead>
                                            <tr className="border-b border-border text-muted-foreground">
                                                <th className="py-2.5 px-4 font-semibold">ID / Type</th>
                                                <th className="py-2.5 px-4 font-semibold">User</th>
                                                <th className="py-2.5 px-4 font-semibold">Reason &amp; Terms</th>
                                                <th className="py-2.5 px-4 font-semibold">Status</th>
                                                <th className="py-2.5 px-4 font-semibold">Issued / Lifted</th>
                                                <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-border">
                                            {filteredHistory.map((s) => (
                                                <tr key={s.sanction_id} className="hover:bg-muted/30 align-top">
                                                    <td className="py-3.5 px-4 space-y-1 whitespace-nowrap">
                                                        <div className="font-mono font-bold text-foreground">
                                                            #{s.sanction_id}
                                                        </div>
                                                        <span
                                                            className={`inline-block px-2 py-0.5 text-[10px] font-bold uppercase border ${
                                                                s.sanction_type === 'suspension'
                                                                    ? 'border-destructive bg-destructive/10 text-destructive'
                                                                    : s.sanction_type === 'temporary_block'
                                                                    ? 'border-warning bg-warning/10 text-warning'
                                                                    : 'border-border bg-muted text-foreground'
                                                            }`}
                                                        >
                                                            {s.sanction_type.replace('_', ' ')}
                                                        </span>
                                                    </td>

                                                    <td className="py-3.5 px-4">
                                                        <div className="font-semibold text-foreground">
                                                            {displayName(s)}
                                                        </div>
                                                        <div className="text-[11px] text-muted-foreground">
                                                            {s.user_email} &bull; {s.user_role}
                                                        </div>
                                                    </td>

                                                    <td className="py-3.5 px-4 max-w-sm space-y-1">
                                                        <p className="text-foreground leading-relaxed">{s.reason}</p>
                                                        {s.dispute_id && (
                                                            <div>
                                                                <Link
                                                                    href={`/admin/disputes/${s.dispute_id}`}
                                                                    className="inline-flex items-center gap-1 text-[11px] font-mono text-primary hover:underline"
                                                                >
                                                                    <Gavel className="size-3" />
                                                                    <span>Dispute #{s.dispute_id}</span>
                                                                </Link>
                                                            </div>
                                                        )}
                                                        {s.ends_at && (
                                                            <div className="text-[11px] font-mono text-muted-foreground">
                                                                Ends: {formatIstDateTime(s.ends_at)}
                                                            </div>
                                                        )}
                                                        {s.sanction_type === 'penalty' && s.penalty_amount && (
                                                            <div className="text-[11px] font-bold text-foreground">
                                                                Amount: ₹{s.penalty_amount.toLocaleString('en-IN')}
                                                            </div>
                                                        )}
                                                    </td>

                                                    <td className="py-3.5 px-4 whitespace-nowrap">
                                                        {s.lifted_at ? (
                                                            <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase border border-primary/30 bg-primary/10 text-primary">
                                                                <ShieldCheck className="size-3" />
                                                                Lifted
                                                            </span>
                                                        ) : s.sanction_type === 'penalty' ? (
                                                            <span
                                                                className={`inline-block px-2 py-0.5 text-[10px] font-bold uppercase border ${
                                                                    s.penalty_status === 'unpaid'
                                                                        ? 'border-warning bg-warning/10 text-warning'
                                                                        : 'border-primary/30 bg-primary/10 text-primary'
                                                                }`}
                                                            >
                                                                {s.penalty_status || 'unpaid'}
                                                            </span>
                                                        ) : (
                                                            <span className="inline-block px-2 py-0.5 text-[10px] font-bold uppercase border border-destructive/40 bg-destructive/10 text-destructive">
                                                                Active
                                                            </span>
                                                        )}
                                                    </td>

                                                    <td className="py-3.5 px-4 text-[11px] text-muted-foreground font-mono space-y-0.5 whitespace-nowrap">
                                                        <div>{formatIstDateTime(s.created_at)}</div>
                                                        <div>By {s.imposed_by_email}</div>
                                                        {s.lifted_at && (
                                                            <div className="text-primary">
                                                                Lifted {formatIstDateTime(s.lifted_at)}
                                                            </div>
                                                        )}
                                                    </td>

                                                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                                        <div className="flex justify-end gap-1.5">
                                                            {!s.lifted_at && s.sanction_type !== 'penalty' && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setModalError(null)
                                                                        setLiftReason('')
                                                                        setLiftTarget({
                                                                            sanctionId: s.sanction_id,
                                                                            userName: displayName(s),
                                                                            typeLabel: s.sanction_type.replace('_', ' '),
                                                                        })
                                                                    }}
                                                                    className="bg-primary hover:bg-primary/90 text-primary-foreground px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                                                                >
                                                                    Lift
                                                                </button>
                                                            )}
                                                            {!s.lifted_at &&
                                                                s.sanction_type === 'penalty' &&
                                                                s.penalty_status === 'unpaid' && (
                                                                    <>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() =>
                                                                                setPenaltyTarget({
                                                                                    sanctionId: s.sanction_id,
                                                                                    userName: displayName(s),
                                                                                    amount: s.penalty_amount || 0,
                                                                                    nextStatus: 'settled',
                                                                                })
                                                                            }
                                                                            className="bg-primary hover:bg-primary/90 text-primary-foreground px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                                                                        >
                                                                            Mark Settled
                                                                        </button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() =>
                                                                                setPenaltyTarget({
                                                                                    sanctionId: s.sanction_id,
                                                                                    userName: displayName(s),
                                                                                    amount: s.penalty_amount || 0,
                                                                                    nextStatus: 'waived',
                                                                                })
                                                                            }
                                                                            className="border border-border bg-background hover:bg-muted px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                                                                        >
                                                                            Waive
                                                                        </button>
                                                                    </>
                                                                )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </section>
                </>
            )}

            {/* Impose Sanction Dialog */}
            {imposeOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
                    <form
                        onSubmit={handleImposeSubmit}
                        className="w-full max-w-lg border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
                    >
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="text-base font-bold text-foreground">Impose Account Sanction</h3>
                            <button
                                type="button"
                                onClick={() => setImposeOpen(false)}
                                className="size-7 border border-border flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        {modalError && (
                            <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold">
                                {modalError}
                            </div>
                        )}

                        {imposeUserLabel ? (
                            <div className="border border-border bg-muted/40 p-3 text-xs">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                                    Target Account
                                </span>
                                <span className="font-bold text-foreground">{imposeUserLabel}</span>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <label className="text-xs font-bold text-foreground block">
                                    Select Target User *
                                </label>
                                <input
                                    type="text"
                                    value={lookupQuery}
                                    onChange={(e) => {
                                        setLookupQuery(e.target.value)
                                        loadLookupUsers(e.target.value)
                                    }}
                                    placeholder="Search users by name or email..."
                                    className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground"
                                />
                                <select
                                    required
                                    value={imposeUserId}
                                    onChange={(e) => setImposeUserId(Number(e.target.value) || '')}
                                    className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground"
                                >
                                    <option value="">Choose account...</option>
                                    {lookupUsers.map((lu) => (
                                        <option key={lu.user_id} value={lu.user_id}>
                                            {lu.creator_name || lu.business_name || lu.email} ({lu.role}) — {lu.email}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">Sanction Type *</label>
                            <div className="grid grid-cols-2 sm:grid-cols-4 border border-border">
                                {(['warning', 'temporary_block', 'suspension', 'penalty'] as const).map((t) => (
                                    <button
                                        key={t}
                                        type="button"
                                        onClick={() => setImposeType(t)}
                                        className={`py-2 px-2 text-[11px] font-bold uppercase border-r last:border-r-0 border-border cursor-pointer ${
                                            imposeType === t
                                                ? 'bg-primary text-primary-foreground'
                                                : 'bg-background text-muted-foreground hover:text-foreground hover:bg-muted'
                                        }`}
                                    >
                                        {t.replace('_', ' ')}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {imposeType === 'temporary_block' && (
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Block End Date (Asia/Kolkata 23:59 IST) *
                                </label>
                                <input
                                    type="date"
                                    required
                                    min={getTomorrowIstDateString()}
                                    value={imposeEndDate}
                                    onChange={(e) => setImposeEndDate(e.target.value)}
                                    className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground"
                                />
                            </div>
                        )}

                        {imposeType === 'penalty' && (
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Penalty Amount (INR) *
                                </label>
                                <input
                                    type="number"
                                    min={1}
                                    required
                                    value={imposeAmount}
                                    onChange={(e) => setImposeAmount(e.target.value)}
                                    className="w-full border border-border bg-background px-3 py-2 text-xs font-bold text-foreground"
                                />
                            </div>
                        )}

                        {imposeDisputeOptions.length > 0 && imposeType !== 'warning' && (
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Linked 4th-Strike Dispute Review
                                </label>
                                <select
                                    value={imposeDisputeId}
                                    onChange={(e) => setImposeDisputeId(e.target.value)}
                                    className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground"
                                >
                                    <option value="">None</option>
                                    {imposeDisputeOptions.map((d) => (
                                        <option key={d.dispute_id} value={d.dispute_id}>
                                            Dispute #{d.dispute_id} (Campaign REQ-{d.request_id})
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Written Sanction Reason *
                            </label>
                            <textarea
                                rows={3}
                                required
                                value={imposeReason}
                                onChange={(e) => setImposeReason(e.target.value)}
                                placeholder="Explain policy breach, dispute findings, and conditions cleanly..."
                                className="w-full border border-border bg-background p-3 text-xs text-foreground"
                            />
                        </div>

                        <div className="flex justify-end gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => setImposeOpen(false)}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={modalBusy}
                                className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {modalBusy ? 'Applying...' : 'Confirm & Apply Sanction'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Lift Sanction Modal */}
            {liftTarget && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
                    <form
                        onSubmit={handleLiftConfirm}
                        className="w-full max-w-md border border-border bg-card p-6 shadow-2xl space-y-4"
                    >
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="text-base font-bold text-foreground">
                                Lift {liftTarget.typeLabel}
                            </h3>
                            <button
                                type="button"
                                onClick={() => setLiftTarget(null)}
                                className="size-7 border border-border flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        {modalError && (
                            <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold">
                                {modalError}
                            </div>
                        )}

                        <p className="text-xs text-muted-foreground">
                            Lifting active {liftTarget.typeLabel} for{' '}
                            <strong className="text-foreground">{liftTarget.userName}</strong> immediately restores login access and discovery visibility.
                        </p>

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Reason for Lifting *
                            </label>
                            <textarea
                                rows={3}
                                required
                                value={liftReason}
                                onChange={(e) => setLiftReason(e.target.value)}
                                placeholder="e.g. Appeal accepted / restitution confirmed..."
                                className="w-full border border-border bg-background p-3 text-xs text-foreground"
                            />
                        </div>

                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setLiftTarget(null)}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={modalBusy}
                                className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {modalBusy ? 'Lifting...' : 'Confirm Lift'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Penalty Status Modal */}
            {penaltyTarget && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
                    <div className="w-full max-w-sm border border-border bg-card p-6 shadow-2xl space-y-4">
                        <h3 className="text-sm font-bold text-foreground">
                            Mark Penalty {penaltyTarget.nextStatus === 'settled' ? 'Settled' : 'Waived'}?
                        </h3>
                        <p className="text-xs text-muted-foreground leading-relaxed">
                            Confirm marking ₹{penaltyTarget.amount.toLocaleString('en-IN')} penalty for{' '}
                            <strong className="text-foreground">{penaltyTarget.userName}</strong> as{' '}
                            <strong className="uppercase">{penaltyTarget.nextStatus}</strong>.
                        </p>
                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setPenaltyTarget(null)}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                disabled={modalBusy}
                                onClick={handlePenaltyStatusUpdate}
                                className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {modalBusy ? 'Saving...' : 'Confirm'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </main>
    )
}
