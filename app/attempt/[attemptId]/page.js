'use client'

import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { getSupabaseBrowser } from '@/lib/supabase/browser'
import { loadTestManifest, loadAttemptResponses, validateManifestResponses, remainingSeconds, ATTEMPT_PAGE_SIZE } from '@/lib/tests/load-test.mjs'
import { useQuestionPage } from '@/lib/tests/use-question-page'
import { createResponseSaver } from '@/lib/tests/response-saver.mjs'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from '@/components/ui/sheet'
import { Loader2, Clock, AlertTriangle, ChevronLeft, ChevronRight, LayoutGrid } from 'lucide-react'

const NOT_VISITED = 'not_visited'
const NOT_ANSWERED = 'not_answered'
const ANSWERED = 'answered'
const MARKED_FOR_REVIEW = 'marked_for_review'
const ANSWERED_AND_MARKED = 'answered_and_marked'

function paletteColor(status) {
  switch (status) {
    case ANSWERED: return 'bg-emerald-600 text-white border-emerald-700'
    case NOT_ANSWERED: return 'bg-rose-600 text-white border-rose-700'
    case MARKED_FOR_REVIEW: return 'bg-violet-600 text-white border-violet-700'
    case ANSWERED_AND_MARKED: return 'bg-violet-600 text-white border-violet-700 ring-2 ring-emerald-400'
    default: return 'bg-muted text-foreground border-border'
  }
}

export default function AttemptPage() {
  const supabase = getSupabaseBrowser()
  const router = useRouter()
  const { attemptId } = useParams()

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [attempt, setAttempt] = useState(null)
  const [test, setTest] = useState(null)
  const [questions, setQuestions] = useState([])
  const [responses, setResponses] = useState({})
  const [current, setCurrent] = useState(0)
  const [remaining, setRemaining] = useState(null)
  const [retryLoad, setRetryLoad] = useState(0)
  const [submitError, setSubmitError] = useState(null)
  const pageContent = useQuestionPage(supabase, questions, Math.floor(current / ATTEMPT_PAGE_SIZE), ATTEMPT_PAGE_SIZE, false, true)
  const q = pageContent.rows.find(row => row.id === questions[current]?.id)
  const ready = !loading && !error && !!attempt && !!q && !pageContent.error
  const [submitting, setSubmitting] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [saveError, setSaveError] = useState(null)

  const submittingRef = useRef(false)
  const saverRef = useRef(null)
  useEffect(() => {
    const saver = createResponseSaver(async (questionId, resp) => {
      const { error } = await supabase.from('attempt_responses').update({
        selected_option_id: resp.selected_option_id, status: resp.status,
        answered_at: resp.selected_option_id ? new Date().toISOString() : null,
      }).eq('attempt_id', attemptId).eq('question_id', questionId)
      if (error) throw error
    }, (error) => setSaveError(error ? error.message : null))
    saverRef.current = saver
    return () => { saver.dispose(); saverRef.current = null }
  }, [supabase, attemptId])

  useEffect(() => {
    let alive = true
    setLoading(true); setError(null); setAttempt(null); setQuestions([]); setResponses({}); setCurrent(0); setRemaining(null); setSubmitError(null)
    ;(async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) { router.replace('/auth'); return }

        const { data: attemptRow, error: aErr } = await supabase
          .from('test_attempts').select('*, tests(*)').eq('id', attemptId).single()
        if (aErr) throw aErr
        if (attemptRow.user_id !== user.id) throw new Error('Attempt does not belong to you.')
        if (attemptRow.status !== 'in_progress') { router.replace(`/results/${attemptRow.id}`); return }

        const [enriched, existingResp] = await Promise.all([
          loadTestManifest(supabase, attemptRow.test_id, attemptRow.tests.total_questions),
          loadAttemptResponses(supabase, attemptId),
        ])
        validateManifestResponses(enriched, existingResp)
        remainingSeconds(attemptRow.started_at, attemptRow.tests.duration_minutes)
        if (!alive) return
        setAttempt(attemptRow); setTest(attemptRow.tests)
        setQuestions(enriched)

        const respMap = {}
        ;(existingResp || []).forEach((r) => { respMap[r.question_id] = { selected_option_id: r.selected_option_id, status: r.status } })
        enriched.forEach((q) => { if (!respMap[q.id]) respMap[q.id] = { selected_option_id: null, status: NOT_VISITED } })
        setResponses(respMap)

        setLoading(false)
      } catch (e) { if (alive) { setError(e.message || String(e)); setLoading(false) } }
    })()
    return () => { alive = false }
  }, [attemptId, router, supabase, retryLoad])

  useEffect(() => {
    if (!ready || remaining === null || remaining === 0 || submitting) return
    setResponses((prev) => {
      const r = prev[q.id]
      if (r && r.status === NOT_VISITED) {
        const next = { ...prev, [q.id]: { ...r, status: NOT_ANSWERED } }
        scheduleSave(q.id, next[q.id])
        return next
      }
      return prev
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q?.id, ready, remaining === null, remaining === 0, submitting])

  // A real wall-clock deadline, never an uninitialized zero or a decrementing
  // counter. Keep the deadline during navigation/network delay, but only submit
  // when question content has loaded successfully.
  useEffect(() => {
    if (loading || error || !attempt || !test) return
    const tick = () => setRemaining(remainingSeconds(attempt.started_at, test.duration_minutes))
    tick()
    const iv = setInterval(tick, 1000)
    return () => clearInterval(iv)
  }, [loading, error, attempt, test])

  useEffect(() => {
    if (ready && remaining === 0 && !submitting && !submitError) submit(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, remaining, submitting, submitError])

  // Only pending/failed writes are flushed; completed answers are not re-sent.
  const scheduleSave = useCallback((questionId, resp) => {
    saverRef.current?.schedule(questionId, resp)
  }, [])

  function chooseOption(optionId) {
    if (!ready || remaining === null || remaining === 0 || submittingRef.current) return
    setResponses((prev) => {
      const r = prev[q.id] || { selected_option_id: null, status: NOT_VISITED }
      const wasMarked = r.status === MARKED_FOR_REVIEW || r.status === ANSWERED_AND_MARKED
      const nextStatus = wasMarked ? ANSWERED_AND_MARKED : ANSWERED
      const next = { ...prev, [q.id]: { selected_option_id: optionId, status: nextStatus } }
      scheduleSave(q.id, next[q.id]); return next
    })
  }

  function clearResponse() {
    if (!ready || remaining === null || remaining === 0 || submittingRef.current) return
    setResponses((prev) => {
      const r = prev[q.id]
      const wasMarked = r?.status === MARKED_FOR_REVIEW || r?.status === ANSWERED_AND_MARKED
      const nextStatus = wasMarked ? MARKED_FOR_REVIEW : NOT_ANSWERED
      const next = { ...prev, [q.id]: { selected_option_id: null, status: nextStatus } }
      scheduleSave(q.id, next[q.id]); return next
    })
  }

  function saveAndNext() { goTo(Math.min(current + 1, questions.length - 1)) }

  function markForReviewAndNext() {
    if (!ready || remaining === null || remaining === 0 || submittingRef.current) return
    setResponses((prev) => {
      const r = prev[q.id] || { selected_option_id: null, status: NOT_ANSWERED }
      const nextStatus = r.selected_option_id ? ANSWERED_AND_MARKED : MARKED_FOR_REVIEW
      const next = { ...prev, [q.id]: { ...r, status: nextStatus } }
      scheduleSave(q.id, next[q.id]); return next
    })
    goTo(Math.min(current + 1, questions.length - 1))
  }

  function goTo(i) { if (!submittingRef.current) setCurrent(i) }

  async function submit(auto = false) {
    if (!ready || remaining === null || submittingRef.current) return
    if (auto && remainingSeconds(attempt.started_at, test.duration_minutes) !== 0) return
    submittingRef.current = true
    setSubmitting(true); setSubmitError(null)
    try {
      await saverRef.current?.flush()

      // PHASE-3: scoring is a Postgres RPC now, not a Next.js API route.
      const { data, error } = await supabase.rpc('finalize_attempt', {
        p_attempt_id: attemptId, p_auto: auto,
      })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.error || 'finalize_attempt failed')
      router.replace(`/results/${attemptId}`)
    } catch (e) { setSubmitError(e.message || String(e)); submittingRef.current = false; setSubmitting(false) }
  }

  const counts = useMemo(() => {
    const c = { answered: 0, not_answered: 0, marked_for_review: 0, answered_and_marked: 0, not_visited: 0 }
    Object.values(responses).forEach((r) => { c[r.status] = (c[r.status] || 0) + 1 })
    return c
  }, [responses])

  if (loading) return <div className="p-16 flex justify-center items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading test…</div>
  if (error) return <div className="p-16 max-w-md mx-auto space-y-4"><Alert variant="destructive"><AlertDescription>{error}. Your test has not been submitted by this page.</AlertDescription></Alert><Button onClick={() => setRetryLoad(n => n + 1)}>Retry loading test</Button><Button variant="outline" onClick={() => router.push("/dashboard")}>Back to dashboard</Button></div>

  const r = responses[q?.id] || { selected_option_id: null, status: NOT_VISITED }
  const mins = Math.floor(remaining / 60)
  const secs = remaining % 60
  const timeStr = remaining === null ? '—' : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  const timeCritical = remaining !== null && remaining < 300
  const interactionDisabled = remaining === null || remaining === 0 || submitting

  const paletteContent = (
    <Card><CardContent className="pt-4">
      <div className="text-xs font-semibold uppercase text-muted-foreground mb-2">Question palette</div>
      <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-6 gap-1.5 max-h-[45vh] overflow-y-auto">
        {questions.map((qq, i) => {
          const status = responses[qq.id]?.status || NOT_VISITED
          const isCurrent = i === current
          return (
            <button key={qq.id} onClick={() => goTo(i)}
              className={`h-9 w-9 rounded text-xs font-semibold border ${paletteColor(status)} ${isCurrent ? 'ring-2 ring-offset-1 ring-primary' : ''}`}
            >{i + 1}</button>
          )
        })}
      </div>
      <div className="mt-4 space-y-1 text-xs">
        <LegendRow color="bg-emerald-600" label="Answered" count={counts.answered}/>
        <LegendRow color="bg-rose-600" label="Not answered" count={counts.not_answered}/>
        <LegendRow color="bg-muted border" label="Not visited" count={counts.not_visited}/>
        <LegendRow color="bg-violet-600" label="Marked for review" count={counts.marked_for_review}/>
        <LegendRow color="bg-violet-600 ring-2 ring-emerald-400" label="Answered & marked" count={counts.answered_and_marked}/>
      </div>
    </CardContent></Card>
  )

  return (
    <div className="min-h-screen bg-muted/30">
      <div className="bg-background border-b border-border">
        <div className="container mx-auto px-3 py-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="font-semibold text-sm truncate">{test?.title}</div>
            <div className="text-xs text-muted-foreground hidden sm:block">{questions.length} Q · {test?.marks_per_question ?? 2} marks · {test?.negative_marking ? 'negative marking' : 'no negative marking'} · {test?.duration_minutes} min</div>
          </div>
          <div className="flex items-center gap-2">
            <div className={`flex items-center gap-2 font-mono text-base sm:text-lg font-bold px-3 py-2 rounded ${timeCritical ? 'bg-destructive text-destructive-foreground animate-pulse' : 'bg-primary text-primary-foreground'}`}>
              <Clock className="h-4 w-4"/>{timeStr}
            </div>
            {/* Mobile: palette in a sheet */}
            <Sheet>
              <SheetTrigger asChild>
                <Button variant="outline" size="icon" className="lg:hidden" aria-label="Palette"><LayoutGrid className="h-4 w-4"/></Button>
              </SheetTrigger>
              <SheetContent side="right" className="w-80 overflow-y-auto">
                <SheetTitle className="text-base">Question palette</SheetTitle>
                <div className="mt-4">{paletteContent}</div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>

      {saveError && (
        <div className="container mx-auto px-3 py-2"><Alert variant="destructive" className="text-xs">
          <AlertDescription>Autosave failed: {saveError}. Your recent answers may not be saved. Check network / refresh.</AlertDescription>
        </Alert></div>
      )}

      <div className="container mx-auto px-3 py-4 grid lg:grid-cols-[1fr_320px] gap-4">
        <div className="space-y-4 min-w-0">
          {submitError && <Alert variant="destructive"><AlertDescription>Submission failed: {submitError}. Your saved answers are retained. <Button variant="outline" size="sm" disabled={!ready || submitting} onClick={() => submit(remaining === 0)}>Retry submission</Button></AlertDescription></Alert>}
          {!q ? (
            <Card><CardContent className="pt-6 space-y-4">
              {pageContent.error ? <><Alert variant="destructive"><AlertDescription>{pageContent.error}. Your saved answers are retained.</AlertDescription></Alert><Button onClick={pageContent.retry}>Retry question</Button></> : <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading question {current + 1}…</div>}
              <div className="flex gap-2"><Button variant="outline" disabled={current === 0} onClick={() => goTo(current - 1)}>Previous</Button><Button variant="outline" disabled={current === questions.length - 1} onClick={() => goTo(current + 1)}>Next</Button></div>
            </CardContent></Card>
          ) : <>
          {q.passage && (
            <Card><CardContent className="pt-4 bg-slate-50 dark:bg-slate-900/40">
              <div className="text-xs uppercase text-muted-foreground mb-1">{q.passage.passage_label || 'Passage'}</div>
              <div className="text-sm whitespace-pre-line leading-relaxed">{q.passage.passage_text}</div>
            </CardContent></Card>
          )}

          <Card><CardContent className="pt-6 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="text-sm font-medium">Question {current + 1} of {questions.length}</div>
              <Badge variant="outline" className="text-xs">{q.content_format.replace('_', ' ')}</Badge>
              {q.is_negative_framing && (
                <Badge variant="destructive" className="gap-1"><AlertTriangle className="h-3 w-3"/>Negative framing</Badge>
              )}
            </div>
            <div className="text-base leading-relaxed">{q.question_text}</div>
            {q.statements.length > 0 && (
              <ul className="space-y-2 border-l-2 border-primary/40 pl-4 text-sm">
                {q.statements.map((s) => (<li key={s.id}><span className="font-semibold mr-2">{s.label}.</span>{s.text}</li>))}
              </ul>
            )}
            {q.match_items.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm border-l-2 border-primary/40 pl-4">
                <div><div className="text-xs font-semibold text-muted-foreground uppercase mb-1">List-I</div>
                  {q.match_items.filter((m) => m.side === 'left').map((m) => (<div key={m.id}><span className="font-semibold">{m.label}.</span> {m.text}</div>))}
                </div>
                <div><div className="text-xs font-semibold text-muted-foreground uppercase mb-1">List-II</div>
                  {q.match_items.filter((m) => m.side === 'right').map((m) => (<div key={m.id}><span className="font-semibold">{m.label}.</span> {m.text}</div>))}
                </div>
              </div>
            )}
            <div className="space-y-2 pt-2">
              {q.options.map((opt) => {
                const selected = r.selected_option_id === opt.option_id
                return (
                  <button key={opt.id} disabled={interactionDisabled} onClick={() => chooseOption(opt.option_id)}
                    className={`w-full text-left px-4 py-3 rounded-md border transition ${selected ? 'border-primary bg-primary/10 ring-2 ring-primary/40' : 'border-border hover:bg-muted'}`}>
                    <span className="font-semibold mr-2">{opt.option_id}.</span>{opt.option_text}
                  </button>
                )
              })}
            </div>
          </CardContent></Card>

          <div className="flex flex-wrap gap-2 justify-between">
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => goTo(Math.max(0, current - 1))} disabled={current === 0}><ChevronLeft className="h-4 w-4"/>Previous</Button>
              <Button variant="outline" size="sm" disabled={interactionDisabled} onClick={clearResponse}>Clear</Button>
              <Button variant="outline" size="sm" disabled={interactionDisabled} onClick={markForReviewAndNext}>Mark &amp; next</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={interactionDisabled} onClick={saveAndNext} className="gap-1">Save &amp; next<ChevronRight className="h-4 w-4"/></Button>
              <Button size="sm" variant="destructive" disabled={interactionDisabled} onClick={() => setShowConfirm(true)}>Submit</Button>
            </div>
          </div>
          </>}
        </div>

        <div className="hidden lg:block space-y-3 sticky top-16 h-fit">
          {paletteContent}
        </div>
      </div>

      {showConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowConfirm(false)}>
          <Card className="max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            <CardContent className="pt-6 space-y-4">
              <div className="font-semibold text-lg">Submit test?</div>
              <div className="text-sm text-muted-foreground">Once submitted, you cannot come back to this attempt.</div>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div><span className="font-semibold">{counts.answered}</span> answered</div>
                <div><span className="font-semibold">{counts.not_answered + counts.not_visited}</span> not answered</div>
                <div><span className="font-semibold">{counts.marked_for_review}</span> marked for review</div>
                <div><span className="font-semibold">{counts.answered_and_marked}</span> answered &amp; marked</div>
              </div>
              <div className="flex gap-2 justify-end">
                <Button variant="outline" onClick={() => setShowConfirm(false)} disabled={submitting}>Keep testing</Button>
                <Button variant="destructive" onClick={() => submit(remaining === 0)} disabled={submitting || !ready}>
                  {submitting && <Loader2 className="h-4 w-4 mr-2 animate-spin"/>}Submit
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  )
}

function LegendRow({ color, label, count }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`h-3 w-3 rounded ${color}`}/>
      <span className="flex-1">{label}</span>
      <span className="font-mono">{count}</span>
    </div>
  )
}
