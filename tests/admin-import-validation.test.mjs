import test from 'node:test'
import assert from 'node:assert/strict'
import { validateImport, normaliseUnit } from '../lib/admin/import-validation.mjs'
const q=(i=1)=>({question_code:'PAPER_Q'+i,question_number:i,question_text:'A synthetic question '+i,unit:'unit - 8',content_format:'plain',answer_status:'valid',options:['Alpha','Beta','Gamma','Delta'].map((option_text,j)=>({option_id:String(j+1),option_text})),correct_option_label:'1',difficulty:'easy',explanation:'Synthetic explanation.'})
const paper=(questions=[q()])=>({test_id:'PAPER_2026_06',test_type:'previous_year',exam_name:'UGC NET',session:'Jun',year:2026,paper:'Paper-II',total_questions:questions.length,duration_minutes:120,marks_per_question:2,negative_marking:false,questions})
test('canonical metadata and Unit 1–10, exact labels and optional classification warnings',()=>{
 const r=validateImport(paper())
 assert.deepEqual(r.errors,[])
 assert.equal(r.payload.title,'June 2026 — Paper II')
 assert.equal(r.payload.questions[0].unit,'Unit 8')
 assert.equal(r.payload.questions[0].difficulty,'easy')
 assert.equal(normaliseUnit('Unit 11'),null)
 assert.ok(r.warnings.some(x=>x.field==='topic'))
 const p=paper();p.paper='Paper II';p.shift='Shift 2'
 assert.equal(validateImport(p).payload.title,'June 2026 — Paper II (Shift 2)')
})
test('collects multiple blocking issues, without normalization concealing errors',()=>{
 const a=q(1),b=q(1);a.unit='Unit 11';a.options[1].option_text='Option 2';a.correct_option_label='X';a.content_format='match_following';b.question_text='';b.passage_id='unknown';b.answer_status='unknown'
 const r=validateImport({...paper([a,b]),total_questions:3,negative_marking:'false',duration_minutes:0,exam_date:'2026-02-30'})
 assert.ok(r.errors.length>=10)
 assert.equal(r.payload,null)
 assert.ok(r.errors.some(x=>x.question===2&&x.field==='question_code'))
})
test('dropped, passages, statements and matching are preserved; actual sample cannot be imported accidentally',()=>{
 const a=q(1),b=q(2),c=q(3)
 a.answer_status='dropped';a.passage_id='P1'
 b.content_format='statement_based';b.statements=['A synthetic statement',{label:'B',text:'Second'}]
 c.content_format='match_following';c.match_left=[{label:'A',text:'First'}];c.match_right=[{label:'I',text:'Second'}]
 const r=validateImport({...paper([a,b,c]),passages:[{passage_id:'P1',passage_text:'Synthetic passage'}]})
 assert.deepEqual(r.errors,[])
 assert.equal(r.payload.questions[0].correct_option_label,null)
 assert.equal(r.payload.questions[1].statements[0].label,'A')
 assert.equal(r.payload.questions[2].match_right[0].label,'I')
 assert.ok(r.warnings.some(x=>x.question===1&&x.field==='correct_option_label'))
 assert.ok(validateImport({...paper(),test_id:'SYNTHETIC_TEMPLATE_2027_01'}).errors.length)
})
test('invalid payload types, unsupported test types and invalid difficulty fail closed',()=>{
 for(const invalid of [null,[],{},'abc',{...paper(),test_type:'custom'},{...paper(),questions:[{...q(),difficulty:'impossible'}]}])assert.ok(validateImport(invalid).errors.length)
})
