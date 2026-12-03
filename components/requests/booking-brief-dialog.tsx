'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
    AlertCircle,
    CheckCircle2,
    ExternalLink,
    FileText,
    Plus,
    Send,
    ShieldCheck,
    Trash2,
    X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DEFAULT_CAMPAIGN_TERMS_TEMPLATE, GUIDELINES_VERSION } from '@/lib/campaign-ui'

export interface BookingCreatorOption {
    creator_id: number
    full_name: string
    location?: string | null
    min_paid_rate?: number | null
    accepts_barter?: boolean
}

interface DeliverableDraft {
    key: string
    item_type: 'reel' | 'story' | 'post' | 'video' | 'other'
    platform: 'instagram' | 'youtube'
    description: string
}

interface BookingBriefDialogProps {
    open: boolean
    onClose: () => void
    fixedCreator?: BookingCreatorOption | null
    creatorsList?: BookingCreatorOption[]
    onCreated?: (requestId: number) => void
}

const PRESET_ADDONS = [
    {
        id: 'carousel',
        label: '+ Photo Carousel',
        addonPrice: 6000,
        item: {
            item_type: 'post' as const,
            platform: 'instagram' as const,
            description: 'Instagram photo carousel (6–10 edited frames) with venue location tag',
        },
    },
    {
        id: 'stories',
        label: '+ Story Sequence',
        addonPrice: 4500,
        item: {
            item_type: 'story' as const,
            platform: 'instagram' as const,
            description: '3–5 frame Instagram Story sequence with venue handle & location sticker',
        },
    },
    {
        id: 'youtube_short',
        label: '+ YouTube Short',
        addonPrice: 5000,
        item: {
            item_type: 'video' as const,
            platform: 'youtube' as const,
            description: 'Dedicated vertical YouTube Short (30–60s) featuring the experience',
        },
    },
]

const EMPTY_CREATORS_LIST: BookingCreatorOption[] = []

function makeRowId(): string {
    return `item-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
}

export function BookingBriefDialog({
    open,
    onClose,
    fixedCreator,
    creatorsList = EMPTY_CREATORS_LIST,
    onCreated,
}: BookingBriefDialogProps) {
    const [selectedCreatorId, setSelectedCreatorId] = useState<number | ''>('')
    const [offerDetails, setOfferDetails] = useState(
        'Monsoon Weekend Feature & Venue Storytelling Campaign'
    )
    const [message, setMessage] = useState(
        'We would love to host you at our Goa property and collaborate on structured deliverables.'
    )
    const [collabType, setCollabType] = useState<'paid' | 'barter' | 'hybrid'>('paid')
    const [offeredAmount, setOfferedAmount] = useState<string>('14000')
    const [selectedPresets, setSelectedPresets] = useState<string[]>([])
    const [items, setItems] = useState<DeliverableDraft[]>([
        {
            key: makeRowId(),
            item_type: 'reel',
            platform: 'instagram',
            description: '1 Dedicated Instagram Reel (30–60s) showcasing ambiance and highlights',
        },
    ])
    const [termsText, setTermsText] = useState(DEFAULT_CAMPAIGN_TERMS_TEMPLATE)
    const [guidelinesAccepted, setGuidelinesAccepted] = useState(false)

    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [createdRequestId, setCreatedRequestId] = useState<number | null>(null)

    const activeCreator: BookingCreatorOption | undefined = fixedCreator
        ? fixedCreator
        : creatorsList.find((c) => c.creator_id === Number(selectedCreatorId))

    const baseRate = activeCreator?.min_paid_rate
        ? Math.max(500, Number(activeCreator.min_paid_rate))
        : 14000

    const fixedCreatorId = fixedCreator?.creator_id ?? null
    const fixedCreatorRate = fixedCreator?.min_paid_rate ?? null
    const firstCreatorId = creatorsList[0]?.creator_id ?? null
    const firstCreatorRate = creatorsList[0]?.min_paid_rate ?? null

    useEffect(() => {
        if (!open) return
        setError(null)
        setCreatedRequestId(null)
        setGuidelinesAccepted(false)
        setSelectedPresets([])
        setItems([
            {
                key: makeRowId(),
                item_type: 'reel',
                platform: 'instagram',
                description: '1 Dedicated Instagram Reel (30–60s) showcasing ambiance and highlights',
            },
        ])
        setTermsText(DEFAULT_CAMPAIGN_TERMS_TEMPLATE)

        if (fixedCreatorId !== null) {
            setSelectedCreatorId(fixedCreatorId)
            setOfferedAmount(String(fixedCreatorRate || 14000))
        } else if (firstCreatorId !== null) {
            setSelectedCreatorId(firstCreatorId)
            setOfferedAmount(String(firstCreatorRate || 14000))
        }
    }, [open, fixedCreatorId, fixedCreatorRate, firstCreatorId, firstCreatorRate])

    const handleCreatorChange = (newId: string) => {
        const num = Number(newId)
        setSelectedCreatorId(num || '')
        const matched = creatorsList.find((c) => c.creator_id === num)
        if (matched && collabType !== 'barter') {
            const calc =
                (matched.min_paid_rate || 14000) +
                selectedPresets.reduce((acc, pid) => {
                    const p = PRESET_ADDONS.find((x) => x.id === pid)
                    return acc + (p ? p.addonPrice : 0)
                }, 0)
            setOfferedAmount(String(calc))
        }
    }

    const handleCollabTypeChange = (nextType: 'paid' | 'barter' | 'hybrid') => {
        setCollabType(nextType)
        if (nextType === 'barter') {
            setOfferedAmount('0')
        } else if (Number(offeredAmount) <= 0) {
            setOfferedAmount(String(baseRate))
        }
    }

    const togglePreset = (presetId: string) => {
        const preset = PRESET_ADDONS.find((p) => p.id === presetId)
        if (!preset) return

        const isSelected = selectedPresets.includes(presetId)
        const nextPresets = isSelected
            ? selectedPresets.filter((id) => id !== presetId)
            : [...selectedPresets, presetId]
        setSelectedPresets(nextPresets)

        if (collabType !== 'barter') {
            const total =
                baseRate +
                nextPresets.reduce((acc, pid) => {
                    const p = PRESET_ADDONS.find((x) => x.id === pid)
                    return acc + (p ? p.addonPrice : 0)
                }, 0)
            setOfferedAmount(String(total))
        }

        if (isSelected) {
            setItems((prev) => {
                if (prev.length <= 1) return prev
                const filtered = prev.filter((row) => row.description !== preset.item.description)
                return filtered.length > 0 ? filtered : prev
            })
        } else {
            setItems((prev) => [
                ...prev,
                {
                    key: makeRowId(),
                    item_type: preset.item.item_type,
                    platform: preset.item.platform,
                    description: preset.item.description,
                },
            ])
        }
    }

    const addDeliverableRow = () => {
        setItems((prev) => [
            ...prev,
            {
                key: makeRowId(),
                item_type: 'story',
                platform: 'instagram',
                description: '',
            },
        ])
    }

    const removeDeliverableRow = (key: string) => {
        setItems((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.key !== key)))
    }

    const updateDeliverableRow = (
        key: string,
        patch: Partial<Omit<DeliverableDraft, 'key'>>
    ) => {
        setItems((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError(null)

        const targetCreatorId = fixedCreator
            ? fixedCreator.creator_id
            : Number(selectedCreatorId)

        if (!targetCreatorId) {
            setError('Please select a creator to receive this booking brief.')
            return
        }

        const cleanedItems = items.map((item, idx) => ({
            item_type: item.item_type,
            platform: item.platform,
            description: item.description.trim(),
            sort_order: idx + 1,
        }))

        if (cleanedItems.length === 0 || cleanedItems.some((item) => !item.description)) {
            setError('Every deliverable row requires a non-empty description.')
            return
        }

        if (!termsText.trim()) {
            setError('Contract terms text is required.')
            return
        }

        const numericAmount = collabType === 'barter' ? 0 : parseInt(offeredAmount, 10) || 0
        if ((collabType === 'paid' || collabType === 'hybrid') && numericAmount <= 0) {
            setError('Paid and hybrid collaborations require an offered amount greater than ₹0.')
            return
        }

        if (!guidelinesAccepted) {
            setError('You must accept the Collaboration Guidelines before submitting.')
            return
        }

        setSubmitting(true)
        try {
            const res = await fetch('/api/requests', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({
                    creator_id: targetCreatorId,
                    collab_type: collabType,
                    offered_amount: numericAmount,
                    offer_details: offerDetails.trim(),
                    message: message.trim() || null,
                    terms_text: termsText.trim(),
                    guidelines_version: GUIDELINES_VERSION,
                    guidelines_accepted: true,
                    items: cleanedItems,
                }),
            })

            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Failed to submit booking brief')
            }

            const newId = Number(data.data?.request_id)
            setCreatedRequestId(newId)
            if (onCreated && newId) {
                onCreated(newId)
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Unable to send booking brief')
        } finally {
            setSubmitting(false)
        }
    }

    if (!open) return null

    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="booking-brief-title"
        >
            <div className="relative w-full max-w-2xl border border-border bg-card text-card-foreground shadow-2xl max-h-[92vh] overflow-y-auto rounded-none">
                {/* Sticky Dialog Header */}
                <div className="sticky top-0 z-10 bg-card border-b border-border px-6 py-4 flex items-start justify-between gap-4">
                    <div className="space-y-1">
                        <div className="inline-flex items-center gap-1.5 bg-primary/10 border border-primary/20 px-2.5 py-0.5 text-[10px] font-bold text-primary uppercase tracking-wider">
                            <ShieldCheck className="size-3.5" />
                            <span>Managed Campaign Brief</span>
                        </div>
                        <h2
                            id="booking-brief-title"
                            className="text-lg sm:text-xl font-extrabold text-foreground tracking-tight"
                        >
                            Booking Brief
                        </h2>
                        <p className="text-xs text-muted-foreground">
                            Creates Agreement v1 for{' '}
                            <strong className="text-foreground">
                                {activeCreator?.full_name || 'selected creator'}
                            </strong>
                            . Deadline is set once after both parties sign.
                        </p>
                    </div>

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close booking brief dialog"
                        className="size-8 border border-border bg-background hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                    >
                        <X className="size-4" />
                    </button>
                </div>

                {createdRequestId ? (
                    <div className="p-8 text-center space-y-5">
                        <div className="size-12 bg-primary/10 border border-primary/30 text-primary flex items-center justify-center mx-auto">
                            <CheckCircle2 className="size-6" />
                        </div>
                        <div className="space-y-1.5">
                            <h3 className="text-base font-bold text-foreground">
                                Booking Brief Submitted (REQ-{createdRequestId})
                            </h3>
                            <p className="text-xs text-muted-foreground max-w-md mx-auto leading-relaxed">
                                Agreement v1 ({items.length} deliverable item{items.length !== 1 ? 's' : ''}) has been sent to{' '}
                                <strong className="text-foreground">{activeCreator?.full_name}</strong> for review and signature.
                            </p>
                        </div>

                        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                            <Link
                                href={`/business/requests/${createdRequestId}`}
                                onClick={onClose}
                                className="w-full sm:w-auto bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-bold px-5 py-2.5 inline-flex items-center justify-center gap-2 transition-colors"
                            >
                                <span>Open Campaign REQ-{createdRequestId}</span>
                                <ExternalLink className="size-3.5" />
                            </Link>
                            <button
                                type="button"
                                onClick={onClose}
                                className="w-full sm:w-auto border border-border bg-background hover:bg-muted text-foreground text-xs font-semibold px-5 py-2.5 cursor-pointer"
                            >
                                Done
                            </button>
                        </div>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="p-6 space-y-5">
                        {error && (
                            <div className="p-3.5 border border-destructive/40 bg-destructive/10 text-destructive text-xs font-semibold flex items-start gap-2">
                                <AlertCircle className="size-4 shrink-0 mt-0.5" />
                                <span>{error}</span>
                            </div>
                        )}

                        {/* Creator field */}
                        {fixedCreator ? (
                            <div className="border border-border bg-muted/40 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                                <div>
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                                        Creator Partner
                                    </span>
                                    <span className="font-bold text-foreground">
                                        {fixedCreator.full_name}
                                    </span>
                                    {fixedCreator.location && (
                                        <span className="text-muted-foreground">
                                            {' '}
                                            &bull; {fixedCreator.location}
                                        </span>
                                    )}
                                </div>
                                <div className="text-right">
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                                        Base Rate
                                    </span>
                                    <span className="font-bold text-primary">
                                        {fixedCreator.min_paid_rate
                                            ? `₹${Number(fixedCreator.min_paid_rate).toLocaleString('en-IN')}`
                                            : 'Barter Open'}
                                    </span>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Select Creator *
                                </label>
                                <select
                                    value={selectedCreatorId}
                                    onChange={(e) => handleCreatorChange(e.target.value)}
                                    required
                                    className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
                                >
                                    <option value="" disabled>
                                        Choose a creator...
                                    </option>
                                    {creatorsList.map((c) => (
                                        <option key={c.creator_id} value={c.creator_id}>
                                            {c.full_name}
                                            {c.min_paid_rate
                                                ? ` (Min ₹${Number(c.min_paid_rate).toLocaleString('en-IN')})`
                                                : ''}
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        {/* Campaign Title + Brief Message */}
                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Campaign Headline *
                            </label>
                            <input
                                type="text"
                                required
                                value={offerDetails}
                                onChange={(e) => setOfferDetails(e.target.value)}
                                placeholder="e.g. Weekend Chef's Tasting & Venue Spotlight"
                                className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                        </div>

                        <div className="space-y-1.5">
                            <label className="text-xs font-bold text-foreground block">
                                Brief Message
                            </label>
                            <textarea
                                rows={2}
                                value={message}
                                onChange={(e) => setMessage(e.target.value)}
                                placeholder="Describe shoot goals, vibe, dates window, and hospitality offered..."
                                className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-y"
                            />
                        </div>

                        {/* Collab Type & Offered Amount + Package Calculator */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Collaboration Type *
                                </label>
                                <div className="grid grid-cols-3 border border-border">
                                    {(['paid', 'hybrid', 'barter'] as const).map((type) => (
                                        <button
                                            key={type}
                                            type="button"
                                            onClick={() => handleCollabTypeChange(type)}
                                            className={`py-2 text-xs font-bold uppercase tracking-wider cursor-pointer transition-colors border-r last:border-r-0 border-border ${
                                                collabType === type
                                                    ? 'bg-primary text-primary-foreground'
                                                    : 'bg-background text-muted-foreground hover:text-foreground hover:bg-muted'
                                            }`}
                                        >
                                            {type}
                                        </button>
                                    ))}
                                </div>
                                {activeCreator?.accepts_barter === false && collabType === 'barter' && (
                                    <p className="text-[11px] text-warning font-semibold">
                                        Note: this creator has barter turned off by default.
                                    </p>
                                )}
                            </div>

                            <div className="space-y-1.5">
                                <label className="text-xs font-bold text-foreground block">
                                    Offered Amount (INR) {collabType === 'barter' ? '(Barter = ₹0)' : '*'}
                                </label>
                                <div className="flex items-center border border-border bg-background focus-within:ring-1 focus-within:ring-primary">
                                    <span className="bg-muted px-3 py-2 text-xs font-bold text-muted-foreground border-r border-border">
                                        ₹
                                    </span>
                                    <input
                                        type="number"
                                        min={collabType === 'barter' ? 0 : 1}
                                        disabled={collabType === 'barter'}
                                        required={collabType !== 'barter'}
                                        value={offeredAmount}
                                        onChange={(e) => setOfferedAmount(e.target.value)}
                                        className="w-full bg-transparent px-3 py-2 text-xs font-bold text-foreground focus:outline-none disabled:opacity-50"
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Existing Price Calculator Quick Presets */}
                        <div className="border border-border bg-muted/30 p-3 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span className="font-bold uppercase tracking-wider text-muted-foreground">
                                    Rate Calculator Presets (Base ₹{baseRate.toLocaleString('en-IN')})
                                </span>
                                <span className="font-mono font-bold text-primary">
                                    {collabType === 'barter'
                                        ? 'Barter'
                                        : `₹${(parseInt(offeredAmount, 10) || 0).toLocaleString('en-IN')}`}
                                </span>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                {PRESET_ADDONS.map((preset) => {
                                    const active = selectedPresets.includes(preset.id)
                                    return (
                                        <button
                                            key={preset.id}
                                            type="button"
                                            onClick={() => togglePreset(preset.id)}
                                            className={`border px-2.5 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                                                active
                                                    ? 'border-primary bg-primary text-primary-foreground'
                                                    : 'border-border bg-background text-foreground hover:bg-muted'
                                            }`}
                                        >
                                            {preset.label}{' '}
                                            {collabType !== 'barter' &&
                                                `(+₹${preset.addonPrice.toLocaleString('en-IN')})`}
                                        </button>
                                    )
                                })}
                            </div>
                        </div>

                        {/* Repeatable Deliverable List */}
                        <div className="space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                                <label className="text-xs font-bold text-foreground">
                                    Structured Deliverables ({items.length}) *
                                </label>
                                <button
                                    type="button"
                                    onClick={addDeliverableRow}
                                    className="inline-flex items-center gap-1 border border-primary text-primary hover:bg-primary/10 px-2.5 py-1 text-[11px] font-bold cursor-pointer transition-colors"
                                >
                                    <Plus className="size-3.5" />
                                    <span>Add Deliverable</span>
                                </button>
                            </div>

                            <div className="space-y-2">
                                {items.map((row, idx) => (
                                    <div
                                        key={row.key}
                                        className="border border-border bg-background p-3 space-y-2"
                                    >
                                        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                                            <span className="text-[10px] font-mono font-bold text-muted-foreground w-6 shrink-0">
                                                #{idx + 1}
                                            </span>
                                            <select
                                                aria-label={`Deliverable ${idx + 1} type`}
                                                value={row.item_type}
                                                onChange={(e) =>
                                                    updateDeliverableRow(row.key, {
                                                        item_type: e.target.value as DeliverableDraft['item_type'],
                                                    })
                                                }
                                                className="border border-border bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
                                            >
                                                <option value="reel">Reel</option>
                                                <option value="story">Story</option>
                                                <option value="post">Post / Carousel</option>
                                                <option value="video">Video / Short</option>
                                                <option value="other">Other</option>
                                            </select>
                                            <select
                                                aria-label={`Deliverable ${idx + 1} platform`}
                                                value={row.platform}
                                                onChange={(e) =>
                                                    updateDeliverableRow(row.key, {
                                                        platform: e.target.value as DeliverableDraft['platform'],
                                                    })
                                                }
                                                className="border border-border bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
                                            >
                                                <option value="instagram">Instagram</option>
                                                <option value="youtube">YouTube</option>
                                            </select>
                                            <button
                                                type="button"
                                                disabled={items.length <= 1}
                                                onClick={() => removeDeliverableRow(row.key)}
                                                aria-label={`Remove deliverable ${idx + 1}`}
                                                className="ml-auto size-8 border border-border flex items-center justify-center text-muted-foreground hover:text-destructive hover:border-destructive disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                            >
                                                <Trash2 className="size-3.5" />
                                            </button>
                                        </div>

                                        <input
                                            type="text"
                                            required
                                            value={row.description}
                                            onChange={(e) =>
                                                updateDeliverableRow(row.key, { description: e.target.value })
                                            }
                                            placeholder="Describe exact post format, duration, tags, or talking points..."
                                            className="w-full border border-border bg-card px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                                        />
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Pre-filled Contract Terms */}
                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                                <label className="text-xs font-bold text-foreground flex items-center gap-1.5">
                                    <FileText className="size-3.5 text-primary" />
                                    <span>Agreement Terms Text *</span>
                                </label>
                                <span className="text-[10px] font-mono text-muted-foreground">
                                    Recorded in Agreement v1
                                </span>
                            </div>
                            <textarea
                                rows={4}
                                required
                                value={termsText}
                                onChange={(e) => setTermsText(e.target.value)}
                                className="w-full border border-border bg-background px-3 py-2 text-xs text-foreground leading-relaxed focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                            <p className="text-[11px] text-muted-foreground">
                                Deadline rule: delivery deadlines cannot be pre-locked before contract signature; you will set the deadline once after creator sign-off.
                            </p>
                        </div>

                        {/* Required Guidelines Acceptance Checkbox */}
                        <div className="border border-border bg-muted/40 p-3.5 flex items-start gap-3">
                            <input
                                type="checkbox"
                                id="booking-accept-guidelines"
                                checked={guidelinesAccepted}
                                onChange={(e) => setGuidelinesAccepted(e.target.checked)}
                                className="size-4 mt-0.5 border-border text-primary focus:ring-primary cursor-pointer shrink-0"
                            />
                            <label
                                htmlFor="booking-accept-guidelines"
                                className="text-xs text-foreground leading-relaxed cursor-pointer select-none"
                            >
                                I accept the{' '}
                                <Link
                                    href="/guidelines"
                                    target="_blank"
                                    className="font-bold text-primary underline underline-offset-2"
                                >
                                    Collaboration Guidelines ({GUIDELINES_VERSION})
                                </Link>{' '}
                                including post-signature deadline rules, HTTPS deliverable verification, and 72-hour dispute arbitration.
                            </label>
                        </div>

                        <Button
                            type="submit"
                            disabled={submitting}
                            style={{ borderRadius: 0 }}
                            className="w-full h-11 bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-xs sm:text-sm rounded-none cursor-pointer"
                        >
                            <Send className="size-4" />
                            <span>
                                {submitting ? 'Sending Booking Brief...' : 'Send Booking Brief (Agreement v1)'}
                            </span>
                        </Button>
                    </form>
                )}
            </div>
        </div>
    )
}
