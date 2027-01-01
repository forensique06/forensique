import {test} from 'node:test'
import assert from 'node:assert/strict'
import { formatTimer,formatQuestionType, getAttemptStats,findNextQuestion,parseJump,createAttemptStorage } from '../lib/tests/attempt-experience.mjs'
import {createResponseSaver} from '../lib/tests/response-saver.mjs'
import {loadQuestionContent} from '../lib/tests/load-test.mjs'
const sleep = ms=>new Promise(r=>setTimeout(r,ms))
const members=Array.from({length:1100},(_,i)=>({id:'q'+i,sequence_number:i+1}))
const selected=(id,status='answered')=>({selected_option_id:id,status})
test('time stays readable above 59 minutes and after 24h',()=>{
 assert.equal(formatTimer(1099*60+34),'18:19:34')
 assert.equal(formatTimer(3275*60),'54:35:00')
 assert.equal(formatTimer(0),'00:00:00');assert.equal(formatTimer(null),'—')
})
test('known question formats have readable labels; plain and unknown labels hidden',()=>{
 assert.equal(formatQuestionType('plain'),null)
 assert.equal(formatQuestionType('match_following'),'Match the Following')
 assert.equal(formatQuestionType('statement_based'),'Statement Based')
 assert.equal(formatQuestionType('arrangement'),'Arrangement')
 assert.equal(formatQuestionType('unknown'),null)
})
test('progress includes answered & marked, and unanswered includes marked without answer',()=>{
 const r={q0:selected('1'),q1:selected('2','answered_and_marked'),q2:selected(null,'marked_for_review'),q3:selected(null,'not_answered')}
 const s=getAttemptStats(members,r)
 assert.equal(s.answered,2);assert.equal(s.unanswered,1098);assert.equal(s.marked,2)
 assert.equal(Object.values(s.counts).reduce((a,b)=>a+b),1100)
 assert.equal(findNextQuestion(members,r,0,'unanswered'),2)
 assert.equal(findNextQuestion(members,r,2,'marked'),1)
 assert.equal(findNextQuestion(members,r,1099,'unanswered'),2)
 assert.equal(findNextQuestion(members,{},2,'marked'),-1)
 for (const v of ['0','1101','1.5','-1','1e2','']) assert.equal(parseJump(v,1100),null)
 assert.equal(parseJump('1100',1100),1099)
})
function memoryStorage(){
 const data=new Map()
 return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}
}
test('browser storage resumes only this account/attempt and only pending valid manifest edits',()=>{
 const local=memoryStorage(), a=createAttemptStorage(local,'u1','a1')
 const r1=selected('1'), r2=selected('2')
 const stale=a.save('q0',r1);const latest=a.save('q0',r2)
 a.acknowledge('q0',stale)
 a.save('q1',selected(null,'not_answered'));a.save('outside',r1);a.save('q2',selected(null,'answered'))
 a.setPosition(1099)
 const b=createAttemptStorage(local,'u1','a1')
 assert.equal(b.position(1100),1099)
 assert.deepEqual(b.pending(members).map(x=>[x.id,x.response]),[['q0',r2],['q1',selected(null,'not_answered')]])
 assert.equal(createAttemptStorage(local,'u2','a1').pending(members).length,0)
 assert.equal(createAttemptStorage(local,'u1','a2').position(1100),0)
 b.acknowledge('q0',latest);assert.equal(b.pending(members).length,1)
 b.clear(members);assert.equal(b.position(1100),0);assert.equal(b.pending(members).length,0)
 assert.equal(createAttemptStorage(null,'u','a').save('q',r1),null)
})
test('automatic retry and saving state acknowledge only successful latest edits',async()=>{
 const states=[],writes=[],ack=[];let fail=true
 const s=createResponseSaver(async(id,r)=>{writes.push([id,r]);if(fail)throw Error('offline')},()=>{},1,
  {retryDelay:10,onState:state=>states.push(state),onAcknowledged:(id,token)=>ack.push([id,token])})
 s.schedule('q1',selected('A'),'old')
 await sleep(8);assert.ok(states.some(x=>x.error));assert.equal(s.hasPending(),true)
 s.schedule('q1',selected('B'),'new');fail=false
 await s.flush()
 assert.equal(s.hasPending(),false);assert.deepEqual(ack,[['q1','new']]);assert.equal(writes.at(-1)[1].selected_option_id,'B')
 assert.equal(states.at(-1).pending,0);assert.equal(states.at(-1).error,null)
 s.dispose()
})
test('flush waits for an in-flight edit and does not clear a later dirty write',async()=>{
 let release;const writes=[],ack=[]
 const s=createResponseSaver(async(id,r)=>{writes.push(r.selected_option_id);if(writes.length===1)await new Promise(r=>release=r)},()=>{},1,{onAcknowledged:(id,token)=>ack.push(token)})
 s.schedule('q1',selected('A'),'first');await sleep(10)
 s.schedule('q1',selected('B'),'second')
 const flush=s.flush();release();await flush
 assert.deepEqual(writes,['A','B']);assert.deepEqual(ack,['first','second']);assert.equal(s.hasPending(),false);s.dispose()
})
test('failed flush automatically retries both failed and untouched batches',async()=>{
 let fail=true;const saved=new Set()
 const s=createResponseSaver(async(id)=>{if(fail&&id==='q0')throw Error('offline');saved.add(id)},()=>{},60000,{retryDelay:10})
 for(let i=0;i<12;i++)s.schedule('q'+i,selected('A'))
 await assert.rejects(s.flush(),/offline/)
 fail=false;await sleep(80);assert.equal(s.hasPending(),false);assert.equal(saved.size,12);s.dispose()
})
test('question year uses associated exam, not test title; optional lookup failure keeps questions usable, answers not requested',async()=>{
 let fail=false;const calls=[]
 const tables={questions:[{id:'q0',exam_id:'e1'},{id:'q1',exam_id:'e2'},{id:'q2',exam_id:null}],exams:[{id:'e1',year:2004},{id:'e2',year:2025}],question_options:[],question_statements:[],question_match_items:[],passages:[]}
 const db={from(table){calls.push(table);let ids;return{select(){return this},in(k,v){ids=[k,v];return this},order(){return this},range(){return this},then(resolve){resolve(table==='exams'&&fail?{data:null,error:{message:'timeout'}}:{data:tables[table].filter(r=>ids[1].includes(r[ids[0]])),error:null})}}}}
 // requireRows may page until an empty row; ensure the test double implements paging.
 db.from=(table)=>{calls.push(table);let ids,offset=0,end=100;return{select(){return this},in(k,v){ids=[k,v];return this},order(){return this},range(a,b){offset=a;end=b;return this},then(resolve){resolve(table==='exams'&&fail?{data:null,error:{message:'timeout'}}:{data:tables[table].filter(r=>ids[1].includes(r[ids[0]])).slice(offset,end+1),error:null})}}}
 const rows=await loadQuestionContent(db,members.slice(0,3))
 assert.deepEqual(rows.map(q=>q.exam_year),[2004,2025,null]);assert.ok(!calls.includes('answers'))
 fail=true;assert.deepEqual((await loadQuestionContent(db,members.slice(0,3))).map(q=>q.exam_year),[null,null,null])
})
