'use client'

import { useEffect, useMemo, useState } from 'react'
import { createQuestionPageCache, loadQuestionContent } from './load-test.mjs'

// Members are the stable, ordered manifest (or a filtered review manifest).
// The response is keyed by both cache and page to prevent stale content after
// rapid navigation or switching between tests/filters.
export function useQuestionPage(db, members, page, size, review = false, prefetch = false) {
  const cache = useMemo(() => createQuestionPageCache(ids => loadQuestionContent(db, ids, review)), [db, members, size, review])
  const [state, setState] = useState(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let alive = true
    const slice = members.slice(page * size, (page + 1) * size)
    if (!slice.length) return
    setState({ cache, page, retry, loading: true })
    cache(page, slice).then(rows => {
      if (!alive) return
      setState({ cache, page, retry, rows, loading: false })
      if (prefetch && (page + 1) * size < members.length) {
        cache(page + 1, members.slice((page + 1) * size, (page + 2) * size)).catch(() => {})
      }
    }).catch(error => {
      if (alive) setState({ cache, page, retry, error: error.message || String(error), loading: false })
    })
    return () => { alive = false }
  }, [cache, page, retry, size, members, prefetch])
  const current = state?.cache === cache && state.page === page && state.retry === retry ? state : null
  return {
    rows: current?.rows || [],
    loading: members.length > 0 && (!current || current.loading),
    error: current?.error,
    retry: () => setRetry(n => n + 1),
  }
}
