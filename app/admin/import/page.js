'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { getSupabaseBrowser } from '@/lib/supabase/browser'
import { MAX_IMPORT_BYTES } from '@/lib/admin/import-validation.mjs'
import { formatQuestionType, PALETTE_SIZE, parseJump } from '@/lib/tests/attempt-experience.mjs'
import SiteHeader from '@/components/site-header'
import { TestPassage, TestQuestionContent } from '@/components/test-question-content'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Loader2, Upload, FileJson, Download, CheckCircle2, AlertTriangle, Eye, ChevronLeft, ChevronRight, RefreshCw, Archive, History, ShieldCheck } from 'lucide-react'

const number=n=>Number(n||0).toLocaleString('en-IN')
const inputClass='h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm'
const statusColor=s=>['published','restored'].includes(s)?'border-emerald-300 text-emerald-700':s==='draft'?'border-amber-300 text-amber-700':'text-muted-foreground'
const dateLabel=d=>d?new Date(d).toLocaleString('en-IN',{dateStyle:'medium',timeStyle:'short'}):'—'
function downloadJson(name,data){
  const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
  const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
}
function Issues({title,items,warning=false}){
  if(!items?.length)return null
  return <div className={`rounded-lg border p-3 space-y-2 ${warning?'border-amber-300 bg-amber-50/60 dark:bg-amber-950/20':'border-destructive/50 bg-destructive/5'}`}>
    <h3 className="text-sm font-semibold flex gap-2 items-center"><AlertTriangle className="h-4 w-4 shrink-0"/>{title} ({number(items.length)})</h3>
    <ul className="space-y-1 max-h-60 overflow-y-auto text-sm pr-1">{items.map((item,i)=><li key={i} className="break-words">{typeof item==='string'?item:<>{item.question!=null&&<strong>Q{item.question} · </strong>}<span className="font-medium">{item.field}: </span>{item.message}</>}</li>)}</ul>
  </div>
}
function Metric({label,value}){
  return <div className="border rounded-lg bg-muted/30 p-3 min-w-0"><div className="text-xs text-muted-foreground">{label}</div><div className="text-xl font-semibold tabular-nums break-words">{value}</div></div>
}
function Summary({payload:p,report:r}){
  if(!p||!r)return null
  return <Card><CardHeader className="pb-3">
    <div className="flex gap-2 flex-wrap items-center justify-between"><CardTitle className="text-lg break-words">{p.title}</CardTitle><Badge variant="outline" className={r.conflicts.length?'text-destructive':'text-emerald-700 border-emerald-300'}>{r.conflicts.length?'Conflicts':'Validated'}</Badge></div>
    <CardDescription className="break-all">{p.test_id} · {p.test_type.replaceAll('_',' ')} · {r.premium?'Premium':'Free'}</CardDescription>
  </CardHeader><CardContent className="space-y-4">
    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
      <Metric label="Questions" value={number(p.total_questions)}/><Metric label="Total marks" value={number(p.total_questions*p.marks_per_question)}/><Metric label="Duration" value={number(p.duration_minutes)+' min'}/>
      <Metric label="Options" value={number(p.questions.reduce((n,q)=>n+q.options.length,0))}/><Metric label="Dropped" value={number(p.questions.filter(q=>q.answer_status==='dropped').length)}/><Metric label="Units" value={new Set(p.questions.map(q=>q.unit)).size}/>
    </div>
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground"><span>{p.paper} · {p.session||'—'} {p.year||''}</span><span>{p.marks_per_question} marks/question</span><span>{p.negative_marking?'Negative marking (existing rule)':'No negative marking'}</span><span>{number(p.passages.length)} passages</span>{r.existing_status&&<span>Current status: {r.existing_status}</span>}</div>
  </CardContent></Card>
}
function ConflictReview({report:r,approved,setApproved,disabled}){
  const [showAll,setShowAll]=useState(false)
  if(!r)return null
  const items=r.items.filter(q=>showAll||q.action!=='unchanged')
  return <Card><CardHeader className="pb-3"><CardTitle className="text-lg">Review changes</CardTitle><CardDescription>Nothing in the live question bank has changed yet.</CardDescription></CardHeader>
  <CardContent className="space-y-4">
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2"><Metric label="New questions" value={number(r.new)}/><Metric label="Changed questions" value={number(r.changed)}/><Metric label="Unchanged" value={number(r.unchanged)}/><Metric label="To unlink" value={number(r.removed.length)}/></div>
    <p className="text-sm text-muted-foreground">Existing references: {number(r.affected_regular_tests)} regular tests · {number(r.affected_custom_tests)} custom tests · {number(r.existing_attempts)} attempts on this paper.</p>
    {(r.metadata_changed||r.membership_changed)&&<p className="text-sm font-medium">The test settings or question order/membership would change.</p>}
    {r.removed.length>0&&<details className="border rounded-lg p-3"><summary className="font-medium text-sm cursor-pointer">Questions removed from this paper only ({r.removed.length})</summary><p className="text-xs text-muted-foreground mt-2">No question is deleted from the bank.</p><ul className="text-sm space-y-1 mt-2">{r.removed.map(x=><li key={x} className="break-all">{x}</li>)}</ul></details>}
    {!!r.passage_changes?.length&&<p className="text-sm">Passage changes: {r.passage_changes.join(', ')}</p>}
    <Issues title="Blocking conflicts" items={r.conflicts}/>
    {r.new_taxonomy.length>0&&<div className="rounded-lg border border-amber-300 p-3 space-y-3"><h3 className="font-semibold text-sm">New topics and subtopics require approval ({r.new_taxonomy.length})</h3><ul className="max-h-48 overflow-y-auto text-sm space-y-1">{r.new_taxonomy.map((x,i)=><li key={i}>{x.unit} · {x.topic}{x.subtopic?' · '+x.subtopic:''}</li>)}</ul><label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={approved} disabled={disabled} onChange={e=>setApproved(e.target.checked)}/>Approve creating these taxonomy entries at publication</label></div>}
    <div className="flex justify-between items-center gap-2"><h3 className="font-semibold text-sm">Question-level comparison</h3><label className="flex items-center text-xs gap-2"><input type="checkbox" checked={showAll} onChange={e=>setShowAll(e.target.checked)}/>Show unchanged</label></div>
    <div className="max-h-72 overflow-y-auto rounded-md border divide-y">{items.length?items.map(q=><div key={q.code} className="px-3 py-2 text-sm flex gap-2 items-start"><div className="flex-1 min-w-0"><div className="font-medium break-all">{q.code}</div>{q.fields.length>0&&<p className="text-xs text-muted-foreground break-words">{q.fields.join(', ').replaceAll('_',' ')}</p>}{(q.other_tests>0||q.attempt_references>0)&&<p className="text-xs text-muted-foreground">{q.other_tests} other tests · {q.attempt_references} attempt references</p>}</div><Badge variant="outline" className={q.action==='new'?'text-emerald-700 border-emerald-300':q.action==='changed'?'text-amber-700 border-amber-300':'text-muted-foreground'}>{q.action}</Badge></div>):<p className="p-3 text-sm text-muted-foreground">No changed questions.</p>}</div>
  </CardContent></Card>
}
function PaperPreview({payload:p}){
  const [current,setCurrent]=useState(0),[group,setGroup]=useState(0),[jump,setJump]=useState(''),[jumpError,setJumpError]=useState(false),[reveal,setReveal]=useState(true)
  const q=p.questions[current],passage=p.passages.find(x=>x.passage_id===q?.passage_id)
  const go=i=>{setCurrent(i);setGroup(Math.floor(i/PALETTE_SIZE));setJumpError(false)}
  if(!q)return null
  const preview={...q,passage,statements:q.statements.map((s,i)=>({...s,id:'s'+i})),match_items:[...q.match_left.map((m,i)=>({...m,side:'left',id:'l'+i})),...q.match_right.map((m,i)=>({...m,side:'right',id:'r'+i}))]}
  const groups=Math.ceil(p.questions.length/PALETTE_SIZE),from=group*PALETTE_SIZE
  return <section className="space-y-3" aria-label="Paper preview">
    <div className="flex flex-wrap gap-2 items-center justify-between"><h2 className="font-semibold text-lg flex items-center gap-2"><Eye className="w-5 h-5"/>Paper preview</h2><label className="text-sm flex items-center gap-2"><input type="checkbox" checked={reveal} onChange={e=>setReveal(e.target.checked)}/>Show answer key</label></div>
    <p className="text-sm text-muted-foreground">Private preview only. No test attempt, timer or analytics is created.</p>
    <div className="grid lg:grid-cols-[minmax(0,1fr)_280px] gap-3 items-start">
      <div className="space-y-3 min-w-0"><TestPassage passage={passage}/><Card><CardContent className="p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap gap-2 items-center"><span className="font-semibold text-sm">Question {current+1} of {p.questions.length}</span>{p.year&&<Badge variant="secondary">{p.year}</Badge>}{formatQuestionType(q.content_format)&&<Badge variant="outline">{formatQuestionType(q.content_format)}</Badge>}{q.is_negative_framing&&<Badge variant="destructive">Negative framing</Badge>}{q.answer_status==='dropped'&&<Badge variant="outline" className="text-violet-700 border-violet-300">Dropped / bonus</Badge>}</div>
        <p className="text-xs text-muted-foreground break-words">{[q.unit,q.topic,q.subtopic].filter(Boolean).join(' · ')} · {q.difficulty||'Default / existing difficulty'}</p>
        <TestQuestionContent question={preview}/>
        <div className="space-y-2 pt-2" aria-label="Answer options">{q.options.map(o=>{const correct=reveal&&q.answer_status==='valid'&&q.correct_option_label===o.option_id;return <div key={o.option_id} className={`flex gap-3 min-h-12 px-3 sm:px-4 py-3 rounded-md border ${correct?'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30':'border-border'}`}><span className="font-semibold shrink-0">{o.option_id}.</span><div className="flex-1 min-w-0 whitespace-pre-wrap break-words">{o.option_text}{correct&&<Badge className="ml-2 bg-emerald-700">Correct answer</Badge>}</div></div>})}</div>
        {reveal&&<div className="rounded-md p-3 bg-muted/50 text-sm space-y-1"><div className="font-semibold">Explanation</div><p className="whitespace-pre-wrap break-words">{q.explanation||'No explanation supplied.'}</p></div>}
        <div className="flex justify-between gap-2"><Button variant="outline" disabled={current===0} onClick={()=>go(current-1)}><ChevronLeft className="w-4 h-4"/>Previous</Button><Button disabled={current===p.questions.length-1} onClick={()=>go(current+1)}>Next<ChevronRight className="w-4 h-4"/></Button></div>
      </CardContent></Card></div>
      <Card><CardContent className="p-4 space-y-3"><h3 className="font-semibold text-sm">Question palette</h3><select className={inputClass} aria-label="Preview question group" value={group} onChange={e=>setGroup(Number(e.target.value))}>{Array.from({length:groups},(_,i)=><option key={i} value={i}>{i*PALETTE_SIZE+1}–{Math.min((i+1)*PALETTE_SIZE,p.questions.length)}</option>)}</select>
        <form className="flex gap-1" onSubmit={e=>{e.preventDefault();const i=parseJump(jump,p.questions.length);if(i==null)setJumpError(true);else{go(i);setJump('')}}}><input aria-label="Jump to preview question" className={inputClass} inputMode="numeric" value={jump} onChange={e=>setJump(e.target.value)} placeholder="Question number"/><Button type="submit" variant="outline">Go</Button></form>
        {jumpError&&<p role="alert" className="text-xs text-destructive">Enter 1–{p.questions.length}.</p>}
        <div className="grid grid-cols-6 gap-1.5">{p.questions.slice(from,from+PALETTE_SIZE).map((item,i)=><button key={item.question_code} aria-label={'Preview question '+(from+i+1)} aria-current={current===from+i?'true':undefined} className={`min-h-9 rounded border text-xs font-semibold ${current===from+i?'bg-primary text-primary-foreground':item.answer_status==='dropped'?'bg-violet-100 text-violet-700':'bg-muted hover:bg-muted/60'}`} onClick={()=>go(from+i)}>{from+i+1}</button>)}</div>
      </CardContent></Card>
    </div>
  </section>
}

export default function AdminImportPage(){
  const supabase=getSupabaseBrowser(),router=useRouter(),fileRef=useRef(null),lock=useRef(false)
  const [checking,setChecking]=useState(true),[allowed,setAllowed]=useState(false),[tab,setTab]=useState('import'),[busy,setBusy]=useState(''),[error,setError]=useState(null),[notice,setNotice]=useState(null)
  const [raw,setRaw]=useState(null),[filename,setFilename]=useState(''),[fileSize,setFileSize]=useState(0),[paste,setPaste]=useState(''),[mode,setMode]=useState('new'),[premium,setPremium]=useState(true),[validation,setValidation]=useState(null),[issues,setIssues]=useState([]),[warnings,setWarnings]=useState([])
  const [approved,setApproved]=useState(false),[reviewed,setReviewed]=useState(false),[preview,setPreview]=useState(false),[job,setJob]=useState(null),[result,setResult]=useState(null),[history,setHistory]=useState([]),[tests,setTests]=useState([]),[search,setSearch]=useState(''),[confirm,setConfirm]=useState(null)
  const request=useCallback(async(body)=>{
    const {data:{session}}=await supabase.auth.getSession()
    if(!session?.access_token)throw Error('Sign in again.')
    const res=await fetch('/api/admin/import',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.access_token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})})
    const data=await res.json().catch(()=>({error:'Unexpected server response.'}))
    if(!res.ok){const e=Error(data.error||'Request failed.');e.data=data;throw e}
    return data
  },[supabase])
  const refresh=useCallback(async()=>{const data=await request();setHistory(data.history||[]);setTests(data.tests||[])},[request])
  useEffect(()=>{let live=true;(async()=>{try{
    const {data:{user}}=await supabase.auth.getUser();if(!user){router.replace('/auth');return}
    const {data:profile}=await supabase.from('profiles').select('role').eq('id',user.id).maybeSingle()
    if(!live)return;setAllowed(profile?.role==='admin');setChecking(false)
    if(profile?.role==='admin')await refresh()
  }catch(e){if(live){setChecking(false);setError(e.message)}}})();return()=>{live=false}},[supabase,router,refresh])
  function resetValidation(){setValidation(null);setIssues([]);setWarnings([]);setApproved(false);setReviewed(false);setPreview(false);setJob(null);setResult(null);setError(null);setNotice(null)}
  function resetAll(){resetValidation();setRaw(null);setFilename('');setFileSize(0);setPaste('');if(fileRef.current)fileRef.current.value=''}
  function loadText(text,name){
    resetValidation();setRaw(null);setFilename(name);setFileSize(new TextEncoder().encode(text).length)
    if(new TextEncoder().encode(text).length>MAX_IMPORT_BYTES){setError('The JSON file exceeds 2 MB.');return}
    try{const parsed=JSON.parse(text);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('Expected a JSON object.');setRaw(parsed)}
    catch(e){setError('JSON parse error: '+e.message)}
  }
  async function pick(file){
    if(!file||busy||job)return
    if(!file.name.toLowerCase().endsWith('.json')||file.size>MAX_IMPORT_BYTES){resetAll();setError('Choose a JSON file up to 2 MB.');return}
    try{loadText(await file.text(),file.name);setPaste('')}catch(e){setError(e.message)}
  }
  async function run(name,fn){
    if(lock.current)return
    lock.current=true;setBusy(name);setError(null);setNotice(null)
    try{await fn()}catch(e){setError(e.message);if(e.data?.errors){setIssues(e.data.errors);setWarnings(e.data.warnings||[])}}
    finally{lock.current=false;setBusy('')}
  }
  function validate(){run('validate',async()=>{setValidation(null);setIssues([]);setWarnings([]);setPreview(false);setApproved(false);setReviewed(false)
    const data=await request({action:'validate',payload:raw,mode,premium});setValidation(data);setWarnings(data.warnings||[])
  })}
  function save(){run('save',async()=>{
    const data=await request({action:'save',payload:raw,mode,premium,fingerprint:validation.fingerprint,approve_taxonomy:approved,filename})
    setJob({id:data.id,status:data.status});if(data.result)setResult(data.result);setNotice('Draft saved privately. No questions have been published.');await refresh()
  })}
  function resume(id){run('resume',async()=>{
    const data=await request({action:'details',job_id:id});if(!data.payload)throw Error('This record has no paper payload.')
    resetValidation();setRaw(data.payload);setFilename(data.filename||'saved draft');setFileSize(new TextEncoder().encode(JSON.stringify(data.payload)).length)
    setMode(data.mode);setPremium(data.premium);setValidation({payload:data.payload,report:data.report});setWarnings(data.report.warnings||[]);setJob({id,status:data.status});setResult(data.result);setApproved(true);setReviewed(true);setTab('import')
  })}
  function confirmOperation(){
    const c=confirm;setConfirm(null)
    if(!c)return
    run(c.type,async()=>{
      if(c.type==='publish'){const data=await request({action:'publish',job_id:job.id,confirm:true});setResult(data);setJob(j=>({...j,status:'published'}));setNotice('Import committed successfully.');}
      else if(c.type==='discard'){await request({action:'discard',job_id:c.id,confirm:true});if(job?.id===c.id)resetAll();setNotice('Draft discarded. Live data is unchanged.')}
      else {await request({action:c.type,test_id:c.id,confirm:true});setNotice(c.type==='archive'?'Test archived; historical attempts retained.':'Test restored.')}
      await refresh()
    })
  }
  function backup(record){run('backup',async()=>{const data=await request({action:'backup',job_id:record.id});downloadJson('forensique-import-backup-'+record.id+'.json',data);setNotice('Recovery snapshot downloaded.')})}
  const p=validation?.payload,r=validation?.report
  const canSave=!!p&&!job&&r.conflicts.length===0&&(!r.new_taxonomy.length||approved)&&(!warnings.length||reviewed)&&preview
  if(checking)return <div className="min-h-screen"><SiteHeader/><div className="p-16 flex items-center justify-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Checking access…</div></div>
  if(!allowed)return <div className="min-h-screen"><SiteHeader/><main className="max-w-lg mx-auto py-16 px-4"><Card><CardContent className="pt-6 text-center"><ShieldCheck className="w-8 h-8 mx-auto mb-3"/><h1 className="font-semibold">Admin only</h1><p className="text-sm text-muted-foreground mt-2">Administrator privileges are required.</p></CardContent></Card></main></div>
  return <div className="min-h-screen bg-muted/15"><SiteHeader/>
    <main className="max-w-6xl mx-auto px-3 sm:px-6 py-6 sm:py-8 space-y-5">
      <div className="flex flex-wrap justify-between gap-3 items-start"><div><h1 className="text-2xl font-bold tracking-tight">Test administration</h1><p className="text-sm text-muted-foreground mt-1">Validate, review and publish official papers safely.</p></div><Button variant="outline" size="sm" disabled={!!busy} onClick={()=>run('refresh',refresh)}><RefreshCw className={`w-4 h-4 ${busy==='refresh'?'animate-spin':''}`}/>Refresh</Button></div>
      {error&&<Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice&&<Alert><CheckCircle2 className="w-4 h-4 text-emerald-600"/><AlertDescription>{notice}</AlertDescription></Alert>}
      {busy&&<div role="status" className="flex gap-2 items-center text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin"/> {busy==='publish'?'Publishing atomically…':busy==='validate'?'Validating file and checking database conflicts…':'Working…'}</div>}
      <Tabs value={tab} onValueChange={setTab}><TabsList className="grid grid-cols-3 h-auto w-full"><TabsTrigger value="import">Import test</TabsTrigger><TabsTrigger value="manage">Manage tests</TabsTrigger><TabsTrigger value="history">Import history</TabsTrigger></TabsList>
      <TabsContent value="import" className="space-y-4 mt-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-sm">{[['Upload',!!raw],['Validate',!!p],['Review & preview',preview],['Publish',job?.status==='published']].map(([label,done])=><div className={`flex items-center gap-2 p-2.5 rounded border ${done?'border-emerald-300 bg-emerald-50/50 text-emerald-800':'bg-background text-muted-foreground'}`} key={label}>{done?<CheckCircle2 className="w-4 h-4 shrink-0"/>:<span className="w-4 h-4 border rounded-full shrink-0"/>}{label}</div>)}</div>
        <Card><CardHeader className="pb-3"><CardTitle className="text-lg">Upload paper JSON</CardTitle><CardDescription>Select a file or paste JSON. Selecting a file never writes to the database.</CardDescription></CardHeader><CardContent className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-sm"><span className="font-medium">Import mode</span><select aria-label="Import mode" className={inputClass} value={mode} disabled={!!job||!!busy} onChange={e=>{setMode(e.target.value);resetValidation()}}><option value="new">Import new test</option><option value="update">Update existing test</option></select></label>
            <label className="space-y-1 text-sm"><span className="font-medium">Access tier</span><select aria-label="Access tier" className={inputClass} value={premium?'premium':'free'} disabled={!!job||!!busy||mode==='update'} onChange={e=>{setPremium(e.target.value==='premium');resetValidation()}}><option value="premium">Premium</option><option value="free">Free</option></select>{mode==='update'&&<span className="block text-xs text-muted-foreground">Existing access tier is preserved.</span>}</label>
          </div>
          <div className="border-2 border-dashed rounded-xl p-4 sm:p-7 text-center space-y-3 bg-muted/20" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();pick(e.dataTransfer.files?.[0])}}>
            <FileJson className="w-9 h-9 mx-auto text-muted-foreground"/><p className="font-medium text-sm break-all">{filename||'Drag and drop a JSON file here'}</p><p className="text-xs text-muted-foreground">{filename?number(fileSize)+' bytes':'JSON only · maximum 2 MB'}</p>
            <input ref={fileRef} type="file" accept=".json,application/json" className="sr-only" aria-label="Upload test JSON" disabled={!!job||!!busy} onChange={e=>pick(e.target.files?.[0])}/>
            <Button variant="outline" disabled={!!job||!!busy} onClick={()=>fileRef.current?.click()}><Upload className="w-4 h-4"/>Choose file</Button>
          </div>
          <details className="border rounded-md p-3"><summary className="cursor-pointer text-sm font-medium">Paste JSON instead</summary><textarea aria-label="Paste test JSON" className="mt-3 w-full min-h-36 border rounded-md p-2 font-mono text-xs bg-background" value={paste} disabled={!!job||!!busy} onChange={e=>setPaste(e.target.value)} placeholder="Paste the complete JSON object"/><Button size="sm" variant="outline" disabled={!paste.trim()||!!job||!!busy} onClick={()=>loadText(paste,'pasted.json')}>Load pasted JSON</Button></details>
          <div className="flex flex-wrap gap-2 justify-between"><Button asChild variant="ghost"><a href="/test-import-template.json" download><Download className="w-4 h-4"/>Download JSON template</a></Button><div className="flex gap-2"><Button variant="outline" disabled={!!busy} onClick={resetAll}>{job?'Start another import':'Clear'}</Button><Button disabled={!raw||!!job||!!busy} onClick={validate}>Validate</Button></div></div>
        </CardContent></Card>
        <Issues title="Validation errors" items={issues}/><Issues title="Validation warnings" items={warnings} warning/>
        {p&&<><Summary payload={p} report={r}/><ConflictReview report={r} approved={approved} setApproved={setApproved} disabled={!!job||!!busy}/>
          <div className="flex gap-2 justify-end"><Button variant="outline" onClick={()=>setPreview(v=>!v)}><Eye className="w-4 h-4"/>{preview?'Hide preview':'Preview paper'}</Button></div>
          {preview&&<PaperPreview key={p.test_id+':'+p.total_questions} payload={p}/>}
          {!job&&<Card><CardContent className="p-4 space-y-3">{warnings.length>0&&<label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={reviewed} onChange={e=>setReviewed(e.target.checked)}/>I have reviewed the warnings.</label>}<p className="text-sm text-muted-foreground">Review the paper and resolve all conflicts before saving. Drafts are only visible to administrators.</p><Button disabled={!!busy||!canSave} onClick={save}>Save as draft</Button></CardContent></Card>}
          {job?.status==='draft'&&<Card><CardContent className="p-4 space-y-3"><div className="flex items-center gap-2"><Badge variant="outline" className="text-amber-700 border-amber-300">Draft saved</Badge><span className="text-sm text-muted-foreground">Students cannot access this draft.</span></div><div className="flex gap-2 flex-wrap"><Button variant="outline" disabled={!!busy} onClick={()=>setConfirm({type:'discard',id:job.id,title:p.title})}>Discard draft</Button><Button variant="outline" disabled={!!busy} onClick={()=>{resetValidation();setNotice('Previous draft remains in history. Validate the file again to create a fresh draft.')}}>Revalidate as new draft</Button><Button disabled={!!busy} onClick={()=>setConfirm({type:'publish',id:job.id,title:p.title})}>Publish test</Button></div><p className="text-xs text-muted-foreground">Publication rechecks the database. If anything relevant changed, a fresh validation is required.</p></CardContent></Card>}
        </>}
        {result&&<Card><CardContent className="p-4 space-y-3"><div className="flex gap-2 items-center"><CheckCircle2 className="text-emerald-600 w-5 h-5"/><h2 className="font-semibold">Import complete</h2></div><p className="text-sm">{result.test?.title} · {result.test?.status}</p><div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{[['Inserted',result.counts?.inserted],['Updated',result.counts?.updated],['Unchanged',result.counts?.unchanged],['Unlinked',result.counts?.unlinked]].map(([label,value])=><Metric key={label} label={label} value={number(value)}/>)}</div><Button variant="outline" onClick={()=>setTab('history')}>View import history</Button></CardContent></Card>}
      </TabsContent>
      <TabsContent value="manage" className="space-y-3 mt-4"><Card><CardHeader><CardTitle className="text-lg">Regular tests</CardTitle><CardDescription>Archive or restore availability without deleting questions or history.</CardDescription><input aria-label="Search regular tests" className={inputClass} placeholder="Search title or test ID" value={search} onChange={e=>setSearch(e.target.value)}/></CardHeader><CardContent className="space-y-2">{tests.filter(t=>(t.title+' '+t.test_id).toLowerCase().includes(search.toLowerCase())).map(t=><div className="border rounded-lg p-3 flex flex-wrap items-center justify-between gap-2" key={t.id}><div className="min-w-0"><div className="font-medium text-sm break-words">{t.title}</div><p className="text-xs text-muted-foreground">{number(t.total_questions)} Q · {t.duration_minutes} min · {t.is_premium?'Premium':'Free'}</p></div><div className="flex flex-wrap gap-2 items-center"><Badge variant="outline" className={statusColor(t.status)}>{t.status}</Badge>{['published','archived'].includes(t.status)&&<Button size="sm" variant="outline" disabled={!!busy} onClick={()=>setConfirm({type:t.status==='published'?'archive':'restore',id:t.id,title:t.title})}>{t.status==='published'?<><Archive className="w-4 h-4"/>Archive</>:'Restore'}</Button>}</div></div>)}</CardContent></Card></TabsContent>
      <TabsContent value="history" className="space-y-3 mt-4"><Card><CardHeader><CardTitle className="text-lg flex items-center gap-2"><History className="w-5 h-5"/>Import history</CardTitle><CardDescription>Private drafts and committed operations by your administrator account.</CardDescription></CardHeader><CardContent className="space-y-2">{!history.length&&<p className="text-sm text-muted-foreground">No import records yet.</p>}{history.map(h=><div key={h.id} className="border rounded-lg p-3 space-y-2"><div className="flex gap-2 flex-wrap items-start justify-between"><div className="min-w-0"><p className="text-sm font-medium break-words">{h.title}</p><p className="text-xs text-muted-foreground break-words">{h.mode} · {dateLabel(h.created_at)}{h.filename?' · '+h.filename:''}</p></div><Badge variant="outline" className={statusColor(h.status)}>{h.status}</Badge></div>{h.result?.counts&&<p className="text-xs text-muted-foreground">{number(h.result.counts.inserted)} inserted · {number(h.result.counts.updated)} updated · {number(h.result.counts.unchanged)} unchanged</p>}<div className="flex flex-wrap gap-2">{['new','update'].includes(h.mode)&&h.status!=='discarded'&&<Button size="sm" variant="outline" disabled={!!busy} onClick={()=>resume(h.id)}>{h.status==='draft'?'Resume draft':'View report'}</Button>}{h.status==='draft'&&<Button size="sm" variant="outline" disabled={!!busy} onClick={()=>setConfirm({type:'discard',id:h.id,title:h.title})}>Discard</Button>}{['published','archived','restored'].includes(h.status)&&<Button size="sm" variant="outline" disabled={!!busy} onClick={()=>backup(h)}><Download className="w-4 h-4"/>Recovery snapshot</Button>}</div></div>)}</CardContent></Card></TabsContent>
      </Tabs>
    </main>
    <Dialog open={!!confirm} onOpenChange={open=>{if(!open)setConfirm(null)}}><DialogContent><DialogTitle>{confirm?.type==='publish'?'Publish this test?':confirm?.type==='discard'?'Discard this draft?':confirm?.type==='archive'?'Archive this test?':'Restore this test?'}</DialogTitle><DialogDescription>{confirm?.title}. {confirm?.type==='publish'?'All approved changes will commit together. Existing attempts and scoring history will not be modified.':confirm?.type==='discard'?'This removes the draft from the publishing workflow without changing live content.':confirm?.type==='archive'?'New attempts will be disabled. Existing history is retained, and active attempts block archiving.':'This makes the paper available again with its existing access settings.'}</DialogDescription><div className="flex flex-wrap gap-2 justify-end"><Button variant="outline" onClick={()=>setConfirm(null)}>Cancel</Button><Button onClick={confirmOperation}>{confirm?.type==='publish'?'Confirm publication':confirm?.type==='discard'?'Confirm discard':confirm?.type==='archive'?'Confirm archive':'Confirm restore'}</Button></div></DialogContent></Dialog>
  </div>
}
