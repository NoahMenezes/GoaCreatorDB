'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
    AlertCircle,
    ChevronDown,
    ChevronUp,
    FileSearch,
    Loader2,
    Search,
} from 'lucide-react'
import { formatIstDateTime } from '@/lib/campaign-ui'

interface AuditLogEntry {
    log_id: number
    table_name: string
    record_id: number | null
    action: 'INSERT' | 'UPDATE' | 'DELETE'
    old_data: Record<string, unknown> | null
    new_data: Record<string, unknown> | null
    changed_by: number | null
    changed_at: string
    changed_by_email: string | null
    changed_by_role: string | null
}

const TABLE_FILTERS = [
    { id: 'all', label: 'All Tables' },
    { id: 'disputes', label: 'Disputes' },
    { id: 'sanctions', label: 'Sanctions' },
    { id: 'agreements', label: 'Agreements' },
    { id: 'deliverable_submissions', label: 'Deliverables' },
    { id: 'collaboration_requests', label: 'Requests' },
    { id: 'users', label: 'Users' },
    { id: 'creator_metrics', label: 'Metrics' },
    { id: 'reviews', label: 'Reviews' },
] as const

function summarizePayload(entry: AuditLogEntry): string {
    const payload = entry.new_data || entry.old_data
    if (!payload) return 'No payload'
    if (entry.table_name === 'disputes') {
        const status = payload.status ? `status=${payload.status}` : ''
        const outcome = payload.outcome ? `outcome=${payload.outcome}` : ''
        const faulty = payload.faulty_user_id ? `faulty_user=${payload.faulty_user_id}` : ''
        const reason = payload.reason ? String(payload.reason).slice(0, 70) : ''
        return [status, outcome, faulty, reason].filter(Boolean).join(' • ')
    }
    if (entry.table_name === 'sanctions') {
        const type = payload.sanction_type ? `type=${payload.sanction_type}` : ''
        const pen = payload.penalty_status ? `penalty=${payload.penalty_status}` : ''
        const lifted = payload.lifted_at ? 'lifted=true' : ''
        const reason = payload.reason ? String(payload.reason).slice(0, 70) : ''
        return [type, pen, lifted, reason].filter(Boolean).join(' • ')
    }
    const keys = Object.keys(payload).slice(0, 4)
    return keys.map((k) => `${k}=${JSON.stringify(payload[k])}`).join(' • ')
}

function tableBadgeClass(tableName: string): string {
    if (tableName === 'disputes') return 'border-warning/40 bg-warning/10 text-warning'
    if (tableName === 'sanctions') return 'border-destructive/40 bg-destructive/10 text-destructive'
    if (tableName === 'agreements' || tableName === 'deliverable_submissions') {
        return 'border-primary/30 bg-primary/10 text-primary'
    }
    return 'border-border bg-muted text-foreground'
}

export default function AdminAuditLogPage() {
    const [tableFilter, setTableFilter] = useState<string>('all')
    const [actionFilter, setActionFilter] = useState<string>('ALL')
    const [q, setQ] = useState('')
    const [page, setPage] = useState(1)

    const [entries, setEntries] = useState<AuditLogEntry[]>([])
    const [tableCounts, setTableCounts] = useState<Record<string, number>>({})
    const [totalAll, setTotalAll] = useState(0)
    const [totalPages, setTotalPages] = useState(1)
    const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({})

    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    const loadAudit = useCallback(async () => {
        setLoading(true)
        setError(null)
        try {
            const params = new URLSearchParams({
                page: String(page),
                limit: '25',
            })
            if (tableFilter && tableFilter !== 'all') params.set('table', tableFilter)
            if (actionFilter && actionFilter !== 'ALL') params.set('action', actionFilter)
            if (q.trim()) params.set('q', q.trim())

            const res = await fetch(`/api/admin/audit-log?${params}`, { credentials: 'include' })
            const json = await res.json()
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Failed to load audit log')
            }
            setEntries(json.data || [])
            setTableCounts(json.meta?.table_counts || {})
            setTotalAll(Number(json.meta?.total_all_entries) || 0)
            setTotalPages(Math.max(1, Number(json.pagination?.totalPages) || 1))
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to load audit log')
        } finally {
            setLoading(false)
        }
    }, [tableFilter, actionFilter, q, page])

    useEffect(() => {
        loadAudit()
    }, [loadAudit])

    return (
        <main className="space-y-8">
            {/* Header */}
            <div className="space-y-1">
                <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 bg-primary/10 border border-primary/20 px-2.5 py-0.5 text-[10px] font-bold text-primary uppercase tracking-wider">
                        <FileSearch className="size-3" />
                        SYSTEM AUDIT LOG
                    </span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-black text-foreground tracking-tight">
                    Database Audit Log
                </h1>
                <p className="text-sm text-muted-foreground">
                    Trigger-captured record trail across disputes, sanctions, agreements, submissions, requests, accounts, metrics, and reviews.
                </p>
            </div>

            {/* Table Pill Filters */}
            <div className="flex flex-wrap gap-2 border-b border-border pb-3">
                {TABLE_FILTERS.map((t) => {
                    const cnt = t.id === 'all' ? totalAll : tableCounts[t.id] || 0
                    return (
                        <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                                setTableFilter(t.id)
                                setPage(1)
                            }}
                            className={`px-3 py-1.5 text-xs font-bold border cursor-pointer transition-colors ${
                                tableFilter === t.id
                                    ? 'bg-primary text-primary-foreground border-primary'
                                    : 'bg-background text-muted-foreground border-border hover:text-foreground hover:bg-muted'
                            }`}
                        >
                            {t.label} ({cnt})
                        </button>
                    )
                })}
            </div>

            {/* Search & Action Filters */}
            <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex items-center flex-1 min-w-48 max-w-80">
                    <Search className="absolute left-3 size-3.5 text-muted-foreground" />
                    <input
                        type="text"
                        value={q}
                        onChange={(e) => {
                            setQ(e.target.value)
                            setPage(1)
                        }}
                        placeholder="Search record ID, actor email, payload..."
                        className="w-full border border-border bg-background pl-9 pr-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                </div>
                <select
                    aria-label="Action Filter"
                    value={actionFilter}
                    onChange={(e) => {
                        setActionFilter(e.target.value)
                        setPage(1)
                    }}
                    className="border border-border bg-background px-3 py-2 text-xs text-foreground cursor-pointer"
                >
                    <option value="ALL">All Actions</option>
                    <option value="INSERT">INSERT</option>
                    <option value="UPDATE">UPDATE</option>
                    <option value="DELETE">DELETE</option>
                </select>
                <button
                    type="button"
                    onClick={() => {
                        setTableFilter('all')
                        setActionFilter('ALL')
                        setQ('')
                        setPage(1)
                    }}
                    className="border border-border bg-background hover:bg-muted px-3 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
                >
                    Clear
                </button>
            </div>

            {/* Audit Table */}
            <div className="border border-border bg-card">
                {loading ? (
                    <div className="flex items-center justify-center py-20 gap-3">
                        <Loader2 className="size-6 text-primary animate-spin" />
                        <span className="text-sm text-muted-foreground">Loading audit trail…</span>
                    </div>
                ) : error ? (
                    <div className="flex flex-col items-center justify-center py-20 gap-3">
                        <AlertCircle className="size-6 text-destructive" />
                        <p className="text-sm font-semibold text-destructive">{error}</p>
                        <button
                            type="button"
                            onClick={loadAudit}
                            className="text-xs font-bold text-primary hover:underline cursor-pointer"
                        >
                            Retry
                        </button>
                    </div>
                ) : entries.length === 0 ? (
                    <div className="p-12 text-center text-xs text-muted-foreground border border-dashed border-border m-6">
                        No audit entries match your current filter.
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                            <thead>
                                <tr className="border-b border-border text-muted-foreground">
                                    <th className="py-2.5 px-3 font-semibold">Timestamp (IST)</th>
                                    <th className="py-2.5 px-3 font-semibold">Table</th>
                                    <th className="py-2.5 px-3 font-semibold">Record</th>
                                    <th className="py-2.5 px-3 font-semibold">Action</th>
                                    <th className="py-2.5 px-3 font-semibold">Actor</th>
                                    <th className="py-2.5 px-3 font-semibold">Summary / Diff</th>
                                    <th className="py-2.5 px-3 font-semibold text-right">Details</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-border">
                                {entries.map((entry) => {
                                    const expanded = Boolean(expandedIds[entry.log_id])
                                    return (
                                        <tr key={entry.log_id} className="hover:bg-muted/30 align-top">
                                            <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                                                <div>#{entry.log_id}</div>
                                                <div>{formatIstDateTime(entry.changed_at)}</div>
                                            </td>
                                            <td className="py-3 px-3 whitespace-nowrap">
                                                <span
                                                    className={`inline-block px-2 py-0.5 text-[10px] font-bold uppercase border ${tableBadgeClass(
                                                        entry.table_name
                                                    )}`}
                                                >
                                                    {entry.table_name}
                                                </span>
                                            </td>
                                            <td className="py-3 px-3 font-mono font-bold whitespace-nowrap">
                                                {entry.table_name === 'disputes' && entry.record_id ? (
                                                    <Link
                                                        href={`/admin/disputes/${entry.record_id}`}
                                                        className="text-primary hover:underline"
                                                    >
                                                        Dispute #{entry.record_id}
                                                    </Link>
                                                ) : entry.table_name === 'collaboration_requests' && entry.record_id ? (
                                                    <Link
                                                        href={`/requests/${entry.record_id}`}
                                                        className="text-primary hover:underline"
                                                    >
                                                        REQ-{entry.record_id}
                                                    </Link>
                                                ) : entry.table_name === 'sanctions' && entry.record_id ? (
                                                    <Link href="/admin/sanctions" className="text-primary hover:underline">
                                                        Sanction #{entry.record_id}
                                                    </Link>
                                                ) : (
                                                    <span>#{entry.record_id ?? '—'}</span>
                                                )}
                                            </td>
                                            <td className="py-3 px-4 whitespace-nowrap">
                                                <span
                                                    className={`inline-block px-2 py-0.5 text-[10px] font-bold uppercase border ${
                                                        entry.action === 'DELETE'
                                                            ? 'border-destructive/40 bg-destructive/10 text-destructive'
                                                            : entry.action === 'INSERT'
                                                            ? 'border-primary/40 bg-primary/10 text-primary'
                                                            : 'border-border bg-background text-foreground'
                                                    }`}
                                                >
                                                    {entry.action}
                                                </span>
                                            </td>
                                            <td className="py-3 px-4 whitespace-nowrap">
                                                {entry.changed_by_email ? (
                                                    <div>
                                                        <div className="font-semibold text-foreground">
                                                            {entry.changed_by_email}
                                                        </div>
                                                        <div className="text-[10px] uppercase text-muted-foreground">
                                                            {entry.changed_by_role}
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <span className="text-muted-foreground">System / Trigger</span>
                                                )}
                                            </td>
                                            <td className="py-3 px-3 max-w-xs space-y-2">
                                                <div className="text-[11px] text-foreground break-words">
                                                    {summarizePayload(entry)}
                                                </div>
                                                {expanded && (
                                                    <div className="grid grid-cols-1 gap-2 pt-1 font-mono text-[10px]">
                                                        {entry.old_data && (
                                                            <div className="border border-border bg-background p-2 overflow-x-auto">
                                                                <div className="font-bold uppercase text-muted-foreground mb-1">
                                                                    Old Data
                                                                </div>
                                                                <pre className="whitespace-pre-wrap break-all">
                                                                    {JSON.stringify(entry.old_data, null, 2)}
                                                                </pre>
                                                            </div>
                                                        )}
                                                        {entry.new_data && (
                                                            <div className="border border-border bg-background p-2 overflow-x-auto">
                                                                <div className="font-bold uppercase text-primary mb-1">
                                                                    New Data
                                                                </div>
                                                                <pre className="whitespace-pre-wrap break-all">
                                                                    {JSON.stringify(entry.new_data, null, 2)}
                                                                </pre>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="py-3 px-4 text-right whitespace-nowrap">
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        setExpandedIds((prev) => ({
                                                            ...prev,
                                                            [entry.log_id]: !prev[entry.log_id],
                                                        }))
                                                    }
                                                    className="inline-flex items-center gap-1 border border-border bg-background hover:bg-muted px-2.5 py-1 text-[11px] font-semibold cursor-pointer"
                                                >
                                                    <span>{expanded ? 'Hide' : 'JSON'}</span>
                                                    {expanded ? (
                                                        <ChevronUp className="size-3" />
                                                    ) : (
                                                        <ChevronDown className="size-3" />
                                                    )}
                                                </button>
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
