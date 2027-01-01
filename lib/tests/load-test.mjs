import { requireRows, assertCompleteTest } from './pagination.mjs'

// The manifest is cheap to load even for thousands of questions. Hydrate only
// the current small page of IDs, avoiding the test_questions/contents mega-join.
export const ATTEMPT_PAGE_SIZE = 10
export const REVIEW_PAGE_SIZE = 20
const BASE = 'id, question_code, exam_id, content_format, question_text, passage_id, is_negative_framing, answer_status'
const REVIEW = ', explanation, unit_id, topic_id, subtopic_id'

function ordered(items) {
  return [...(items || [])].sort((a, b) => a.sort_order - b.sort_order || String(a.id).localeCompare(String(b.id)))
}

export async function loadTestManifest(db, testId, expected) {
  const rows = await requireRows(() => db.from('test_questions')
    .select('sequence_number, question_id').eq('test_id', testId)
    .order('sequence_number').order('question_id'))
  assertCompleteTest(rows, expected)
  return rows.map(row => ({ id: row.question_id, sequence_number: row.sequence_number }))
}

// IDs must come from the verified manifest; original row-level security
// remains enabled. Do not request answer fields until submission is verified.
export async function loadQuestionContent(db, members, review = false) {
  if (!members.length) return []
  if (members.length > REVIEW_PAGE_SIZE) throw new Error('Question page exceeds the safe batch size.')
  const ids = members.map(q => q.id)
  const rows = await requireRows(() => db.from('questions')
    .select(BASE + (review ? REVIEW : '')).in('id', ids).order('id'), REVIEW_PAGE_SIZE)
  const byId = new Map(rows.map(q => [q.id, q]))
  if (members.some(({ id }) => !byId.has(id))) {
    throw new Error('A test question is unavailable. Please retry.')
  }
  // Do not embed multiple RLS-protected child tables. Query their indexed
  // foreign keys directly, including only passage/taxonomy IDs on this page.
  const related = (table, key, values, selection = '*', order = 'id') =>
    values.length ? requireRows(() => db.from(table).select(selection).in(key, values).order(order)) : Promise.resolve([])
  const unique = key => [...new Set(rows.map(row => row[key]).filter(Boolean))]
  const [options, statements, matches, passages, exams] = await Promise.all([
    related('question_options', 'question_id', ids),
    related('question_statements', 'question_id', ids),
    related('question_match_items', 'question_id', ids),
    related('passages', 'id', unique('passage_id')),
    // The year is optional display metadata, not required for answering.
    !review ? related('exams', 'id', unique('exam_id'), 'id, year').catch(() => []) : Promise.resolve([]),
  ])
  const [answers, units, topics, subtopics] = review ? await Promise.all([
    related('answers', 'question_id', ids, '*', 'question_id'),
    related('units', 'id', unique('unit_id'), 'id, name'),
    related('topics', 'id', unique('topic_id'), 'id, name'),
    related('subtopics', 'id', unique('subtopic_id'), 'id, name'),
  ]) : [[], [], [], []]
  const group = items => {
    const grouped = new Map()
    for (const item of items) {
      const list = grouped.get(item.question_id) || []
      list.push(item); grouped.set(item.question_id, list)
    }
    return grouped
  }
  const optionMap = group(options), statementMap = group(statements), matchMap = group(matches)
  const index = (items, key = 'id') => new Map(items.map(item => [item[key], item]))
  const examMap = index(exams), passageMap = index(passages), answerMap = index(answers, 'question_id')
  const unitMap = index(units), topicMap = index(topics), subtopicMap = index(subtopics)
  return members.map(({ id, sequence_number }) => {
    const question = byId.get(id)
    return {
      ...question, sequence_number, seq: sequence_number,
      ...(!review ? { exam_year: examMap.get(question.exam_id)?.year ?? null } : {}),
      options: ordered(optionMap.get(id)), statements: ordered(statementMap.get(id)),
      match_items: ordered(matchMap.get(id)), passage: passageMap.get(question.passage_id) || null,
      ...(review ? { answer: answerMap.get(id) || null,
        unit_name: unitMap.get(question.unit_id)?.name || null, topic_name: topicMap.get(question.topic_id)?.name || null,
        subtopic_name: subtopicMap.get(question.subtopic_id)?.name || null } : {}),
    }
  })
}

// Deduplicate concurrent foreground and prefetch requests; failures can retry.
export function createQuestionPageCache(load, maxPages = 8) {
  const pages = new Map()
  return function get(key, members) {
    if (pages.has(key)) {
      const entry = pages.get(key)
      pages.delete(key); pages.set(key, entry)
      return entry
    }
    const entry = Promise.resolve().then(() => load(members))
    pages.set(key, entry)
    entry.catch(() => { if (pages.get(key) === entry) pages.delete(key) })
    while (pages.size > maxPages) pages.delete(pages.keys().next().value)
    return entry
  }
}

export function validateManifestResponses(members, responses) {
  const responseIds = new Set(responses.map(r => r.question_id))
  if (responses.length !== members.length || members.some(q => !responseIds.has(q.id))) {
    throw new Error('The attempt is incomplete. Return to the dashboard or retry.')
  }
}

export function remainingSeconds(startedAt, durationMinutes, now = Date.now()) {
  const deadline = new Date(startedAt).getTime() + durationMinutes * 60_000
  if (!Number.isFinite(deadline) || !Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new Error('The test deadline is unavailable. Please retry.')
  }
  return Math.max(0, Math.ceil((deadline - now) / 1000))
}

export async function loadAttemptResponses(db, attemptId) {
  return requireRows(() => db.from('attempt_responses').select('*').eq('attempt_id', attemptId).order('question_id'))
}

// Filter submitted attempts through their FK rather than passing a potentially
// huge array of attempt/question IDs in URL filters.
export async function loadAnalyticsResponses(db, userId) {
  return requireRows(() => db.from('attempt_responses')
    .select('question_id, attempt_id, selected_option_id, is_correct, time_spent_seconds, questions(id, unit_id, topic_id, subtopic_id), test_attempts!inner(user_id, status)')
    .eq('test_attempts.user_id', userId).neq('test_attempts.status', 'in_progress')
    .order('attempt_id').order('question_id'))
}
