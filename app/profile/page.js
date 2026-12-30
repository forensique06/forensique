'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import SiteHeader from '@/components/site-header'
import SiteFooter from '@/components/site-footer'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Loader2 } from 'lucide-react'
import { useAccount } from '@/lib/subscriptions/use-account'
import { accountInitials } from '@/lib/subscriptions/presentation.mjs'

export default function ProfilePage() {
  const router = useRouter()
  const { user, loading, error, profile, profileLoading, profileError, reloadProfile } = useAccount()
  useEffect(() => {
    if (!loading && !error && !user) router.replace('/auth')
  }, [loading, error, user, router])

  return <>
    <SiteHeader/>
    <main className="container mx-auto max-w-3xl px-4 py-8 sm:py-10">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">My profile</h1>
      {loading || (!user && !error) || profileLoading ? (
        <div role="status" className="py-16 flex items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true"/>Loading profile…</div>
      ) : error ? (
        <Alert variant="destructive"><AlertDescription>Unable to verify your session. <Link href="/auth" className="underline">Sign in again</Link>.</AlertDescription></Alert>
      ) : profileError ? (
        <Alert variant="destructive"><AlertDescription className="flex flex-wrap gap-3 items-center justify-between">Unable to load your profile.<Button variant="outline" size="sm" onClick={() => reloadProfile()}>Retry</Button></AlertDescription></Alert>
      ) : (
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-3">
            <span aria-hidden="true" className="grid h-12 w-12 rounded-full place-items-center bg-primary text-primary-foreground text-lg font-semibold shrink-0">
              {accountInitials(profile?.full_name,user?.email)}
            </span>
            <span className="break-words min-w-0">{profile?.full_name?.trim() || 'Account'}</span>
          </CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <dl className="space-y-4 text-sm">
              <div><dt className="text-muted-foreground">Name</dt><dd className="font-medium mt-1">{profile?.full_name?.trim() || 'Not provided'}</dd></div>
              <div><dt className="text-muted-foreground">Email address</dt><dd className="font-medium mt-1 break-all">{user?.email || 'Not provided'}</dd></div>
              {profile?.role === 'admin' && <div><dt className="text-muted-foreground">Account role</dt><dd className="font-medium mt-1">Administrator</dd></div>}
            </dl>
            <div className="flex flex-wrap gap-2 border-t pt-4">
              <Button asChild><Link href="/subscription">My subscription</Link></Button>
              <Button asChild variant="outline"><Link href="/contact">Contact support</Link></Button>
            </div>
          </CardContent>
        </Card>
      )}
    </main>
    <SiteFooter/>
  </>
}
