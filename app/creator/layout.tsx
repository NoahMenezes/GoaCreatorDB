'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import {
    Anchor,
    LayoutDashboard,
    Menu,
    Search,
    Send,
    ShieldCheck,
    Star,
    User,
    Users,
    LogOut,
} from 'lucide-react'
import { NotificationsBell } from '@/components/requests/notifications-bell'
import { AnimatedThemeToggler } from '@/registry/magicui/animated-theme-toggler'

const navItems = [
    { href: '/creator/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/creator/profile', label: 'My Profile', icon: User },
    { href: '/creator/social', label: 'Social Accounts', icon: Users },
    { href: '/creator/requests', label: 'Requests', icon: Send },
    { href: '/creator/collaborations', label: 'Collaborations', icon: ShieldCheck },
    { href: '/creator/reviews', label: 'Reviews', icon: Star },
]

export default function CreatorLayout({
    children,
}: {
    children: React.ReactNode
}) {
    const pathname = usePathname()
    const router = useRouter()
    const [menuOpen, setMenuOpen] = useState(false)
    const [creatorLabel, setCreatorLabel] = useState<{ name: string; sub: string; initials: string }>({
        name: 'Creator Account',
        sub: 'GoaConnect',
        initials: 'CR',
    })

    useEffect(() => {
        fetch('/api/profile', { credentials: 'include' })
            .then((r) => (r.ok ? r.json() : null))
            .then((json) => {
                const name = json?.data?.profile?.full_name
                if (name) {
                    const initials = name
                        .split(' ')
                        .map((n: string) => n[0])
                        .slice(0, 2)
                        .join('')
                        .toUpperCase()
                    setCreatorLabel({
                        name,
                        sub: json.data?.user?.email || 'GoaConnect Creator',
                        initials,
                    })
                }
            })
            .catch(() => {})
    }, [])

    const handleSignOut = async () => {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' })
        router.push('/login')
    }

    return (
        <div className="min-h-screen flex bg-background text-foreground">
            {/* Sidebar */}
            <aside
                className="w-64 bg-card border-r border-border flex flex-col hidden lg:flex"
                aria-label="Main navigation"
            >
                <div className="flex items-center gap-2 p-6 border-b border-border">
                    <Link href="/" className="flex items-center gap-2">
                        <div className="relative flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
                            <Anchor className="size-4" />
                        </div>
                        <span className="font-bold text-foreground tracking-tight text-sm leading-none">
                            GoaConnect
                        </span>
                    </Link>
                </div>

                <nav className="flex-1 space-y-0.5 p-4 mt-2" aria-label="Creator workspace">
                    {navItems.map((item) => {
                        const Icon = item.icon
                        const isActive = pathname === item.href
                        return (
                            <Link
                                key={item.href}
                                href={item.href}
                                className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors duration-150 cursor-pointer rounded-md ${
                                    isActive
                                        ? 'bg-primary text-primary-foreground'
                                        : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                                }`}
                            >
                                <Icon className="size-5 shrink-0" />
                                <span className="font-bold text-foreground tracking-tight text-sm leading-none">
                                    {item.label}
                                </span>
                            </Link>
                        )
                    })}
                </nav>

                <div className="p-4 border-t border-border">
                    <div className="flex items-center gap-3 p-2 bg-muted/40 border border-border/50">
                        <div className="size-8 bg-primary text-primary-foreground flex items-center justify-center shrink-0 font-bold text-xs">
                            {creatorLabel.initials}
                        </div>
                        <div className="text-left flex-1 min-w-0">
                            <div className="text-xs font-bold text-foreground truncate">{creatorLabel.name}</div>
                            <div className="text-[10px] text-muted-foreground truncate">{creatorLabel.sub}</div>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={handleSignOut}
                        className="mt-3 w-full flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-destructive hover:bg-destructive/5 transition-colors cursor-pointer border border-destructive/20"
                    >
                        <LogOut className="size-4 shrink-0" />
                        <span>Sign out</span>
                    </button>
                </div>
            </aside>

            <div className="flex-1 flex flex-col min-w-0">
                {/* Header */}
                <header className="h-16 border-b border-border bg-background/80 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
                    <div className="flex items-center gap-3 flex-1 max-w-2xl">
                        <button
                            type="button"
                            onClick={() => setMenuOpen(true)}
                            aria-label="Open navigation menu"
                            className="lg:hidden size-9 border border-border bg-background flex items-center justify-center text-foreground hover:bg-muted cursor-pointer shrink-0"
                        >
                            <Menu className="size-4" />
                        </button>
                        <div className="relative flex items-center w-full">
                            <Search className="absolute left-3 size-4 text-muted-foreground shrink-0" />
                            <input
                                type="text"
                                placeholder="Search campaigns, businesses, briefs…"
                                className="w-full border border-border bg-background pl-10 pr-3.5 py-2 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                            />
                        </div>
                    </div>

                    <div className="flex items-center gap-2">
                        <AnimatedThemeToggler className="size-9 border border-border bg-background flex items-center justify-center text-foreground hover:bg-muted cursor-pointer transition-colors" />
                        <NotificationsBell />
                        <div className="size-8 bg-primary text-primary-foreground flex items-center justify-center font-bold text-xs border border-primary/30">
                            {creatorLabel.initials}
                        </div>
                    </div>
                </header>

                <div className="flex-1 p-6 sm:p-8 lg:p-10 max-w-none w-full">
                    {children}
                </div>
            </div>

            {/* Mobile sidebar overlay */}
            {menuOpen && (
                <div className="lg:hidden fixed inset-0 z-40">
                    <div
                        className="fixed inset-0 bg-black/40 backdrop-blur-sm transition-opacity"
                        onClick={() => setMenuOpen(false)}
                    />
                    <aside className="fixed left-0 top-0 h-full w-64 bg-card border-r border-border flex flex-col z-50">
                        <div className="flex items-center justify-between p-6 border-b border-border">
                            <div className="flex items-center gap-2">
                                <div className="relative flex size-7 items-center justify-center bg-primary text-primary-foreground">
                                    <Anchor className="size-4" />
                                </div>
                                <span className="font-bold text-foreground tracking-tight text-sm leading-none">GoaConnect</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setMenuOpen(false)}
                                className="size-8 border border-border bg-background flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                                <span className="sr-only">Close menu</span>
                                <svg className="size-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                        </div>
                        <nav className="flex-1 space-y-0.5 p-4 mt-2">
                            {navItems.map((item) => {
                                const Icon = item.icon
                                const isActive = pathname === item.href
                                return (
                                    <Link
                                        key={item.href}
                                        href={item.href}
                                        onClick={() => setMenuOpen(false)}
                                        className={`w-full flex items-center gap-3 px-4 py-3 text-sm font-medium transition-colors duration-150 cursor-pointer ${
                                            isActive
                                                ? 'bg-primary text-primary-foreground'
                                                : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                                        }`}
                                    >
                                        <Icon className="size-5 shrink-0" />
                                        <span>{item.label}</span>
                                    </Link>
                                )
                            })}
                        </nav>
                    </aside>
                </div>
            )}
        </div>
    )
}
