import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { fetchAllRows, requireRows, writeBatches, chooseRandomIds, assertCompleteTest } from '../lib/tests/pagination.mjs'
import { loadTestManifest, loadQuestionContent, loadAttemptResponses, loadAnalyticsResponses, createQuestionPageCache, remainingSeconds, validateManifestResponses, ATTEMPT_PAGE_SIZE, REVIEW_PAGE_SIZE } from '../lib/tests/load-test.mjs'
import { customTestScope, customTestTitle } from '../lib/tests/custom-test-title.mjs'
import { parseCustomFilters, loadPaperCatalogue, resolveExamIds, countMatchingQuestions, loadMatchingQuestions } from '../lib/tests/custom-test-pool.mjs'
import { splitDashboardTests, isOwnCustomTest } from '../lib/tests/dashboard-tests.mjs'
import { loadReviewManifest,joinReviewItems,summarizeReview,resultOutcome,recordedAccuracy,matchesRecordedScore,buildUnitPerformance,filterReview,EMPTY_REVIEW_FILTERS,reviewNavigation,timeBreakdown } from '../lib/tests/result-review.mjs'
import { createIncorrectPractice } from '../lib/tests/incorrect-practice.mjs'
import { createResponseSaver } from '../lib/tests/response-saver.mjs'

const bank = Array.from({length: 3275}, (_, i) => ({
  id: 'q'+String(i+1).padStart(4,'0'), status:'published',
  unit_id: i < 1200 ? 'u1' : 'u2', topic_id: i < 600 ? 't1' : 't2',
  difficulty: i % 2 ? 'easy' : 'hard',
}))
const user = {id:'test-user'}
function mockDb(cap=137) {
  const tables = {questions: [...bank, {id:'draft',status:'draft'}], tests: [], test_questions: [], test_attempts: [], attempt_responses: [],
    question_options: bank.flatMap(q=>[{id:q.id+'b',question_id:q.id,sort_order:2},{id:q.id+'a',question_id:q.id,sort_order:1}]),
    question_statements: [], question_match_items: [], passages: [],
    answers: bank.map(q=>({question_id:q.id,correct_option_id:'A'})),
    units: [{id:'u10',name:'Unit 10',sort_order:10},{id:'u2',name:'Unit 2',sort_order:2},{id:'u1',name:'Unit 1',sort_order:1}],topics:[],subtopics:[],
  }
  let next=0
  const calls = []
  const failure = {}
  const db = {
    tables,calls,failure,auth: {getUser: async token => token==='valid' ? {data:{user}} : {error:{message:'bad token'}}},
    from(table) {
      let filters=[], sort=[], operation='read', values, ignoreDuplicates=false, selection='*'
      let offset=0, end=Infinity, single=false, head=false
      const run=()=> {
        calls.push({table,operation,offset,end,selection})
        if (failure[table]?.({operation,offset,values})) return {data:null,error:{message:'injected failure'}}
        let rows=tables[table]
        if (operation==='insert'||operation==='upsert') {
          const batch=Array.isArray(values)?values:[values]
          assert.ok(batch.length<=500)
          const written=batch.map(v=>{
            const match=rows.find(r=>r.attempt_id===v.attempt_id&&r.question_id===v.question_id)
            if(operation==='upsert'&&ignoreDuplicates&&match)return match
            const row={...v}
            if(table==='tests'||table==='test_attempts')row.id=table+'-'+(++next)
            rows.push(row);return row
          })
          return {data:single?written[0]:written,error:null}
        }
        let matching=rows.filter(row=>filters.every(f=>f(row)))
        if(operation==='delete'){
          tables[table]=rows.filter(row=>!matching.includes(row))
          if(table==='tests')tables.test_questions=tables.test_questions.filter(r=>!matching.some(m=>m.id===r.test_id))
          if(table==='test_attempts')tables.attempt_responses=tables.attempt_responses.filter(r=>!matching.some(m=>m.id===r.attempt_id))
          return {data:null,error:null}
        }
        matching=matching.sort((a,b)=>{for(const k of sort){if(a[k]<b[k])return -1;if(a[k]>b[k])return 1}return 0})
        if(head)return {data:null,count:matching.length,error:null}
        if(single)return {data:matching[0]||null,error:null}
        const data=matching.slice(offset,Math.min(end+1,offset+cap)).map(row=>{
          if(table==='test_questions'&&selection.includes('questions('))return {...row,questions:tables.questions.find(q=>q.id===row.question_id)||null}
          if(table==='attempt_responses'&&selection.includes('test_attempts!inner')) return {...row,questions:bank.find(q=>q.id===row.question_id)}
          return row
        })
        return {data,error:null}
      }
      const builder={
        select(str,opts){selection=str;head=!!opts?.head;return this},eq(k,v){filters.push(r=>k.startsWith('test_attempts.') ? tables.test_attempts.find(a=>a.id===r.attempt_id)?.[k.split('.')[1]]===v : r[k]===v);return this},neq(k,v){filters.push(r=>k.startsWith('test_attempts.') ? tables.test_attempts.find(a=>a.id===r.attempt_id)?.[k.split('.')[1]]!==v : r[k]!==v);return this},in(k,v){filters.push(r=>v.includes(r[k]));return this},
        order(k){sort.push(k);return this},range(a,b){offset=a;end=b;return this},
        insert(v){operation='insert';values=v;return this},upsert(v,o){operation='upsert';values=v;ignoreDuplicates=o.ignoreDuplicates;return this},
        delete(){operation='delete';return this},single(){single=true;return this},maybeSingle(){single=true;return this},
        then(resolve,reject){return Promise.resolve().then(run).then(resolve,reject)}
      };return builder
    }
  };return db
}

const source=readFileSync(new URL('../app/api/[[...path]]/route.js',import.meta.url),'utf8')
function handlers(db, entitled=true){
  const start=source.indexOf('async function handleCreateAttempt(')
  const end=source.indexOf('// POST /api/billing/create-subscription',start)
  const code=source.slice(start,end)
  // Exercise the actual production handlers with an isolated in-memory PostgREST mock.
  const context={getUserFromRequest:async req => req.headers.get('authorization')==='Bearer valid'?user:null,
    getSupabaseAdmin:()=>db,getTestEntitlement:async()=>({allowed:entitled}),fetchAllRows,writeBatches,chooseRandomIds,customTestScope,customTestTitle,parseCustomFilters,loadPaperCatalogue,resolveExamIds,countMatchingQuestions,loadMatchingQuestions,
    NextResponse:{json:(body,{status=200}={})=>({status,body})},Date,Math,Number}
  vm.createContext(context)
  return vm.runInContext(code+'\n;({handleCreateAttempt,handleCustomTestCreate,handleCustomTestCount,handleCustomTestPapers})',context)
}
function req(body, token='valid'){return {headers:new Headers({authorization:'Bearer '+token}),json:async()=>body}}
test('pagination reads every row despite a lower API cap, including final row', async()=>{
  const db=mockDb(97)
  const rows=await requireRows(()=>db.from('questions').select('id').eq('status','published').order('id'))
  assert.equal(rows.length,3275);assert.equal(rows.at(-1).id,'q3275')
  assert.equal(new Set(rows.map(q=>q.id)).size,3275)
})
test('Fisher-Yates can select the last question in the full bank; no duplicates',()=>{
  const selection=chooseRandomIds(bank,1,()=>0)
  assert.equal(selection[0],'q0002')
  const pickLast=chooseRandomIds(bank,1,()=>0.999999)
  // A scripted draw placing the last question in position 0.
  let n=0
  const tail=chooseRandomIds(bank,1,()=>n++===0?0:0.999999)
  assert.equal(tail[0],'q3275')
  assert.equal(new Set(chooseRandomIds(bank,5000)).size,3275);assert.equal(pickLast.length,1)
})
for (const n of [1,100,150,1001,3275,5000]) test('custom create, start, resume and review: request '+n,async()=>{
  const db=mockDb(),{handleCustomTestCreate,handleCreateAttempt}=handlers(db)
  const created=await handleCustomTestCreate(req({count:n}))
  const expected=Math.min(n,3275)
  assert.equal(created.status,200);assert.equal(created.body.total,expected)
  const testId=created.body.test_uuid,t=db.tables.tests[0]
  assert.equal(t.title,`All units · ${expected} Q`);assert.equal(t.total_questions,expected);assert.equal(t.duration_minutes,Math.max(10,expected))
  assert.equal(db.tables.test_questions.length,expected)
  assert.equal(new Set(db.tables.test_questions.map(r=>r.question_id)).size,expected)
  assert.equal(db.tables.test_questions.at(-1).sequence_number,expected)
  assert.ok(!db.tables.test_questions.some(r=>r.question_id==='draft'))
  if(expected===3275) assert.ok(db.tables.test_questions.some(r=>r.question_id==='q3275'))
  const attempt=await handleCreateAttempt(req({test_id:testId}))
  assert.equal(attempt.status,200);assert.equal(db.tables.attempt_responses.length,expected)
  db.tables.attempt_responses[0].selected_option_id='A'
  const attemptId=attempt.body.attempt_id
  const resumed=await handleCreateAttempt(req({test_id:testId}))
  assert.equal(resumed.body.resumed,true);assert.equal(resumed.body.attempt_id,attemptId)
  assert.equal(db.tables.attempt_responses.length,expected);assert.equal(db.tables.attempt_responses[0].selected_option_id,'A')
  const [manifest,responses]=await Promise.all([loadTestManifest(db,testId,expected),loadAttemptResponses(db,attemptId)])
  assert.equal(manifest.length,expected);assert.equal(responses.length,expected)
  validateManifestResponses(manifest,responses)
  const content=await loadQuestionContent(db,manifest.slice(0,ATTEMPT_PAGE_SIZE))
  assert.equal(content.length,Math.min(expected,ATTEMPT_PAGE_SIZE))
  assert.equal(content[0].options[0].id,content[0].id+'a')
  assert.ok(!('answer' in content[0]))
  assert.ok(!db.calls.some(c=>c.table==='answers'))
  const review=await loadQuestionContent(db,manifest.slice(-REVIEW_PAGE_SIZE),true)
  assert.equal(review.length,Math.min(expected,REVIEW_PAGE_SIZE));assert.equal(review.at(-1).answer.correct_option_id,'A')
  assert.equal(review.at(-1).sequence_number,expected)
})
test('filters are applied to all pages, smaller pool clamps count, empty pool fails',async()=>{
  const db=mockDb(),{handleCustomTestCreate}=handlers(db)
  const r=await handleCustomTestCreate(req({count:2000,unit_ids:['u1'],topic_ids:['t1'],difficulties:['easy']}))
  assert.equal(r.body.total,300);assert.equal(db.tables.tests[0].title,'Unit 1 · 300 Q')
  assert.ok(db.tables.test_questions.every(r=>bank.find(q=>q.id===r.question_id).difficulty==='easy'))
  assert.equal((await handleCustomTestCreate(req({count:10,unit_ids:['missing']}))).status,400)
})
test('invalid count and missing entitlement are rejected',async()=>{
  const db=mockDb(),{handleCustomTestCreate}=handlers(db)
  for(const count of [0,-1,2.5,Infinity,'bad'])assert.equal((await handleCustomTestCreate(req({count}))).status,400)
  assert.equal((await handleCustomTestCreate(req({count:10},'invalid'))).status,401)
  assert.equal((await handlers(db,false).handleCustomTestCreate(req({count:200}))).status,403)
  assert.equal(db.tables.tests.length,0)
})
test('page failure does not create partial test; failed batch cleans up partial test',async()=>{
  const db=mockDb(),{handleCustomTestCreate}=handlers(db)
  db.failure.questions=({offset})=>offset>0
  assert.equal((await handleCustomTestCreate(req({count:2000}))).status,500)
  assert.equal(db.tables.tests.length,0)
  delete db.failure.questions
  db.failure.test_questions=({operation})=>operation==='insert'&&db.tables.test_questions.length>=500
  assert.equal((await handleCustomTestCreate(req({count:2000}))).status,500)
  assert.equal(db.tables.tests.length,0);assert.equal(db.tables.test_questions.length,0)
})
test('failed response batch rolls back the new attempt and can retry',async()=>{
  const db=mockDb(),h=handlers(db)
  const create=await h.handleCustomTestCreate(req({count:1200}))
  db.failure.attempt_responses=({operation})=>operation==='insert'&&db.tables.attempt_responses.length>=500
  assert.equal((await h.handleCreateAttempt(req({test_id:create.body.test_uuid}))).status,500)
  assert.equal(db.tables.test_attempts.length,0);assert.equal(db.tables.attempt_responses.length,0)
  delete db.failure.attempt_responses
  assert.equal((await h.handleCreateAttempt(req({test_id:create.body.test_uuid}))).status,200)
  assert.equal(db.tables.attempt_responses.length,1200)
})
test('incomplete question list fails closed instead of starting a truncated test',()=>{
  assert.throws(()=>assertCompleteTest([{question_id:'x'}],2))
  assert.throws(()=>assertCompleteTest([{question_id:'x'},{question_id:'x'}],2))
})
test('flush saves only pending answers, handles failed autosave and preserves latest selection',async()=>{
  const writes=[];let fail=true
  const saver=createResponseSaver(async(id,value)=>{
    if(fail){fail=false;throw Error('network')}
    writes.push([id,value])
  },()=>{},60000)
  saver.schedule('q1',{selected_option_id:'A'})
  await assert.rejects(saver.flush(),/network/)
  saver.schedule('q1',{selected_option_id:'B'})
  for(let n=2;n<=3275;n++) saver.schedule('q'+n,{selected_option_id:'C'})
  await saver.flush()
  assert.equal(writes.length,3275)
  assert.equal(writes.find(r=>r[0]==='q1')[1].selected_option_id,'B')
  await saver.flush();assert.equal(writes.length,3275);saver.dispose()
})

test('analytics includes all submitted responses beyond the API cap, without active attempts',async()=>{
  const db=mockDb(),h=handlers(db)
  const created=await h.handleCustomTestCreate(req({count:3275}))
  const started=await h.handleCreateAttempt(req({test_id:created.body.test_uuid}))
  db.tables.test_attempts[0].status='submitted'
  assert.equal((await loadAnalyticsResponses(db,user.id)).length,3275)
  db.tables.test_attempts[0].status='in_progress'
  assert.equal((await loadAnalyticsResponses(db,user.id)).length,0)
})

test('page loader fails closed for missing content, rejects oversized page, retries and deduplicates prefetch', async()=>{
  const db=mockDb(3), members=bank.slice(0,10).map((q,i)=>({id:q.id,sequence_number:i+1}))
  const cache=createQuestionPageCache(page=>loadQuestionContent(db,page))
  db.failure.questions=()=>true
  await assert.rejects(cache(0,members),e=>e.message==='injected failure')
  delete db.failure.questions
  const a=cache(0,members), b=cache(0,members)
  assert.equal(a,b)
  const rows=await a
  assert.equal(rows.length,10)
  assert.deepEqual(rows.map(q=>q.id),members.map(q=>q.id))
  await assert.rejects(loadQuestionContent(db,bank.slice(0,21)),/safe batch size/)
  await assert.rejects(loadQuestionContent(db,[{id:'missing',sequence_number:1}]),/unavailable/)
})
test('deadline is wall-clock based and invalid times never initialize to zero',()=>{
  const start='2026-12-29T12:00:00Z', now=Date.parse(start)
  assert.equal(remainingSeconds(start,950,now+115000),950*60-115)
  assert.equal(remainingSeconds(start,950,now+950*60000),0)
  assert.equal(remainingSeconds(start,950,now+950*60000+10000),0)
  assert.throws(()=>remainingSeconds('bad',950,now),/deadline/)
  assert.throws(()=>remainingSeconds(start,0,now),/deadline/)
})

test('titles use selected units in numerical order and actual saved question count',async()=>{
  const db=mockDb(),{handleCustomTestCreate}=handlers(db)
  for(const [ids,count,title] of [
    [['u1'],150,'Unit 1 · 150 Q'],
    [['u10','u2','u2'],793,'Unit 2, 10 · 793 Q'],
    [['u2','u1'],1,'Unit 1, 2 · 1 Q'],
    [['u10','u2','u1'],500,'All units · 500 Q'],
    [[],500,'All units · 500 Q'],
    [['u1'],2000,'Unit 1 · 1200 Q']
  ]){
    const r=await handleCustomTestCreate(req({count,unit_ids:ids}))
    assert.equal(r.status,200);assert.equal(db.tables.tests.at(-1).title,title)
  }
  assert.equal(customTestTitle(customTestScope(['8','10'],[{id:'10',name:'Unit 10'},{id:'1',name:'Unit 1'},{id:'8',name:'Unit 8'}]),793),'Unit 8, 10 · 793 Q')
})
test('invalid selections and catalogue failure create no test',async()=>{
  const db=mockDb(),{handleCustomTestCreate}=handlers(db)
  for(const ids of [['missing'],[null],[''],['u1','missing']]){
    assert.equal((await handleCustomTestCreate(req({count:10,unit_ids:ids}))).status,400)
  }
  db.failure.units=()=>true
  assert.equal((await handleCustomTestCreate(req({count:10,unit_ids:['u1']}))).status,500)
  assert.equal(db.tables.tests.length,0);assert.equal(db.tables.test_questions.length,0)
})
test('dashboard keeps public exam order, shows only own published custom tests newest first',()=>{
  const exam=(id)=>({id,status:'published',test_type:'previous_year',is_user_generated:false})
  const custom=(id,created_by,created_at,extra={})=>({id,created_by,created_at,status:'published',test_type:'custom',is_user_generated:true,...extra})
  const newest=custom('new','me','2026-12-29'),old=custom('old','me','2026-01-01')
  const input=[exam('2025'),old,custom('other','other','2026-12-30'),exam('2024'),newest,
    custom('draft','me','2026-12-30',{status:'draft'}),custom('wrong','me','2026-12-30',{test_type:'mock'}),{...exam('draft-public'),status:'draft'}]
  const result=splitDashboardTests(input,'me')
  assert.deepEqual(result.availableTests.map(t=>t.id),['2025','2024'])
  assert.deepEqual(result.myCustomTests.map(t=>t.id),['new','old'])
  assert.equal(isOwnCustomTest(newest,'other'),false)
  assert.deepEqual(splitDashboardTests(input,null).myCustomTests,[])
  assert.deepEqual(splitDashboardTests([],'me'),{availableTests:[],myCustomTests:[]})
})


test('paper-range count and creation agree over the complete pool, persist the selected range, and fail closed',async()=>{
  const db=mockDb(97)
  db.tables.exams=[{id:'e2015',year:2015,session:'DEC'},{id:'e2020',year:2020,session:'June',exam_date:'2020-09-25'},{id:'e2025',year:2025,session:'January'},{id:'empty',year:2018,session:'June'}]
  db.tables.tests=[...db.tables.exams.slice(0,3).map((e,i)=>({id:'paper'+i,exam_id:e.id,is_user_generated:false,test_type:'previous_year',status:'published'})),{id:'draftpaper',exam_id:'empty',is_user_generated:false,test_type:'previous_year',status:'draft'}]
  db.tables.questions=db.tables.questions.map((q,i)=>({...q,exam_id:i<500?'e2015':i<2500?'e2020':i<3250?'e2025':null}))
  const h=handlers(db)
  const papers=await h.handleCustomTestPapers(req({}))
  assert.equal(papers.status,200);assert.deepEqual(papers.body.sessions.map(s=>s.key),['2015-12','2020-06','2025-01'])
  assert.ok(papers.body.sessions.every(s=>!('examIds' in s)))
  for (const paper_range of [{mode:'all'},{mode:'year',from:2020,to:2025},{mode:'session',from:'2020-06',to:'2020-06'}]) {
    const body={paper_range,count:5000}
    const expected=paper_range.mode==='all'?3275:paper_range.mode==='year'?2750:2000
    const preview=await h.handleCustomTestCount(req(body));assert.equal(preview.status,200);assert.equal(preview.body.count,expected)
    const create=await h.handleCustomTestCreate(req(body));assert.equal(create.status,200);assert.equal(create.body.total,expected)
    const saved=db.tables.tests.find(t=>t.id===create.body.test_uuid);assert.deepEqual(saved.paper_range,paper_range)
    const members=db.tables.test_questions.filter(r=>r.test_id===saved.id)
    assert.equal(members.length,expected);assert.equal(new Set(members.map(r=>r.question_id)).size,expected)
    if(paper_range.mode==='session')assert.ok(members.every(r=>db.tables.questions.find(q=>q.id===r.question_id).exam_id==='e2020'))
  }
  const combined={paper_range:{mode:'year',from:2020,to:2025},unit_ids:['u1'],topic_ids:['t1'],difficulties:['easy'],count:5000}
  const preview=await h.handleCustomTestCount(req(combined));assert.equal(preview.body.count,50)
  const actual=await h.handleCustomTestCreate(req(combined));assert.equal(actual.body.total,50)
  const before=db.tables.tests.length
  for(const paper_range of [{mode:'year',from:2025,to:2020},{mode:'session',from:'2018-06',to:'2025-01'},{mode:'week'},{mode:'session',from:'2020-13',to:'2025-01'}]){
    assert.equal((await h.handleCustomTestCount(req({paper_range}))).status,400)
    assert.equal((await h.handleCustomTestCreate(req({paper_range,count:100}))).status,400)
  }
  assert.equal(db.tables.tests.length,before)
  assert.equal((await handlers(db,false).handleCustomTestPapers(req({}))).status,403)
  assert.equal((await handlers(db,false).handleCustomTestCount(req({}))).status,403)
  assert.equal((await h.handleCustomTestCount(req({},'invalid'))).status,401)
  db.failure.exams=()=>true
  assert.equal((await h.handleCustomTestCreate(req({paper_range:{mode:'year',from:2020,to:2025},count:10}))).status,500)
  assert.equal(db.tables.tests.length,before)
})


test('review distinguishes bonus credit from actual correct answers and preserves recorded score',()=>{
  const members=bank.slice(0,100).map((q,i)=>({...q,sequence_number:i+1,answer_status:i===2?'dropped':'valid'}))
  const responses=members.map((q,i)=>({question_id:q.id,selected_option_id:i===2||i>=12?null:i===1||i===4?'A':'B',is_correct:i>=12?null:[1,2,4].includes(i),status:i===4?'answered_and_marked':'answered'}))
  const items=joinReviewItems(members,responses)
  const stats=summarizeReview(items),attempt={score:6,correct_count:3,incorrect_count:9,unattempted_count:88,time_taken_seconds:226},test={marks_per_question:2,negative_marking:false,duration_minutes:120}
  assert.deepEqual(stats.counts,{correct:2,incorrect:9,unattempted:88,bonus:1,not_scored:0})
  assert.equal(stats.selected,11);assert.equal(stats.answerAccuracy,18);assert.equal(recordedAccuracy(attempt),25);assert.ok(matchesRecordedScore(stats,attempt,test))
  assert.ok(matchesRecordedScore(stats,{...attempt,score:-3},{...test,negative_marking:true}))
  assert.ok(!matchesRecordedScore(stats,{...attempt,score:20},test))
  assert.equal(buildUnitPerformance(items,test).reduce((n,u)=>n+u.score,0),6)
  assert.equal(timeBreakdown(attempt,test,11).average,21)
  assert.equal(timeBreakdown(attempt,test,0).average,null)
  assert.equal(resultOutcome({answer_status:'dropped',revised_at:'2027-01-01'},{is_correct:true,selected_option_id:'A'},'2026-01-01'),'correct')
  assert.equal(resultOutcome({answer_status:'valid'},{is_correct:false,selected_option_id:'A'}),'incorrect')
  assert.equal(resultOutcome({answer_status:'valid'},{is_correct:null,selected_option_id:'A'}),'not_scored')
  assert.equal(filterReview(items,{...EMPTY_REVIEW_FILTERS,outcome:'marked'}).length,1)
  assert.equal(filterReview(items,{...EMPTY_REVIEW_FILTERS,outcome:'bookmarked'},{[items[0].id]:true}).length,1)
  assert.equal(filterReview(items,{...EMPTY_REVIEW_FILTERS,outcome:'bonus'}).length,1)
  assert.equal(reviewNavigation(items,100,20).page,4)
  assert.equal(reviewNavigation(items,101,20),null)
})

function practiceFixture(){
 const db=mockDb(67),id='10000000-0000-0000-0000-000000000006',source='source-test'
 db.tables.tests.push({id:source,status:'published',is_user_generated:false,total_questions:1300})
 db.tables.test_attempts.push({id,user_id:user.id,test_id:source,status:'submitted',score:34})
 db.tables.test_questions.push(...bank.slice(0,1300).map((q,i)=>({test_id:source,question_id:q.id,sequence_number:i+1})))
 db.tables.attempt_responses.push(...bank.slice(0,1300).map((q,i)=>({attempt_id:id,question_id:q.id,selected_option_id:'B',is_correct:i!==0?false:true})))
 const args={db,userId:user.id,attemptId:id,expectedCount:1299,entitlement:async()=>({allowed:true}),testKey:'practice_test'}
 return {db,args}
}
test('incorrect practice loads all pages and writes exact incorrect membership without altering source',async()=>{
 const {db,args}=practiceFixture()
 const snapshot=JSON.stringify(db.tables.test_attempts.concat(db.tables.attempt_responses))
 const result=await createIncorrectPractice(args)
 assert.equal(result.total,1299)
 const chosen=db.tables.test_questions.filter(r=>r.test_id===result.test_uuid)
 assert.deepEqual(chosen.map(r=>r.question_id),bank.slice(1,1300).map(q=>q.id))
 assert.equal(db.tables.tests.at(-1).created_by,user.id)
 assert.equal(db.tables.tests.at(-1).is_user_generated,true)
 assert.equal(db.tables.tests.at(-1).negative_marking,false)
 assert.equal(JSON.stringify(db.tables.test_attempts.concat(db.tables.attempt_responses)),snapshot)
 assert.equal((await loadReviewManifest(db,'source-test',1300)).length,1300)
})
test('incorrect practice fails closed on missing access, stale count, partial membership and incomplete history',async()=>{
 const {db,args}=practiceFixture(),snapshot=JSON.stringify(db.tables)
 await assert.rejects(createIncorrectPractice({...args,userId:'other'}),e=>e.status===404)
 await assert.rejects(createIncorrectPractice({...args,entitlement:async(_,id)=>({allowed:id!=='custom'})}),e=>e.status===403)
 await assert.rejects(createIncorrectPractice({...args,expectedCount:1300}),e=>e.status===409)
 db.failure.test_questions=({operation})=>operation==='insert'&&db.tables.test_questions.length>1300
 await assert.rejects(createIncorrectPractice(args))
 assert.equal(JSON.stringify(db.tables),snapshot)
 delete db.failure.test_questions
 db.tables.attempt_responses.pop()
 await assert.rejects(createIncorrectPractice(args))
 assert.equal(db.tables.tests.length,1)
})
