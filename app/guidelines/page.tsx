import Link from 'next/link'
import {
    Anchor,
    AlertTriangle,
    ArrowLeft,
    CalendarClock,
    CheckSquare,
    FileCheck2,
    Gavel,
    Scale,
    ShieldAlert,
    ShieldCheck,
} from 'lucide-react'
import { Logo } from '@/components/logo'
import { AnimatedThemeToggler } from '@/registry/magicui/animated-theme-toggler'
import Footer from '@/components/footer-2'

const guidelineSections = [
    {
        number: '01',
        title: "Both Parties' Duties & Signed Contracts",
        icon: FileCheck2,
        points: [
            'Every collaboration begins with a structured brief listing exact deliverables (item type, platform IG/YouTube, and description), compensation type (paid, barter, or hybrid), offered INR amount, and written contract terms.',
            'Creators must review all contract terms before signing. Creators may request specific changes cleanly on the platform before signing; once a creator signs, the active version becomes immutable with a cryptographic SHA-256 content hash.',
            'Businesses must honor the agreed compensation and on-site hospitality described in the signed contract.',
        ],
    },
    {
        number: '02',
        title: 'Post-Signature Deadlines & 7-Day Escalation',
        icon: CalendarClock,
        points: [
            'Deadlines are strictly calendar dates evaluated in Asia/Kolkata (IST) timezone and end at 23:59:59 IST on the chosen day.',
            'Businesses set the delivery deadline once — only after both parties have signed the agreement. It cannot be altered unilaterally afterward.',
            'If a business fails to set a deadline within 7 days of signing, or fails to review a submitted deliverable within 7 days, the creator may escalate the campaign directly to admin review.',
        ],
    },
    {
        number: '03',
        title: 'Honest Deliverables & Link Verification',
        icon: CheckSquare,
        points: [
            'Creators must publish original content matching the signed brief and submit the exact live HTTPS URL on Instagram (instagram.com) or YouTube (youtube.com / youtu.be) for each deliverable row.',
            'One live post URL cannot be submitted concurrently across two active campaigns.',
            'If a business requests a revision with written notes, the creator may update or re-submit the deliverable URL for re-review. Once all line items are approved, the business confirms completion to unlock verified reviews.',
        ],
    },
    {
        number: '04',
        title: 'No Off-Platform Side Deals or Circumvention',
        icon: ShieldCheck,
        points: [
            'GoaConnect records contract terms, offered budgets, deliverables, approvals, and timelines as the single authoritative audit log.',
            'Do not agree to undocumented scope swaps, unlisted deliverables, or off-platform waivers that contradict the signed contract — informal side messages are not enforced during arbitration.',
            'Note on payouts: monetary settlement takes place directly off-platform between the business and creator; offered_amount is a binding contractual record, not an on-platform escrow transaction.',
        ],
    },
    {
        number: '05',
        title: 'Dispute Resolution & 72-Hour Response Window',
        icon: Gavel,
        points: [
            'While a campaign is accepted (in progress), either party may raise a dispute with written reasons and HTTPS evidence links. Raising a dispute immediately freezes submissions, reviews, completion, and unilateral cancellation.',
            'Once work links have been submitted, campaigns cannot be unilaterally cancelled — any disagreement must be escalated through a dispute.',
            'The respondent has exactly 72 hours to submit an official statement. After the respondent replies (or after 72 hours expire), a GoaConnect admin reviews the signed agreement, deliverable links, and event timeline to decide the outcome (Resume with optional new deadline, Complete, or Cancel) and record whether either party was at fault.',
        ],
    },
    {
        number: '06',
        title: 'Warnings, Penalties & Account Sanctions',
        icon: ShieldAlert,
        points: [
            'Guilty findings 1, 2, and 3 automatically issue recorded account warnings ("Warning 1 of 3" through "Warning 3 of 3") without locking the account.',
            'On a 4th guilty finding, the account is flagged for mandatory admin sanction review. Admins may impose a time-bound Temporary Block, an indefinite Suspension, or a monetary Penalty.',
            'Unpaid monetary penalties are shown on your standing dashboard as obligations to settle, and do not block account access on their own. Temporary blocks and suspensions revoke active sessions immediately and hide restricted creators from discovery; counterparties on affected open campaigns may cancel without fault.',
        ],
    },
]

export default function GuidelinesPage() {
    return (
        <div className="min-h-screen flex flex-col bg-background text-foreground">
            {/* Top Bar */}
            <header className="border-b border-border bg-background/95 backdrop-blur-xs sticky top-0 z-30">
                <div className="mx-auto max-w-5xl px-4 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
                    <Link href="/" className="flex items-center gap-2 shrink-0">
                        <Logo />
                    </Link>

                    <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                        <AnimatedThemeToggler className="flex size-8 sm:size-9 items-center justify-center border border-border bg-background text-foreground hover:bg-muted transition-colors cursor-pointer" />
                        <Link
                            href="/login"
                            className="border border-border bg-background hover:bg-muted px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-semibold text-foreground transition-colors whitespace-nowrap"
                        >
                            Sign In
                        </Link>
                        <Link
                            href="/join"
                            className="bg-primary hover:bg-primary/90 text-primary-foreground px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-xs font-semibold transition-colors whitespace-nowrap"
                        >
                            <span className="sm:hidden">Join</span>
                            <span className="hidden sm:inline">Join GoaConnect</span>
                        </Link>
                    </div>
                </div>
            </header>

            <main className="flex-1 mx-auto w-full max-w-5xl px-4 sm:px-6 py-10 sm:py-14 space-y-10">
                {/* Back & Header */}
                <div className="space-y-4 border-b border-border pb-8">
                    <Link
                        href="/"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground transition-colors"
                    >
                        <ArrowLeft className="size-3.5" />
                        <span>Back to Home</span>
                    </Link>

                    <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1.5 bg-primary/10 border border-primary/20 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-primary">
                            <Anchor className="size-3" />
                            <span>GoaConnect Governance</span>
                        </span>
                        <span className="inline-flex items-center gap-1.5 border border-border bg-muted px-3 py-1 text-[10px] font-mono font-bold uppercase text-foreground">
                            Version 2026-12-v1
                        </span>
                    </div>

                    <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-foreground">
                        Collaboration Guidelines &amp; Terms
                    </h1>
                    <p className="text-sm sm:text-base text-muted-foreground max-w-3xl leading-relaxed">
                        Clear, plain-language rules governing every managed collaboration on GoaConnect — from booking briefs and signed agreements to deliverable reviews, 72-hour dispute arbitration, and repeat-offender sanctions.
                    </p>
                </div>

                {/* Collaboration Guidelines Grid */}
                <section aria-labelledby="collaboration-guidelines" className="space-y-6">
                    <div className="flex items-center justify-between border-b border-border pb-3">
                        <h2 id="collaboration-guidelines" className="text-sm font-bold uppercase tracking-wider text-foreground">
                            Part 1 &mdash; Collaboration Guidelines
                        </h2>
                        <span className="text-xs font-mono text-muted-foreground">6 Core Rules</span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        {guidelineSections.map((sec) => {
                            const Icon = sec.icon
                            return (
                                <article
                                    key={sec.number}
                                    className="border border-border bg-card p-6 space-y-4 flex flex-col justify-between"
                                >
                                    <div className="space-y-3">
                                        <div className="flex items-center justify-between gap-3 border-b border-border pb-3">
                                            <div className="flex items-center gap-2.5">
                                                <div className="size-8 bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                                                    <Icon className="size-4" />
                                                </div>
                                                <h3 className="text-sm font-bold text-foreground tracking-tight">
                                                    {sec.title}
                                                </h3>
                                            </div>
                                            <span className="text-xs font-mono font-bold text-primary">
                                                {sec.number}
                                            </span>
                                        </div>

                                        <ul className="space-y-2.5 text-xs text-muted-foreground leading-relaxed">
                                            {sec.points.map((pt, i) => (
                                                <li key={i} className="flex items-start gap-2">
                                                    <span className="text-primary font-bold mt-0.5">&bull;</span>
                                                    <span>{pt}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                </article>
                            )
                        })}
                    </div>
                </section>

                {/* Terms & Legal Review Placeholder Section */}
                <section
                    id="terms"
                    aria-labelledby="platform-terms"
                    className="border border-border bg-card p-6 sm:p-8 space-y-5"
                >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
                        <div className="flex items-center gap-2.5">
                            <div className="size-9 bg-muted border border-border flex items-center justify-center text-foreground">
                                <Scale className="size-4 text-primary" />
                            </div>
                            <div>
                                <h2 id="platform-terms" className="text-base font-bold text-foreground">
                                    Part 2 &mdash; Platform Terms of Use &amp; Privacy Notice
                                </h2>
                                <p className="text-xs text-muted-foreground">
                                    Accepted upon account registration (`users.terms_accepted_at`)
                                </p>
                            </div>
                        </div>

                        <span className="inline-flex items-center gap-1.5 border border-warning bg-warning/10 text-warning px-3 py-1 text-[10px] font-bold uppercase tracking-wider self-start sm:self-auto">
                            <AlertTriangle className="size-3.5" />
                            <span>Placeholder &mdash; Marked for Legal Review</span>
                        </span>
                    </div>

                    <div className="p-4 border border-dashed border-warning/60 bg-warning/5 text-xs text-foreground leading-relaxed">
                        <strong className="uppercase tracking-wider">Notice for Review:</strong> The terms below are provisional placeholder text provided for application workflow testing and demonstration. Qualified legal counsel must review and finalize all clauses prior to commercial production deployment.
                    </div>

                    <div className="space-y-4 text-xs text-muted-foreground leading-relaxed">
                        <div className="space-y-1">
                            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px]">
                                1. Acceptance &amp; Eligibility
                            </h3>
                            <p>
                                By creating a GoaConnect business or creator account and checking &ldquo;I accept the Terms and Guidelines&rdquo;, you confirm that all submitted business registration details, social handles, and contact records are accurate and that you agree to abide by the Collaboration Guidelines (v2026-12-v1).
                            </p>
                        </div>

                        <div className="space-y-1">
                            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px]">
                                2. Record Retention &amp; Audit Integrity
                            </h3>
                            <p>
                                To protect counterparties and maintain verifiable evidence for campaign disputes, signed agreements (`agreements`), deliverable submissions (`deliverable_submissions`), disputes (`disputes`), sanctions (`sanctions`), and the chronological activity log (`campaign_events`) are strictly retained. Accounts with campaign history or moderation sanctions cannot be hard-deleted and are restricted instead when deactivated or sanctioned.
                            </p>
                        </div>

                        <div className="space-y-1">
                            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px]">
                                3. Off-Platform Payments &amp; Limitation of Liability
                            </h3>
                            <p>
                                GoaConnect facilitates discovery, structured collaboration contracting, deliverable tracking, and administrative dispute arbitration. Commercial payouts and barter exchanges occur directly between the contracting parties outside the platform; GoaConnect does not hold funds, collect escrow, or act as a financial intermediary.
                            </p>
                        </div>

                        <div className="space-y-1">
                            <h3 className="font-bold text-foreground uppercase tracking-wider text-[11px]">
                                4. Contact &amp; Moderation Appeals
                            </h3>
                            <p>
                                Questions about active disputes, sanctions, or placeholder terms may be directed to{' '}
                                <a href="mailto:hello@goaconnect.in" className="text-primary font-semibold hover:underline">
                                    hello@goaconnect.in
                                </a>
                                .
                            </p>
                        </div>
                    </div>
                </section>
            </main>

            <Footer />
        </div>
    )
}
