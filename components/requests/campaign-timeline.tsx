'use client'

import { AlertTriangle, CheckCircle2, Clock, Gavel } from 'lucide-react'
import {
    CampaignStage,
    CampaignSummaryLike,
    computeCampaignProgress,
    formatIstDateTime,
} from '@/lib/campaign-ui'

export function CampaignTimeline({
    stages,
    status,
    isOverdue,
    hasOpenDispute,
    campaignSummary,
}: {
    stages: CampaignStage[]
    status: string
    isOverdue?: boolean | null
    hasOpenDispute?: boolean | null
    campaignSummary: CampaignSummaryLike
}) {
    const progress = computeCampaignProgress(campaignSummary)
    const isTerminatedNegative = status === 'rejected' || status === 'cancelled'
    const activeIdx = status === 'completed' ? 6 : Math.min(6, progress.completedStages)

    return (
        <div className="border border-border bg-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                        Managed Campaign Progress
                    </div>
                    <div className="text-xs font-bold text-foreground">
                        Stage {progress.completedStages} of 7 &mdash; {progress.currentLabel}
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {isOverdue && status !== 'completed' && status !== 'cancelled' && status !== 'rejected' && (
                        <span className="inline-flex items-center gap-1 border border-warning bg-warning/10 text-warning px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider">
                            <AlertTriangle className="size-3" />
                            <span>Overdue</span>
                        </span>
                    )}
                    {(status === 'disputed' || hasOpenDispute) && (
                        <span className="inline-flex items-center gap-1 border border-destructive bg-destructive/10 text-destructive px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider">
                            <Gavel className="size-3" />
                            <span>Disputed (Frozen)</span>
                        </span>
                    )}
                </div>
            </div>

            {/* 7-Segment Responsive Stepper: Vertical on mobile, Horizontal on desktop */}
            <ol className="grid grid-cols-1 md:grid-cols-7 border border-border">
                {stages.map((stage, idx) => {
                    const isDone = Boolean(stage.timestamp)
                    const isCurrent =
                        !isTerminatedNegative &&
                        status !== 'completed' &&
                        ((idx === activeIdx && !isDone) ||
                            (idx === progress.completedStages - 1 &&
                                !stages[idx + 1]?.timestamp))

                    return (
                        <li
                            key={stage.key}
                            className={`p-3 border-b md:border-b-0 md:border-r last:border-b-0 md:last:border-r-0 border-border flex md:flex-col justify-between gap-2 transition-colors ${
                                status === 'disputed' && isCurrent
                                    ? 'bg-destructive/10 border-l-4 md:border-l-0 md:border-t-4 border-l-destructive md:border-t-destructive'
                                    : isCurrent
                                    ? 'bg-primary/10 border-l-4 md:border-l-0 md:border-t-4 border-l-primary md:border-t-primary'
                                    : isDone
                                    ? 'bg-background border-l-4 md:border-l-0 md:border-t-4 border-l-primary/70 md:border-t-primary/70'
                                    : 'bg-muted/30 text-muted-foreground'
                            }`}
                        >
                            <div className="flex items-center justify-between gap-1.5">
                                <span className="text-[10px] font-mono font-bold text-muted-foreground">
                                    0{idx + 1}
                                </span>
                                {isDone ? (
                                    <CheckCircle2 className="size-3.5 text-primary shrink-0" />
                                ) : isCurrent ? (
                                    status === 'disputed' ? (
                                        <Gavel className="size-3.5 text-destructive shrink-0" />
                                    ) : (
                                        <Clock className="size-3.5 text-primary shrink-0" />
                                    )
                                ) : (
                                    <span className="size-2 bg-border inline-block shrink-0" />
                                )}
                            </div>

                            <div className="flex-1 md:flex-none min-w-0">
                                <div
                                    className={`text-xs font-bold leading-tight ${
                                        isDone || isCurrent ? 'text-foreground' : 'text-muted-foreground'
                                    }`}
                                >
                                    {stage.label}
                                </div>
                                <div className="text-[10px] font-mono text-muted-foreground mt-1">
                                    {stage.timestamp
                                        ? formatIstDateTime(stage.timestamp)
                                        : isCurrent
                                        ? status === 'disputed'
                                            ? 'Frozen on dispute'
                                            : 'Current step'
                                        : 'Pending'}
                                </div>
                            </div>
                        </li>
                    )
                })}
            </ol>
        </div>
    )
}

export function CompactStageProgress({ item }: { item: CampaignSummaryLike }) {
    const { completedStages, currentLabel } = computeCampaignProgress(item)
    const isFrozen = item.status === 'disputed'
    const isRejectedOrCancelled = item.status === 'rejected' || item.status === 'cancelled'

    return (
        <div className="space-y-1 min-w-[140px]">
            <div className="flex items-center justify-between gap-2 text-[10px] font-semibold">
                <span className="text-foreground truncate">{currentLabel}</span>
                <span className="font-mono text-muted-foreground shrink-0">
                    {completedStages}/7
                </span>
            </div>
            <div className="grid grid-cols-7 gap-0.5 h-1.5" aria-label={`Stage ${completedStages} of 7: ${currentLabel}`}>
                {Array.from({ length: 7 }, (_, i) => {
                    const filled = i < completedStages
                    return (
                        <span
                            key={i}
                            className={
                                !filled
                                    ? 'bg-muted border border-border/60'
                                    : isFrozen
                                    ? 'bg-destructive'
                                    : isRejectedOrCancelled
                                    ? 'bg-muted-foreground'
                                    : 'bg-primary'
                            }
                        />
                    )
                })}
            </div>
        </div>
    )
}
