'use client'

import { useState, useEffect, Suspense } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import {
    Anchor,
    Camera,
    Check,
    Store,
    ArrowLeft,
    Loader2,
    CheckCircle2,
} from 'lucide-react'
import { Logo } from '@/components/logo'
import { AnimatedThemeToggler } from '@/registry/magicui/animated-theme-toggler'

function JoinContent() {
    const searchParams = useSearchParams()
    const router = useRouter()
    const initialRole = searchParams.get('role') === 'business' || searchParams.get('role') === 'creator'
        ? (searchParams.get('role') as 'business' | 'creator')
        : null

    const [selectedRole, setSelectedRole] = useState<'business' | 'creator'>(initialRole || 'business')
    const [step, setStep] = useState<'select' | 'form'>('select')
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [successMessage, setSuccessMessage] = useState<string | null>(null)

    // Business form fields
    const [businessName, setBusinessName] = useState('')
    const [industry, setIndustry] = useState('Food & Beach Dining')
    const [bizLocation, setBizLocation] = useState('1')
    const [bizPhone, setBizPhone] = useState('')
    const [bizInstagram, setBizInstagram] = useState('')

    // Creator form fields
    const [fullName, setFullName] = useState('')
    const [creatorCategory, setCreatorCategory] = useState('1')
    const [creatorLocation, setCreatorLocation] = useState('1')
    const [creatorInstagram, setCreatorInstagram] = useState('')
    const [acceptsBarter, setAcceptsBarter] = useState(true)
    const [minPaidRate, setMinPaidRate] = useState('8500')
    const [creatorBio, setCreatorBio] = useState('')

    // Taxonomy state from DB
    const [locations, setLocations] = useState<Array<{ location_id: number; area_name: string; taluka: string; district: string }>>([])
    const [categories, setCategories] = useState<Array<{ category_id: number; category_name: string }>>([])

    useEffect(() => {
        fetch('/api/taxonomy')
            .then((res) => res.json())
            .then((data) => {
                if (data.locations?.length) {
                    setLocations(data.locations)
                    setBizLocation(String(data.locations[0].location_id))
                    setCreatorLocation(String(data.locations[0].location_id))
                }
                if (data.categories?.length) {
                    setCategories(data.categories)
                    setCreatorCategory(String(data.categories[0].category_id))
                }
            })
            .catch(() => {})
    }, [])

    // Common auth fields
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')
    const [agreedToTerms, setAgreedToTerms] = useState(false)

    const handleContinue = (role: 'business' | 'creator') => {
        if (role === 'business') {
            router.push('/register/business')
            return
        }
        setSelectedRole(role)
        setError(null)
        setStep('form')
    }

    const handleRegister = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!agreedToTerms) {
            setError('You must accept the Terms and Collaboration Guidelines to create an account.')
            return
        }
        setLoading(true)
        setError(null)

        try {
            const payload = {
                email,
                password,
                role: selectedRole,
                accept_terms: agreedToTerms,
                businessData: selectedRole === 'business'
                    ? {
                        business_name: businessName,
                        industry,
                        location_id: bizLocation,
                        contact_phone: bizPhone,
                        instagram_handle: bizInstagram.startsWith('@') ? bizInstagram : `@${bizInstagram}`,
                    }
                    : undefined,
                creatorData: selectedRole === 'creator'
                    ? {
                        full_name: fullName,
                        location_id: creatorLocation,
                        category_id: creatorCategory,
                        bio: creatorBio,
                        accepts_barter: acceptsBarter,
                        min_paid_rate: parseInt(minPaidRate, 10) || 0,
                        instagram_handle: creatorInstagram.startsWith('@') ? creatorInstagram : `@${creatorInstagram}`,
                    }
                    : undefined,
            }

            const res = await fetch('/api/auth/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            })

            const data = await res.json()
            if (!res.ok || !data.success) {
                throw new Error(data.error || 'Registration failed')
            }

            setSuccessMessage(`Welcome to GoaConnect, ${selectedRole === 'business' ? businessName : fullName}! Your account has been created.`)
            setTimeout(() => {
                router.push(`/login?registered=${selectedRole}&email=${encodeURIComponent(email.trim())}&name=${encodeURIComponent(selectedRole === 'business' ? businessName : fullName)}`)
            }, 1200)
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'An error occurred'
            setError(msg)
        } finally {
            setLoading(false)
        }
    }

    return (
        <div className="min-h-screen flex flex-col bg-background text-foreground transition-colors duration-200">
            {/* Top Navigation */}
            <header className="border-b border-border bg-background/90 backdrop-blur-md sticky top-0 z-30">
                <div className="mx-auto max-w-7xl px-6 h-16 flex items-center justify-between">
                    <Link href="/" className="flex items-center gap-2">
                        <Logo />
                    </Link>

                    <div className="flex items-center gap-3">
                        <AnimatedThemeToggler className="flex size-9 items-center justify-center rounded-sm border border-border bg-background text-foreground hover:bg-muted duration-150 cursor-pointer" />
                        <Link
                            href="/login"
                            className="text-xs sm:text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
                        >
                            Sign In
                        </Link>
                    </div>
                </div>
            </header>

            {/* Main Content Area */}
            <main className="flex-1 flex flex-col items-center justify-center px-6 py-12 sm:py-16">
                <div className="w-full max-w-5xl">
                    {step === 'select' ? (
                        <>
                            {/* Header Section */}
                            <div className="flex flex-col items-center text-center space-y-3 mb-10 sm:mb-14">
                                {/* Top Badge */}
                                <div className="inline-flex items-center gap-1.5 rounded-sm bg-primary/10 border border-primary/20 px-3.5 py-1 text-[10px] font-bold text-primary uppercase tracking-wider">
                                    <Anchor className="size-3.5 text-primary" />
                                    <span>COASTAL CREATIVE MARKETPLACE</span>
                                </div>

                                {/* Main Title */}
                                <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-foreground">
                                    Join GoaConnect
                                </h1>

                                {/* Subtitle */}
                                <p className="text-sm text-muted-foreground max-w-xl mx-auto leading-relaxed">
                                    Select how you would like to use GoaConnect. Choose your account type to get started.
                                </p>
                            </div>

                            {/* Two Role Selection Cards */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 sm:gap-8">
                                {/* Card 1: Business / Brand */}
                                <div
                                    onClick={() => setSelectedRole('business')}
                                    className={`relative rounded-sm border bg-card p-8 sm:p-10 shadow-sm hover:shadow-md transition-all duration-200 flex flex-col justify-between cursor-pointer ${
                                        selectedRole === 'business'
                                            ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                            : 'border-border hover:border-primary/50'
                                    }`}
                                >
                                    <div>
                                        {/* Top Row: Icon + Radio Indicator */}
                                        <div className="flex items-center justify-between">
                                            <div className="size-10 rounded-sm bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                                                <Store className="size-5" />
                                            </div>

                                            <div
                                                className={`size-5 rounded-full border-2 flex items-center justify-center ${
                                                    selectedRole === 'business'
                                                        ? 'border-primary bg-primary'
                                                        : 'border-border'
                                                }`}
                                            >
                                                {selectedRole === 'business' && (
                                                    <span className="size-2.5 rounded-full bg-primary-foreground" />
                                                )}
                                            </div>
                                        </div>

                                        {/* Title & Description */}
                                        <div className="mt-6 space-y-2">
                                            <h2 className="text-lg font-bold text-foreground tracking-tight">
                                                I&apos;m a Business / Brand
                                            </h2>
                                            <p className="text-sm text-muted-foreground leading-relaxed">
                                                For restaurants, cafes, hotels, nightlife spots, festivals, and brands in Goa looking to hire local creators.
                                            </p>
                                        </div>

                                        {/* Checklist */}
                                        <ul className="mt-6 space-y-3">
                                            {[
                                                'Discover 450+ verified creators in Panjim, Calangute, Assagao & more',
                                                'Direct booking with fixed deliverables & transparent pricing',
                                                'Filter by audience demographics, engagement rate, & Goan taluka',
                                                'Secure agreements with campaign milestones & clear deliverables',
                                            ].map((text, idx) => (
                                                <li key={idx} className="flex items-start gap-2.5 text-sm text-foreground/90">
                                                    <span className="size-4 rounded-sm bg-primary text-primary-foreground flex items-center justify-center p-0.5 shrink-0 mt-0.5">
                                                        <Check className="size-3 stroke-[2.5]" />
                                                    </span>
                                                    <span>{text}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>

                                    {/* Action Button */}
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            handleContinue('business')
                                        }}
                                        className="mt-8 w-full bg-primary hover:bg-primary/90 text-primary-foreground font-medium rounded-sm h-12 text-sm flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition-colors duration-150"
                                    >
                                        <span>Continue as Business</span>
                                        <span>&rarr;</span>
                                    </button>
                                </div>

                                {/* Card 2: Content Creator */}
                                <div
                                    onClick={() => setSelectedRole('creator')}
                                    className={`relative rounded-sm border bg-card p-8 sm:p-10 shadow-sm hover:shadow-md transition-all duration-200 flex flex-col justify-between cursor-pointer ${
                                        selectedRole === 'creator'
                                            ? 'border-primary bg-primary/5 ring-1 ring-primary'
                                            : 'border-border hover:border-primary/50'
                                    }`}
                                >
                                    <div>
                                        {/* Top Row: Icon + Radio Indicator */}
                                        <div className="flex items-center justify-between">
                                            <div className="size-10 rounded-sm bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                                                <Camera className="size-5" />
                                            </div>

                                            <div
                                                className={`size-5 rounded-full border-2 flex items-center justify-center ${
                                                    selectedRole === 'creator'
                                                        ? 'border-primary bg-primary'
                                                        : 'border-border'
                                                }`}
                                            >
                                                {selectedRole === 'creator' && (
                                                    <span className="size-2.5 rounded-full bg-primary-foreground" />
                                                )}
                                            </div>
                                        </div>

                                        {/* Title & Description */}
                                        <div className="mt-6 space-y-2">
                                            <h2 className="text-lg font-bold text-foreground tracking-tight">
                                                I&apos;m a Content Creator
                                            </h2>
                                            <p className="text-sm text-muted-foreground leading-relaxed">
                                                For influencers, photographers, videographers, foodies, and storytellers based in or covering Goa.
                                            </p>
                                        </div>

                                        {/* Checklist */}
                                        <ul className="mt-6 space-y-3">
                                            {[
                                                'Get inbound booking requests from top Goan venues & brands',
                                                'Set your own rates (paid gigs and curated barter stays)',
                                                'Structured collaboration workflows with transparent agreements',
                                                'Professional portfolio page and verified badge',
                                            ].map((text, idx) => (
                                                <li key={idx} className="flex items-start gap-2.5 text-sm text-foreground/90">
                                                    <span className="size-4 rounded-sm bg-primary text-primary-foreground flex items-center justify-center p-0.5 shrink-0 mt-0.5">
                                                        <Check className="size-3 stroke-[2.5]" />
                                                    </span>
                                                    <span>{text}</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>

                                    {/* Action Button */}
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation()
                                            handleContinue('creator')
                                        }}
                                        className="mt-8 w-full bg-primary hover:bg-primary/90 text-primary-foreground font-medium rounded-sm h-12 text-sm flex items-center justify-center gap-1.5 shadow-sm cursor-pointer transition-colors duration-150"
                                    >
                                        <span>Continue as Creator</span>
                                        <span>&rarr;</span>
                                    </button>
                                </div>
                            </div>

                            {/* Sign In Link */}
                            <div className="mt-10 text-center text-xs sm:text-sm text-muted-foreground">
                                Already have an account?{' '}
                                <Link
                                    href="/login"
                                    className="font-medium text-primary hover:underline inline-flex items-center gap-1"
                                >
                                    <span>Sign in here</span>
                                    <span>&rarr;</span>
                                </Link>
                            </div>
                        </>
                    ) : (
                        /* Step 2: Role-Specific Registration Form */
                        <div className="max-w-xl mx-auto rounded-sm border border-border bg-card p-8 sm:p-10 shadow-sm animate-in fade-in duration-200">
                            <button
                                type="button"
                                onClick={() => setStep('select')}
                                className="flex items-center gap-1.5 text-xs font-bold text-muted-foreground hover:text-foreground mb-6 cursor-pointer"
                            >
                                <ArrowLeft className="size-3.5" />
                                <span>Change account type</span>
                            </button>

                            <div className="space-y-2 mb-6">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
                                    {selectedRole === 'business' ? 'Business Profile Registration' : 'Creator Profile Registration'}
                                </span>
                                <h2 className="text-2xl sm:text-3xl font-bold text-foreground tracking-tight">
                                    {selectedRole === 'business' ? 'Set Up Your Brand on GoaConnect' : 'Create Your Creator Profile'}
                                </h2>
                                <p className="text-sm text-muted-foreground">
                                    Fill in your details to start connecting across Goa.
                                </p>
                            </div>

                            {error && (
                                <div className="rounded-sm bg-destructive/5 border border-destructive/20 p-3 text-xs text-destructive mb-6">
                                    {error}
                                </div>
                            )}

                            {successMessage && (
                                <div className="rounded-sm bg-primary/5 border border-primary/20 p-4 text-center space-y-2 mb-6">
                                    <CheckCircle2 className="size-6 text-primary mx-auto" />
                                    <div className="text-sm font-bold text-foreground">{successMessage}</div>
                                    <p className="text-xs text-muted-foreground">Redirecting you to the platform...</p>
                                </div>
                            )}

                            {!successMessage && (
                                <form onSubmit={handleRegister} className="space-y-4">
                                    {selectedRole === 'business' ? (
                                        <>
                                            <div className="space-y-1">
                                                <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Business / Brand Name</label>
                                                <input
                                                    type="text"
                                                    required
                                                    value={businessName}
                                                    onChange={(e) => setBusinessName(e.target.value)}
                                                    placeholder="e.g. Café Palmeira (Demo), Sol & Mirage Club, Villa Terra (Demo)"
                                                    className="w-full rounded-sm border border-border bg-background px-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                                />
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div className="space-y-1">
                                                    <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Industry</label>
                                                    <select
                                                        value={industry}
                                                        onChange={(e) => setIndustry(e.target.value)}
                                                        className="w-full rounded-sm border border-border bg-background px-3 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
                                                    >
                                                        <option value="Food & Dining">Café & Dining</option>
                                                        <option value="Boutique Resorts">Boutique Stays & Villas</option>
                                                        <option value="Nightlife & Music">Nightlife & Beach Club</option>
                                                        <option value="Travel & Adventure">Water Sports & Adventure</option>
                                                        <option value="Fashion & Lifestyle">Lifestyle & Fashion Brand</option>
                                                        <option value="Yoga & Wellness">Spa & Wellness</option>
                                                    </select>
                                                </div>

                                                <div className="space-y-1">
                                                    <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Location in Goa</label>
                                                    <select
                                                        value={bizLocation}
                                                        onChange={(e) => setBizLocation(e.target.value)}
                                                        className="w-full rounded-sm border border-border bg-background px-3 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
                                                    >
                                                        {locations.map((loc) => (
                                                            <option key={loc.location_id} value={loc.location_id}>
                                                                {loc.area_name} ({loc.district})
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div className="space-y-1">
                                                    <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Contact Phone</label>
                                                    <input
                                                        type="tel"
                                                        required
                                                        value={bizPhone}
                                                        onChange={(e) => setBizPhone(e.target.value)}
                                                        placeholder="+91 98221 00000"
                                                        className="w-full rounded-sm border border-border bg-background px-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                                    />
                                                </div>

                                                <div className="space-y-1">
                                                    <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Instagram Handle</label>
                                                    <input
                                                        type="text"
                                                        required
                                                        value={bizInstagram}
                                                        onChange={(e) => setBizInstagram(e.target.value)}
                                                        placeholder="@yourbrand"
                                                        className="w-full rounded-sm border border-border bg-background px-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                                    />
                                                </div>
                                            </div>
                                        </>
                                    ) : (
                                        <>
                                            <div className="space-y-1">
                                                <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Full Name</label>
                                                <input
                                                    type="text"
                                                    required
                                                    value={fullName}
                                                    onChange={(e) => setFullName(e.target.value)}
                                                    placeholder="e.g. Rahul Naik (Demo), Sneha Ferns (Demo)"
                                                    className="w-full rounded-sm border border-border bg-background px-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                                />
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div className="space-y-1">
                                                    <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Primary Niche</label>
                                                    <select
                                                        value={creatorCategory}
                                                        onChange={(e) => setCreatorCategory(e.target.value)}
                                                        className="w-full rounded-sm border border-border bg-background px-3 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
                                                    >
                                                        {categories.map((cat) => (
                                                            <option key={cat.category_id} value={cat.category_id}>
                                                                {cat.category_name}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>

                                                <div className="space-y-1">
                                                    <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Base Location</label>
                                                    <select
                                                        value={creatorLocation}
                                                        onChange={(e) => setCreatorLocation(e.target.value)}
                                                        className="w-full rounded-sm border border-border bg-background px-3 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring cursor-pointer"
                                                    >
                                                        {locations.map((loc) => (
                                                            <option key={loc.location_id} value={loc.location_id}>
                                                                {loc.area_name} ({loc.district})
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                <div className="space-y-1">
                                                    <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Instagram Handle</label>
                                                    <input
                                                        type="text"
                                                        required
                                                        value={creatorInstagram}
                                                        onChange={(e) => setCreatorInstagram(e.target.value)}
                                                        placeholder="@rahul.goanbites"
                                                        className="w-full rounded-sm border border-border bg-background px-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                                    />
                                                </div>

                                                <div className="space-y-1">
                                                    <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Minimum Paid Rate (₹)</label>
                                                    <input
                                                        type="number"
                                                        required
                                                        value={minPaidRate}
                                                        onChange={(e) => setMinPaidRate(e.target.value)}
                                                        placeholder="8500"
                                                        className="w-full rounded-sm border border-border bg-background px-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                                    />
                                                </div>
                                            </div>

                                            <div className="space-y-1">
                                                <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Short Bio</label>
                                                <textarea
                                                    rows={2}
                                                    value={creatorBio}
                                                    onChange={(e) => setCreatorBio(e.target.value)}
                                                    placeholder="Tell Goan brands what you create (e.g. Goan culinary heritage & cafe reviews)"
                                                    className="w-full rounded-sm border border-border bg-background px-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                                />
                                            </div>

                                            <div className="flex items-center gap-2 pt-1">
                                                <input
                                                    type="checkbox"
                                                    id="barter"
                                                    checked={acceptsBarter}
                                                    onChange={(e) => setAcceptsBarter(e.target.checked)}
                                                    className="size-4 rounded border-border text-primary focus:ring-primary cursor-pointer"
                                                />
                                                <label htmlFor="barter" className="text-xs text-foreground cursor-pointer select-none">
                                                    Open to curated barter collaborations (resort stays &amp; dining experiences)
                                                </label>
                                            </div>
                                        </>
                                    )}

                                    {/* Account Credentials */}
                                    <div className="pt-2 border-t border-border space-y-3">
                                        <div className="space-y-1">
                                            <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Email Address</label>
                                            <input
                                                type="email"
                                                required
                                                value={email}
                                                onChange={(e) => setEmail(e.target.value)}
                                                placeholder="you@domain.com"
                                                className="w-full rounded-sm border border-border bg-background px-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                            />
                                        </div>

                                        <div className="space-y-1">
                                            <label className="text-[10px] font-bold text-foreground uppercase tracking-wider">Password (min 6 chars)</label>
                                            <input
                                                type="password"
                                                required
                                                minLength={6}
                                                value={password}
                                                onChange={(e) => setPassword(e.target.value)}
                                                placeholder="••••••••"
                                                className="w-full rounded-sm border border-border bg-background px-3.5 py-2 text-xs sm:text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
                                            />
                                        </div>
                                    </div>

                                    {/* Terms & Guidelines Acceptance */}
                                    <div className="border border-border bg-muted/30 p-3.5 flex items-start gap-3">
                                        <input
                                            type="checkbox"
                                            id="join-terms"
                                            checked={agreedToTerms}
                                            onChange={(e) => setAgreedToTerms(e.target.checked)}
                                            className="size-4 mt-0.5 border-border text-primary focus:ring-primary cursor-pointer shrink-0"
                                        />
                                        <label
                                            htmlFor="join-terms"
                                            className="text-xs text-muted-foreground leading-relaxed cursor-pointer select-none"
                                        >
                                            I accept the{' '}
                                            <Link
                                                href="/guidelines#terms"
                                                target="_blank"
                                                className="font-bold text-foreground hover:text-primary underline underline-offset-2"
                                            >
                                                Terms
                                            </Link>{' '}
                                            and{' '}
                                            <Link
                                                href="/guidelines"
                                                target="_blank"
                                                className="font-bold text-foreground hover:text-primary underline underline-offset-2"
                                            >
                                                Collaboration Guidelines
                                            </Link>
                                            .
                                        </label>
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={loading}
                                        className={`w-full font-medium rounded-sm h-12 text-sm flex items-center justify-center gap-2 shadow-sm cursor-pointer text-white mt-6 transition-colors duration-150 bg-primary hover:bg-primary/90`}
                                    >
                                        {loading ? (
                                            <>
                                                <Loader2 className="size-4 animate-spin" />
                                                <span>Creating Account...</span>
                                            </>
                                        ) : (
                                            <>
                                                <span>Complete {selectedRole === 'business' ? 'Business' : 'Creator'} Registration</span>
                                                <span>&rarr;</span>
                                            </>
                                        )}
                                    </button>
                                </form>
                            )}
                        </div>
                    )}
                </div>
            </main>
        </div>
    )
}

export default function JoinPage() {
    return (
        <Suspense fallback={
            <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
                <Loader2 className="size-6 animate-spin text-primary" />
            </div>
        }>
            <JoinContent />
        </Suspense>
    )
}
