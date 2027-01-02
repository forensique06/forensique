import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase/admin'
import { validateImport, MAX_IMPORT_BYTES } from '@/lib/admin/import-validation.mjs'
import { requireRows } from '@/lib/tests/pagination.mjs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const json = (data,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}})
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function adminContext(request) {
  const token=request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1]
  if(!token)return {error:json({error:'Not authenticated'},401)}
  const db=getSupabaseAdmin()
  const {data,error}=await db.auth.getUser(token)
  if(error||!data?.user)return {error:json({error:'Not authenticated'},401)}
  const {data:profile,error:profileError}=await db.from('profiles').select('role').eq('id',data.user.id).maybeSingle()
  if(profileError)throw profileError
  if(profile?.role!=='admin')return {error:json({error:'Admin only'},403)}
  return {db,actor:data.user.id}
}
async function rpc(db,name,args) {
  const {data,error}=await db.rpc(name,args)
  if(error)throw error
  if(!data)throw Error('Empty import response')
  return data
}
const rpcError=e=>{
  if(e.code==='42501')return json({error:'Admin only'},403)
  if(e.code==='P0001')return json({error:e.message},409)
  if(['55P03','57014','40P01','40001'].includes(e.code))return json({error:'The database is busy. Nothing was partially published; retry the draft or check history.'},503)
  console.error('Admin import operation failed',e.code||'unknown',e.message)
  return json({error:'Import operation could not complete. No partial publication is committed; check history before retrying.'},500)
}

export async function GET(request) {
  try{
    const ctx=await adminContext(request);if(ctx.error)return ctx.error
    const {db,actor}=ctx
    const [history,tests]=await Promise.all([
      requireRows(()=>db.from('admin_import_jobs').select('id,actor_id,created_at,completed_at,status,mode,filename,test_id,title,premium,result').eq('actor_id',actor).order('created_at',{ascending:false}).order('id'),100),
      requireRows(()=>db.from('tests').select('id,test_id,title,total_questions,duration_minutes,is_premium,status,test_type').eq('is_user_generated',false).order('title').order('id'),100)
    ])
    return json({history,tests})
  }catch(e){return rpcError(e)}
}
export async function POST(request) {
  try{
    const ctx=await adminContext(request);if(ctx.error)return ctx.error
    const {db,actor}=ctx
    // Bound payload before parsing, including requests without Content-Length.
    if(Number(request.headers.get('content-length')||0)>MAX_IMPORT_BYTES+65536)return json({error:'JSON file is too large.'},413)
    const reader=request.body?.getReader()
    if(!reader)return json({error:'Missing JSON body.'},400)
    const decoder=new TextDecoder();let size=0,text=''
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_IMPORT_BYTES+65536){await reader.cancel();return json({error:'JSON file is too large.'},413)}text+=decoder.decode(value,{stream:true})}
    text+=decoder.decode();let body
    try{body=JSON.parse(text)}catch{return json({error:'Invalid JSON.'},400)}
    if(!body||typeof body!=='object'||Array.isArray(body))return json({error:'Expected a JSON object.'},400)
    // Retain the old endpoint as read-only validation for legacy raw uploads.
    const action=body.action||'validate'
    if(action==='validate'||action==='save'){
      const raw=body.action?body.payload:body,mode=body.mode||'new',premium=body.premium??true
      if(!['new','update'].includes(mode)||typeof premium!=='boolean')return json({error:'Choose a valid import mode and access tier.'},400)
      const validated=validateImport(raw)
      if(validated.errors.length)return json({error:'Validation failed. No changes were made.',errors:validated.errors,warnings:validated.warnings},400)
      const args={p_actor:actor,p_payload:validated.payload,p_mode:mode,p_premium:premium}
      if(action==='validate'){
        const plan=await rpc(db,'admin_import_inspect',args)
        return json({ok:plan.report.conflicts.length===0,payload:validated.payload,warnings:validated.warnings,...plan})
      }
      if(typeof body.fingerprint!=='string'||!/^([0-9a-f]{32})$/.test(body.fingerprint))return json({error:'Validate before saving a draft.'},400)
      const job=await rpc(db,'admin_import_save',{...args,p_approve_taxonomy:body.approve_taxonomy===true,p_fingerprint:body.fingerprint,p_filename:typeof body.filename==='string'?body.filename:'pasted.json',p_warnings:validated.warnings})
      return json({ok:true,...job})
    }
    if(action==='archive'||action==='restore'){
      if(!UUID.test(body.test_id||'')||body.confirm!==true)return json({error:'Explicit confirmation and a valid test ID are required.'},400)
      return json(await rpc(db,'admin_import_archive',{p_actor:actor,p_test:body.test_id,p_archive:action==='archive'}))
    }
    if(!['publish','details','backup','discard'].includes(action)||!UUID.test(body.job_id||''))return json({error:'Invalid import action or draft ID.'},400)
    if(action==='publish'){
      if(body.confirm!==true)return json({error:'Explicit publication confirmation required.'},400)
      return json(await rpc(db,'admin_import_publish',{p_actor:actor,p_job:body.job_id}))
    }
    if(action==='discard'){
      if(body.confirm!==true)return json({error:'Explicit discard confirmation required.'},400)
      const {data,error}=await db.from('admin_import_jobs').update({status:'discarded',completed_at:new Date().toISOString()}).eq('id',body.job_id).eq('actor_id',actor).eq('status','draft').select('id,status').maybeSingle()
      if(error)throw error
      return data?json({ok:true,...data}):json({error:'Draft not found or no longer editable.'},409)
    }
    const fields=action==='backup'?'id,test_id,title,status,backup,result,completed_at':'id,status,mode,filename,premium,payload,report,result,created_at,title,test_id'
    const {data,error}=await db.from('admin_import_jobs').select(fields).eq('id',body.job_id).eq('actor_id',actor).maybeSingle()
    if(error)throw error
    if(!data)return json({error:'Import record not found.'},404)
    if(action==='backup'&&!data.backup)return json({error:'No committed recovery snapshot is available.'},409)
    return json(data)
  }catch(e){return rpcError(e)}
}
