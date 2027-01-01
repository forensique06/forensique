'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { getSupabaseBrowser } from '@/lib/supabase/browser'
import { loadAttemptResponses, REVIEW_PAGE_SIZE } from '@/lib/tests/load-test.mjs'
import { useQuestionPage } from '@/lib/tests/use-question-page'
import { requireRows } from '@/lib/tests/pagination.mjs'
import { paperRangeLabel } from '@/lib/tests/paper-range.mjs'
import { formatQuestionType } from '@/lib/tests/attempt-experience.mjs'
import { REVIEW_OUTCOMES, REVIEW_LABELS, EMPTY_REVIEW_FILTERS, loadReviewManifest, loadReviewCatalogue, joinReviewItems, summarizeReview, recordedAccuracy, matchesRecordedScore, buildUnitPerformance, reviewFilterCounts, filterReview, reviewNavigation, timeBreakdown, isSelected, isMarked } from '@/lib/tests/result-review.mjs'
import SiteHeader from '@/components/site-header'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Loader2, CheckCircle2, XCircle, MinusCircle, ArrowLeft, Bookmark, ChevronDown, ChevronLeft, ChevronRight, CalendarDays, Clock, RotateCcw, Target, BarChart3, ListChecks, SlidersHorizontal, AlertTriangle } from 'lucide-react'

const EMPTY=[]
const PAGE_SIZE=REVIEW_PAGE_SIZE
const number=n=>n==null?'—':Number(n).toLocaleString('en-IN',{maximumFractionDigits:2})
const pct=n=>n==null?'—':number(n)+'%'
const duration=s=>{
  if(s==null||!Number.isFinite(s))return '—'
  const seconds=Math.max(0,Math.round(s))
  const h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60,rem=seconds%60
  return [h?h+'h':'',m||h?m+'m':'',rem+'s'].filter(Boolean).join(' ')
}
const OUTCOME_STYLE={
  correct:{text:'text-emerald-700 dark:text-emerald-400',bg:'bg-emerald-600',border:'border-emerald-200',Icon:CheckCircle2},
  incorrect:{text:'text-rose-700 dark:text-rose-400',bg:'bg-rose-600',border:'border-rose-200',Icon:XCircle},
  unattempted:{text:'text-muted-foreground',bg:'bg-slate-300',border:'border-border',Icon:MinusCircle},
  bonus:{text:'text-violet-700 dark:text-violet-400',bg:'bg-violet-600',border:'border-violet-200',Icon:CheckCircle2},
  not_scored:{text:'text-amber-700 dark:text-amber-400',bg:'bg-amber-500',border:'border-amber-200',Icon:MinusCircle},
}
const typeName=t=>formatQuestionType(t)|| (t==='plain'?'Standard MCQ':t?'Other question format':'Unclassified')
const selectClass='w-full min-w-0 h-10 border border-input rounded-md bg-background px-2.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'
const emptyFilters=()=>({...EMPTY_REVIEW_FILTERS})

export default function ResultsPage(){
  const supabase=getSupabaseBrowser(),router=useRouter(),{attemptId}=useParams()
  const [loading,setLoading]=useState(true),[error,setError]=useState(null),[retry,setRetry]=useState(0)
  const [attempt,setAttempt]=useState(null),[test,setTest]=useState(null),[userId,setUserId]=useState(null)
  const [items,setItems]=useState([]),[listLoading,setListLoading]=useState(true),[listError,setListError]=useState(null),[listRetry,setListRetry]=useState(0)
  const [bookmarks,setBookmarks]=useState({}),[bookmarkError,setBookmarkError]=useState(null),[bookmarkBusy,setBookmarkBusy]=useState({}),[bookmarkRetry,setBookmarkRetry]=useState(0),[bookmarkReady,setBookmarkReady]=useState(false)
  const [tab,setTab]=useState('overview'),[filters,setFilters]=useState(emptyFilters),[page,setPage]=useState(0)
  const [filterPanel,setFilterPanel]=useState(false),[jump,setJump]=useState(''),[jumpError,setJumpError]=useState(null),[jumpTarget,setJumpTarget]=useState(null)
  const [action,setAction]=useState(null),[actionError,setActionError]=useState(null),[practiceTestId,setPracticeTestId]=useState(null)
  const actionLock=useRef(false),bookmarkLocks=useRef(new Set()),reviewRef=useRef(null)

  useEffect(()=>{
    let alive=true
    setLoading(true);setError(null);setAttempt(null);setTest(null);setUserId(null)
    setItems([]);setListLoading(true);setListError(null);setBookmarks({});setBookmarkError(null);setBookmarkReady(false)
    setFilters(emptyFilters());setPage(0);setTab('overview');setActionError(null);setPracticeTestId(null);setAction(null);actionLock.current=false
    ;(async()=>{
      try{
        const {data:{user}}=await supabase.auth.getUser()
        if(!user){router.replace('/auth');return}
        const {data:at,error:aErr}=await supabase.from('test_attempts').select('*, tests(*)').eq('id',attemptId).single()
        if(aErr)throw aErr
        if(!at||at.user_id!==user.id)throw new Error('Attempt does not belong to you.')
        if(at.status==='in_progress'){router.replace('/attempt/'+at.id);return}
        if(!at.tests)throw new Error('Test details are unavailable.')
        if(alive){setAttempt(at);setTest(at.tests);setUserId(user.id);setLoading(false)}
      }catch(e){if(alive){setError(e.message||String(e));setLoading(false)}}
    })()
    return()=>{alive=false}
  },[supabase,router,attemptId,retry])

  useEffect(()=>{
    if(!attempt||!test)return
    let alive=true
    setListLoading(true);setListError(null);setItems([])
    ;(async()=>{
      try{
        const [members,responses,catalogue]=await Promise.all([
          loadReviewManifest(supabase,attempt.test_id,test.total_questions),
          loadAttemptResponses(supabase,attempt.id),
          loadReviewCatalogue(supabase),
        ])
        const joined=joinReviewItems(members,responses,catalogue,attempt.submitted_at)
        if(alive)setItems(joined)
      }catch(e){if(alive)setListError(e.message||String(e))}
      finally{if(alive)setListLoading(false)}
    })()
    return()=>{alive=false}
  },[supabase,attempt,test,listRetry])

  useEffect(()=>{
    if(!userId)return
    let alive=true
    setBookmarkError(null);setBookmarkReady(false)
    requireRows(()=>supabase.from('bookmarks').select('question_id').eq('user_id',userId).order('question_id'))
      .then(rows=>{if(alive){setBookmarks(Object.fromEntries(rows.map(b=>[b.question_id,true])));setBookmarkReady(true)}})
      .catch(e=>{if(alive)setBookmarkError('Unable to load bookmarks. '+(e.message||''))})
    return()=>{alive=false}
  },[supabase,userId,bookmarkRetry])

  async function toggleBookmark(id){
    if(!userId||!bookmarkReady||bookmarkLocks.current.has(id))return
    bookmarkLocks.current.add(id);setBookmarkBusy(prev=>({...prev,[id]:true}));setBookmarkError(null)
    try{
      const {data:{user}}=await supabase.auth.getUser()
      if(user?.id!==userId)throw new Error('Your session has expired. Please sign in again.')
      const saved=!!bookmarks[id]
      const result=saved ? await supabase.from('bookmarks').delete().eq('user_id',user.id).eq('question_id',id) :
        await supabase.from('bookmarks').insert({user_id:user.id,question_id:id})
      if(result.error)throw result.error
      setBookmarks(prev=>{const next={...prev};if(saved)delete next[id];else next[id]=true;return next})
    }catch(e){setBookmarkError('Bookmark failed: '+(e.message||String(e)))}
    finally{bookmarkLocks.current.delete(id);setBookmarkBusy(prev=>({...prev,[id]:false}))}
  }

  const stats=useMemo(()=>summarizeReview(items),[items])
  const units=useMemo(()=>buildUnitPerformance(items,test),[items,test])
  const matchingScore=!!attempt&&!!test&&!listLoading&&!listError&&matchesRecordedScore(stats,attempt,test)
  const taxonomyMatches=useMemo(()=>filterReview(items,{...filters,outcome:'all'},bookmarks),[items,filters,bookmarks])
  const counts=useMemo(()=>reviewFilterCounts(taxonomyMatches,bookmarks),[taxonomyMatches,bookmarks])
  const filtered=useMemo(()=>filterReview(taxonomyMatches,{...emptyFilters(),outcome:filters.outcome},bookmarks),[taxonomyMatches,filters.outcome,bookmarks])
  const actualPage=Math.min(page,Math.max(0,Math.ceil(filtered.length/PAGE_SIZE)-1))
  const pageContent=useQuestionPage(supabase,tab==='review'?filtered:EMPTY,actualPage,PAGE_SIZE,true)
  const itemsById=useMemo(()=>new Map(items.map(item=>[item.id,item])),[items])
  const reviewRows=useMemo(()=>pageContent.rows.map(q=>({...itemsById.get(q.id),...q,response:itemsById.get(q.id)?.response,outcome:itemsById.get(q.id)?.outcome,exam_year:itemsById.get(q.id)?.exam_year})),[pageContent.rows,itemsById])
  const times=useMemo(()=>timeBreakdown(attempt,test,!listLoading&&!listError?stats.selected:0),[attempt,test,stats.selected,listLoading,listError])

  useEffect(()=>{
    if(!jumpTarget||pageContent.loading||pageContent.error)return
    const node=document.getElementById('review-question-'+jumpTarget)
    if(node){node.scrollIntoView({block:'start',behavior:'instant'});setJumpTarget(null)}
  },[jumpTarget,pageContent.loading,pageContent.error,reviewRows])

  function updateFilter(key,value){
    setFilters(prev=>({...prev,[key]:value,...(key==='unit'?{topic:'all'}:{})}));setPage(0);setJumpError(null);setJumpTarget(null)
  }
  function openReview(newFilters={}){
    setFilters({...emptyFilters(),...newFilters});setPage(0);setJumpError(null);setJumpTarget(null);setTab('review')
    requestAnimationFrame(()=>reviewRef.current?.scrollIntoView({block:'start'}))
  }
  function navigatePage(p){setPage(p);setJumpTarget(null);setJumpError(null);requestAnimationFrame(()=>reviewRef.current?.scrollIntoView({block:'start'}))}
  function jumpToQuestion(e){
    e.preventDefault()
    let target=reviewNavigation(filtered,jump,PAGE_SIZE)
    if(!target){
      target=reviewNavigation(items,jump,PAGE_SIZE)
      if(!target){setJumpError('Enter an original question number from 1 to '+items.length+'.');return}
      setFilters(emptyFilters())
    }
    setPage(target.page);setJumpTarget(target.id);setJumpError(null);setJump('')
  }
  async function startTest(kind){
    if(!attempt||!test||actionLock.current)return
    actionLock.current=true;setAction(kind);setActionError(null)
    try{
      const {data:{session}}=await supabase.auth.getSession()
      if(!session?.access_token)throw new Error('Your session has expired. Please sign in again.')
      const headers={'Content-Type':'application/json',Authorization:'Bearer '+session.access_token}
      let testId=test.id
      if(kind==='practice'){
        testId=practiceTestId
        if(!testId){
          if(!stats.practisable)throw new Error('There are no eligible incorrect questions.')
          const create=await fetch('/api/results/incorrect-practice',{method:'POST',headers,body:JSON.stringify({attempt_id:attempt.id,expected_count:stats.practisable})})
          const data=await create.json()
          if(!create.ok||!data.test_uuid)throw new Error(data.error||'Unable to build practice test.')
          testId=data.test_uuid;setPracticeTestId(testId)
        }
      }
      const res=await fetch('/api/attempt/create',{method:'POST',headers,body:JSON.stringify({test_id:testId})})
      const result=await res.json()
      if(!res.ok||!result.attempt_id)throw new Error(result.error||'Unable to start attempt.')
      router.push('/attempt/'+result.attempt_id)
    }catch(e){setActionError(e.message||String(e));actionLock.current=false;setAction(null)}
  }

  if(loading)return <div className="min-h-screen"><SiteHeader/><div className="p-16 flex justify-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading results…</div></div>
  if(error)return <div className="min-h-screen"><SiteHeader/><div className="p-8 sm:p-16 max-w-md mx-auto"><Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert><Button className="mt-4" onClick={()=>setRetry(n=>n+1)}>Retry loading results</Button></div></div>
  const ready=!listLoading&&!listError&&items.length>0
  const total=(test.total_questions||0)*(test.marks_per_question??2)
  const recordedScore=Number(attempt.score??0)
  const rangeLabel=paperRangeLabel(test.paper_range)
  const scorePercent=total>0?Math.round(recordedScore/total*1000)/10:null
  const outcomeKeys=ready?REVIEW_OUTCOMES.filter(k=>k==='correct'||k==='incorrect'||k==='unattempted'||stats.counts[k]>0):[]
  const date=attempt.submitted_at?new Date(attempt.submitted_at):null
  const submittedDate=date&&!isNaN(date.getTime())?date.toLocaleDateString('en-IN',{day:'numeric',month:'short',year:'numeric'}):null
  const unitOptions=units.map(u=>({value:u.id,label:u.name}))
  const topicOptions=Array.from(new Map(items.filter(i=>filters.unit==='all'||(i.unit_id||'')===filters.unit).map(i=>[i.topic_id||'',{value:i.topic_id||'',label:i.topic_name||'Unclassified topic'}])).values()).sort((a,b)=>a.label.localeCompare(b.label))
  const yearOptions=[...new Set(items.map(i=>String(i.exam_year??'')))].sort((a,b)=>Number(b)-Number(a)).map(y=>({value:y,label:y||'Year unavailable'}))
  const typeOptions=[...new Set(items.map(i=>i.content_format||''))].map(t=>({value:t,label:typeName(t)})).sort((a,b)=>a.label.localeCompare(b.label))
  return <div className="min-h-screen bg-muted/20"><SiteHeader/>
    <main className="container mx-auto px-3 sm:px-5 py-6 max-w-6xl space-y-5">
      <Link href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground inline-flex items-center gap-1"><ArrowLeft className="w-4 h-4"/>Back to dashboard</Link>
      <Card><CardContent className="p-4 sm:p-6 space-y-5">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="min-w-0"><h1 className="text-xl sm:text-2xl font-semibold break-words">{test.title}</h1>
            <p className="text-sm text-muted-foreground mt-1">{number(test.total_questions)} questions · {number(total)} marks · {number(test.duration_minutes)} min</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground mt-2">{submittedDate&&<span className="inline-flex items-center gap-1"><CalendarDays className="w-3.5 h-3.5"/>{submittedDate}</span>}{rangeLabel&&<span>Paper range: {rangeLabel}</span>}</div>
          </div>
          <Badge variant="outline" className="text-emerald-700 border-emerald-300 gap-1.5"><CheckCircle2 className="w-3.5 h-3.5"/>{attempt.status==='auto_submitted'?'Auto-submitted':attempt.status==='submitted'?'Submitted':attempt.status.replaceAll('_',' ')}</Badge>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <Metric label="Score" value={<>{number(recordedScore)} <span className="text-base text-muted-foreground font-medium">/ {number(total)}</span></>} detail={pct(scorePercent)+' of total marks'}/>
          <Metric label="Recorded accuracy" value={pct(recordedAccuracy(attempt))} detail="Official scoring result"/>
          <Metric label="Questions selected" value={ready?number(stats.selected)+' / '+number(stats.total):'—'} detail={ready&&stats.counts.bonus?'Selections counted independently of bonus credit':'Actual answer selections'}/>
          <Metric label="Time taken" value={duration(times.elapsed)} detail={times.allotted?'of '+duration(times.allotted):'Recorded elapsed time'}/>
        </div>
        {ready?<div className="space-y-3">
          <div className="flex gap-0 rounded-full h-3 overflow-hidden bg-muted" aria-label="Question outcome distribution">
            {outcomeKeys.map(k=><div key={k} className={OUTCOME_STYLE[k].bg} style={{width:stats.total?stats.counts[k]/stats.total*100+'%':'0%'}}/>)}
          </div>
          <div className={`grid grid-cols-2 sm:grid-cols-3 ${outcomeKeys.length>4?'lg:grid-cols-5':'lg:grid-cols-4'} gap-2`}>
            {outcomeKeys.map(k=>{const Icon=OUTCOME_STYLE[k].Icon;return <button key={k} onClick={()=>openReview({outcome:k})} aria-label={'Review '+REVIEW_LABELS[k]+': '+stats.counts[k]} className="text-left rounded-lg border border-border px-3 py-2.5 hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-primary"><div className="flex items-center gap-1.5 text-xs text-muted-foreground"><Icon className={`w-3.5 h-3.5 ${OUTCOME_STYLE[k].text}`}/>{REVIEW_LABELS[k]}</div><div className={`text-xl font-semibold tabular-nums ${OUTCOME_STYLE[k].text}`}>{number(stats.counts[k])}</div></button>})}
          </div>
          {stats.counts.bonus>0&&<p className="text-xs text-muted-foreground"><strong>{number(attempt.correct_count)} credited correct</strong> in the recorded result includes {number(stats.counts.bonus)} bonus-credit question{stats.counts.bonus!==1?'s':''}. Answer accuracy excluding bonus: {pct(stats.answerAccuracy)}.</p>}
          {!matchingScore&&<Alert><AlertTriangle className="w-4 h-4"/><AlertDescription>Recorded score is preserved. Available question history and scoring details do not fully reconcile; individual outcomes show the recorded response flags.</AlertDescription></Alert>}
        </div>:<div className="flex flex-wrap gap-4 text-sm">
          <span>Recorded correct: <strong>{number(attempt.correct_count)}</strong></span><span>Incorrect: <strong>{number(attempt.incorrect_count)}</strong></span><span>Not scored: <strong>{number(attempt.unattempted_count)}</strong></span>
        </div>}
      </CardContent></Card>
      {listError&&<Alert variant="destructive"><AlertDescription>Unable to load performance details: {listError} <Button variant="outline" size="sm" onClick={()=>setListRetry(n=>n+1)}>Retry review</Button></AlertDescription></Alert>}

      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="grid grid-cols-2 w-full h-auto p-1">
          <TabsTrigger value="overview" className="gap-2 py-2.5 whitespace-normal text-xs sm:text-sm"><BarChart3 className="w-4 h-4 shrink-0"/>Performance overview</TabsTrigger>
          <TabsTrigger value="review" className="gap-2 py-2.5 whitespace-normal text-xs sm:text-sm"><ListChecks className="w-4 h-4 shrink-0"/>Question review</TabsTrigger>
        </TabsList>
        <TabsContent value="overview" className="space-y-4">
          {listLoading&&<div className="flex gap-2 items-center text-muted-foreground p-4"><Loader2 className="h-4 w-4 animate-spin"/>Loading performance details…</div>}
          {ready&&<>
            <Card><CardHeader className="pb-3"><CardTitle className="text-lg">Unit-wise performance</CardTitle><p className="text-xs text-muted-foreground">Select a unit or expand it to review topics from this attempt. Accuracy excludes bonus credit.</p></CardHeader>
              <CardContent className="px-3 sm:px-6 pb-5">
                <UnitPerformance units={units} showMarks={matchingScore} onReview={openReview}/>
                <FocusAreas units={units} onReview={openReview}/>
              </CardContent>
            </Card>
          </>}
          <Card><CardHeader className="pb-3"><CardTitle className="text-lg flex items-center gap-2"><Clock className="w-5 h-5"/>Time analysis</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Metric label="Time allotted" value={duration(times.allotted)} small/>
              <Metric label="Time remaining at submission" value={duration(times.remaining)} small/>
              <Metric label="Time utilisation" value={pct(times.utilisation)} small/>
              <Metric label="Elapsed per selected question" value={duration(times.average)} small detail="Overall pace, not question-level timing"/>
            </CardContent>
          </Card>
          <Card><CardHeader className="pb-3"><CardTitle className="text-lg">What to do next</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {actionError&&<Alert variant="destructive"><AlertDescription>{actionError}{practiceTestId?' Your new practice test is saved in My custom tests.':''}</AlertDescription></Alert>}
              <NextStep Icon={RotateCcw} title="Retake test" detail="Start another attempt of the same test, or resume an existing in-progress attempt." disabled={!!action} busy={action==='retake'} onClick={()=>startTest('retake')}/>
              <NextStep Icon={Target} title={practiceTestId?'Start incorrect-question practice': 'Practise incorrect questions'} detail={ready?`${number(stats.practisable)} eligible questions from this attempt · Test Series access required${stats.counts.incorrect>stats.practisable?' · Unavailable or currently dropped questions excluded':''}`:'Available after question analysis loads.'} disabled={!!action||(!practiceTestId&&(!ready||!stats.practisable))} busy={action==='practice'} onClick={()=>startTest('practice')}/>
              <Link href="/analytics" className="flex items-center gap-3 p-3 rounded-md border hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-primary"><BarChart3 className="w-5 h-5 shrink-0"/><span className="min-w-0 flex-1"><span className="block font-medium text-sm">View detailed analytics</span><span className="block text-xs text-muted-foreground mt-0.5">Track performance across attempts.</span></span><ChevronRight className="w-4 h-4 shrink-0"/></Link>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent value="review" className="space-y-4">
          <div ref={reviewRef} className="scroll-mt-20"/>
          {listLoading&&<p className="flex gap-2 items-center text-muted-foreground p-4"><Loader2 className="w-4 h-4 animate-spin"/>Loading question review…</p>}
          {bookmarkError&&<Alert variant="destructive"><AlertDescription>{bookmarkError} <Button variant="outline" size="sm" onClick={()=>setBookmarkRetry(n=>n+1)}>Retry bookmarks</Button></AlertDescription></Alert>}
          {ready&&<>
            <div className="sticky top-16 z-20 bg-background border rounded-lg shadow-sm p-3 space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {[['all','All'],['incorrect','Incorrect'],['unattempted','Unattempted'],['correct','Correct'],...(stats.counts.bonus?[['bonus','Dropped / bonus']]:[]),...(stats.counts.not_scored?[['not_scored','Not scored']]:[]),['bookmarked','Bookmarked'],['marked','Marked for review']].map(([key,label])=><Button key={key} variant={filters.outcome===key?'default':'outline'} size="sm" aria-pressed={filters.outcome===key} disabled={key==='bookmarked'&&!bookmarkReady} onClick={()=>updateFilter('outcome',key)}>{label} ({key==='bookmarked'&&!bookmarkReady?'—':number(counts[key])})</Button>)}
              </div>
              <div className="flex items-center justify-between md:hidden"><Button size="sm" variant="outline" aria-expanded={filterPanel} onClick={()=>setFilterPanel(v=>!v)}><SlidersHorizontal className="w-4 h-4"/>Filters</Button><span className="text-xs text-muted-foreground">{number(filtered.length)} matching</span></div>
              <div className={`${filterPanel?'grid':'hidden md:grid'} grid-cols-2 lg:grid-cols-4 gap-2`}>
                <FilterSelect label="Unit" value={filters.unit} options={unitOptions} onChange={v=>updateFilter('unit',v)}/>
                <FilterSelect label="Topic" value={filters.topic} options={topicOptions} onChange={v=>updateFilter('topic',v)}/>
                <FilterSelect label="Year" value={filters.year} options={yearOptions} onChange={v=>updateFilter('year',v)}/>
                <FilterSelect label="Question type" value={filters.type} options={typeOptions} onChange={v=>updateFilter('type',v)}/>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <form onSubmit={jumpToQuestion} className="flex min-w-0 gap-1.5 flex-1 sm:max-w-xs">
                  <input aria-label="Jump to question" className={selectClass} inputMode="numeric" placeholder="Question number" value={jump} onChange={e=>{setJump(e.target.value);setJumpError(null)}}/>
                  <Button variant="outline" className="h-10" type="submit">Go</Button>
                </form>
                <Button size="sm" variant="ghost" onClick={()=>{setFilters(emptyFilters());setPage(0);setJumpError(null);setJumpTarget(null)}}>Clear filters</Button>
              </div>
              {jumpError&&<p role="alert" className="text-xs text-destructive">{jumpError}</p>}
            </div>
            <ReviewPagination page={actualPage} total={filtered.length} onPage={navigatePage}/>
            {pageContent.loading&&<div className="flex gap-2 items-center text-muted-foreground p-4"><Loader2 className="w-4 h-4 animate-spin"/>Loading review page…</div>}
            {pageContent.error&&<Alert variant="destructive"><AlertDescription>{pageContent.error} <Button variant="outline" size="sm" onClick={pageContent.retry}>Retry review page</Button></AlertDescription></Alert>}
            {!filtered.length&&<Card><CardContent className="p-8 text-center text-muted-foreground">No questions match these filters.</CardContent></Card>}
            <div className="space-y-4">{reviewRows.map(q=><QuestionCard key={q.id} q={q} test={test} scoreReliable={matchingScore} bookmarked={!!bookmarks[q.id]} busy={!!bookmarkBusy[q.id]} bookmarkReady={bookmarkReady} onBookmark={()=>toggleBookmark(q.id)}/>)}</div>
            {filtered.length>PAGE_SIZE&&<ReviewPagination page={actualPage} total={filtered.length} onPage={navigatePage} bottom/>}
          </>}
        </TabsContent>
      </Tabs>
    </main>
  </div>
}
function Metric({label,value,detail,small=false}){
  return <div className="min-w-0 rounded-lg border bg-muted/40 p-3 sm:p-4"><div className="text-xs text-muted-foreground mb-1">{label}</div><div className={`font-semibold tabular-nums break-words ${small?'text-lg sm:text-xl':'text-xl sm:text-2xl'}`}>{value}</div>{detail&&<div className="text-xs text-muted-foreground mt-1">{detail}</div>}</div>
}
function FilterSelect({label,value,options,onChange}){
  return <label className="min-w-0 space-y-1"><span className="text-xs text-muted-foreground">{label}</span><select aria-label={label+' filter'} value={value} onChange={e=>onChange(e.target.value)} className={selectClass}><option value="all">{label==='Question type'?'All types':'All '+label.toLowerCase()+'s'}</option>{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
}
function ReviewPagination({page,total,onPage,bottom=false}){
  const pages=Math.max(1,Math.ceil(total/PAGE_SIZE))
  return <div className="flex items-center gap-2 flex-wrap justify-between text-sm">
    <Button variant="outline" size="sm" aria-label={bottom?'Previous page (bottom)':'Previous'} disabled={page===0} onClick={()=>onPage(page-1)}><ChevronLeft className="h-4 w-4"/>Previous</Button>
    <div className="min-w-0 text-center flex flex-wrap items-center justify-center gap-2">
      <span className="text-xs text-muted-foreground">Showing {total?page*PAGE_SIZE+1:0}–{Math.min((page+1)*PAGE_SIZE,total)} of {number(total)}</span>
      <select aria-label={bottom?'Review page (bottom)':'Review page'} value={page} onChange={e=>onPage(Number(e.target.value))} className="h-8 bg-background border border-input rounded-md px-2 text-xs max-w-full">{Array.from({length:pages},(_,i)=><option key={i} value={i}>Page {i+1} of {pages}</option>)}</select>
    </div>
    <Button variant="outline" size="sm" aria-label={bottom?'Next page (bottom)':'Next'} disabled={page+1>=pages} onClick={()=>onPage(page+1)}>Next<ChevronRight className="h-4 w-4"/></Button>
  </div>
}
function UnitPerformance({units,showMarks,onReview}){
  const [expanded,setExpanded]=useState({})
  function toggle(id){setExpanded(prev=>({...prev,[id]:!prev[id]}))}
  const cell=(n,cls='')=><span className={'tabular-nums '+cls}>{number(n)}</span>
  const statFields=row=>[['Questions',row.total,''],['Correct',row.counts.correct,'text-emerald-700'],['Incorrect',row.counts.incorrect,'text-rose-700'],['Unattempted',row.counts.unattempted,'text-muted-foreground'],['Bonus',row.counts.bonus,'text-violet-700'],...(row.counts.not_scored?[['Not scored',row.counts.not_scored,'text-amber-700']]:[])]
  const desktopStats=row=><><td>{cell(row.total)}</td><td>{cell(row.counts.correct,'text-emerald-700')}</td><td>{cell(row.counts.incorrect,'text-rose-700')}</td><td>{cell(row.counts.unattempted,'text-muted-foreground')}</td><td>{cell(row.counts.bonus,'text-violet-700')}</td>{units.some(u=>u.counts.not_scored>0)&&<td>{cell(row.counts.not_scored)}</td>}<td>{pct(row.answerAccuracy)}</td>{showMarks&&<td>{number(row.score)}</td>}</>
  return <>
    <div className="hidden md:block overflow-x-auto"><table className="w-full text-sm text-left [&_td]:px-2 [&_td]:py-3 [&_th]:p-2">
      <thead className="text-xs bg-muted/50 text-muted-foreground"><tr><th>Unit / topic</th><th>Q</th><th>Correct</th><th>Incorrect</th><th>Unattempted</th><th>Bonus</th>{units.some(u=>u.counts.not_scored>0)&&<th>Not scored</th>}<th>Accuracy</th>{showMarks&&<th>Marks</th>}</tr></thead>
      <tbody>{units.map(u=><UnitTableRows key={u.id} unit={u} expanded={!!expanded[u.id]} toggle={()=>toggle(u.id)} onReview={onReview} desktopStats={desktopStats}/>)}</tbody>
    </table></div>
    <div className="md:hidden space-y-2">{units.map(u=><div key={u.id} className="border rounded-md p-3">
      <div className="flex items-center justify-between gap-2"><button className="font-medium text-sm text-left underline underline-offset-2" onClick={()=>onReview({unit:u.id})}>{u.name}</button><Button variant="ghost" size="sm" aria-label={'Expand topics for '+u.name} aria-expanded={!!expanded[u.id]} onClick={()=>toggle(u.id)}><ChevronDown className={expanded[u.id]?'rotate-180':''}/></Button></div>
      <div className="grid grid-cols-3 gap-2 mt-2">{[...statFields(u),['Accuracy',pct(u.answerAccuracy),''],...(showMarks?[['Marks',u.score,'']]:[])].map(([label,value,color])=><div key={label}><div className="text-[10px] text-muted-foreground">{label}</div><div className={'text-sm font-semibold '+color}>{typeof value==='number'?number(value):value}</div></div>)}</div>
      {expanded[u.id]&&<div className="pt-2 mt-2 border-t space-y-2">{u.topics.map(t=><div key={t.id} className="bg-muted/40 rounded p-2"><button className="text-left text-xs font-semibold underline" onClick={()=>onReview({unit:u.id,topic:t.id})}>{t.name}</button><p className="text-xs mt-1 text-muted-foreground">{number(t.total)} Q · {number(t.counts.correct)} correct · {number(t.counts.incorrect)} incorrect · {pct(t.answerAccuracy)} accuracy{t.counts.bonus?' · '+t.counts.bonus+' bonus':''}</p></div>)}</div>}
    </div>)}</div>
  </>
}
function UnitTableRows({unit:u,expanded,toggle,onReview,desktopStats}){
  return <><tr className="border-b hover:bg-muted/30">
    <td><div className="flex items-center gap-2"><Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" aria-label={'Expand topics for '+u.name} aria-expanded={expanded} onClick={toggle}><ChevronDown className={`w-4 h-4 ${expanded?'rotate-180':''}`}/></Button><button className="text-sm font-medium underline underline-offset-2 text-left" onClick={()=>onReview({unit:u.id})}>{u.name}</button></div></td>{desktopStats(u)}
  </tr>{expanded&&u.topics.map(t=><tr key={t.id} className="bg-muted/40 border-b text-xs"><td><button className="pl-6 text-left underline underline-offset-2" onClick={()=>onReview({unit:u.id,topic:t.id})}>{t.name}</button></td>{desktopStats(t)}</tr>)}</>
}
function FocusAreas({units,onReview}){
  const focus=units.filter(u=>u.counts.incorrect>0).sort((a,b)=>b.counts.incorrect-a.counts.incorrect||b.graded-a.graded).slice(0,3)
  const strongest=units.filter(u=>u.graded>=3).sort((a,b)=>b.answerAccuracy-a.answerAccuracy||b.graded-a.graded)[0]
  return <div className="grid sm:grid-cols-2 gap-3 mt-4">
    <div className="border rounded-lg p-3 space-y-2"><div className="text-sm font-semibold">Focus areas</div>{focus.length?focus.map(u=><button key={u.id} onClick={()=>onReview({unit:u.id,outcome:'incorrect'})} className="flex items-center justify-between w-full gap-2 text-left text-sm rounded hover:bg-muted p-1"><span>{u.name}</span><span className="text-rose-700 text-xs">{number(u.counts.incorrect)} incorrect</span></button>):<p className="text-xs text-muted-foreground">No incorrect graded answers in this attempt.</p>}</div>
    <div className="border rounded-lg p-3 space-y-2"><div className="text-sm font-semibold">Highest answer accuracy</div>{strongest?<button onClick={()=>onReview({unit:strongest.id})} className="w-full flex gap-2 justify-between text-sm rounded hover:bg-muted p-1"><span>{strongest.name}</span><span className="text-emerald-700">{pct(strongest.answerAccuracy)}</span></button>:<p className="text-xs text-muted-foreground">At least 3 graded answers in a unit are needed for this comparison.</p>}<p className="text-xs text-muted-foreground">Based on this attempt only. Skipped and bonus questions do not reduce answer accuracy.</p></div>
  </div>
}
function NextStep({Icon,title,detail,disabled,busy,onClick}){
  return <button disabled={disabled} onClick={onClick} className="w-full flex items-center gap-3 p-3 text-left rounded-md border hover:bg-muted/70 disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-primary"><Icon className="h-5 w-5 shrink-0"/><span className="min-w-0 flex-1"><span className="block font-medium text-sm">{title}</span><span className="block text-xs text-muted-foreground mt-0.5">{detail}</span></span>{busy?<Loader2 className="h-4 w-4 animate-spin shrink-0"/>:<ChevronRight className="h-4 w-4 shrink-0"/>}</button>
}
function QuestionCard({q,test,scoreReliable,bookmarked,busy,bookmarkReady,onBookmark}){
  const response=q.response, selected=response?.selected_option_id,correct=q.answer?.correct_option_id
  const outcome=q.outcome||'not_scored',style=OUTCOME_STYLE[outcome],Icon=style.Icon
  const droppedNow=q.answer_status==='dropped',bonus=outcome==='bonus'
  const marks=Number(test.marks_per_question??2)
  const award=response?.is_correct===true?marks:response?.is_correct===false&&test.negative_marking?-marks/2:0
  return <Card id={'review-question-'+q.id} className={`scroll-mt-[260px] sm:scroll-mt-[290px] ${style.border}`}>
    <CardHeader className="pb-3 px-4 sm:px-6 pt-4 sm:pt-5">
      <div className="flex justify-between items-start gap-2">
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap gap-2 items-center">
            <span className="font-semibold text-sm">Q{q.sequence_number}.</span>
            {Number.isInteger(q.exam_year)&&<Badge variant="secondary" aria-label={`Question year: ${q.exam_year}`} className="gap-1"><CalendarDays className="w-3 h-3"/>{q.exam_year}</Badge>}
            {formatQuestionType(q.content_format)&&<Badge variant="outline">{formatQuestionType(q.content_format)}</Badge>}
            {q.is_negative_framing&&<Badge variant="outline" className="border-amber-300 text-amber-700">Negative framing</Badge>}
          </div>
          <div className="text-xs text-muted-foreground break-words">{[q.unit_name,q.topic_name,q.subtopic_name].filter(Boolean).join(' · ')||'Unclassified'}</div>
        </div>
        <Button variant="ghost" size="icon" className="shrink-0" disabled={busy||!bookmarkReady} aria-label={bookmarked?`Remove bookmark for question ${q.sequence_number}`:`Bookmark question ${q.sequence_number}`} aria-pressed={bookmarked} onClick={onBookmark}>{busy?<Loader2 className="w-4 h-4 animate-spin"/>:<Bookmark className={`w-5 h-5 ${bookmarked?'fill-primary text-primary':''}`}/>}</Button>
      </div>
      <div className="flex flex-wrap gap-2 items-center"><span className={`inline-flex gap-1.5 items-center font-medium text-sm ${style.text}`}><Icon className="w-4 h-4"/>{REVIEW_LABELS[outcome]}</span>{scoreReliable&&<Badge variant="secondary">{number(award)} marks</Badge>}{isMarked(response)&&<Badge variant="outline">Marked for review</Badge>}</div>
    </CardHeader>
    <CardContent className="px-4 sm:px-6 pb-5 space-y-4">
      {q.passage&&<div className="bg-muted/60 rounded p-3 text-sm leading-relaxed whitespace-pre-wrap break-words"><div className="font-semibold mb-1">{q.passage.passage_label||'Passage'}</div>{q.passage.passage_text}</div>}
      <div className="text-base leading-relaxed whitespace-pre-wrap break-words">{q.question_text}</div>
      {q.statements.length>0&&<ul className="space-y-2 bg-muted/30 rounded-md border-l-2 border-primary/30 p-3 text-sm leading-relaxed">{q.statements.map(s=><li key={s.id} className="whitespace-pre-wrap break-words"><span className="font-semibold mr-2">{s.label}.</span>{s.text}</li>)}</ul>}
      {q.match_items.length>0&&<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-muted/40 rounded-md p-3 text-sm">{['left','right'].map((side,i)=><div key={side} className="min-w-0 space-y-1"><div className="font-semibold text-xs text-muted-foreground uppercase">List-{i===0?'I':'II'}</div>{q.match_items.filter(m=>m.side===side).map(m=><div className="whitespace-pre-wrap break-words" key={m.id}>{m.label}. {m.text}</div>)}</div>)}</div>}
      {bonus&&<div className="rounded-md border border-violet-200 bg-violet-50 dark:bg-violet-950/30 p-3 text-sm">Bonus credit was recorded for this question{!isSelected(response)?' even though no answer was selected':''}. It is not counted as a genuine correct answer.</div>}
      {!bonus&&droppedNow&&<div className="rounded-md bg-muted p-3 text-sm">This question is currently dropped. Your original recorded outcome and score are retained.</div>}
      <div className="space-y-2">
        {q.options.map(opt=>{
          const isSel=selected!=null&&String(selected)===String(opt.option_id)
          const isCorr=!droppedNow&&!bonus&&correct!=null&&String(correct)===String(opt.option_id)
          const cls=isCorr?'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30':isSel&&!bonus&&!droppedNow&&response?.is_correct===false?'border-rose-400 bg-rose-50 dark:bg-rose-950/30':isSel?'border-primary/50 bg-muted/50':'border-border'
          return <div key={opt.id} className={`border rounded-md px-3 py-3 flex gap-2 items-start ${cls}`}>
            <span className="shrink-0 mt-0.5">{isCorr?<CheckCircle2 className="w-4 h-4 text-emerald-600"/>:isSel&&outcome==='incorrect'&&!droppedNow?<XCircle className="w-4 h-4 text-rose-600"/>:<span className="font-semibold text-sm">{opt.option_id}.</span>}</span>
            <div className="min-w-0 flex-1 space-y-2"><div className="text-sm sm:text-base whitespace-pre-wrap break-words">{(isCorr||isSel&&outcome==='incorrect'&&!droppedNow)&&<span className="font-semibold mr-2">{opt.option_id}.</span>}{opt.option_text}</div>
              {(isSel||isCorr)&&<div className="flex flex-wrap gap-1.5">{isSel&&<Badge variant="outline">Your answer</Badge>}{isCorr&&<Badge className="bg-emerald-600 text-white">Correct answer (current key)</Badge>}</div>}
            </div>
          </div>
        })}
      </div>
      {selected==null&&!bonus&&<p className="text-xs text-muted-foreground">No answer selected.</p>}
      {!bonus&&!droppedNow&&correct!=null&&response?.is_correct!=null&&selected!=null&&(String(selected)===String(correct))!==response.is_correct&&<p className="text-xs text-muted-foreground">The current answer key differs from the recorded outcome. Historical marks are unchanged.</p>}
      <div className="bg-muted/50 rounded-lg p-3 text-sm space-y-1"><div className="font-semibold">Explanation</div><p className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">{q.explanation||'No explanation is available for this question.'}</p></div>
    </CardContent>
  </Card>
}
