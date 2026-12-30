'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { getSupabaseBrowser } from '@/lib/supabase/browser'
import { useAccount } from '@/lib/subscriptions/use-account'
import { accountInitials, isCurrentNav, subscriptionNav } from '@/lib/subscriptions/presentation.mjs'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTrigger, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuItem,
} from '@/components/ui/dropdown-menu'
import { LogOut, Menu, ChevronDown, UserRound, ShieldCheck, CircleHelp, CreditCard } from 'lucide-react'

const PUBLIC_LINKS = [
  { href: '/pricing', label: 'Pricing' },
  { href: '/notes', label: 'Notes' },
  { href: '/faq', label: 'FAQ' },
  { href: '/about', label: 'About' },
]
const ACCOUNT_LINKS = [
  { href: '/profile', label: 'My profile', icon: UserRound },
  { href: '/subscription', label: 'My subscription', icon: CreditCard },
  { href: '/contact', label: 'Help & support', icon: CircleHelp },
]
const LEARNING_LINKS = [
  { href: '/dashboard', label: 'Dashboard' },
  { href: '/custom-test', label: 'Custom test' },
  { href: '/analytics', label: 'Analytics' },
  { href: '/notes', label: 'Notes' },
]

function Avatar({ name, email }) {
  return <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground text-xs font-semibold">
    {accountInitials(name, email)}
  </span>
}

export default function SiteHeader() {
  const pathname = usePathname() || '/'
  const supabase = getSupabaseBrowser()
  const account = useAccount()
  const { user, profile, loading, subscriptionState, subscriptionLoading, subscriptionError } = account
  const signedIn = !!user
  const role = profile?.role
  const email = user?.email || ''
  const displayName = profile?.full_name?.trim() || 'Account'
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState(false)

  useEffect(() => { setOpen(false) }, [pathname])

  async function signOut() {
    if (signingOut) return
    setSigningOut(true)
    setSignOutError(false)
    try {
      const { error } = await supabase.auth.signOut()
      if (error) throw error
      window.location.href = '/'
    } catch {
      setSignOutError(true)
      setSigningOut(false)
    }
  }

  const subscription = subscriptionNav({ role, kind: subscriptionState.kind, loading: subscriptionLoading, error: subscriptionError })
  const links = signedIn ? [...LEARNING_LINKS, { ...subscription, subscription: true }] : PUBLIC_LINKS
  const accountLinks = [
    ...ACCOUNT_LINKS.slice(0, 2),
    ...(role === 'admin' ? [{ href: '/admin/import', label: 'Admin panel', icon: ShieldCheck }] : []),
    ACCOUNT_LINKS[2],
  ]
  const focus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'

  function navigationLink(item, mobile = false) {
    const current = isCurrentNav(pathname, item.href)
    const selected = current || (item.subscription && isCurrentNav(pathname, '/subscription'))
    const style = item.prominent
      ? 'bg-primary text-primary-foreground hover:bg-primary/90 rounded-md px-4 py-2 font-semibold shadow-sm ' + (selected ? 'ring-2 ring-primary ring-offset-2' : '')
      : mobile
        ? 'rounded-md px-3 py-2.5 ' + (selected ? 'bg-muted font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')
        : 'relative h-14 flex items-center px-2.5 ' + (selected ? 'font-semibold text-foreground after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary' : 'text-muted-foreground hover:text-foreground')
    return <Link key={item.href} href={item.href} aria-current={current ? 'page' : undefined}
      onClick={mobile ? () => setOpen(false) : undefined}
      className={`whitespace-nowrap text-sm transition-colors motion-reduce:transition-none ${focus} ${style}`}>
      {item.label}
    </Link>
  }

  return (
    <header className="border-b border-border sticky top-0 z-30 bg-background/95 backdrop-blur">
      <div className="container mx-auto flex h-16 items-center justify-between gap-3 px-4">
        <Link href={signedIn ? '/dashboard' : '/'} className={`flex min-w-0 items-center rounded-sm ${focus}`} aria-label="Forensique home">
          <img src="/brand/logos.png" alt="Forensique" className="h-14 w-auto max-w-[142px] object-contain" />
        </Link>

        {/* Use the drawer at tablet widths; long names cannot push links off-screen. */}
        {!loading && <nav aria-label="Main navigation" className="hidden lg:flex items-center gap-1 text-sm">
          {links.map(item => navigationLink(item))}
          {signedIn ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="ml-3 h-10 gap-2 font-normal" aria-label="Account menu">
                  <Avatar name={profile?.full_name} email={email} />
                  <span className="max-w-[120px] truncate">{displayName}</span>
                  <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-64">
                <DropdownMenuLabel className="font-normal">
                  <div className="flex items-center gap-3">
                    <Avatar name={profile?.full_name} email={email} />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{displayName}</div>
                      <div className="text-xs text-muted-foreground mt-1 truncate">{email}</div>
                      {role === 'admin' && <div className="text-xs text-muted-foreground mt-1">Administrator</div>}
                    </div>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {accountLinks.map(({ href, label, icon: Icon }) =>
                  <DropdownMenuItem key={href} asChild>
                    <Link href={href} className="cursor-pointer"><Icon aria-hidden="true" className="h-4 w-4 text-muted-foreground" />{label}</Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={signOut} disabled={signingOut} className="cursor-pointer text-destructive focus:text-destructive">
                  <LogOut aria-hidden="true" className="h-4 w-4" />Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : <>
            <Button variant="ghost" size="sm" asChild><Link href="/auth">Sign in</Link></Button>
            <Button size="sm" asChild><Link href="/auth?mode=signup">Get started</Link></Button>
          </>}
        </nav>}

        {!loading && <div className="lg:hidden flex items-center gap-2">
          {signedIn ? <Avatar name={profile?.full_name} email={email} /> : <Button size="sm" asChild><Link href="/auth?mode=signup">Start</Link></Button>}
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild><Button variant="ghost" size="icon" className="h-11 w-11" aria-label="Open menu"><Menu aria-hidden="true" className="h-5 w-5" /></Button></SheetTrigger>
            <SheetContent side="right" className="w-[min(90vw,320px)] overflow-y-auto">
              <SheetTitle>Menu</SheetTitle>
              <SheetDescription className="sr-only">Forensique navigation and account links</SheetDescription>
              <nav aria-label="Mobile navigation" className="flex flex-col gap-1 mt-6">
                {links.map(item => navigationLink(item, true))}
                {signedIn ? <>
                  <div className="h-px bg-border my-4"/>
                  <div className="flex items-center gap-3 px-3 pb-2">
                    <Avatar name={profile?.full_name} email={email}/>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{displayName}</div>
                      <div className="text-xs text-muted-foreground truncate">{email}</div>
                      {role === 'admin' && <div className="text-xs text-muted-foreground">Administrator</div>}
                    </div>
                  </div>
                  {accountLinks.map(({ href, label, icon: Icon }) => (
                    <Link key={href} href={href} onClick={() => setOpen(false)} aria-current={isCurrentNav(pathname, href) ? 'page' : undefined}
                      className={`flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted ${focus} ${isCurrentNav(pathname,href) ? 'bg-muted font-medium' : ''}`}>
                      <Icon aria-hidden="true" className="h-4 w-4 text-muted-foreground"/>{label}
                    </Link>
                  ))}
                  <button type="button" onClick={signOut} disabled={signingOut} className={`flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm text-destructive hover:bg-muted ${focus}`}>
                    <LogOut aria-hidden="true" className="h-4 w-4"/>Sign out
                  </button>
                </> : <><div className="h-px bg-border my-2"/><Link href="/auth" onClick={() => setOpen(false)} className={`px-3 py-2.5 text-sm rounded-md hover:bg-muted ${focus}`}>Sign in</Link></>}
              </nav>
            </SheetContent>
          </Sheet>
        </div>}
        {loading && <span role="status" className="sr-only">Loading navigation</span>}
      </div>
      {signOutError && <p role="alert" className="px-4 pb-2 text-center text-sm text-destructive">Unable to sign out. Please try again.</p>}
    </header>
  )
}
