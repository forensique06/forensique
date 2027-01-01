'use client'

import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { getSupabaseBrowser } from '@/lib/supabase/browser'
import { loadTestManifest, loadAttemptResponses, validateManifestResponses, remainingSeconds, ATTEMPT_PAGE_SIZE } from '@/lib/tests/load-test.mjs'
import { useQuestionPage } from '@/lib/tests/use-question-page'
import { createResponseSaver } from '@/lib/tests/response-saver.mjs'
import { paperRangeLabel } from '@/lib/tests/paper-range.mjs'
import { PALETTE_SIZE, STATUS_INFO, statusInfo, formatTimer, formatQuestionType, getAttemptStats, findNextQuestion, parseJump, createAttemptStorage } from '@/lib/tests/attempt-experience.mjs'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Sheet, SheetContent, SheetTrigger, SheetTitle, SheetDescription } from '@/components/ui/sheet'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Loader2, Clock, AlertTriangle, ChevronLeft, ChevronRight, LayoutGrid, CheckCircle2, CloudOff, LogOut, Bookmark, CalendarDays } from 'lucide-react'

const NOT_VISITED = 'not_visited'
const NOT_ANSWERED = 'not_answered'
const ANSWERED = 'answered'
const MARKED_FOR_REVIEW = 'marked_for_review'
const ANSWERED_AND_MARKED = 'answered_and_marked'
const EMPTY = { selected_option_id: null, status: NOT_VISITED }
const number = (n) => Number(n).toLocaleString('en-IN')
// Keep literal status classes in an app file scanned by Tailwind.
const PALETTE_STYLE = {
  answered: { cell:'bg-emerald-600 text-white border-emerald-700', swatch:'bg-emerald-600 text-white' },
  not_answered: { cell:'bg-rose-600 text-white border-rose-700', swatch:'bg-rose-600 text-white' },
  not_visited: { cell:'bg-muted text-foreground border-border', swatch:'bg-muted border text-muted-foreground' },
  marked_for_review: { cell:'bg-violet-600 text-white border-violet-700', swatch:'bg-violet-600 text-white' },
  answered_and_marked: { cell:'bg-violet-700 text-white border-violet-800 ring-2 ring-emerald-400 ring-inset', swatch:'bg-violet-700 text-white ring-2 ring-emerald-400 ring-inset' }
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
  const [submitting, setSubmitting] = useState(false)
  const [exiting, setExiting] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [showExit, setShowExit] = useState(false)
  const [mobilePalette, setMobilePalette] = useState(false)
  const [group, setGroup] = useState(0)
  const [filter, setFilter] = useState('all')
  const [jump, setJump] = useState('')
  const [jumpError, setJumpError] = useState(false)
  const [saveState, setSaveState] = useState({pending:0,saving:false,error:null})
  const [storageWarning, setStorageWarning] = useState(false)
  const [isOnline, setIsOnline] = useState(true)
  const [exitError, setExitError] = useState(null)
  const saverRef = useRef(null)
  const storageRef = useRef(null)
  const responseRef = useRef({})
  const submittingRef = useRef(false)
  const exitingRef = useRef(false)
  const pageContent = useQuestionPage(supabase, questions, Math.floor(current / ATTEMPT_PAGE_SIZE), ATTEMPT_PAGE_SIZE, false, true)
  const q = pageContent.rows.find(row => row.id === questions[current]?.id)
  const ready = !loading && !error && !!attempt && !!q && !pageContent.error

  useEffect(() => {
    let alive = true
    let saver
    setLoading(true); setError(null); setAttempt(null); setQuestions([]); setResponses({}); responseRef.current = {}
    setCurrent(0); setGroup(0); setRemaining(null); setSubmitError(null)
    setSaveState({pending:0,saving:false,error:null}); setStorageWarning(false)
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
        let local
        try { local = window.localStorage } catch {}
        const store = createAttemptStorage(local, user.id, attemptId)
        storageRef.current = store
        saver = createResponseSaver(async (questionId, resp) => {
          const { data, error } = await supabase.from('attempt_responses').update({
            selected_option_id: resp.selected_option_id, status: resp.status,
            answered_at: resp.selected_option_id ? new Date().toISOString() : null,
          }).eq('attempt_id', attemptId).eq('question_id', questionId).select('question_id')
          if (error) throw error
          if (data?.length !== 1) throw new Error('Response was not saved. Please retry.')
        }, () => {}, 400, {
          onState: state => { if (alive) setSaveState(state) },
          onAcknowledged: (id, token) => store.acknowledge(id, token),
        })
        saverRef.current = saver
        const respMap = {}
        existingResp.forEach(r => { respMap[r.question_id] = { selected_option_id: r.selected_option_id, status: r.status } })
        enriched.forEach(q => { if (!respMap[q.id]) respMap[q.id] = {...EMPTY} })
        // Recover only unsent edits for this authenticated account and attempt.
        // Once acknowledged they disappear from browser storage.
        for (const item of store.pending(enriched)) {
          const saved = respMap[item.id]
          if (saved?.status === item.response.status && saved?.selected_option_id === item.response.selected_option_id) {
            store.acknowledge(item.id, item.raw); continue
          }
          respMap[item.id] = item.response
          saver.schedule(item.id, item.response, item.raw)
        }
        const position = store.position(enriched.length)
        setAttempt(attemptRow); setTest(attemptRow.tests); setQuestions(enriched)
        responseRef.current = respMap; setResponses(respMap)
        setCurrent(position); setGroup(Math.floor(position / PALETTE_SIZE)); setLoading(false)
      } catch (e) { if (alive) { setError(e.message || String(e)); setLoading(false) } }
    })()
    return () => {
      alive = false
      saver?.dispose()
      if (saverRef.current === saver) saverRef.current = null
      storageRef.current = null
    }
  }, [attemptId, router, supabase, retryLoad])

  const retrySaves = useCallback(() => saverRef.current?.flush().catch(() => {}), [])
  useEffect(() => {
    setIsOnline(navigator.onLine)
    const online = () => { setIsOnline(true); retrySaves() }
    const offline = () => setIsOnline(false)
    const beforeUnload = e => {
      if (saverRef.current?.hasPending()) { e.preventDefault(); e.returnValue = '' }
    }
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [retrySaves])

  const commitResponse = useCallback((id, response) => {
    // Store before scheduling or painting the edit; no side effects in a React state updater.
    const token = storageRef.current?.save(id, response)
    if (!token) setStorageWarning(true)
    saverRef.current?.schedule(id, response, token)
    const next = { ...responseRef.current, [id]: response }
    responseRef.current = next; setResponses(next)
  }, [])

  useEffect(() => {
    if (!ready || remaining === null || remaining === 0 || submitting || exiting) return
    const r = responseRef.current[q.id]
    if (r?.status === NOT_VISITED) commitResponse(q.id,{...r,status:NOT_ANSWERED})
  }, [q?.id, ready, remaining === null, remaining === 0, submitting, exiting, commitResponse])

  // Keep the existing wall-clock deadline and genuine-expiry guard, including
  // the requirement that the current question has loaded successfully.
  useEffect(() => {
    if (loading || error || !attempt || !test) return
    const tick = () => setRemaining(remainingSeconds(attempt.started_at, test.duration_minutes))
    tick()
    const iv = setInterval(tick, 1000)
    return () => clearInterval(iv)
  }, [loading, error, attempt, test])

  useEffect(() => {
    if (ready && remaining === 0 && !submitting && !exiting && !submitError) submit(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, remaining, submitting, exiting, submitError])

  const interactionDisabled = remaining === null || remaining === 0 || submitting || exiting
  function canEdit() {
    return ready && !interactionDisabled && !submittingRef.current && !exitingRef.current &&
      remainingSeconds(attempt.started_at, test.duration_minutes) > 0
  }

  function chooseOption(optionId) {
    if (!canEdit()) return
    const r = responseRef.current[q.id] || EMPTY
    const wasMarked = r.status === MARKED_FOR_REVIEW || r.status === ANSWERED_AND_MARKED
    commitResponse(q.id,{ selected_option_id: optionId, status: wasMarked ? ANSWERED_AND_MARKED : ANSWERED })
  }
  function clearResponse() {
    if (!canEdit()) return
    const r = responseRef.current[q.id] || EMPTY
    const wasMarked = r.status === MARKED_FOR_REVIEW || r.status === ANSWERED_AND_MARKED
    commitResponse(q.id,{selected_option_id:null,status:wasMarked ? MARKED_FOR_REVIEW : NOT_ANSWERED})
  }
  function saveAndNext() { if (canEdit()) goTo(Math.min(current + 1, questions.length - 1)) }
  function markForReviewAndNext() {
    if (!canEdit()) return
    const r = responseRef.current[q.id] || EMPTY
    commitResponse(q.id,{...r,status:r.selected_option_id ? ANSWERED_AND_MARKED : MARKED_FOR_REVIEW})
    goTo(Math.min(current + 1, questions.length - 1))
  }
  function goTo(i) {
    if (submittingRef.current || exitingRef.current || !Number.isInteger(i) || i < 0 || i >= questions.length) return
    storageRef.current?.setPosition(i)
    setCurrent(i); setGroup(Math.floor(i / PALETTE_SIZE)); setMobilePalette(false)
    if (i !== current) window.scrollTo({top:0,behavior:'instant'})
  }

  async function submit(auto = false) {
    if (!ready || remaining === null || submittingRef.current || exitingRef.current) return
    if (auto && remainingSeconds(attempt.started_at, test.duration_minutes) !== 0) return
    submittingRef.current = true
    setSubmitting(true); setSubmitError(null); setShowExit(false)
    try {
      if (!saverRef.current) throw new Error('Response saver unavailable. Please retry.')
      await saverRef.current.flush()
      // Existing PostgreSQL scoring RPC, unchanged.
      const { data, error } = await supabase.rpc('finalize_attempt', { p_attempt_id: attemptId, p_auto: auto })
      if (error) throw error
      if (!data?.ok) throw new Error(data?.error || 'finalize_attempt failed')
      storageRef.current?.clear(questions)
      router.replace(`/results/${attemptId}`)
    } catch (e) {
      setSubmitError(e.message || String(e)); setShowConfirm(false)
      submittingRef.current = false; setSubmitting(false)
    }
  }

  async function saveAndExit() {
    if (!attempt || submittingRef.current || exitingRef.current) return
    exitingRef.current = true; setExiting(true); setExitError(null)
    try {
      if (!saverRef.current) throw new Error('Response saver unavailable. Please retry.')
      await saverRef.current.flush()
      storageRef.current?.setPosition(current)
      router.push('/dashboard')
    } catch(e) {
      setExitError(e.message || String(e)); exitingRef.current = false; setExiting(false)
    }
  }

  // Shortcuts never activate while working in a form, dialog, or mobile sheet.
  useEffect(() => {
    function handleKey(e) {
      if (e.defaultPrevented || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey ||
          e.target?.closest?.('input,select,textarea,[contenteditable=true],[role=dialog]') ||
          showConfirm || showExit || mobilePalette || !ready || interactionDisabled) return
      const k = e.key.toLowerCase()
      const index = /^[1-4]$/.test(k) ? Number(k)-1 : /^[a-d]$/.test(k) ? k.charCodeAt(0)-97 : -1
      if (index >= 0 && q.options[index]) { e.preventDefault(); chooseOption(q.options[index].option_id) }
      else if (k === 'arrowleft') { e.preventDefault(); goTo(Math.max(0,current-1)) }
      else if (k === 'arrowright') { e.preventDefault(); saveAndNext() }
      else if (k === 'm') { e.preventDefault(); markForReviewAndNext() }
      else if (k === 'delete') { e.preventDefault(); clearResponse() }
    }
    window.addEventListener('keydown',handleKey)
    return () => window.removeEventListener('keydown',handleKey)
  })

  const stats = useMemo(() => getAttemptStats(questions,responses),[questions,responses])
  const nextUnanswered = useMemo(() => findNextQuestion(questions,responses,current,'unanswered'),[questions,responses,current])
  const nextMarked = useMemo(() => findNextQuestion(questions,responses,current,'marked'),[questions,responses,current])
  function onJump(e) {
    e.preventDefault()
    const i = parseJump(jump,questions.length)
    if (i === null) { setJumpError(true); return }
    goTo(i); setJump(''); setJumpError(false)
  }

  if (loading) return <div className="p-16 flex justify-center items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading test…</div>
  if (error) return <div className="p-8 sm:p-16 max-w-md mx-auto space-y-4"><Alert variant="destructive"><AlertDescription>{error}. Your test has not been submitted by this page.</AlertDescription></Alert><Button onClick={() => setRetryLoad(n => n + 1)}>Retry loading test</Button><Button variant="outline" onClick={() => router.push("/dashboard")}>Back to dashboard</Button></div>
  const r = responses[q?.id] || EMPTY
  const timeCritical = remaining !== null && remaining < 300
  const rangeLabel = paperRangeLabel(test?.paper_range)
  const typeLabel = q ? formatQuestionType(q.content_format) : null
  const locked = submitting || exiting
  const saveLabel = !isOnline ? 'Connection lost' : saveState.error ? 'Saving failed · retrying' : saveState.pending ? 'Saving…' : 'All changes saved'
  const paletteProps = { questions,responses,current,group,setGroup,filter,setFilter,jump,setJump,jumpError,setJumpError,onJump,goTo,counts:stats.counts,nextUnanswered,nextMarked,locked }

  return (
    <div className="min-h-screen bg-muted/30">
      <header className="sticky top-0 z-30 bg-background border-b shadow-sm">
        <div className="container mx-auto px-3 sm:px-5 py-2.5 space-y-2">
          <div className="flex justify-between gap-2 items-center">
            <div className="min-w-0 flex-1">
              <h1 className="font-semibold text-sm sm:text-base truncate" title={test?.title}>{test?.title}</h1>
              <p className="text-[11px] sm:text-xs text-muted-foreground">{number(questions.length)} questions · {number(questions.length * (test?.marks_per_question ?? 2))} marks<span className="hidden sm:inline"> · {test?.negative_marking ? 'Negative marking' : 'No negative marking'}</span></p>
              {rangeLabel && <p className="text-[11px] sm:text-xs text-muted-foreground truncate flex items-center gap-1"><CalendarDays className="h-3 w-3 shrink-0"/>{rangeLabel}</p>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className={`rounded-md px-2.5 py-1.5 sm:px-4 sm:py-2 text-center ${timeCritical ? 'bg-destructive text-destructive-foreground' : 'bg-primary text-primary-foreground'}`}>
                <div className="text-[10px] sm:text-xs opacity-80">Time remaining</div>
                <div className="flex items-center justify-center gap-1.5 font-mono font-bold text-sm sm:text-xl tabular-nums"><Clock className="h-3.5 w-3.5"/><span aria-label="Time remaining" role="timer">{formatTimer(remaining)}</span></div>
              </div>
              <Sheet open={mobilePalette} onOpenChange={setMobilePalette}>
                <SheetTrigger asChild><Button variant="outline" size="icon" className="lg:hidden" aria-label="Open question palette"><LayoutGrid className="h-4 w-4"/></Button></SheetTrigger>
                <SheetContent side="right" className="w-[min(100%,360px)] max-w-full overflow-y-auto p-4">
                  <SheetTitle className="pr-7">Question palette</SheetTitle><SheetDescription className="sr-only">Navigate directly to questions and filter by response status.</SheetDescription>
                  <div className="mt-4"><Palette {...paletteProps} compact/></div>
                </SheetContent>
              </Sheet>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="font-medium tabular-nums">{number(stats.answered)} / {number(questions.length)} answered</span>
            <div className="flex-1 rounded-full h-1.5 bg-muted overflow-hidden" role="progressbar" aria-label="Questions answered" aria-valuemin={0} aria-valuemax={questions.length} aria-valuenow={stats.answered}>
              <div className="bg-emerald-600 h-full transition-[width]" style={{width:`${questions.length ? stats.answered/questions.length*100 : 0}%`}}/>
            </div>
            <span className="text-muted-foreground tabular-nums">{stats.answered > 0 && stats.percent === 0 ? "<0.1%" : stats.percent + "%"}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div role="status" aria-live="polite" className={`flex items-center gap-1.5 text-xs min-w-0 ${saveState.error || !isOnline ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
              {!isOnline || saveState.error ? <CloudOff className="w-3.5 h-3.5 shrink-0"/> : saveState.pending ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0"/> : <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0"/>}
              <span>{saveLabel}</span>
            </div>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs shrink-0" disabled={!attempt || locked} onClick={()=>{setExitError(null);setShowExit(true)}}><LogOut className="w-3.5 h-3.5"/>Save &amp; exit</Button>
          </div>
        </div>
      </header>

      {(saveState.error || !isOnline || (storageWarning && saveState.pending > 0)) && <div className="container mx-auto px-3 sm:px-5 pt-3"><Alert className="border-amber-400/60 bg-amber-50 dark:bg-amber-950/30"><AlertDescription className="flex flex-wrap gap-2 items-center text-xs">
        {storageWarning && saveState.pending > 0 ? 'Browser storage is unavailable. Keep this page open until your responses are saved.' : 'Unsaved changes are kept on this browser and retried automatically. Keep this page open if possible.'}
        <Button size="sm" variant="outline" disabled={locked || !isOnline} onClick={retrySaves}>Retry saves</Button>
      </AlertDescription></Alert></div>}

      <main className="container mx-auto px-3 sm:px-5 pt-4 pb-36 lg:pb-24 grid lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_380px] gap-4">
        <div className="space-y-4 min-w-0">
          {submitError && <Alert variant="destructive"><AlertDescription>Submission failed: {submitError}. Your saved answers are retained. <Button variant="outline" size="sm" disabled={!ready || locked} onClick={()=> remaining===0 ? submit(true) : setShowConfirm(true)}>Retry submission</Button></AlertDescription></Alert>}
          {!q ? <Card><CardContent className="pt-6 space-y-4">
            {pageContent.error ? <><Alert variant="destructive"><AlertDescription>{pageContent.error}. Your saved answers are retained.</AlertDescription></Alert><Button onClick={pageContent.retry}>Retry question</Button></> : <div className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading question {current + 1}…</div>}
            <div className="flex gap-2"><Button variant="outline" disabled={current===0 || locked} onClick={()=>goTo(current-1)}>Previous</Button><Button variant="outline" disabled={current===questions.length-1 || locked} onClick={()=>goTo(current+1)}>Next</Button></div>
          </CardContent></Card> : <>
            {q.passage && <Card><CardContent className="pt-4 bg-slate-50 dark:bg-slate-900/40">
              <div className="text-xs uppercase text-muted-foreground mb-1">{q.passage.passage_label || 'Passage'}</div>
              <div className="text-sm whitespace-pre-line break-words leading-relaxed">{q.passage.passage_text}</div>
            </CardContent></Card>}
            <Card><CardContent className="p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="text-sm font-semibold">Question {current + 1} of {questions.length}</div>
                {Number.isInteger(q.exam_year) && <Badge variant="secondary" className="gap-1 font-medium" aria-label={`Question year: ${q.exam_year}`}><CalendarDays className="h-3 w-3"/>{q.exam_year}</Badge>}
                {typeLabel && <Badge variant="outline" className="text-xs">{typeLabel}</Badge>}
                {q.is_negative_framing && <Badge variant="destructive" className="gap-1"><AlertTriangle className="h-3 w-3"/>Negative framing</Badge>}
              </div>
              <div className="text-base sm:text-[17px] leading-relaxed whitespace-pre-wrap break-words">{q.question_text}</div>
              {q.statements.length > 0 && <ul className="space-y-2 rounded-md bg-muted/40 border-l-2 border-primary/30 p-3 text-sm sm:text-base leading-relaxed">
                {q.statements.map(s=><li key={s.id} className="whitespace-pre-wrap break-words"><span className="font-semibold mr-2">{s.label}.</span>{s.text}</li>)}
              </ul>}
              {q.match_items.length > 0 && <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-md bg-muted/40 p-3 text-sm sm:text-base leading-relaxed">
                {['left','right'].map((side,i)=><div key={side} className="min-w-0 space-y-2"><div className="text-xs font-semibold text-muted-foreground uppercase">List-{i===0?'I':'II'}</div>{q.match_items.filter(m=>m.side===side).map(m=><div key={m.id} className="whitespace-pre-wrap break-words"><span className="font-semibold">{m.label}.</span> {m.text}</div>)}</div>)}
              </div>}
              <div className="space-y-2 pt-2" aria-label="Answer options" role="group">
                {q.options.map(opt=>{
                  const selected = r.selected_option_id===opt.option_id
                  return <button key={opt.id} disabled={interactionDisabled} aria-pressed={selected} onClick={()=>chooseOption(opt.option_id)}
                    className={`flex items-start gap-3 w-full min-h-12 text-left px-3 sm:px-4 py-3 sm:py-3.5 rounded-md border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 disabled:opacity-60 ${selected?'border-primary bg-primary/10 ring-1 ring-primary/40':'border-border hover:bg-muted/70'}`}>
                    <span aria-hidden="true" className={`h-5 w-5 mt-0.5 rounded-full border-2 shrink-0 flex items-center justify-center ${selected?'border-primary':'border-muted-foreground/50'}`}>{selected&&<span className="h-2.5 w-2.5 rounded-full bg-primary"/>}</span>
                    <span className="font-semibold shrink-0">{opt.option_id}.</span><span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{opt.option_text}</span>
                  </button>
                })}
              </div>
            </CardContent></Card>
          </>}
          <p className="hidden md:block text-xs text-muted-foreground">Keyboard: 1–4 / A–D select · ← previous · → next · M mark · Delete clear</p>
        </div>
        <aside className="hidden lg:block lg:sticky lg:top-[176px] h-fit max-h-[calc(100dvh-245px)] overflow-y-auto rounded-lg"><Palette {...paletteProps}/></aside>
      </main>

      <footer className="fixed bottom-0 inset-x-0 z-30 border-t bg-background shadow-[0_-2px_10px_rgba(0,0,0,0.04)] pb-[env(safe-area-inset-bottom)]">
        <div className="container mx-auto px-3 sm:px-5 py-2 sm:py-3 grid grid-cols-2 md:grid-cols-5 gap-2 lg:flex lg:items-center">
          <Button variant="outline" className="min-h-10" onClick={()=>goTo(current-1)} disabled={current===0 || locked}><ChevronLeft className="h-4 w-4"/>Previous</Button>
          <Button variant="outline" className="min-h-10" disabled={!ready || interactionDisabled} onClick={clearResponse}>Clear response</Button>
          <Button variant="outline" className="min-h-10 whitespace-normal text-xs sm:text-sm" disabled={!ready || interactionDisabled} onClick={markForReviewAndNext}><Bookmark className="h-4 w-4 shrink-0"/>Mark for review &amp; next</Button>
          <Button className="min-h-10 lg:ml-auto" disabled={!ready || interactionDisabled || current===questions.length-1} onClick={saveAndNext}>Save &amp; next<ChevronRight className="h-4 w-4"/></Button>
          <div className="col-span-2 md:col-span-1 flex justify-end lg:pl-4 lg:ml-2 lg:border-l">
            <Button variant="outline" className="min-h-10 w-full lg:w-auto border-destructive/40 text-destructive hover:text-destructive hover:bg-destructive/10" disabled={!ready || interactionDisabled} onClick={()=>setShowConfirm(true)}>Submit test</Button>
          </div>
        </div>
      </footer>

      <Dialog open={showConfirm} onOpenChange={open=>{if(!submittingRef.current)setShowConfirm(open)}}>
        <DialogContent className="w-[calc(100%-24px)] rounded-lg max-h-[90dvh] overflow-auto">
          <DialogTitle>Submit test?</DialogTitle><DialogDescription>{test?.title} · You cannot change your responses after submitting.</DialogDescription>
          <div className="grid grid-cols-2 gap-2">
            {[['Total questions',questions.length,''],['Answered',stats.answered,'text-emerald-600'],['Unanswered',stats.unanswered,'text-rose-600'],['Marked for review',stats.marked,'text-violet-600']].map(([label,count,color])=><div key={label} className="rounded-md bg-muted/60 p-3"><div className="text-xs text-muted-foreground">{label}</div><div className={`text-2xl font-semibold tabular-nums ${color}`}>{number(count)}</div></div>)}
          </div>
          {stats.unanswered>0 && <Alert className="border-amber-400/60 bg-amber-50 dark:bg-amber-950/30"><AlertTriangle className="h-4 w-4"/><AlertDescription>You have {number(stats.unanswered)} unanswered questions.</AlertDescription></Alert>}
          {stats.counts.answered_and_marked>0 && <p className="text-xs text-muted-foreground">{number(stats.counts.answered_and_marked)} answered and marked for review are included in the answered total.</p>}
          {saveState.pending>0 && <p className="text-xs text-muted-foreground">Pending responses will be saved before submission.</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Button variant="outline" disabled={submitting} onClick={()=>setShowConfirm(false)}>Continue test</Button>
            <Button variant="destructive" disabled={submitting || !ready} onClick={()=>submit(remaining===0)}>{submitting&&<Loader2 className="h-4 w-4 animate-spin"/>}Confirm submission</Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showExit} onOpenChange={open=>{if(!exitingRef.current)setShowExit(open)}}>
        <DialogContent className="w-[calc(100%-24px)] rounded-lg">
          <DialogTitle>Save &amp; exit?</DialogTitle>
          <DialogDescription>Your responses will be saved. You can resume this attempt from the dashboard. The test timer continues running while you are away.</DialogDescription>
          {exitError && <Alert variant="destructive"><AlertDescription>Unable to save all responses: {exitError}. Your attempt has not been submitted. Retry or continue the test.</AlertDescription></Alert>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><Button variant="outline" disabled={exiting} onClick={()=>setShowExit(false)}>Continue test</Button><Button disabled={exiting || submitting} onClick={saveAndExit}>{exiting&&<Loader2 className="h-4 w-4 animate-spin"/>}Save &amp; exit</Button></div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Palette({questions,responses,current,group,setGroup,filter,setFilter,jump,setJump,jumpError,setJumpError,onJump,goTo,counts,nextUnanswered,nextMarked,locked,compact=false}) {
  const groups=Math.ceil(questions.length/PALETTE_SIZE)
  const from=group*PALETTE_SIZE
  const visible=questions.slice(from,from+PALETTE_SIZE).map((q,i)=>({q,i:from+i,status:responses[q.id]?.status||NOT_VISITED})).filter(({status})=>filter==='all'||status===filter)
  const groupChange = g => setGroup(Math.max(0,Math.min(groups-1,g)))
  return <Card className={compact?'border-0 shadow-none':''}><CardContent className={compact?'p-0 space-y-3':'p-4 space-y-3'}>
    {!compact&&<h2 className="font-semibold text-sm">Question palette</h2>}
    <div className="flex gap-1.5 items-center">
      <Button variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="Previous question group" disabled={group===0||locked} onClick={()=>groupChange(group-1)}><ChevronLeft className="h-4 w-4"/></Button>
      <select aria-label="Question group" className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" value={group} onChange={e=>groupChange(Number(e.target.value))} disabled={locked}>
        {Array.from({length:groups},(_,i)=><option key={i} value={i}>Questions {i*PALETTE_SIZE+1}–{Math.min((i+1)*PALETTE_SIZE,questions.length)}</option>)}
      </select>
      <Button variant="outline" size="icon" className="h-9 w-9 shrink-0" aria-label="Next question group" disabled={group>=groups-1||locked} onClick={()=>groupChange(group+1)}><ChevronRight className="h-4 w-4"/></Button>
    </div>
    <form className="space-y-1" onSubmit={onJump}>
      <div className="flex items-center gap-2"><input aria-label="Jump to question" inputMode="numeric" value={jump} onChange={e=>{setJump(e.target.value);setJumpError(false)}} placeholder="Jump to question" aria-invalid={jumpError} className="h-9 flex-1 min-w-0 rounded-md border bg-background px-2 text-sm" disabled={locked}/><Button size="sm" type="submit" variant="outline" disabled={locked}>Go</Button></div>
      {jumpError&&<p role="alert" className="text-xs text-destructive">Enter a number from 1 to {questions.length}.</p>}
    </form>
    <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
      <span>Question {current+1} · Group {group+1}/{groups}</span>
      {filter!=='all'&&<button className="underline underline-offset-2" onClick={()=>setFilter('all')}>Show all</button>}
    </div>
    <div className="grid grid-cols-5 sm:grid-cols-6 lg:grid-cols-8 gap-1.5 p-1 -m-1 max-h-[min(43vh,380px)] lg:max-h-[min(28vh,250px)] overflow-y-auto" aria-label="Questions in selected group">
      {visible.map(({q,i,status})=>{
        const info=statusInfo(status),active=i===current
        return <button key={q.id} aria-label={`Question ${i+1}: ${info.label}`} aria-current={active?'true':undefined} title={info.label} disabled={locked} onClick={()=>goTo(i)}
          className={`relative min-w-0 min-h-10 rounded-md border text-xs font-semibold flex flex-col items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-primary ${PALETTE_STYLE[info.key].cell} ${active?'outline outline-2 outline-primary outline-offset-2':''}`}>
          <span className="tabular-nums">{i+1}</span><span className="text-[10px] leading-none" aria-hidden="true">{info.symbol}</span>
        </button>
      })}
    </div>
    {!visible.length&&<p className="text-xs text-muted-foreground text-center py-3">No questions of this status in this group.</p>}
    <div className="grid grid-cols-2 gap-2">
      <Button variant="outline" size="sm" disabled={nextUnanswered<0||locked} onClick={()=>goTo(nextUnanswered)} className="h-auto min-h-9 px-1 whitespace-normal text-xs">Next unanswered</Button>
      <Button variant="outline" size="sm" disabled={nextMarked<0||locked} onClick={()=>goTo(nextMarked)} className="h-auto min-h-9 px-1 whitespace-normal text-xs">Next marked</Button>
    </div>
    <div className="border-t pt-2 space-y-0.5">
      {STATUS_INFO.map(s=><button key={s.key} aria-pressed={filter===s.key} onClick={()=>setFilter(filter===s.key?'all':s.key)} className={`flex items-center gap-2 w-full rounded px-1.5 py-1 text-xs text-left hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${filter===s.key?'bg-muted font-semibold':''}`}>
        <span className={`w-5 h-4 flex items-center justify-center text-[10px] rounded ${PALETTE_STYLE[s.key].swatch}`} aria-hidden="true">{s.symbol}</span><span className="flex-1">{s.label}</span><span className="tabular-nums">{number(counts[s.key])}</span>
      </button>)}
    </div>
  </CardContent></Card>
}
