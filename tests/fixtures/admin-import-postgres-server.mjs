// Local browser-test bridge. Executes the actual SQL migration in an isolated
// PostgreSQL WASM database; the synthetic PostgREST fixture mirrors its rows.
import http from 'node:http'
import { readFileSync,readdirSync } from 'node:fs'
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite')
const db=new PGlite()
const migration=readdirSync(new URL('../../supabase/migrations/',import.meta.url)).find(x=>x.endsWith('_admin_import_workflow.sql'))
await db.exec(readFileSync(new URL('./admin-import-schema.sql',import.meta.url),'utf8'))
await db.exec(`update units set id='40000000-0000-0000-0000-000000000001' where name='Unit 1';
update units set id='40000000-0000-0000-0000-000000000002' where name='Unit 2';
update units set id='40000000-0000-0000-0000-000000000010' where name='Unit 10';`)
await db.exec(readFileSync(new URL('../../supabase/migrations/'+migration,import.meta.url),'utf8'))
await db.exec('set role service_role')
const signatures={
 admin_import_inspect:['p_actor','p_payload','p_mode','p_premium'],
 admin_import_save:['p_actor','p_payload','p_mode','p_premium','p_approve_taxonomy','p_fingerprint','p_filename','p_warnings'],
 admin_import_publish:['p_actor','p_job'],
 admin_import_archive:['p_actor','p_test','p_archive'],
}
const tables=['admin_import_jobs','exams','passages','units','topics','subtopics','questions','question_options','question_statements','question_match_items','answers','tests','test_questions']
async function handle(req,res){
 const send=(status,data)=>{res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data))}
 try{
  if(req.url==='/ready')return send(200,{ok:true})
  if(req.url==='/state'){
   const state={};for(const t of tables)state[t]=(await db.query('select * from public.'+t)).rows
   return send(200,state)
  }
  let text='';for await(const chunk of req)text+=chunk
  const body=JSON.parse(text||'{}')
  if(req.url==='/discard'){
   const r=await db.query("update public.admin_import_jobs set status='discarded',completed_at=now() where id=$1 and actor_id=$2 and status='draft' returning id,status",[body.id,body.actor_id])
   return send(200,r.rows[0]||null)
  }
  const name=req.url.slice(5),sig=signatures[name]
  if(!req.url.startsWith('/rpc/')||!sig)return send(404,{message:'Unknown fixture RPC'})
  const args=sig.map(k=>['p_payload','p_warnings'].includes(k)?JSON.stringify(body[k]):body[k])
  const result=await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') r',args)
  return send(200,result.rows[0].r)
 }catch(e){return send(400,{message:e.message,code:e.code||'P0001'})}
}
let queue=Promise.resolve()
http.createServer((req,res)=>{queue=queue.then(()=>handle(req,res)).catch(e=>{console.error(e);res.end()})}).listen(54322,'127.0.0.1',()=>console.log('fixture PostgreSQL bridge ready'))
