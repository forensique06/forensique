// Presentation only: this module does not grant entitlements or write billing data.
const timestamp = value => value ? Date.parse(value) : NaN

// Preserve the dashboard's existing active-plan selection exactly.
export function getCurrentSubscription(subscriptions, now = Date.now()) {
  return (subscriptions || [])
    .filter(sub => sub.status === 'active' && timestamp(sub.expires_at) > now)
    .sort((a, b) => timestamp(b.expires_at) - timestamp(a.expires_at))[0] || null
}

export function describeSubscription(subscriptions, now = Date.now()) {
  const current = getCurrentSubscription(subscriptions, now)
  if (current) return { kind: 'active', subscription: current }
  const latest = [...(subscriptions || [])].sort((a, b) =>
    (timestamp(b.created_at) || 0) - (timestamp(a.created_at) || 0))
  // Past-due plans are intentionally not active under current access rules.
  const outstanding = latest.find(s => s.status === 'past_due' && timestamp(s.expires_at) > now)
  if (outstanding) return { kind: 'past_due', subscription: outstanding }
  const expired = latest.find(s => s.status === 'expired' ||
    (s.status === 'cancelled' && s.cancel_at_period_end === true) ||
    ((s.status === 'active' || s.status === 'past_due') && timestamp(s.expires_at) <= now))
  if (expired) return { kind: 'expired', subscription: expired }
  // Abandoned created/cancelled checkouts without cycle-end cancellation are not
  // evidence of a previous active subscription.
  return { kind: 'free', subscription: null }
}

export function subscriptionNav({ role, kind, loading, error }) {
  if (role === 'admin' || loading || error || kind === 'active' || kind === 'past_due')
    return { label: 'Subscription', href: '/subscription', prominent: false }
  if (kind === 'expired') return { label: 'Renew plan', href: '/pricing', prominent: true }
  return { label: 'Upgrade', href: '/pricing', prominent: true }
}

export function canCancelSubscription(subscription, now = Date.now()) {
  return Boolean(subscription && subscription.status === 'active' &&
    timestamp(subscription.expires_at) > now &&
    subscription.plans?.billing_type === 'recurring' &&
    subscription.razorpay_subscription_id && !subscription.cancel_at_period_end)
}

export function accountInitials(name, email) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean)
  return (words.length ? words.slice(0, 2).map(word => Array.from(word)[0]).join('') :
    Array.from(email || 'A')[0] || 'A').toLocaleUpperCase()
}

export function isCurrentNav(pathname, href) {
  return pathname === href || (href !== '/' && pathname.startsWith(href + '/'))
}

// Same authenticated endpoint and payload previously used by the dashboard.
export async function requestCycleEndCancellation(supabase, userId, subscription, fetcher = fetch) {
  if (!canCancelSubscription(subscription)) throw new Error('This subscription cannot be cancelled here.')
  const { data: { session } = {}, error } = await supabase.auth.getSession()
  if (error || !session?.access_token || session.user?.id !== userId)
    throw new Error('Your session has expired. Please sign in again.')
  const response = await fetcher('/api/billing/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
    body: JSON.stringify({ razorpay_subscription_id: subscription.razorpay_subscription_id }),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || 'Cancel failed')
  return result
}
