import { fetchAllRows, requireRows } from './pagination.mjs'
import { buildPaperCatalogue, parsePaperRange, resolvePaperRange } from './paper-range.mjs'

// Both the exact count and creation use these predicates, after the same
// server-side entitlement check. Chunk exam IDs to keep API URLs bounded.
export function parseCustomFilters(body) {
  if (body == null || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid request body.')
  const values = (key, allowed) => {
    const v = body[key] === undefined ? [] : body[key]
    if (!Array.isArray(v) || v.some(x => typeof x !== 'string' || !x.trim() || (allowed && !allowed.includes(x)))) {
      throw new Error(key + ' must be an array of valid values.')
    }
    return [...new Set(v)]
  }
  return { unit_ids: values('unit_ids'), topic_ids: values('topic_ids'),
    difficulties: values('difficulties', ['easy','medium','hard']), paper_range: parsePaperRange(body.paper_range) }
}

export async function loadPaperCatalogue(db) {
  const [exams, tests] = await Promise.all([
    requireRows(() => db.from('exams').select('id,year,session').order('id')),
    requireRows(() => db.from('tests').select('id,exam_id,test_type,is_user_generated,status')
      .eq('test_type','previous_year').eq('is_user_generated',false).eq('status','published').order('id')),
  ])
  return buildPaperCatalogue(exams, tests)
}

export async function resolveExamIds(db, range) {
  if (range.mode === 'all') return null
  return resolvePaperRange(range, await loadPaperCatalogue(db))
}

function* batches(examIds, size = 60) {
  if (examIds === null) { yield null; return }
  for (let i=0; i<examIds.length; i+=size) yield examIds.slice(i,i+size)
}

export function matchingQuestions(db, filters, examIds, head = false) {
  let q = head ? db.from('questions').select('id', { count: 'exact', head: true }) : db.from('questions').select('id')
  q = q.eq('status','published')
  if (filters.unit_ids.length) q = q.in('unit_id',filters.unit_ids)
  if (filters.topic_ids.length) q = q.in('topic_id',filters.topic_ids)
  if (filters.difficulties.length && filters.difficulties.length < 3) q = q.in('difficulty',filters.difficulties)
  if (examIds !== null) q = q.in('exam_id',examIds)
  return head ? q : q.order('id')
}

export async function countMatchingQuestions(db, filters, examIds) {
  let total = 0
  for (const ids of batches(examIds)) {
    const { count, error } = await matchingQuestions(db, filters, ids, true)
    if (error) throw error
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Unable to count matching questions.')
    total += count
  }
  return total
}

export async function loadMatchingQuestions(db, filters, examIds) {
  const pool = []
  for (const ids of batches(examIds)) {
    const { data, error } = await fetchAllRows(() => matchingQuestions(db, filters, ids))
    if (error) return { data: null, error }
    pool.push(...data)
  }
  return { data: pool, error: null }
}
