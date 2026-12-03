'use client'

import { useState } from 'react'
import {
    AlertCircle,
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronUp,
    Copy,
    Edit3,
    FileText,
    Plus,
    ShieldCheck,
    Trash2,
    X,
    XCircle,
} from 'lucide-react'
import {
    formatCurrencyInr,
    formatIstDateTime,
} from '@/lib/campaign-ui'

export interface AgreementItemRow {
    item_id: number
    agreement_id: number
    item_type: 'reel' | 'story' | 'post' | 'video' | 'other'
    platform: 'instagram' | 'youtube'
    description: string
    sort_order: number
}

export interface AgreementVersion {
    agreement_id: number
    request_id: number
    version: number
    proposed_by: number
    collab_type: 'paid' | 'barter' | 'hybrid'
    offered_amount: number
    terms_text: string
    guidelines_version: string
    status: 'proposed' | 'changes_requested' | 'signed' | 'superseded'
    change_note: string | null
    business_signed_at: string
    creator_signed_at: string | null
    content_hash: string | null
    created_at: string
    items: AgreementItemRow[]
}

interface Props {
    requestId: number | string
    requestStatus: string
    isCreator: boolean
    isBusiness: boolean
    currentAgreement: AgreementVersion | null
    agreements: AgreementVersion[]
    onMutated: (successMessage: string) => Promise<void>
}

interface DraftItem {
    key: string
    item_type: 'reel' | 'story' | 'post' | 'video' | 'other'
    platform: 'instagram' | 'youtube'
    description: string
}

export function CampaignAgreementPanel({
    requestId,
    requestStatus,
    isCreator,
    isBusiness,
    currentAgreement,
    agreements,
    onMutated,
}: Props) {
    const [copiedHash, setCopiedHash] = useState(false)
    const [historyExpanded, setHistoryExpanded] = useState(false)
    const [busy, setBusy] = useState(false)
    const [panelError, setPanelError] = useState<string | null>(null)

    // Dialog states
    const [signDialogOpen, setSignDialogOpen] = useState(false)
    const [signAckChecked, setSignAckChecked] = useState(false)
    const [changesDialogOpen, setChangesDialogOpen] = useState(false)
    const [changeNote, setChangeNote] = useState('')
    const [rejectDialogOpen, setRejectDialogOpen] = useState(false)
    const [rejectReason, setRejectReason] = useState('')

    // Business revision dialog state
    const [reviseDialogOpen, setReviseDialogOpen] = useState(false)
    const [revCollabType, setRevCollabType] = useState<'paid' | 'barter' | 'hybrid'>('paid')
    const [revAmount, setRevAmount] = useState('0')
    const [revTerms, setRevTerms] = useState('')
    const [revItems, setRevItems] = useState<DraftItem[]>([])

    if (!currentAgreement) {
        return (
            <div className="border border-border bg-card p-6 text-xs text-muted-foreground">
                No agreement records attached to this campaign yet.
            </div>
        )
    }

    const canCreatorSign =
        isCreator && requestStatus === 'pending' && currentAgreement.status === 'proposed'
    const canCreatorRequestChanges =
        isCreator && requestStatus === 'pending' && currentAgreement.status === 'proposed'
    const canCreatorReject =
        isCreator &&
        requestStatus === 'pending' &&
        (currentAgreement.status === 'proposed' || currentAgreement.status === 'changes_requested')
    const canBusinessRevise =
        isBusiness && requestStatus === 'pending' && currentAgreement.status === 'changes_requested'

    const openReviseDialog = () => {
        setPanelError(null)
        setRevCollabType(currentAgreement.collab_type)
        setRevAmount(String(currentAgreement.offered_amount || 0))
        setRevTerms(currentAgreement.terms_text)
        setRevItems(
            currentAgreement.items.map((it, idx) => ({
                key: `rev-${it.item_id}-${idx}`,
                item_type: it.item_type,
                platform: it.platform,
                description: it.description,
            }))
        )
        setReviseDialogOpen(true)
    }

    const handleCopyHash = async () => {
        if (!currentAgreement.content_hash) return
        try {
            await navigator.clipboard.writeText(currentAgreement.content_hash)
            setCopiedHash(true)
            setTimeout(() => setCopiedHash(false), 1800)
        } catch {
            // Fallback silent
        }
    }

    const handleSign = async () => {
        if (!signAckChecked) {
            setPanelError('Please tick the acknowledgement checkbox before signing.')
            return
        }
        setBusy(true)
        setPanelError(null)
        try {
            const res = await fetch(`/api/requests/${requestId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ action: 'sign' }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to sign agreement')
            }
            setSignDialogOpen(false)
            setSignAckChecked(false)
            await onMutated(`Agreement v${currentAgreement.version} signed.`)
        } catch (err) {
            setPanelError(err instanceof Error ? err.message : 'Unable to sign agreement')
        } finally {
            setBusy(false)
        }
    }

    const handleRequestChanges = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!changeNote.trim()) {
            setPanelError('Please explain the requested changes cleanly.')
            return
        }
        setBusy(true)
        setPanelError(null)
        try {
            const res = await fetch(`/api/requests/${requestId}/agreements/request-changes`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ change_note: changeNote.trim() }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to submit change request')
            }
            setChangesDialogOpen(false)
            setChangeNote('')
            await onMutated('Requested changes on agreement.')
        } catch (err) {
            setPanelError(err instanceof Error ? err.message : 'Request changes failed')
        } finally {
            setBusy(false)
        }
    }

    const handleReject = async () => {
        setBusy(true)
        setPanelError(null)
        try {
            const res = await fetch(`/api/requests/${requestId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    action: 'reject',
                    note: rejectReason.trim() || null,
                }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to decline request')
            }
            setRejectDialogOpen(false)
            setRejectReason('')
            await onMutated('Collaboration proposal declined.')
        } catch (err) {
            setPanelError(err instanceof Error ? err.message : 'Reject failed')
        } finally {
            setBusy(false)
        }
    }

    const handleSubmitRevision = async (e: React.FormEvent) => {
        e.preventDefault()
        const cleaned = revItems.map((it, idx) => ({
            item_type: it.item_type,
            platform: it.platform,
            description: it.description.trim(),
            sort_order: idx + 1,
        }))
        if (cleaned.length === 0 || cleaned.some((i) => !i.description)) {
            setPanelError('Every deliverable requires a description.')
            return
        }
        const amt = revCollabType === 'barter' ? 0 : parseInt(revAmount, 10) || 0
        if ((revCollabType === 'paid' || revCollabType === 'hybrid') && amt <= 0) {
            setPanelError('Paid and hybrid revisions require an offered amount > ₹0.')
            return
        }

        setBusy(true)
        setPanelError(null)
        try {
            const res = await fetch(`/api/requests/${requestId}/agreements`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    collab_type: revCollabType,
                    offered_amount: amt,
                    terms_text: revTerms.trim(),
                    guidelines_version: currentAgreement.guidelines_version,
                    items: cleaned,
                }),
            })
            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to publish agreement revision')
            }
            setReviseDialogOpen(false)
            await onMutated(`Agreement v${currentAgreement.version + 1} sent to creator.`)
        } catch (err) {
            setPanelError(err instanceof Error ? err.message : 'Failed to revise agreement')
        } finally {
            setBusy(false)
        }
    }

    const shortHash = currentAgreement.content_hash
        ? `${currentAgreement.content_hash.slice(0, 12)}…${currentAgreement.content_hash.slice(-8)}`
        : null

    return (
        <section className="border border-border bg-card p-6 space-y-5">
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
                <div className="flex items-center gap-2.5">
                    <FileText className="size-4 text-primary" />
                    <h2 className="text-sm font-bold uppercase tracking-wider text-foreground">
                        Agreement v{currentAgreement.version}
                    </h2>
                    <span
                        className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider border ${
                            currentAgreement.status === 'signed'
                                ? 'border-primary bg-primary/10 text-primary'
                                : currentAgreement.status === 'changes_requested'
                                ? 'border-warning bg-warning/10 text-warning'
                                : 'border-border bg-muted text-foreground'
                        }`}
                    >
                        {currentAgreement.status.replace('_', ' ')}
                    </span>
                </div>

                <div className="text-xs font-mono text-muted-foreground">
                    Guidelines {currentAgreement.guidelines_version}
                </div>
            </div>

            {panelError && !signDialogOpen && !changesDialogOpen && !reviseDialogOpen && !rejectDialogOpen && (
                <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold flex items-center gap-2">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{panelError}</span>
                </div>
            )}

            {/* Requested Change Callout */}
            {currentAgreement.change_note && (
                <div className="border border-warning bg-warning/10 p-4 space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-warning">
                        Creator Change Note
                    </div>
                    <p className="text-xs text-foreground leading-relaxed">
                        {currentAgreement.change_note}
                    </p>
                </div>
            )}

            {/* Terms Text */}
            <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Contract Terms &amp; Compensation Snapshot
                </div>
                <div className="border border-border bg-background p-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-3 text-xs border-b border-border pb-2.5">
                        <span className="font-bold text-foreground capitalize">
                            Type: {currentAgreement.collab_type}
                        </span>
                        <span className="text-border">|</span>
                        <span className="font-bold text-primary">
                            {formatCurrencyInr(
                                currentAgreement.collab_type,
                                currentAgreement.offered_amount
                            )}
                        </span>
                    </div>
                    <pre className="whitespace-pre-wrap font-sans text-xs text-foreground leading-relaxed">
                        {currentAgreement.terms_text}
                    </pre>
                </div>
            </div>

            {/* Structured Items Snapshot in Agreement */}
            <div className="space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Agreed Deliverable Items ({currentAgreement.items.length})
                </div>
                <div className="border border-border divide-y divide-border bg-background">
                    {currentAgreement.items.map((item, idx) => (
                        <div
                            key={item.item_id}
                            className="px-3.5 py-2.5 flex items-start justify-between gap-3 text-xs"
                        >
                            <div className="flex items-start gap-2.5">
                                <span className="font-mono text-[10px] font-bold text-muted-foreground mt-0.5">
                                    #{idx + 1}
                                </span>
                                <span className="font-semibold text-foreground">
                                    {item.description}
                                </span>
                            </div>
                            <span className="shrink-0 border border-border bg-muted px-2 py-0.5 text-[10px] font-bold uppercase text-muted-foreground">
                                {item.platform} &bull; {item.item_type}
                            </span>
                        </div>
                    ))}
                </div>
            </div>

            {/* Two-Party Signature Rows & SHA-256 Hash */}
            <div className="border border-border bg-background divide-y divide-border text-xs">
                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                        <CheckCircle2 className="size-4 text-primary" />
                        <span>Business signed</span>
                    </div>
                    <span className="font-mono text-muted-foreground">
                        {formatIstDateTime(currentAgreement.business_signed_at)} IST
                    </span>
                </div>

                <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-foreground">
                        {currentAgreement.creator_signed_at ? (
                            <>
                                <CheckCircle2 className="size-4 text-primary" />
                                <span>Creator signed</span>
                            </>
                        ) : (
                            <>
                                <ShieldCheck className="size-4 text-muted-foreground" />
                                <span className="text-muted-foreground">Awaiting creator</span>
                            </>
                        )}
                    </div>
                    <span className="font-mono text-muted-foreground">
                        {currentAgreement.creator_signed_at
                            ? `${formatIstDateTime(currentAgreement.creator_signed_at)} IST`
                            : 'Not yet signed'}
                    </span>
                </div>

                {shortHash && (
                    <div className="px-4 py-2.5 bg-muted/40 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-mono text-muted-foreground">
                            SHA-256 Content Hash:{' '}
                            <strong className="text-foreground">{shortHash}</strong>
                        </span>
                        <button
                            type="button"
                            onClick={handleCopyHash}
                            className="inline-flex items-center gap-1 border border-border bg-background hover:bg-muted px-2.5 py-1 text-[10px] font-bold uppercase cursor-pointer"
                        >
                            {copiedHash ? (
                                <>
                                    <Check className="size-3 text-primary" />
                                    <span>Copied</span>
                                </>
                            ) : (
                                <>
                                    <Copy className="size-3" />
                                    <span>Copy Hash</span>
                                </>
                            )}
                        </button>
                    </div>
                )}
            </div>

            {/* Allowed Actions (Disallowed actions are omitted completely) */}
            {(canCreatorSign || canCreatorRequestChanges || canCreatorReject || canBusinessRevise) && (
                <div className="flex flex-wrap gap-3 pt-1">
                    {canCreatorSign && (
                        <button
                            type="button"
                            onClick={() => {
                                setPanelError(null)
                                setSignAckChecked(false)
                                setSignDialogOpen(true)
                            }}
                            className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2.5 text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                        >
                            <CheckCircle2 className="size-4" />
                            <span>Sign Agreement v{currentAgreement.version}</span>
                        </button>
                    )}

                    {canCreatorRequestChanges && (
                        <button
                            type="button"
                            onClick={() => {
                                setPanelError(null)
                                setChangesDialogOpen(true)
                            }}
                            className="border border-border bg-background hover:bg-muted text-foreground px-4 py-2.5 text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                        >
                            <Edit3 className="size-4" />
                            <span>Request Changes</span>
                        </button>
                    )}

                    {canCreatorReject && (
                        <button
                            type="button"
                            onClick={() => {
                                setPanelError(null)
                                setRejectDialogOpen(true)
                            }}
                            className="border border-destructive/40 bg-background hover:bg-destructive/10 text-destructive px-4 py-2.5 text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                        >
                            <XCircle className="size-4" />
                            <span>Reject Proposal</span>
                        </button>
                    )}

                    {canBusinessRevise && (
                        <button
                            type="button"
                            onClick={openReviseDialog}
                            className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2.5 text-xs font-bold inline-flex items-center gap-2 cursor-pointer transition-colors"
                        >
                            <Edit3 className="size-4" />
                            <span>Revise Agreement (Create v{currentAgreement.version + 1})</span>
                        </button>
                    )}
                </div>
            )}

            {/* Collapsible Version History */}
            {agreements.length > 0 && (
                <div className="border-t border-border pt-4">
                    <button
                        type="button"
                        onClick={() => setHistoryExpanded((v) => !v)}
                        className="flex items-center justify-between w-full text-xs font-bold text-foreground hover:text-primary cursor-pointer"
                    >
                        <span>Version History ({agreements.length})</span>
                        {historyExpanded ? (
                            <ChevronUp className="size-4" />
                        ) : (
                            <ChevronDown className="size-4" />
                        )}
                    </button>

                    {historyExpanded && (
                        <div className="mt-3 space-y-2">
                            {agreements.map((ver) => (
                                <div
                                    key={ver.agreement_id}
                                    className="border border-border bg-background p-3 space-y-1.5 text-xs"
                                >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="font-bold text-foreground">
                                            v{ver.version} &bull;{' '}
                                            <span className="uppercase">{ver.status.replace('_', ' ')}</span>
                                        </span>
                                        <span className="font-mono text-[11px] text-muted-foreground">
                                            {formatIstDateTime(ver.created_at)} IST
                                        </span>
                                    </div>
                                    <div className="text-muted-foreground">
                                        {formatCurrencyInr(ver.collab_type, ver.offered_amount)} &bull;{' '}
                                        {ver.items.length} item{ver.items.length !== 1 ? 's' : ''}
                                        {ver.change_note ? ` • Change note: "${ver.change_note}"` : ''}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Sign Confirm Dialog with Required Acknowledgement Checkbox */}
            {signDialogOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
                    <div className="w-full max-w-md border border-border bg-card p-6 space-y-4 shadow-2xl">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="text-base font-bold text-foreground">
                                Sign Agreement v{currentAgreement.version}
                            </h3>
                            <button
                                type="button"
                                onClick={() => setSignDialogOpen(false)}
                                className="size-7 border border-border flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        {panelError && (
                            <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold">
                                {panelError}
                            </div>
                        )}

                        <p className="text-xs text-muted-foreground leading-relaxed">
                            Signing locks Agreement v{currentAgreement.version} ({formatCurrencyInr(currentAgreement.collab_type, currentAgreement.offered_amount)}, {currentAgreement.items.length} deliverable{currentAgreement.items.length !== 1 ? 's' : ''}) and reveals business contact phone details.
                        </p>

                        <label className="border border-border bg-muted/40 p-3 flex items-start gap-2.5 text-xs text-foreground cursor-pointer select-none">
                            <input
                                type="checkbox"
                                checked={signAckChecked}
                                onChange={(e) => setSignAckChecked(e.target.checked)}
                                className="size-4 mt-0.5 border-border text-primary cursor-pointer shrink-0"
                            />
                            <span>
                                I have reviewed the deliverables, terms, and compensation and confirm my signature on Agreement v{currentAgreement.version}.
                            </span>
                        </label>

                        <div className="flex justify-end gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => setSignDialogOpen(false)}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                disabled={busy}
                                onClick={handleSign}
                                className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {busy ? 'Signing...' : 'Confirm & Sign'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Request Changes Dialog */}
            {changesDialogOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
                    <form
                        onSubmit={handleRequestChanges}
                        className="w-full max-w-md border border-border bg-card p-6 space-y-4 shadow-2xl"
                    >
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="text-base font-bold text-foreground">
                                Request Agreement Changes
                            </h3>
                            <button
                                type="button"
                                onClick={() => setChangesDialogOpen(false)}
                                className="size-7 border border-border flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        {panelError && (
                            <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold">
                                {panelError}
                            </div>
                        )}

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Change Note for Business *
                            </label>
                            <textarea
                                rows={3}
                                required
                                value={changeNote}
                                onChange={(e) => setChangeNote(e.target.value)}
                                placeholder="Specify deliverable, budget, or wording revisions needed before you sign..."
                                className="w-full border border-border bg-background p-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                        </div>

                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setChangesDialogOpen(false)}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={busy}
                                className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {busy ? 'Sending...' : 'Send Change Note'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Reject Confirm Dialog */}
            {rejectDialogOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
                    <div className="w-full max-w-md border border-border bg-card p-6 space-y-4 shadow-2xl">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h3 className="text-base font-bold text-foreground">
                                Decline Collaboration Proposal
                            </h3>
                            <button
                                type="button"
                                onClick={() => setRejectDialogOpen(false)}
                                className="size-7 border border-border flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        {panelError && (
                            <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold">
                                {panelError}
                            </div>
                        )}

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Optional Reason
                            </label>
                            <textarea
                                rows={2}
                                value={rejectReason}
                                onChange={(e) => setRejectReason(e.target.value)}
                                placeholder="Dates conflict, scope mismatch, etc."
                                className="w-full border border-border bg-background p-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                        </div>

                        <div className="flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setRejectDialogOpen(false)}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Keep Open
                            </button>
                            <button
                                type="button"
                                disabled={busy}
                                onClick={handleReject}
                                className="bg-destructive hover:bg-destructive/90 text-destructive-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {busy ? 'Declining...' : 'Decline Request'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Business Revise Agreement Dialog */}
            {reviseDialogOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
                    <form
                        onSubmit={handleSubmitRevision}
                        className="w-full max-w-2xl border border-border bg-card p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
                    >
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <div>
                                <h3 className="text-base font-bold text-foreground">
                                    Revise Agreement &rarr; Create v{currentAgreement.version + 1}
                                </h3>
                                <p className="text-[11px] text-muted-foreground">
                                    Supersedes v{currentAgreement.version} and records updated terms &amp; deliverables.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setReviseDialogOpen(false)}
                                className="size-7 border border-border flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                                <X className="size-4" />
                            </button>
                        </div>

                        {panelError && (
                            <div className="p-3 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold">
                                {panelError}
                            </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Collab Type
                                </label>
                                <select
                                    value={revCollabType}
                                    onChange={(e) => {
                                        const next = e.target.value as 'paid' | 'barter' | 'hybrid'
                                        setRevCollabType(next)
                                        if (next === 'barter') setRevAmount('0')
                                    }}
                                    className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground cursor-pointer"
                                >
                                    <option value="paid">Paid</option>
                                    <option value="hybrid">Hybrid</option>
                                    <option value="barter">Barter</option>
                                </select>
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Offered Amount (INR)
                                </label>
                                <input
                                    type="number"
                                    min={revCollabType === 'barter' ? 0 : 1}
                                    disabled={revCollabType === 'barter'}
                                    value={revAmount}
                                    onChange={(e) => setRevAmount(e.target.value)}
                                    className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground disabled:opacity-50"
                                />
                            </div>
                        </div>

                        <div className="space-y-2">
                            <div className="flex items-center justify-between">
                                <label className="text-xs font-bold text-foreground">
                                    Deliverables ({revItems.length})
                                </label>
                                <button
                                    type="button"
                                    onClick={() =>
                                        setRevItems((prev) => [
                                            ...prev,
                                            {
                                                key: `new-${Date.now()}-${prev.length}`,
                                                item_type: 'story',
                                                platform: 'instagram',
                                                description: '',
                                            },
                                        ])
                                    }
                                    className="inline-flex items-center gap-1 border border-primary text-primary px-2.5 py-1 text-[11px] font-bold cursor-pointer"
                                >
                                    <Plus className="size-3" />
                                    <span>Add Row</span>
                                </button>
                            </div>

                            <div className="space-y-2">
                                {revItems.map((it, idx) => (
                                    <div key={it.key} className="border border-border bg-background p-2.5 space-y-2">
                                        <div className="flex items-center gap-2">
                                            <span className="text-[10px] font-mono text-muted-foreground">
                                                #{idx + 1}
                                            </span>
                                            <select
                                                value={it.item_type}
                                                onChange={(e) =>
                                                    setRevItems((prev) =>
                                                        prev.map((row) =>
                                                            row.key === it.key
                                                                ? { ...row, item_type: e.target.value as DraftItem['item_type'] }
                                                                : row
                                                        )
                                                    )
                                                }
                                                className="border border-border bg-card px-2 py-1 text-xs"
                                            >
                                                <option value="reel">Reel</option>
                                                <option value="story">Story</option>
                                                <option value="post">Post</option>
                                                <option value="video">Video</option>
                                                <option value="other">Other</option>
                                            </select>
                                            <select
                                                value={it.platform}
                                                onChange={(e) =>
                                                    setRevItems((prev) =>
                                                        prev.map((row) =>
                                                            row.key === it.key
                                                                ? { ...row, platform: e.target.value as DraftItem['platform'] }
                                                                : row
                                                        )
                                                    )
                                                }
                                                className="border border-border bg-card px-2 py-1 text-xs"
                                            >
                                                <option value="instagram">Instagram</option>
                                                <option value="youtube">YouTube</option>
                                            </select>
                                            <button
                                                type="button"
                                                disabled={revItems.length <= 1}
                                                onClick={() =>
                                                    setRevItems((prev) =>
                                                        prev.length <= 1 ? prev : prev.filter((row) => row.key !== it.key)
                                                    )
                                                }
                                                className="ml-auto size-7 border border-border flex items-center justify-center text-muted-foreground hover:text-destructive disabled:opacity-30 cursor-pointer"
                                            >
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </div>
                                        <input
                                            type="text"
                                            required
                                            value={it.description}
                                            onChange={(e) =>
                                                setRevItems((prev) =>
                                                    prev.map((row) =>
                                                        row.key === it.key ? { ...row, description: e.target.value } : row
                                                    )
                                                )
                                            }
                                            className="w-full border border-border bg-card px-2.5 py-1.5 text-xs text-foreground"
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Updated Terms Text *
                            </label>
                            <textarea
                                rows={4}
                                required
                                value={revTerms}
                                onChange={(e) => setRevTerms(e.target.value)}
                                className="w-full border border-border bg-background p-3 text-xs text-foreground leading-relaxed"
                            />
                        </div>

                        <div className="flex justify-end gap-2 pt-2">
                            <button
                                type="button"
                                onClick={() => setReviseDialogOpen(false)}
                                className="border border-border bg-background hover:bg-muted px-4 py-2 text-xs font-semibold cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={busy}
                                className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 text-xs font-bold cursor-pointer disabled:opacity-50"
                            >
                                {busy
                                    ? 'Publishing...'
                                    : `Publish Agreement v${currentAgreement.version + 1}`}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </section>
    )
}
