// Server-side only. Derive the exact practice membership from an owned,
// submitted attempt. No arbitrary question IDs, client scores or entitlement bypass.
import { loadReviewManifest,joinReviewItems,canPractiseIncorrect } from './result-review.mjs'
import { loadAttemptResponses } from './load-test.mjs'
import { requireRows,writeBatches } from './pagination.mjs'
import { customTestScope,customTestTitle } from './custom-test-title.mjs'

export class PracticeError extends Error {
  constructor(message,status=400){super(message);this.status=status}
}
export async function createIncorrectPractice({db,userId,attemptId,expectedCount,entitlement,testKey}) {
  if(!userId)throw new PracticeError('Not authenticated',401)
  if(typeof attemptId!=='string'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(attemptId)))throw new PracticeError('Invalid attempt ID.')
  if(!Number.isSafeInteger(expectedCount)||expectedCount<1)throw new PracticeError('No eligible incorrect questions.')
  const {data:at,error:aErr}=await db.from('test_attempts').select('id,user_id,test_id,status').eq('id',attemptId).eq('user_id',userId).maybeSingle()
  if(aErr)throw aErr
  if(!at||at.user_id!==userId)throw new PracticeError('Attempt not found or not accessible.',404)
  if(!['submitted','auto_submitted'].includes(at.status))throw new PracticeError('Submit the source attempt first.',409)
  const {data:source,error:tErr}=await db.from('tests').select('id,created_by,is_user_generated,status,total_questions').eq('id',at.test_id).maybeSingle()
  if(tErr)throw tErr
  if(!source||source.status!=='published'||(source.is_user_generated&&source.created_by!==userId))throw new PracticeError('Source test is not available.',403)
  const [sourceAccess,customAccess]=await Promise.all([entitlement(userId,source.id),entitlement(userId,'custom')])
  if(!sourceAccess?.allowed||!customAccess?.allowed)throw new PracticeError(customAccess?.reason||sourceAccess?.reason||'An active Test Series subscription is required.',403)
  const [members,responses,units]=await Promise.all([
    loadReviewManifest(db,source.id,source.total_questions),loadAttemptResponses(db,attemptId),
    requireRows(()=>db.from('units').select('id,name,sort_order').order('sort_order').order('id'))
  ])
  const chosen=joinReviewItems(members,responses).filter(canPractiseIncorrect)
  if(chosen.length!==expectedCount)throw new PracticeError('The eligible question list changed. Refresh the results and try again.',409)
  // Preserve actual source order; the practice contains exactly these questions.
  const unitIds=[...new Set(chosen.map(q=>q.unit_id).filter(Boolean))]
  const scope=unitIds.length ? customTestScope(unitIds,units) : 'Unclassified units'
  const {data:test,error}=await db.from('tests').insert({
    test_id:testKey,title:'Incorrect practice · '+customTestTitle(scope,chosen.length),
    test_type:'custom',paper_range:null,total_questions:chosen.length,duration_minutes:Math.max(10,chosen.length),
    marks_per_question:2,negative_marking:false,is_premium:true,is_user_generated:true,created_by:userId,status:'published',
  }).select().single()
  if(error)throw error
  if(!test?.id)throw new Error('Practice test creation failed.')
  const rows=chosen.map((q,i)=>({test_id:test.id,question_id:q.id,sequence_number:i+1}))
  try{
    const {error:membershipError}=await writeBatches(rows,batch=>db.from('test_questions').insert(batch))
    if(membershipError)throw membershipError
  }catch(e){
    // Roll back only the newly created test, never the source or its responses.
    const {error:cleanupError}=await db.from('tests').delete().eq('id',test.id).eq('created_by',userId)
    if(cleanupError)throw new Error('Practice creation did not finish. Contact support before retrying.')
    throw e
  }
  return {ok:true,test_uuid:test.id,total:chosen.length}
}
