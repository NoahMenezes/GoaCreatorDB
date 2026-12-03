'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Bell, ChevronRight, Loader2 } from 'lucide-react'
import { formatIstDateTime } from '@/lib/campaign-ui'

interface NotificationItem {
    id: string
    type: string
    title: string
    message: string
    created_at: string
    link: string
    is_read: boolean
    severity?: 'info' | 'warning' | 'danger'
}

export function NotificationsBell() {
    const [open, setOpen] = useState(false)
    const [items, setItems] = useState<NotificationItem[]>([])
    const [loading, setLoading] = useState(false)
    const containerRef = useRef<HTMLDivElement | null>(null)

    const loadNotifications = useCallback(async () => {
        setLoading(true)
        try {
            const res = await fetch('/api/notifications', { credentials: 'include' })
            if (res.ok) {
                const json = await res.json()
                setItems(json.data || [])
            }
        } catch {
            // Keep existing items on background error
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        loadNotifications()
    }, [loadNotifications])

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setOpen(false)
            }
        }
        if (open) {
            document.addEventListener('mousedown', handleClickOutside)
        }
        return () => document.removeEventListener('mousedown', handleClickOutside)
    }, [open])

    const unreadCount = items.filter((i) => !i.is_read).length

    return (
        <div className="relative" ref={containerRef}>
            <button
                type="button"
                aria-label="Notifications"
                onClick={() => {
                    const next = !open
                    setOpen(next)
                    if (next) loadNotifications()
                }}
                className="relative size-9 border border-border bg-background flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer transition-colors"
            >
                <Bell className="size-4" />
                {unreadCount > 0 && (
                    <span
                        className="absolute top-1 right-1 size-2 bg-primary"
                        aria-label={`${unreadCount} unread notifications`}
                    />
                )}
            </button>

            {open && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 border border-border bg-card shadow-2xl z-50">
                    <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-foreground">
                            Notifications ({items.length})
                        </span>
                        {unreadCount > 0 && (
                            <span className="text-[10px] font-bold text-primary uppercase">
                                {unreadCount} Actionable
                            </span>
                        )}
                    </div>

                    <div className="max-h-80 overflow-y-auto divide-y divide-border">
                        {loading && items.length === 0 ? (
                            <div className="p-6 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
                                <Loader2 className="size-4 animate-spin text-primary" />
                                <span>Loading alerts&hellip;</span>
                            </div>
                        ) : items.length === 0 ? (
                            <div className="p-6 text-center text-xs text-muted-foreground">
                                You&apos;re all caught up!
                            </div>
                        ) : (
                            items.slice(0, 12).map((item) => (
                                <Link
                                    key={item.id}
                                    href={item.link}
                                    onClick={() => setOpen(false)}
                                    className="block px-4 py-3 hover:bg-muted/60 transition-colors space-y-1"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span
                                            className={`text-xs font-bold ${
                                                item.severity === 'danger'
                                                    ? 'text-destructive'
                                                    : item.severity === 'warning'
                                                    ? 'text-warning'
                                                    : 'text-foreground'
                                            }`}
                                        >
                                            {item.title}
                                        </span>
                                        <ChevronRight className="size-3.5 text-muted-foreground shrink-0" />
                                    </div>
                                    <p className="text-[11px] text-muted-foreground leading-snug">
                                        {item.message}
                                    </p>
                                    <div className="text-[10px] font-mono text-muted-foreground">
                                        {formatIstDateTime(item.created_at)} IST
                                    </div>
                                </Link>
                            ))
                        )}
                    </div>
                </div>
            )}
        </div>
    )
}
