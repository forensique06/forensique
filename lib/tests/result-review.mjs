// Read-only result interpretation. Never change stored scores or evaluate the
// current answer key as if it were the historical answer key.
import { requireRows, assertCompleteTest } from './pagination.mjs'
import { validateManifestResponses } from './load-test.mjs'

export const REVIEW_OUTCOMES = ['correct','incorrect','unattempted','bonus','not_scored']
export const REVIEW_LABELS = { correct:'Correct',incorrect:'Incorrect',unattempted:'Unattempted',bonus:'Dropped / bonus',not_scored:'Not scored' }
export const isSelected = response => response?.selected_option_id != null
export const isMarked = response => ['marked_for_review','answered_and_marked'].includes(response?.status)

export function resultOutcome(question,response,submittedAt=null) {
  // Stored is_correct is authoritative. A credited, unselected question must
  // be bonus credit under finalize_attempt, including if its key was revised.
  const revisedAfter = submittedAt && question?.revised_at && Date.parse(question.revised_at)>Date.parse(submittedAt)
  if (response?.is_correct === true) return (question?.answer_status === 'dropped' && !revisedAfter) || !isSelected(response) ? 'bonus' : 'correct'
  if (response?.is_correct === false) return 'incorrect'
  return isSelected(response) ? 'not_scored' : 'unattempted'
}

export function canPractiseIncorrect(item) {
  return item.outcome === 'incorrect' && item.status === 'published' && item.answer_status !== 'dropped'
}

// A bounded lightweight foreign-key join, not the large content/options/answers
// join that previously timed out. RLS remains in place in the browser.
export async function loadReviewManifest(db,testId,expected) {
  const rows = await requireRows(() => db.from('test_questions')
    .select('question_id,sequence_number,questions(id,unit_id,topic_id,subtopic_id,exam_id,content_format,answer_status,status,revised_at)')
    .eq('test_id',testId).order('sequence_number').order('question_id'),100)
  assertCompleteTest(rows,expected)
  if (rows.some(row => !row.questions || row.questions.id !== row.question_id)) throw new Error('Some review questions are unavailable. Please retry.')
  return rows.map(row => ({...row.questions,id:row.question_id,sequence_number:row.sequence_number}))
}

export async function loadReviewCatalogue(db) {
  const [units,topics,subtopics,exams] = await Promise.all([
    requireRows(()=>db.from('units').select('id,name,sort_order').order('id')),
    requireRows(()=>db.from('topics').select('id,name,unit_id').order('id')),
    requireRows(()=>db.from('subtopics').select('id,name').order('id')),
    requireRows(()=>db.from('exams').select('id,year').order('id')),
  ])
  const byId = rows=>new Map(rows.map(row=>[row.id,row]))
  return {units:byId(units),topics:byId(topics),subtopics:byId(subtopics),exams:byId(exams)}
}

export function joinReviewItems(members,responses,catalogue={},submittedAt=null) {
  validateManifestResponses(members,responses)
  const byQuestion = new Map(responses.map(response=>[response.question_id,response]))
  return members.map(q=>{
    const response=byQuestion.get(q.id)
    const unit=catalogue.units?.get(q.unit_id)
    return {...q,response,outcome:resultOutcome(q,response,submittedAt),
      unit_name:unit?.name||null,unit_order:unit?.sort_order??null,
      topic_name:catalogue.topics?.get(q.topic_id)?.name||null,
      subtopic_name:catalogue.subtopics?.get(q.subtopic_id)?.name||null,
      exam_year:catalogue.exams?.get(q.exam_id)?.year??null}
  })
}

export function summarizeReview(items) {
  const counts=Object.fromEntries(REVIEW_OUTCOMES.map(k=>[k,0]))
  let selected=0,marked=0,practisable=0,awarded=0,penalized=0
  for(const item of items){
    counts[item.outcome]++
    if(isSelected(item.response)) selected++
    if(isMarked(item.response)) marked++
    if(canPractiseIncorrect(item)) practisable++
    if(item.response?.is_correct===true) awarded++
    if(item.response?.is_correct===false) penalized++
  }
  const graded=counts.correct+counts.incorrect
  return {total:items.length,counts,selected,marked,practisable,awarded,penalized,graded,
    answerAccuracy:graded ? Math.round(counts.correct/graded*100) : null}
}

export function recordedAccuracy(attempt) {
  const correct=Number(attempt?.correct_count??0),incorrect=Number(attempt?.incorrect_count??0)
  return correct+incorrect ? Math.round(correct/(correct+incorrect)*100) : 0
}
export function recordedScoreFor(stats,test) {
  const marks=Number(test?.marks_per_question??2)
  if(!Number.isFinite(marks))return null
  return stats.awarded*marks - stats.penalized*(test?.negative_marking ? marks/2 : 0)
}
export function matchesRecordedScore(stats,attempt,test) {
  const computed=recordedScoreFor(stats,test)
  return computed!==null && attempt?.score!=null && Math.abs(computed-Number(attempt.score))<0.000001 &&
    stats.awarded===Number(attempt.correct_count) &&
    stats.penalized===Number(attempt.incorrect_count) &&
    stats.total-stats.awarded-stats.penalized===Number(attempt.unattempted_count)
}

export function buildUnitPerformance(items,test) {
  const groups=new Map()
  for(const item of items){
    const key=item.unit_id||''
    if(!groups.has(key))groups.set(key,{id:key,name:item.unit_name||'Unclassified unit',order:item.unit_order??Number.MAX_SAFE_INTEGER,items:[],topics:new Map()})
    const u=groups.get(key);u.items.push(item)
    const topic=item.topic_id||''
    if(!u.topics.has(topic))u.topics.set(topic,{id:topic,name:item.topic_name||'Unclassified topic',items:[]})
    u.topics.get(topic).items.push(item)
  }
  const statsFor=group=>{const stats=summarizeReview(group.items);return {id:group.id,name:group.name,...stats,score:recordedScoreFor(stats,test)}}
  return [...groups.values()].sort((a,b)=>a.order-b.order||a.name.localeCompare(b.name,'en',{numeric:true})).map(u=>({...statsFor(u),topics:[...u.topics.values()].sort((a,b)=>a.name.localeCompare(b.name)).map(statsFor)}))
}

export const EMPTY_REVIEW_FILTERS={outcome:'all',unit:'all',topic:'all',year:'all',type:'all'}
export function filterReview(items,filters,bookmarks={}) {
  return items.filter(item=>{
    const status=filters.outcome
    if(status==='bookmarked'&&!bookmarks[item.id])return false
    if(status==='marked'&&!isMarked(item.response))return false
    if(REVIEW_OUTCOMES.includes(status)&&item.outcome!==status)return false
    if(filters.unit!=='all' && (item.unit_id||'')!==filters.unit)return false
    if(filters.topic!=='all' && (item.topic_id||'')!==filters.topic)return false
    if(filters.year!=='all' && String(item.exam_year??'')!==filters.year)return false
    if(filters.type!=='all' && (item.content_format||'')!==filters.type)return false
    return true
  })
}
export function reviewFilterCounts(items,bookmarks={}) {
  const s=summarizeReview(items)
  return {all:s.total,...s.counts,marked:s.marked,bookmarked:items.filter(item=>bookmarks[item.id]).length}
}
export function reviewNavigation(items,number,pageSize) {
  if(!/^\d+$/.test(String(number).trim()))return null
  const index=items.findIndex(q=>q.sequence_number===Number(number))
  return index<0?null:{index,page:Math.floor(index/pageSize),id:items[index].id}
}
export function timeBreakdown(attempt,test,selected) {
  const allotted=Number(test?.duration_minutes)*60
  const elapsed=attempt?.time_taken_seconds==null?null:Number(attempt.time_taken_seconds)
  const valid=Number.isFinite(elapsed)&&elapsed>=0
  return {allotted:Number.isFinite(allotted)&&allotted>0?allotted:null,
    elapsed:valid?elapsed:null,
    remaining:valid&&Number.isFinite(allotted)&&allotted>0?Math.max(0,allotted-elapsed):null,
    utilisation:valid&&allotted>0?Math.round(elapsed/allotted*1000)/10:null,
    average:valid&&selected>0?Math.round(elapsed/selected):null}
}
