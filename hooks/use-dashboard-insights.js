'use client'
import { useEffect, useState } from 'react'

export function useDashboardInsights(supabase, userId, overviewOnly = false, revision = 0) {
  const [result, setResult] = useState(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!userId) return
    const controller = new AbortController()
    setResult(null)
    ;(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.access_token || session.user.id !== userId) throw new Error('Sign in required.')
        const res = await fetch('/api/dashboard/insights' + (overviewOnly ? '?overview=1' : ''), {
          headers: { Authorization: 'Bearer ' + session.access_token }, signal: controller.signal, cache: 'no-store',
        })
        if (!res.ok) throw new Error('Unable to load performance details.')
        const data = await res.json()
        if (!controller.signal.aborted) setResult({ userId, revision, data })
      } catch {
        if (!controller.signal.aborted) setResult({ userId, revision, error: true })
      }
    })()
    return () => controller.abort()
  }, [supabase, userId, overviewOnly, revision, retry])
  const current = result?.userId === userId && result?.revision === revision ? result : null
  return { insights: current?.data, insightsError: current?.error, retryInsights: () => setRetry(v => v + 1) }
}
