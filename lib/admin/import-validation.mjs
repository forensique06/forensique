import { importedTestTitle } from '../tests/regular-test-title.mjs'

export const MAX_IMPORT_BYTES = 2_000_000
export const MAX_IMPORT_QUESTIONS = 3375
const formats = new Set(['plain','statement_based','arrangement','match_following'])
const types = new Set(['previous_year','topic_wise','full_mock'])
const text = v => typeof v==='string' ? v.trim() : ''
const labels = ['1','2','3','4']
const placeholder = /^Question\s+\d+(?:\s+as extracted from|\s+based on Passage)/i
const codePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,159}$/
export const normaliseUnit = value => {
  const match = /^unit\s*[-–—:]?\s*(\d{1,2})$/i.exec(text(value))
  const n = match ? Number(match[1]) : 0
  return n>=1&&n<=10 ? 'Unit '+n : null
}
function dateValid(value) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false
  const d=new Date(value+'T00:00:00Z')
  return !Number.isNaN(+d)&&d.toISOString().slice(0,10)===value
}
// Pure, deterministic validation. Never writes or silently changes a key.
export function validateImport(raw) {
  const errors=[],warnings=[]
  const err=(field,message,question=null)=>errors.push({field,message,question})
  const warn=(field,message,question=null)=>warnings.push({field,message,question})
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return {errors:[{field:'file',message:'Expected a JSON object.'}],warnings,payload:null}
  if(new TextEncoder().encode(JSON.stringify(raw)).length>MAX_IMPORT_BYTES)err('file','JSON exceeds the 2 MB import limit.')
  const id=text(raw.test_id),type=text(raw.test_type),examName=text(raw.exam_name)||'UGC NET'
  if(/^SYNTHETIC_TEMPLATE/i.test(id))err('test_id','Replace the synthetic template ID before validation.')
  if(!codePattern.test(id))err('test_id','Use a unique test ID containing letters, numbers, periods, underscores or hyphens.')
  if(!types.has(type))err('test_type','Use previous_year, topic_wise or full_mock. Custom tests are created by students.')
  const sourceQuestions=Array.isArray(raw.questions)?raw.questions:[]
  const count=Number(raw.total_questions)
  if(!Number.isSafeInteger(count)||count<1||count>MAX_IMPORT_QUESTIONS||sourceQuestions.length!==count)err('total_questions','Declared question count must match the file (1–'+MAX_IMPORT_QUESTIONS+').')
  const duration=Number(raw.duration_minutes),marks=raw.marks_per_question==null?2:Number(raw.marks_per_question)
  if(!Number.isInteger(duration)||duration<1||duration>100000)err('duration_minutes','Duration must be a positive whole number of minutes.')
  if(!Number.isFinite(marks)||marks<=0||marks>1000)err('marks_per_question','Marks must be a positive number, no greater than 1,000.')
  if(raw.negative_marking!=null&&typeof raw.negative_marking!=='boolean')err('negative_marking','Use true or false.')
  if(raw.exam_date!=null&&raw.exam_date!==''&&!dateValid(String(raw.exam_date)))err('exam_date','Use a valid YYYY-MM-DD date.')
  let title='',year=raw.year==null||raw.year===''?null:Number(raw.year),session=text(raw.session)||null,paper=text(raw.paper)||'Paper II'
  try {
    title=importedTestTitle({...raw,test_id:id,test_type:type,exam_name:examName})
    if(type==='previous_year'){
      const match=/^(\w+) (\d{4}) — (.+)$/.exec(title)
      if(!match)throw Error('Invalid exam title.')
      session=match[1];year=Number(match[2]);paper=match[3]
    }
  }catch(e){err('exam',e.message)}
  if(year!==null&&(!Number.isInteger(year)||year<1000||year>9999))err('year','Use a four-digit year.')
  if(raw.exam_date&&year&&Number(String(raw.exam_date).slice(0,4))!==year)warn('exam_date','Exam date year differs from session year; verify the official session.')
  const sourcePassages=Array.isArray(raw.passages)?raw.passages:[]
  if(raw.passages!=null&&!Array.isArray(raw.passages))err('passages','Passages must be an array.')
  const passageCodes=new Set(),passages=[]
  for(const p of sourcePassages){
    const code=text(p?.passage_id),body=text(p?.passage_text)
    if(!codePattern.test(code)||passageCodes.has(code))err('passages','Missing, invalid or duplicate passage ID: '+(code||'(empty)'))
    if(!body)err('passages','Passage '+code+' has no text.')
    passageCodes.add(code);passages.push({passage_id:code,passage_label:text(p?.passage_label)||null,passage_text:body})
  }
  const seenCodes=new Set(),seenNumbers=new Set(),usedPassages=new Set()
  const questions=sourceQuestions.slice(0,MAX_IMPORT_QUESTIONS).map((q,index)=>{
    q=q&&typeof q==='object'&&!Array.isArray(q)?q:{}
    const question=index+1,code=text(q.question_code),body=text(q.question_text)
    const E=(f,m)=>err(f,m,question),W=(f,m)=>warn(f,m,question)
    if(!codePattern.test(code)||seenCodes.has(code))E('question_code','Missing, invalid or duplicate question code: '+(code||'(empty)'))
    seenCodes.add(code)
    const suffix=code.match(/(\d+)$/)
    const number=q.question_number==null?(suffix?Number(suffix[1]):question):Number(q.question_number)
    if(!Number.isSafeInteger(number)||number<1||number>2147483647||seenNumbers.has(number))E('question_number','Question number must be a unique positive integer.')
    seenNumbers.add(number)
    if(!body||placeholder.test(body)||/^Synthetic template:/i.test(body))E('question_text','Question text is missing or placeholder content.')
    const inputOptions=Array.isArray(q.options)?q.options:[]
    const options=inputOptions.map(o=>({option_id:String(o?.option_id??''),option_text:text(o?.option_text)})).sort((a,b)=>a.option_id.localeCompare(b.option_id))
    if(options.length!==4||!labels.every((label,i)=>options[i]?.option_id===label))E('options','Exactly four options labelled 1, 2, 3 and 4 are required.')
    for(const o of options)if(!o.option_text||/^Option\s+[1-4]$/i.test(o.option_text))E('options','Option '+o.option_id+' is empty or a placeholder.')
    if(new Set(options.map(o=>o.option_text.toLowerCase())).size<options.length)W('options','Duplicate option text; verify the source paper.')
    const answerStatus=q.answer_status??'valid',selected=q.correct_option_label==null?null:String(q.correct_option_label)
    if(!['valid','dropped'].includes(answerStatus))E('answer_status','Use valid or dropped.')
    if(answerStatus==='valid'&&!labels.includes(selected))E('correct_option_label','Valid questions require a correct option label from 1–4.')
    if(answerStatus==='dropped'&&selected)W('correct_option_label','Dropped question: the supplied key will be stored as null, using existing bonus scoring.')
    const format=q.content_format??'plain'
    if(!formats.has(format))E('content_format','Unsupported question format.')
    function list(field) {
      if(q[field]!=null&&!Array.isArray(q[field]))E(field,'Expected an array.')
      const used=new Set()
      return (Array.isArray(q[field])?q[field]:[]).map((item,i)=>{
        const fallback=String.fromCharCode(65+i)
        const label=typeof item==='string'?fallback:text(item?.label)||fallback
        const t=typeof item==='string'?text(item):text(item?.text)
        if(!t||used.has(label))E(field,'Missing text or duplicate label: '+label)
        used.add(label);return {label,text:t}
      })
    }
    const statements=list('statements'),left=list('match_left'),right=list('match_right')
    if(['statement_based','arrangement'].includes(format)&&!statements.length)E('statements','This question format requires statements.')
    if(format==='match_following'&&(!left.length||!right.length))E('match_items','Matching questions require both lists.')
    if(format!=='match_following'&&(left.length||right.length))W('match_items','Matching lists accompany a different format; check the preview.')
    const passage=text(q.passage_id)||null
    if(passage&&!passageCodes.has(passage))E('passage_id','Referenced passage is not present in the file.')
    if(passage)usedPassages.add(passage)
    const unit=normaliseUnit(q.unit),topic=text(q.topic)||null,subtopic=text(q.subtopic)||null
    if(!unit)E('unit','Choose an existing Unit 1 through Unit 10.')
    if(topic&&!unit)E('topic','Topic requires a valid unit.')
    if(subtopic&&!topic)E('subtopic','Subtopic requires a topic.')
    if(!topic)W('topic','No topic supplied.')
    if(!subtopic)W('subtopic','No subtopic supplied.')
    if(!text(q.explanation))W('explanation','No explanation supplied.')
    if(q.is_negative_framing!=null&&typeof q.is_negative_framing!=='boolean')E('is_negative_framing','Use true or false.')
    const difficulty=q.difficulty==null||q.difficulty===''?null:text(q.difficulty).toLowerCase()
    if(difficulty&&!['easy','medium','hard'].includes(difficulty))E('difficulty','Use easy, medium or hard.')
    if(!difficulty)W('difficulty','Existing difficulty will be preserved; new questions default to medium.')
    return {question_code:code,question_number:number,question_text:body,content_format:format,answer_status:answerStatus,
      correct_option_label:answerStatus==='dropped'?null:selected,options,statements,match_left:left,match_right:right,passage_id:passage,unit,topic,subtopic,
      explanation:text(q.explanation)||null,difficulty,is_negative_framing:q.is_negative_framing===true}
  })
  for(const p of passages)if(!usedPassages.has(p.passage_id))warn('passages','Unused passage: '+p.passage_id)
  return {errors,warnings,payload:errors.length?null:{test_id:id,test_type:type,title,exam_name:examName,subject:text(raw.subject)||'Forensic Science',paper,session,year,
    exam_date:text(raw.exam_date)||null,agency:text(raw.agency)||'NTA',total_questions:count,duration_minutes:duration,marks_per_question:marks,negative_marking:raw.negative_marking===true,passages,questions}}
}
