'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
    Anchor,
    Bookmark,
    Compass,
    LayoutDashboard,
    MapPin,
    Menu,
    Plus,
    Search,
    Send,
    Star,
    Store,
    X,
} from 'lucide-react'
import { BookingBriefDialog, BookingCreatorOption } from '@/components/requests/booking-brief-dialog'
import { NotificationsBell } from '@/components/requests/notifications-bell'
import { AnimatedThemeToggler } from '@/registry/magicui/animated-theme-toggler'

export default function BusinessLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const pathname = usePathname()
    const router = useRouter()
    const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
    const [isCollabModalOpen, setIsCollabModalOpen] = useState(false)
    const [availableCreators, setAvailableCreators] = useState<BookingCreatorOption[]>([])
    const [searchQuery, setSearchQuery] = useState('')
    const [locationFilter, setLocationFilter] = useState('All Goa / North & South')
    const [bizInfo, setBizInfo] = useState<{ name: string; location: string; initials: string }>({
        name: 'Business Portal',
        location: 'Goa, India',
        initials: 'BP',
    })

    useEffect(() => {
        async function fetchModalCreatorsAndProfile() {
            try {
                const [creRes, meRes] = await Promise.all([
                    fetch('/api/creators?limit=30'),
                    fetch('/api/auth/me', { credentials: 'include' }),
                ])
                if (creRes.ok) {
                    const data = await creRes.json()
                    if (Array.isArray(data.data)) {
                        const list: BookingCreatorOption[] = data.data.map(
                            (c: {
                                id: number
                                creator_id: number
                                full_name: string
                                name: string
                                min_paid_rate?: number | null
                                accepts_barter?: boolean
                            }) => ({
                                creator_id: Number(c.creator_id || c.id),
                                full_name: c.full_name || c.name || 'Creator',
                                min_paid_rate: c.min_paid_rate ?? 14000,
                                accepts_barter: Boolean(c.accepts_barter),
                            })
                        )
                        setAvailableCreators(list)
                    }
                }
                if (meRes.ok) {
                    const meData = await meRes.json()
                    const prof = meData.data?.profile
                    if (prof?.business_name) {
                        const initials = prof.business_name
                            .split(' ')
                            .map((w: string) => w[0])
                            .slice(0, 2)
                            .join('')
                            .toUpperCase()
                        setBizInfo({
                            name: prof.business_name,
                            location: prof.area_name ? `${prof.area_name}, Goa` : 'Goa, India',
                            initials,
                        })
                    }
                }
            } catch (err) {
                console.error('Failed to load creators for modal:', err)
            }
        }
        fetchModalCreatorsAndProfile()
    }, [])

    const navItems = [
        { href: '/business/dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { href: '/business/discover', label: 'Discover Creators', icon: Compass },
        { href: '/business/shortlist', label: 'Shortlist', icon: Bookmark },
        { href: '/business/requests', label: 'My Requests', icon: Send },
        { href: '/business/reviews', label: 'Reviews', icon: Star },
        { href: '/business/profile', label: 'Profile', icon: Store },
    ]

    return (
        <div className="min-h-screen flex bg-background text-foreground">
            {/* LEFT SIDEBAR - SHARP EDGES */}
            <aside className="w-64 border-r border-border bg-card hidden md:flex flex-col justify-between p-4 shrink-0 sticky top-0 h-screen overflow-y-auto">
                <div className="space-y-6">
                    {/* Brand Header */}
                    <Link href="/business/dashboard" className="flex items-center gap-2.5 px-2 py-1">
                        <div className="size-9 bg-primary text-primary-foreground flex items-center justify-center">
                            <Anchor className="size-5" />
                        </div>
                        <div className="flex flex-col">
                            <span className="text-base font-extrabold tracking-tight text-foreground leading-none">
                                GoaConnect
                            </span>
                            <span className="text-[10px] font-bold uppercase tracking-widest text-primary mt-1">
                                BUSINESS PORTAL
                            </span>
                        </div>
                    </Link>

                    {/* Navigation Links */}
                    <nav className="space-y-1">
                        {navItems.map((item) => {
                            const Icon = item.icon
                            const isActive =
                                pathname === item.href ||
                                (item.href === '/business/dashboard' && (pathname === '/business/portal' || pathname === '/business'))

                            return (
                                <Link
                                    key={item.href}
                                    href={item.href}
                                    className={`w-full flex items-center justify-between px-3.5 py-2.5 text-xs sm:text-sm font-semibold transition-colors duration-150 cursor-pointer ${isActive
                                        ? 'bg-primary text-primary-foreground border-l-4 border-l-accent-foreground'
                                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                        }`}
                                >
                                    <div className="flex items-center gap-3">
                                        <Icon className="size-4" />
                                        <span>{item.label}</span>
                                    </div>
                                </Link>
                            )
                        })}
                    </nav>
                </div>

                {/* Bottom Account Area */}
                <div className="space-y-3 pt-4 border-t border-border">
                    <div className="border border-border bg-card p-3 flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                            <div className="size-9 bg-secondary text-secondary-foreground flex items-center justify-center shrink-0">
                                <Store className="size-4.5" />
                            </div>
                            <div className="text-left min-w-0">
                                <div className="text-xs font-bold text-foreground truncate">{bizInfo.name}</div>
                                <div className="text-[11px] text-muted-foreground truncate">{bizInfo.location}</div>
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center justify-between px-2 text-[11px] text-muted-foreground">
                        <Link href="/join" className="hover:text-foreground hover:underline">
                            Switch Role
                        </Link>
                        <button
                            type="button"
                            onClick={async () => {
                                await fetch('/api/auth/logout', { method: 'POST' })
                                // eslint-disable-next-line @next/next/no-location-assign-relative-destination
                                window.location.href = '/login'
                            }}
                            className="hover:text-foreground hover:underline cursor-pointer"
                        >
                            Sign Out
                        </button>
                    </div>
                </div>
            </aside>

            {/* MAIN CONTENT AREA */}
            <div className="flex-1 flex flex-col min-w-0">
                {/* TOP BAR */}
                <header className="h-16 border-b border-border bg-card px-4 sm:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
                    {/* Search Input */}
                    <form
                        onSubmit={(e) => {
                            e.preventDefault()
                            if (searchQuery.trim()) {
                                router.push(`/business/discover?q=${encodeURIComponent(searchQuery.trim())}`)
                            }
                        }}
                        className="flex items-center gap-3 flex-1 max-w-xl"
                    >
                        <button
                            type="button"
                            onClick={() => setMobileMenuOpen(true)}
                            aria-label="Open navigation menu"
                            className="md:hidden size-9 border border-border bg-background flex items-center justify-center text-foreground hover:bg-muted cursor-pointer shrink-0"
                        >
                            <Menu className="size-4" />
                        </button>
                        <div className="relative flex items-center w-full">
                            <Search className="absolute left-3.5 size-4 text-muted-foreground" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search creators by niche, taluka, name..."
                                className="w-full border border-border bg-background pl-10 pr-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                            />
                        </div>

                        {/* Location Dropdown */}
                        <div className="hidden sm:flex items-center gap-1.5 border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground shrink-0 cursor-pointer hover:bg-muted">
                            <MapPin className="size-3.5 text-primary" />
                            <select
                                value={locationFilter}
                                onChange={(e) => setLocationFilter(e.target.value)}
                                className="bg-transparent text-xs font-semibold focus:outline-none cursor-pointer"
                            >
                                <option value="All Goa / North & South">All Goa / North &amp; South</option>
                                <option value="North Goa (Calangute, Assagao)">North Goa (Calangute, Assagao)</option>
                                <option value="South Goa (Margao, Salcete)">South Goa (Margao, Salcete)</option>
                                <option value="Panjim & Tiswadi">Panjim &amp; Tiswadi</option>
                            </select>
                        </div>
                    </form>

                    {/* Right Action Buttons */}
                    <div className="flex items-center gap-2 sm:gap-3">
                        <button
                            type="button"
                            onClick={() => setIsCollabModalOpen(true)}
                            className="bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold px-3 sm:px-4 py-2 flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                            <Plus className="size-3.5" />
                            <span>New Request</span>
                        </button>

                        <AnimatedThemeToggler className="size-9 border border-border bg-background flex items-center justify-center text-foreground hover:bg-muted cursor-pointer transition-colors" />
                        <NotificationsBell />

                        <div className="size-9 bg-secondary border border-border text-secondary-foreground flex items-center justify-center font-bold text-xs">
                            {bizInfo.initials}
                        </div>
                    </div>
                </header>
                <div className="flex-1 p-4 sm:p-6 lg:p-8 space-y-8 max-w-7xl mx-auto w-full">
                    {children}
                </div>
            </div>

            {mobileMenuOpen && (
                <div className="md:hidden fixed inset-0 z-40">
                    <div
                        className="fixed inset-0 bg-black/50"
                        onClick={() => setMobileMenuOpen(false)}
                    />
                    <aside className="fixed left-0 top-0 h-full w-64 bg-card border-r border-border flex flex-col justify-between p-4 z-50">
                        <div className="space-y-4">
                            <div className="flex items-center justify-between border-b border-border pb-3">
                                <span className="text-sm font-extrabold text-foreground">GoaConnect</span>
                                <button
                                    type="button"
                                    onClick={() => setMobileMenuOpen(false)}
                                    className="size-8 border border-border flex items-center justify-center"
                                >
                                    <X className="size-4" />
                                </button>
                            </div>
                            <nav className="space-y-1">
                                {navItems.map((item) => {
                                    const Icon = item.icon
                                    const isActive = pathname === item.href
                                    return (
                                        <Link
                                            key={item.href}
                                            href={item.href}
                                            onClick={() => setMobileMenuOpen(false)}
                                            className={`flex items-center gap-3 px-3 py-2.5 text-xs font-semibold ${
                                                isActive
                                                    ? 'bg-primary text-primary-foreground'
                                                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                                            }`}
                                        >
                                            <Icon className="size-4" />
                                            <span>{item.label}</span>
                                        </Link>
                                    )
                                })}
                            </nav>
                        </div>
                    </aside>
                </div>
            )}
            <BookingBriefDialog
                open={isCollabModalOpen}
                onClose={() => setIsCollabModalOpen(false)}
                creatorsList={availableCreators}
            />
        </div>
    )
}

