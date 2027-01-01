import {test} from 'node:test'
import assert from 'node:assert/strict'
import {examSession,buildPaperCatalogue,parsePaperRange,sessionsInRange,resolvePaperRange,paperRangeLabel} from '../lib/tests/paper-range.mjs'
import {parseCustomFilters, countMatchingQuestions, loadMatchingQuestions} from '../lib/tests/custom-test-pool.mjs'
const exams=[{id:'a',year:2015,session:'DEC'}, {id:'b',year:2020,session:'June',exam_date:'2020-09-25'}, {id:'c',year:2025,session:'January'},{id:'d',year:2018,session:'June'}, {id:'e',year:2020,session:'JUN'}, {id:'f',year:null,session:null}]
const regular=(id,exam_id,other={})=>({id,exam_id,test_type:'previous_year',is_user_generated:false,status:'published',...other})
const catalogue=buildPaperCatalogue(exams,[regular('a','a'),regular('b','b'),regular('b2','b'),regular('c','c'),regular('e','e'),regular('d','d',{status:'draft'}),regular('f','f')])
test('catalogue sorts sessions chronologically, normalizes abbreviations and groups shifts; ignores invalid and unpublished papers',()=>{
 assert.equal(examSession(exams[1]).key,'2020-06')
 assert.deepEqual(catalogue.map(s=>[s.key,s.paperCount]),[['2015-12',1],['2020-06',3],['2025-01',1]])
 assert.deepEqual(catalogue[1].examIds,['b','e'])
})
test('inclusive endpoints, same-session range, year range, all papers and invalid ranges',()=>{
 assert.deepEqual(resolvePaperRange(parsePaperRange({mode:'year',from:2020,to:2025}),catalogue),['b','e','c'])
 assert.deepEqual(resolvePaperRange(parsePaperRange({mode:'session',from:'2020-06',to:'2020-06'}),catalogue),['b','e'])
 assert.equal(resolvePaperRange(parsePaperRange(undefined),catalogue),null)
 assert.throws(()=>resolvePaperRange(parsePaperRange({mode:'session',from:'2018-06',to:'2025-01'}),catalogue),/no longer available/)
 for (const v of [{mode:'year',from:2025,to:2020},{mode:'session',from:'2020-6',to:'2025-01'},{mode:'session',from:'2020-13',to:'2025-01'},{mode:'other'},[]]) assert.throws(()=>parsePaperRange(v))
 assert.equal(sessionsInRange(catalogue,parsePaperRange({mode:'year',from:2020,to:2025})).length,2)
})
test('saved labels preserve actual range (not sampled question dates), legacy rows omit label',()=>{
 assert.equal(paperRangeLabel(null),null)
 assert.equal(paperRangeLabel({mode:'all'}),'All papers')
 assert.equal(paperRangeLabel({mode:'year',from:2015,to:2025}),'2015 – 2025')
 assert.equal(paperRangeLabel({mode:'session',from:'2020-06',to:'2020-06'}),'June 2020')
 assert.equal(paperRangeLabel({mode:'session',from:'2020-06',to:'2025-01'}),'June 2020 – January 2025')
})
test('validate custom filters and de-duplicate inputs; unchanged difficulty semantics',()=>{
 assert.deepEqual(parseCustomFilters({unit_ids:['u','u'],difficulties:['easy','easy']}).unit_ids,['u'])
 assert.throws(()=>parseCustomFilters({topic_ids:[{}]}))
 assert.throws(()=>parseCustomFilters({difficulties:['unknown']}))
})
test('large exam catalogues use bounded disjoint chunks with same count and full paginated pool',async()=>{
 const ids=Array.from({length:123},(_,i)=>'e'+i)
 const rows=ids.flatMap((exam_id,i)=>Array.from({length:20},(_,j)=>({id:String(i*20+j).padStart(5,'0'),exam_id,status:'published',difficulty:'medium'})))
 rows.push({id:'unclassified',exam_id:null,status:'published',difficulty:'medium'})
 let maximum=0
 const db={from(){let head=false, matched=rows;const q={select(_,opts){head=!!opts?.head;return q},eq(k,v){matched=matched.filter(r=>r[k]===v);return q},in(k,v){maximum=Math.max(maximum,v.length);matched=matched.filter(r=>v.includes(r[k]));return q},order(){matched=matched.sort((a,b)=>a.id.localeCompare(b.id));return q},range(a,b){return Promise.resolve({data:matched.slice(a,Math.min(b+1,a+137)),error:null})},then(resolve){return Promise.resolve(head?{count:matched.length,error:null}:{data:matched,error:null}).then(resolve)}};return q}}
 const filters=parseCustomFilters({})
 const count=await countMatchingQuestions(db,filters,ids)
 const pool=await loadMatchingQuestions(db,filters,ids)
 assert.equal(count,2460);assert.equal(pool.data.length,count);assert.equal(maximum,60);assert.equal(new Set(pool.data.map(r=>r.id)).size,count)
 assert.equal(await countMatchingQuestions(db,filters,null),2461)
})
