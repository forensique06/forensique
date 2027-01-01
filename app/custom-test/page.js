'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { getSupabaseBrowser } from '@/lib/supabase/browser'
import SiteHeader from '@/components/site-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { Input } from '@/components/ui/input'
import { Loader2, Sparkles, PlayCircle, CalendarDays } from 'lucide-react'
import { ALL_PAPERS, sessionsInRange } from '@/lib/tests/paper-range.mjs'

const DIFFICULTIES = ['easy', 'medium', 'hard']

export default function CustomTestBuilderPage() {
  const supabase = getSupabaseBrowser()
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [entitled, setEntitled] = useState(false)
  const [units, setUnits] = useState([])
  const [topics, setTopics] = useState([])
  const [selectedUnits, setSelectedUnits] = useState(new Set())
  const [selectedTopics, setSelectedTopics] = useState(new Set())
  const [selectedDifficulties, setSelectedDifficulties] = useState(new Set(['easy', 'medium', 'hard']))
  const [count, setCount] = useState(20)
  const [paperRange, setPaperRange] = useState(ALL_PAPERS)
  const [catalogue, setCatalogue] = useState(null)
  const [catalogueError, setCatalogueError] = useState(null)
  const [catalogueRetry, setCatalogueRetry] = useState(0)
  const [allMatching, setAllMatching] = useState(false)
  const [matchResult, setMatchResult] = useState(null)
  const [matchRetry, setMatchRetry] = useState(0)
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState(null)

  useEffect(() => {
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) { router.replace('/auth'); return }
      const [{ data: profile }, { data: subscriptions }] = await Promise.all([
        supabase.from('profiles').select('role').eq('id', user.id).maybeSingle(),
        supabase
          .from('subscriptions')
          .select('status, expires_at, plans(features)')
          .eq('user_id', user.id)
          .eq('status', 'active'),
      ])

      const isAdmin = profile?.role === 'admin'
      const hasTestPlan = (subscriptions || []).some(
        (s) => new Date(s.expires_at) > new Date() && s.plans?.features?.tests === true
      )
      const canBuild = isAdmin || hasTestPlan
      setEntitled(canBuild)

      if (canBuild) {
        const [{ data: us }, { data: ts }] = await Promise.all([
          supabase.from('units').select('id, name, sort_order').order('sort_order'),
          supabase.from('topics').select('id, name, unit_id').order('name'),
        ])
        setUnits(us || [])
        setTopics(ts || [])
      }

      setLoading(false)
    })()
  }, [supabase, router])

  // The server uses the same published-paper catalogue for preview and creation.
  useEffect(() => {
    if (loading || !entitled) return
    const controller = new AbortController()
    setCatalogueError(null)
    ;(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.access_token) throw new Error('Please sign in again.')
        const res = await fetch('/api/custom-test/papers', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          cache: 'no-store', signal: controller.signal,
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Unable to load paper ranges.')
        if (!controller.signal.aborted) setCatalogue(data.sessions || [])
      } catch (err) {
        if (!controller.signal.aborted) setCatalogueError(err.message || 'Unable to load paper ranges.')
      }
    })()
    return () => controller.abort()
  }, [loading, entitled, supabase, catalogueRetry])

  const filters = {
    unit_ids: [...selectedUnits], topic_ids: [...selectedTopics],
    difficulties: [...selectedDifficulties], paper_range: paperRange,
  }
  const filterKey = JSON.stringify(filters)
  // Associate results with the exact filter state; never enable Build with a
  // count from a previous range. Abort abandoned requests on rapid changes.
  const matchCurrent = matchResult?.key === filterKey && matchResult?.retry === matchRetry
  const matchLoading = !matchCurrent
  const matchCount = matchCurrent ? matchResult.count : 0
  const matchError = matchCurrent ? matchResult.error : null
  useEffect(() => {
    if (loading || !entitled) return
    const controller = new AbortController()
    const handle = setTimeout(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.access_token) throw new Error('Please sign in again.')
        const res = await fetch('/api/custom-test/count', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
          body: filterKey, signal: controller.signal,
        })
        const data = await res.json()
        if (!res.ok) throw new Error(data.error || 'Unable to count matching questions.')
        if (!Number.isSafeInteger(data.count) || data.count < 0) throw new Error('Unable to count matching questions.')
        if (!controller.signal.aborted) setMatchResult({ key: filterKey, retry: matchRetry, count: data.count })
      } catch (err) {
        if (!controller.signal.aborted) setMatchResult({ key: filterKey, retry: matchRetry, count: 0, error: err.message || 'Unable to count matching questions.' })
      }
    }, 300)
    return () => { controller.abort(); clearTimeout(handle) }
  }, [filterKey, matchRetry, loading, entitled, supabase])

  const sessions = catalogue || []
  const years = [...new Set(sessions.map(s => s.year))]
  function changeRangeMode(mode) {
    if (mode === 'all') { setPaperRange(ALL_PAPERS); return }
    if (!sessions.length) return
    if (mode === 'year') setPaperRange({ mode, from: years[0], to: years.at(-1) })
    else setPaperRange({ mode, from: sessions[0].key, to: sessions.at(-1).key })
  }
  function changeEndpoint(key, value) {
    setPaperRange(current => ({ ...current, [key]: current.mode === 'year' ? Number(value) : value }))
  }
  const papersInRange = sessionsInRange(sessions, paperRange).reduce((sum, s) => sum + s.paperCount, 0)
  const requestedCount = allMatching ? matchCount : count
  const buildCount = Math.min(requestedCount, matchCount)

  function toggle(set, setSet, id) {
    const next = new Set(set); next.has(id) ? next.delete(id) : next.add(id); setSet(next)
  }

  const visibleTopics = useMemo(() => {
    if (selectedUnits.size === 0) return []
    return topics.filter((t) => selectedUnits.has(t.unit_id))
  }, [topics, selectedUnits])

  async function build() {
    if (!matchCurrent || matchError || buildCount < 1 || creating) return
    setError(null); setCreating(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session?.access_token) throw new Error('Please sign in again.')
      const res = await fetch('/api/custom-test/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({
          ...filters,
          count: buildCount,
        }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error || 'Build failed')
      // Immediately start the attempt on the new test
      const res2 = await fetch('/api/attempt/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ test_id: j.test_uuid }),
      })
      const j2 = await res2.json()
      if (!res2.ok) throw new Error(j2.error || 'Failed to start')
      router.push(`/attempt/${j2.attempt_id}`)
    } catch (e) {
      setError(e.message); setCreating(false)
    }
  }

  if (loading) return <div className="min-h-screen"><SiteHeader/><div className="p-16 flex justify-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading…</div></div>

  if (!entitled) {
    return (
      <div className="min-h-screen">
        <SiteHeader />
        <div className="container mx-auto px-4 py-16 max-w-lg">
          <Card>
            <CardContent className="pt-8 pb-8 text-center">
              <Sparkles className="h-8 w-8 text-primary mx-auto mb-3" />
              <h1 className="text-xl font-semibold">Custom tests are a Premium feature</h1>
              <p className="text-sm text-muted-foreground mt-2">
                Build tests from the complete question bank by unit, topic, difficulty, and question count with an active Test Series subscription.
              </p>
              <Button className="mt-5" onClick={() => router.push('/pricing')}>
                View Test Series pricing
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  const canBuild = !matchLoading && !matchError && matchCount > 0 && Number.isSafeInteger(buildCount) && buildCount > 0 && !creating

  return (
    <div className="min-h-screen">
      <SiteHeader />
      <div className="container mx-auto px-4 py-8 max-w-4xl">
        <div className="flex items-center gap-2 mb-1"><Sparkles className="h-5 w-5 text-primary"/><h1 className="text-2xl font-bold">Build a custom test</h1></div>
        <p className="text-sm text-muted-foreground mb-6">Filter by paper range, unit, topic, and difficulty. We&apos;ll pick questions at random from the matching pool.</p>

        <div className="grid lg:grid-cols-[1fr_320px] gap-4">
          <fieldset disabled={creating} className="min-w-0 space-y-4">
            <Card>
              <CardHeader><CardTitle className="text-sm flex items-center gap-2"><CalendarDays className="h-4 w-4" aria-hidden="true"/>Paper range</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <div role="group" aria-label="Paper range mode" className="flex flex-wrap gap-2">
                  {[["all", "All papers"], ["year", "Year-wise"], ["session", "Month-year-wise"]].map(([mode, label]) => (
                    <Button key={mode} type="button" size="sm" variant={paperRange.mode === mode ? 'default' : 'outline'}
                      aria-pressed={paperRange.mode === mode} disabled={mode !== 'all' && !sessions.length}
                      onClick={() => changeRangeMode(mode)}>{label}</Button>
                  ))}
                </div>
                {paperRange.mode === 'all' ? (
                  <p className="text-xs text-muted-foreground">Include questions from the entire question bank.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {['from','to'].map(key => {
                      const other = key === 'from' ? 'to' : 'from'
                      const list = paperRange.mode === 'year' ? years.map(y=>({ key:y, label:String(y) })) : sessions
                      const opts = list.filter(o=>key === 'from' ? o.key <= paperRange[other] : o.key >= paperRange[other])
                      const label = (key === 'from' ? 'From ' : 'To ') + (paperRange.mode === 'year' ? 'year' : 'session')
                      return <div key={key} className="min-w-0">
                        <Label htmlFor={'paper-range-' + key} className="text-xs">{label}</Label>
                        <select id={'paper-range-' + key} value={paperRange[key]} onChange={e=>changeEndpoint(key,e.target.value)}
                          className="mt-1 w-full h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          {opts.map(o=><option key={o.key} value={o.key}>{o.label}</option>)}
                        </select>
                      </div>
                    })}
                  </div>
                )}
                {catalogue && paperRange.mode !== 'all' && <p className="text-xs text-muted-foreground">{papersInRange} {papersInRange === 1 ? 'available paper' : 'available papers'} in this range (inclusive).</p>}
                {catalogueError && <p className="text-xs text-muted-foreground">{catalogueError} <button type="button" className="underline" onClick={()=>setCatalogueRetry(v=>v+1)}>Retry paper ranges</button></p>}
                {!catalogue && !catalogueError && <p className="text-xs text-muted-foreground">Loading paper sessions…</p>}
                {catalogue && !sessions.length && <p className="text-xs text-muted-foreground">No dated papers are available.</p>}
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-sm">Units ({selectedUnits.size || 'all'})</CardTitle></CardHeader>
              <CardContent>
                <div className="grid sm:grid-cols-2 gap-2">
                  {units.map((u) => (
                    <label key={u.id} className="flex items-center gap-2 text-sm cursor-pointer p-2 rounded hover:bg-muted">
                      <Checkbox checked={selectedUnits.has(u.id)} onCheckedChange={() => {
                        toggle(selectedUnits, setSelectedUnits, u.id)
                        // Also remove topics of deselected unit
                        if (selectedUnits.has(u.id)) {
                          const nextT = new Set(selectedTopics)
                          topics.filter((t) => t.unit_id === u.id).forEach((t) => nextT.delete(t.id))
                          setSelectedTopics(nextT)
                        }
                      }}/>
                      {u.name}
                    </label>
                  ))}
                </div>
              </CardContent>
            </Card>

            {visibleTopics.length > 0 && (
              <Card>
                <CardHeader><CardTitle className="text-sm">Topics (optional — leave empty for all topics in selected units)</CardTitle></CardHeader>
                <CardContent>
                  <div className="grid sm:grid-cols-2 gap-1">
                    {visibleTopics.map((t) => (
                      <label key={t.id} className="flex items-center gap-2 text-sm cursor-pointer p-1.5 rounded hover:bg-muted">
                        <Checkbox checked={selectedTopics.has(t.id)} onCheckedChange={() => toggle(selectedTopics, setSelectedTopics, t.id)}/>
                        <span className="truncate">{t.name}</span>
                      </label>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            <Card>
              <CardHeader><CardTitle className="text-sm">Difficulty</CardTitle></CardHeader>
              <CardContent className="flex gap-2">
                {DIFFICULTIES.map((d) => (
                  <Button key={d} variant={selectedDifficulties.has(d) ? 'default' : 'outline'} size="sm"
                    onClick={() => toggle(selectedDifficulties, setSelectedDifficulties, d)}>{d}</Button>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-sm">How many questions?</CardTitle></CardHeader>
              <CardContent className="space-y-2">
                <div className="flex flex-wrap gap-2">
                  {[10, 20, 30, 50, 100].map((n) => (
                    <Button key={n} variant={!allMatching && count === n ? 'default' : 'outline'} size="sm" onClick={() => { setAllMatching(false); setCount(n) }}>{n}</Button>
                  ))}
                  <Button variant={allMatching ? 'default' : 'outline'} size="sm" disabled={matchLoading || !!matchError || matchCount === 0} onClick={() => setAllMatching(true)}>All matching</Button>
                </div>
                <div>
                  <Label htmlFor="count" className="text-xs">Custom</Label>
                  <Input id="count" type="number" min={1} max={matchCount || undefined} value={allMatching && !matchLoading && matchCount > 0 ? matchCount : count} onChange={(e) => { setAllMatching(false); setCount(parseInt(e.target.value) || 1) }} className="max-w-[150px]"/>
                  <p className="text-xs text-muted-foreground mt-1">Maximum: {matchLoading ? 'calculating…' : matchError ? 'unavailable' : matchCount.toLocaleString() + ' matching questions.'}</p>
                </div>
              </CardContent>
            </Card>
          </fieldset>

          {/* Right sidebar — live counter */}
          <div>
            <Card className="sticky top-16">
              <CardContent className="pt-6 text-center">
                <div className="text-xs uppercase text-muted-foreground">Matching questions</div>
                <div className="text-5xl font-bold my-2">
                  {matchLoading ? <Loader2 className="h-8 w-8 mx-auto animate-spin text-muted-foreground"/> : matchError ? '—' : matchCount.toLocaleString()}
                </div>
                <div className="text-sm text-muted-foreground mb-4">{matchLoading ? 'Calculating matching questions…' : matchError ? 'Matching count unavailable' : <>Building a <strong>{buildCount}-question</strong> test · {buildCount * 2} marks · no negative marking</>}</div>
                <Button className="w-full gap-2" onClick={build} disabled={!canBuild}>
                  {creating ? <Loader2 className="h-4 w-4 animate-spin"/> : <PlayCircle className="h-4 w-4"/>}
                  Build &amp; start
                </Button>
                {matchCount === 0 && !matchLoading && !matchError && (
                  <p className="text-xs text-muted-foreground mt-2">Widen your filters — no questions match.</p>
                )}
                {matchError && <Alert variant="destructive" className="mt-3 text-left"><AlertDescription>{matchError} <button type="button" className="underline" onClick={()=>setMatchRetry(v=>v+1)}>Retry matching count</button></AlertDescription></Alert>}
                {error && <Alert variant="destructive" className="mt-3 text-left"><AlertDescription>{error}</AlertDescription></Alert>}
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
    </div>
  )
}