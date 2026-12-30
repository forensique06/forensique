'use client'

import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getSupabaseBrowser } from '@/lib/supabase/browser'
import { fetchAllRows } from '@/lib/tests/pagination.mjs'
import { describeSubscription } from './presentation.mjs'

// Auth events only update identity. Never perform another Supabase call inside
// the auth callback. All account reads are owner-filtered and protected by RLS.
export function useAccount() {
  const supabase = getSupabaseBrowser()
  const [identity, setIdentity] = useState({ user: null, loading: true, error: null })
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    let live = true
    let eventVersion = 0
    const initialVersion = eventVersion
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!live || event === 'INITIAL_SESSION') return
      eventVersion++
      setIdentity({ user: session?.user || null, loading: false, error: null })
    })
    supabase.auth.getUser().then(({ data, error }) => {
      if (!live || eventVersion !== initialVersion) return
      const noSession = error?.name === 'AuthSessionMissingError' || error?.code === 'session_not_found'
      setIdentity({ user: data?.user || null, loading: false, error: error && !noSession ? error : null })
    }).catch(error => {
      if (live && eventVersion === initialVersion) setIdentity({ user: null, loading: false, error })
    })
    return () => { live = false; listener.subscription.unsubscribe() }
  }, [supabase])

  const { user } = identity
  useEffect(() => {
    if (!user) return
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [user?.id])

  const profile = useQuery({
    queryKey: ['account-profile', user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('full_name, role').eq('id', user.id).maybeSingle()
      if (error) throw error
      return data
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  })
  const subscriptions = useQuery({
    queryKey: ['account-subscriptions', user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await fetchAllRows(() => supabase.from('subscriptions')
        .select('id,status,started_at,expires_at,created_at,cancel_at_period_end,razorpay_subscription_id,plans(name,price_paise,duration_days,features,billing_type)')
        .eq('user_id', user.id).order('created_at', { ascending: false }).order('id'))
      if (error) throw error
      return data || []
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  })

  const subscriptionState = describeSubscription(subscriptions.data || [], now)
  return {
    ...identity,
    profile: profile.data,
    profileLoading: !!user && profile.isPending,
    profileError: profile.error,
    subscriptionState,
    subscriptionLoading: !!user && subscriptions.isPending,
    subscriptionError: subscriptions.error,
    reloadSubscriptions: subscriptions.refetch,
    reloadProfile: profile.refetch,
  }
}
