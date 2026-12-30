import test from 'node:test'
import assert from 'node:assert/strict'
import { performanceSummary, customAttemptStats, examDate, filterOfficial, filterCustom, validateRename } from '../lib/dashboard/presentation.mjs'
import { getDashboardInsights, renameCustomTest } from '../lib/dashboard/server.mjs'
const id = '10000000-0000-0000-0000-000000000001'
test('weighted accuracy, completed-only totals, no attempted questions', () => {
  const attempts = [
    { status:'submitted',test_id:id,score:2,correct_count:1,incorrect_count:0,unattempted_count:9,time_taken_seconds:60 },
    { status:'auto_submitted',test_id:id,score:-1,correct_count:3,incorrect_count:6,unattempted_count:1,time_taken_seconds:120 },
    { status:'in_progress',test_id:id,score:999,correct_count:1000 }
  ]
  assert.deepEqual(performanceSummary(attempts,{covered:2,total:10}),{completed:2,attempted:10,correct:4,incorrect:6,unattempted:10,seconds:180,accuracy:40,coverage:{covered:2,total:10}})
  assert.deepEqual(customAttemptStats(attempts).get(id),{count:2,best:2})
  assert.equal(performanceSummary([]).accuracy,null)
})
test('exam session search, access, chronological ordering including uncommon sessions', () => {
  const t=[{id:'a',title:'June 2025',is_premium:true},{id:'b',title:'January 2025',is_premium:false},{id:'c',title:'August 2024',is_premium:true},{id:'d',title:'Unknown',is_premium:false}]
  assert.deepEqual(examDate({test_id:'UGC_NET_FS_2024_09',title:'June 2024'}),{year:2024,month:9})
  assert.deepEqual(filterOfficial(t,{sort:'oldest'}).map(x=>x.id),['c','b','a','d'])
  assert.deepEqual(filterOfficial(t,{year:'2025',month:'1',access:'free',search:'jan'}).map(x=>x.id),['b'])
  assert.deepEqual(filterCustom([{id:'a',title:'Renamed'}],{unit:'u'},{a:['u']}).map(x=>x.id),['a'])
})
test('rename validation', () => {
  assert.equal(validateRename(id,'  My test  '),'My test')
  for (const title of ['', '  ', 'x'.repeat(121), 'a\nb', null]) assert.equal(validateRename(id,title),null)
  assert.equal(validateRename('invalid','My test'),null)
})
// Enforce explicit scoping and pagination against a fake PostgREST client, including rows owned by a different user.
function fixture() {
  const rows={
    units:[{id:'u1',name:'Unit 1'},{id:'u2',name:'Unit 2'}],
    test_attempts:[{id:'a',user_id:'me',status:'submitted'},{id:'b',user_id:'me',status:'in_progress'},{id:'c',user_id:'other',status:'submitted'}],
    tests:[{id,created_by:'me',is_user_generated:true,test_type:'custom',status:'published',title:'Original'},{id:'20000000-0000-0000-0000-000000000001',created_by:'other',is_user_generated:true,test_type:'custom',status:'published',title:'Other'},{id:'30000000-0000-0000-0000-000000000001',created_by:'me',is_user_generated:false,test_type:'previous_year',status:'published',title:'Exam'}],
    attempt_responses:[{attempt_id:'a',question_id:'q1',selected_option_id:'A',questions:{unit_id:'u1'}},{attempt_id:'a',question_id:'q2',selected_option_id:null,is_correct:true,questions:{unit_id:'u1'}},{attempt_id:'a',question_id:'q3',selected_option_id:null,questions:{unit_id:'u2'}},{attempt_id:'b',question_id:'q1',selected_option_id:'A',questions:{unit_id:'u2'}},{attempt_id:'b',question_id:'q2',selected_option_id:null,questions:{unit_id:'u2'}},{attempt_id:'c',question_id:'q2',selected_option_id:'A',questions:{unit_id:'u2'}}],
    test_questions:[{test_id:id,question_id:'q1',questions:{unit_id:'u1'}},{test_id:id,question_id:'q2',questions:{unit_id:'u2'}},{test_id:'20000000-0000-0000-0000-000000000001',question_id:'q3',questions:{unit_id:'u2'}}]
  }
  const db={from(table) {
    let result=rows[table], patch
    const chain={select(){return chain},eq(k,v){result=result.filter(r=>r[k]===v);return chain},in(k,v){result=result.filter(r=>v.includes(r[k]));return chain},or(){result=result.filter(r=>r.selected_option_id!=null||r.is_correct===true);return chain},order(){return chain},range(start,end){return Promise.resolve({data:result.slice(start,Math.min(end+1,start+1)),error:null})},update(v){patch=v;return chain},maybeSingle(){for(const r of result)Object.assign(r,patch);return Promise.resolve({data:result[0]||null,error:null})}}
    return chain
  }}
  return {db,rows}
}
test('owner-scoped metrics, pagination, dropped answers, active progress and membership',async()=>{
  const {db}=fixture(), result=await getDashboardInsights(db,'me')
  assert.deepEqual(result.coverage,{covered:1,total:2})
  assert.deepEqual(result.progress,{b:1})
  assert.deepEqual(result.customUnits,{[id]:['u1','u2']})
  const overview=await getDashboardInsights(db,'me',true)
  assert.deepEqual(overview.coverage,result.coverage)
  assert.deepEqual(overview.progress,{})
  assert.deepEqual(overview.customUnits,{})
})
test('rename only owned published custom tests, only title changes',async()=>{
  const {db,rows}=fixture()
  const before=structuredClone(rows)
  assert.deepEqual(await renameCustomTest(db,'me',rows.tests[1].id,'Forbidden'),{test:null})
  assert.deepEqual(await renameCustomTest(db,'me',rows.tests[2].id,'Forbidden'),{test:null})
  assert.equal((await renameCustomTest(db,'me',id,'New name')).test.title,'New name')
  before.tests[0].title='New name'
  assert.deepEqual(rows,before)
})
