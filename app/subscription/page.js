'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import SiteHeader from '@/components/site-header'
import SiteFooter from '@/components/site-footer'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Loader2, CheckCircle2, CreditCard, CalendarDays, BookOpen, ClipboardList, ShieldCheck } from 'lucide-react'
import { getSupabaseBrowser } from '@/lib/supabase/browser'
import { useAccount } from '@/lib/subscriptions/use-account'
import { canCancelSubscription, requestCycleEndCancellation } from '@/lib/subscriptions/presentation.mjs'

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const date = value => value && Number.isFinite(Date.parse(value))
  ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(value))
  : 'Not available'

function PlanBenefits({ features }) {
  return (
    <div className="border-t pt-5 space-y-3">
      <h3 className="font-semibold text-sm">Plan benefits</h3>
      <ul className="space-y-3 text-sm">
        <li className="flex gap-3 items-start">
          <ClipboardList className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true"/>
          <div><div className="font-medium">Test series & analytics</div>
            <span className="text-muted-foreground">{features?.tests === true ? 'Included · previous-year papers, custom tests and analytics' : 'Not included in this plan'}</span>
          </div>
        </li>
        <li className="flex gap-3 items-start">
          <BookOpen className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true"/>
          <div><div className="font-medium">Notes</div>
            <span className="text-muted-foreground">{features?.notes === true ? 'Included · access to premium study notes' : 'Not included in this plan'}</span>
          </div>
        </li>
      </ul>
    </div>
  )
}

export default function SubscriptionPage() {
  const router = useRouter()
  const account = useAccount()
  const { user, loading, error, profile, subscriptionState, subscriptionLoading, subscriptionError, reloadSubscriptions } = account
  const { kind, subscription } = subscriptionState
  const [busy, setBusy] = useState(false)
  const [cancelResult, setCancelResult] = useState(null)
  const [cancelledId, setCancelledId] = useState(null)

  useEffect(() => {
    if (!loading && !error && !user) router.replace('/auth')
  }, [loading, error, user, router])

  useEffect(() => {
    setCancelResult(null)
    setCancelledId(null)
  }, [user?.id])

  async function cancelSubscription() {
    if (busy || !user || !canCancelSubscription(subscription) || cancelledId === subscription.id || subscriptionError) return
    if (!window.confirm('Cancel your subscription at the end of the current billing cycle? You keep access until then.')) return
    setBusy(true)
    setCancelResult(null)
    try {
      await requestCycleEndCancellation(getSupabaseBrowser(), user.id, subscription)
      setCancelledId(subscription.id)
      setCancelResult({ ok: true, expiresAt: subscription.expires_at })
      const refreshed = await reloadSubscriptions()
      if (refreshed.error) setCancelResult({ ok: true, expiresAt: subscription.expires_at, refreshError: true })
    } catch (e) {
      setCancelResult({ ok: false, error: e.message || 'Cancellation failed. Please try again.' })
    } finally {
      setBusy(false)
    }
  }

  const active = kind === 'active'
  const plan = subscription?.plans
  const scheduled = plan?.billing_type === 'recurring' &&
    (subscription?.cancel_at_period_end || (subscription?.id && cancelledId === subscription.id))
  const accessEnds = date(subscription?.expires_at)
  const statusLabel = active ? 'Active' : kind === 'expired' ? (subscription?.status === 'cancelled' ? 'Cancelled' : 'Expired') : 'Past due'

  return <>
    <SiteHeader/>
    <main className="container mx-auto max-w-3xl px-4 py-8 sm:py-10">
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight">Subscription</h1>
        <p className="text-sm text-muted-foreground mt-1">Manage your plan and billing.</p>
      </div>

      {loading || (!user && !error) || (subscriptionLoading && !subscriptionError) ? (
        <div role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true"/>Loading subscription…</div>
      ) : error ? (
        <Alert variant="destructive"><AlertDescription>Unable to verify your session. <Link href="/auth" className="underline">Sign in again</Link>.</AlertDescription></Alert>
      ) : <>
        {profile?.role === 'admin' && <Alert className="mb-4"><ShieldCheck className="h-4 w-4" aria-hidden="true"/><AlertDescription>Administrator access is independent of your paid subscription.</AlertDescription></Alert>}
        {subscriptionError ? (
          <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            Unable to load your subscription. Your existing access has not changed.
            <Button variant="outline" size="sm" onClick={() => reloadSubscriptions()}>Retry</Button>
          </AlertDescription></Alert>
        ) : !subscription ? (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><CreditCard aria-hidden="true" className="h-5 w-5"/>Free tier</CardTitle>
              <CardDescription>No active paid subscription</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">Access the free UGC NET FS June 2025 paper. Choose a paid plan for test series, notes or both.</p>
              <Button asChild><Link href="/pricing">See plans</Link></Button>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <CardTitle className="text-xl">{plan?.name || 'Subscription'}</CardTitle>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge className={active ? 'bg-emerald-600 text-white hover:bg-emerald-600' : ''} variant={active ? 'default' : 'outline'}>
                    {active && <CheckCircle2 className="h-3 w-3 mr-1" aria-hidden="true"/>}{statusLabel}
                  </Badge>
                  {scheduled && active && <Badge variant="outline">Cancels at cycle end</Badge>}
                </div>
              </div>
              <CardDescription>{plan?.billing_type === 'one_time' ? 'One-time access' : plan?.billing_type === 'recurring' ? 'Recurring subscription' : 'Plan details'}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 rounded-lg border bg-muted/30 p-4">
                <div>
                  <p className="text-xs text-muted-foreground">Plan price</p>
                  <p className="text-lg font-semibold mt-1">{plan?.price_paise != null ? money.format(plan.price_paise / 100) : 'Not available'}
                    {plan?.billing_type === 'recurring' && <span className="text-xs font-normal text-muted-foreground"> / month</span>}
                  </p>
                  {plan?.billing_type === 'one_time' && plan?.duration_days && <p className="text-xs text-muted-foreground">{plan.duration_days} days of access</p>}
                </div>
                <div>
                  <p className="text-xs text-muted-foreground flex gap-1 items-center"><CalendarDays className="h-3.5 w-3.5" aria-hidden="true"/>{kind === 'expired' ? (subscription?.status === 'cancelled' ? 'Previous access end' : 'Expired on') : scheduled ? 'Access ends' : plan?.billing_type === 'recurring' ? 'Renews / expires' : 'Access expires'}</p>
                  <p className="text-lg font-semibold mt-1">{accessEnds}</p>
                  {subscription.started_at && <p className="text-xs text-muted-foreground">Started {date(subscription.started_at)}</p>}
                </div>
              </div>

              {active && scheduled && <Alert><AlertDescription>Your subscription will end on {accessEnds}. You keep access until then. Resubscribe from the pricing page after expiry.</AlertDescription></Alert>}
              {kind === 'expired' && <p className="text-sm text-muted-foreground">Your previous plan is no longer active. Renew by choosing a plan on the pricing page.</p>}
              {kind === 'past_due' && <Alert><AlertDescription>Your subscription is not active. Check available plans or contact support for billing assistance.</AlertDescription></Alert>}
              {active && plan && <PlanBenefits features={plan.features}/>}

              <div className="flex flex-wrap gap-2 border-t pt-4">
                <Button asChild variant={active ? 'outline' : 'default'}><Link href="/pricing">{kind === 'expired' ? 'Renew plan' : 'View plans'}</Link></Button>
                {canCancelSubscription(subscription) && !scheduled && (
                  <Button type="button" variant="outline" onClick={cancelSubscription} disabled={busy}>
                    {busy && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin"/>}Cancel subscription
                  </Button>
                )}
                <Button asChild variant="ghost"><Link href="/contact">Billing support</Link></Button>
              </div>
              {cancelResult?.ok && <Alert className="border-emerald-500" role="status"><AlertDescription>Cancellation scheduled. You keep access until {date(cancelResult.expiresAt)}.{cancelResult.refreshError && ' Refresh this page for the latest status.'}</AlertDescription></Alert>}
              {cancelResult?.ok === false && <Alert variant="destructive"><AlertDescription>{cancelResult.error}</AlertDescription></Alert>}
            </CardContent>
          </Card>
        )}
      </>}
    </main>
    <SiteFooter/>
  </>
}
