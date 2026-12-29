import { requireRows, assertCompleteTest } from './pagination.mjs'

// Load related content per question through FK embeds, not a single enormous .in() URL.
// Never request answers or explanations until the caller has confirmed submission.
const BASE = 'id, question_code, content_format, question_text, passage_id, is_negative_framing, answer_status, question_options(*), question_statements(*), question_match_items(*), passages(*)'
const REVIEW = ', explanation, unit_id, topic_id, subtopic_id, answers(*), units(name), topics(name), subtopics(name)'

function ordered(items) {
  return [...(items || [])].sort((a, b) => a.sort_order - b.sort_order || String(a.id).localeCompare(String(b.id)))
}

export async function loadTestContent(db, testId, expected, review = false) {
  const rows = await requireRows(() => db.from('test_questions')
    .select(`sequence_number, question_id, questions(${BASE}${review ? REVIEW : ''})`)
    .eq('test_id', testId).order('sequence_number').order('question_id'), 200)
  assertCompleteTest(rows, expected)
  return rows.map(row => {
    if (!row.questions) throw new Error('A test question is unavailable.')
    const { question_options, question_statements, question_match_items, passages,
      answers, units, topics, subtopics, ...question } = row.questions
    return {
      ...question, sequence_number: row.sequence_number, seq: row.sequence_number,
      options: ordered(question_options), statements: ordered(question_statements),
      match_items: ordered(question_match_items), passage: passages || null,
      ...(review ? { answer: Array.isArray(answers) ? answers[0] || null : answers || null,
        unit_name: units?.name || null, topic_name: topics?.name || null,
        subtopic_name: subtopics?.name || null } : {}),
    }
  })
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
