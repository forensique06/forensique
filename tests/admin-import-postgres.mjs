// Run with PGLITE_MODULE pointing to an installed @electric-sql/pglite module,
// or npm install --no-save @electric-sql/pglite in a disposable test workspace.
// This executes the actual migration and the original scoring function against
// PostgreSQL WASM with the production column/constraint definitions and synthetic data.
import assert from 'node:assert/strict'
import { readFileSync,readdirSync } from 'node:fs'
import { validateImport } from '../lib/admin/import-validation.mjs'
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite')
const db=new PGlite()
const admin='10000000-0000-0000-0000-000000000001',student='10000000-0000-0000-0000-000000000002'
const migration=readdirSync(new URL('../supabase/migrations/',import.meta.url)).find(x=>x.endsWith('_admin_import_workflow.sql'))
const sql=(q,args=[])=>db.query(q,args)
const rpc=async(name,args)=>(await sql('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') r',args)).rows[0].r
const q=(id,i,extra={})=>({question_code:id+'_Q'+i,question_number:i,question_text:'Synthetic question '+i,unit:'Unit 1',topic:'Topic '+id,subtopic:'Synthetic subtopic',content_format:'plain',answer_status:'valid',options:['Alpha','Beta','Gamma','Delta'].map((option_text,j)=>({option_id:String(j+1),option_text})),correct_option_label:'1',difficulty:'easy',explanation:'Synthetic explanation.',...extra})
const paper=(id,month,questions)=>({test_id:id,test_type:'previous_year',exam_name:'UGC NET',session:month,year:2026,paper:'Paper-II',total_questions:questions.length,duration_minutes:120,marks_per_question:2,negative_marking:true,questions})
const normal=raw=>{const v=validateImport(raw);assert.deepEqual(v.errors,[]);return v.payload}
const inspect=(p,m='new',premium=true,actor=admin)=>rpc('admin_import_inspect',[actor,JSON.stringify(p),m,premium])
const save=(p,mode,rep,approve=true,premium=true)=>rpc('admin_import_save',[admin,JSON.stringify(p),mode,premium,approve,rep.fingerprint,'fixture.json','[]'])
const publish=id=>rpc('admin_import_publish',[admin,id])
const archive=(id,flag)=>rpc('admin_import_archive',[admin,id,flag])
async function draft(p,m='new',premium=true){const rep=await inspect(p,m,premium);assert.deepEqual(rep.report.conflicts,[]);return save(p,m,rep,true,premium)}
const tables=['exams','units','topics','subtopics','passages','questions','question_options','question_statements','question_match_items','answers','tests','test_questions','test_attempts','attempt_responses','practice_attempts','profiles']
async function snapshot(){const rows={};for(const t of tables)rows[t]=(await sql('select md5(coalesce(string_agg(md5(to_jsonb(t)::text),\'\' order by md5(to_jsonb(t)::text)),\'\')) hash,count(*) n from public.'+t+' t')).rows[0];return rows}
try{
 await db.exec(readFileSync(new URL('./fixtures/admin-import-schema.sql',import.meta.url),'utf8'))
 const pre=await snapshot()
 await db.exec(readFileSync(new URL('../supabase/migrations/'+migration,import.meta.url),'utf8'))
 assert.deepEqual(await snapshot(),pre)
 // No anon/authenticated table or function privileges; direct student actor rejected.
 const grants=(await sql("select has_table_privilege('authenticated','public.admin_import_jobs','SELECT') a,has_table_privilege('anon','public.admin_import_jobs','SELECT') b,has_function_privilege('authenticated','public.admin_import_publish(uuid,uuid)','EXECUTE') c,has_function_privilege('anon','public.admin_import_inspect(uuid,jsonb,text,boolean)','EXECUTE') d,has_function_privilege('service_role','public.admin_import_publish(uuid,uuid)','EXECUTE') e")).rows[0]
 assert.deepEqual(grants,{a:false,b:false,c:false,d:false,e:true})
 const raw={...paper('FIXTURE_A','June',[q('FIXTURE_A',1),q('FIXTURE_A',2,{content_format:'statement_based',statements:[{label:'A',text:'Synthetic statement'}]}),q('FIXTURE_A',3,{answer_status:'dropped',correct_option_label:null,passage_id:'P1'}),q('FIXTURE_A',4,{content_format:'match_following',match_left:[{label:'A',text:'Synthetic left'}],match_right:[{label:'I',text:'Synthetic right'}]})]),passages:[{passage_id:'P1',passage_text:'Synthetic passage'}]}
 const p=normal(raw)
 await assert.rejects(inspect(p,'new',true,student),/Administrator access/)
 await db.exec('set role service_role')
 const rep=await inspect(p);assert.equal(rep.report.new,4);assert.equal(rep.report.new_taxonomy.length,2);assert.deepEqual(await snapshot(),pre)
 await assert.rejects(save(p,'new',rep,false),/Approve/)
 const job=await save(p,'new',rep)
 assert.deepEqual(await snapshot(),pre)
 assert.equal((await save(p,'new',rep)).id,job.id)
 // Force a database failure after inserts have already executed.
 await db.exec('reset role')
 await db.exec("create function public.fixture_fail_answer() returns trigger language plpgsql as $$ begin raise exception 'injected failure'; end $$; create trigger fixture_fail_answer before insert on public.answers for each row execute function public.fixture_fail_answer();")
 await db.exec('set role service_role')
 await assert.rejects(publish(job.id),/injected failure/)
 assert.deepEqual(await snapshot(),pre)
 assert.equal((await sql('select status from public.admin_import_jobs where id=$1',[job.id])).rows[0].status,'draft')
 await db.exec('reset role; drop trigger fixture_fail_answer on public.answers; drop function public.fixture_fail_answer(); set role service_role')
 const result=await publish(job.id);assert.equal(result.counts.inserted,4);assert.equal(result.counts.dropped,1);assert.equal(result.test.title,'June 2026 — Paper II')
 const after=await snapshot()
 assert.deepEqual(await publish(job.id),result);assert.deepEqual(await snapshot(),after)
 const same=await inspect(p,'update');assert.equal(same.report.unchanged,4);assert.deepEqual(same.report.conflicts,[])
 const j2=await save(p,'update',same);const res2=await publish(j2.id);assert.equal(res2.test.id,result.test.id);assert.equal(res2.counts.updated,0);assert.deepEqual(await snapshot(),after)
 const duplicate=await inspect(p);assert.ok(duplicate.report.conflicts.length)
 const other=normal({...raw,test_id:'FIXTURE_B',session:'August'})
 assert.ok((await inspect(other)).report.conflicts.some(x=>x.includes('question ID')))
 // Unattempted update: edit a key, preserve option/question IDs, unlink only.
 const ids=(await sql("select id,question_code from public.questions order by question_code")).rows
 const options=(await sql("select id,option_id from public.question_options where question_id=$1 order by option_id",[ids[0].id])).rows
 const altered=normal({...raw,questions:raw.questions.slice(0,3).map((x,i)=>i===0?{...x,correct_option_label:'2'}:x),total_questions:3})
 const j3=await draft(altered,'update');const r3=await publish(j3.id);assert.equal(r3.counts.updated,1);assert.equal(r3.counts.unlinked,1)
 assert.equal((await sql("select count(*) n from public.questions")).rows[0].n,4)
 assert.deepEqual((await sql("select id,option_id from public.question_options where question_id=$1 order by option_id",[ids[0].id])).rows,options)
 assert.equal((await sql('select answer_key_version from public.questions where id=$1',[ids[0].id])).rows[0].answer_key_version,2)
 const recover=(await sql('select backup from public.admin_import_jobs where id=$1',[j3.id])).rows[0].backup
 assert.equal(recover.test.total_questions,4);assert.equal(recover.answers.length,4)
 // Create second 4-question paper for actual scoring, with unchanged production scorer.
 const b=normal({...paper('FIXTURE_SCORE','September',[q('FIXTURE_SCORE',1),q('FIXTURE_SCORE',2),q('FIXTURE_SCORE',3,{answer_status:'dropped',correct_option_label:null}),q('FIXTURE_SCORE',4)]),negative_marking:true})
 const j4=await draft(b),r4=await publish(j4.id),testId=r4.test.id
 const changed=structuredClone(b);changed.questions[0].question_text='Revised synthetic question'
 const stale=await draft(changed,'update')
 const attempt=(await sql("insert into public.test_attempts(user_id,test_id,status) values($1,$2,'in_progress') returning id",[student,testId])).rows[0].id
 const member=(await sql('select question_id,sequence_number from public.test_questions where test_id=$1 order by sequence_number',[testId])).rows
 for(const row of member)await sql('insert into public.attempt_responses(attempt_id,question_id,selected_option_id) values($1,$2,$3)',[attempt,row.question_id,({1:'1',2:'2'})[row.sequence_number]||null])
 const beforeStale=await snapshot()
 await assert.rejects(publish(stale.id),/changed since validation/)
 assert.deepEqual(await snapshot(),beforeStale)
 assert.ok((await inspect(changed,'update')).report.conflicts.length)
 await assert.rejects(archive(testId,true),/Active attempts/)
 await sql("select set_config('request.jwt.claim.sub',$1,false)",[student])
 const score=await rpc('finalize_attempt',[attempt,false])
 assert.equal(Number(score.score),3);assert.equal(score.correct,2);assert.equal(score.incorrect,1);assert.equal(score.unattempted,1)
 const submitted=await snapshot()
 const archived=await archive(testId,true);assert.equal(archived.status,'archived')
 await assert.rejects(sql("insert into public.test_attempts(user_id,test_id,status) values($1,$2,'in_progress')",[student,testId]),/archived/)
 assert.equal((await archive(testId,false)).status,'published')
 assert.deepEqual(await snapshot(),submitted)
 // Shared custom membership blocks direct changes even without an attempt.
 const custom=(await sql("insert into public.tests(test_id,title,test_type,total_questions,duration_minutes,is_user_generated,created_by,status) values('CUSTOM_FIXTURE','Custom fixture','custom',1,10,true,$1,'published') returning id",[student])).rows[0].id
 await sql('insert into public.test_questions(test_id,question_id,sequence_number) values($1,$2,1)',[custom,ids[0].id])
 const proposed=structuredClone(altered);proposed.questions[0].question_text='A different synthetic question'
 const conflict=await inspect(proposed,'update');assert.ok(conflict.report.conflicts.some(x=>x.includes('another test')))
 const stable=await snapshot()
 await assert.rejects(save(proposed,'update',conflict),/Resolve conflicts/)
 assert.deepEqual(await snapshot(),stable)
 // Taxonomy case variants cannot silently create a duplicate.
 const casePaper=normal(paper('CASE_FIXTURE','April',[q('CASE_FIXTURE',1,{topic:'topic fixture_a'})]))
 assert.ok((await inspect(casePaper)).report.conflicts.some(x=>x.includes('case/spacing')))
 // Full-size paper with options, all rows atomically published and ordered.
 const large=normal(paper('LARGE_FIXTURE','December',Array.from({length:150},(_,i)=>q('LARGE_FIXTURE',i+1))))
 const largeJob=await draft(large)
 const largeResult=await publish(largeJob.id);assert.equal(largeResult.counts.inserted,150)
 assert.equal((await sql('select count(*) n,max(sequence_number) last from public.test_questions where test_id=$1',[largeResult.test.id])).rows[0].n,150)
 console.log('PASS actual PostgreSQL migration: private grants, non-admin rejection, read-only preview, approval, draft/idempotency, injected transactional rollback, exact no-op reimport, safe updates/unlink, recovery snapshot, stale/attempt/shared conflict blocking, unchanged scoring (including dropped and negative), archive/restore, 150-question publish.')
} catch(e){console.error(e.message,e.code,e.where,e.detail);process.exitCode=1}finally{await db.close()}
