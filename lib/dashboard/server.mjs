import { requireRows } from '../tests/pagination.mjs'
import { isCompleted, validateRename } from './presentation.mjs'

const chunks = function*(ids, size = 40) {
  for (let i = 0; i < ids.length; i += size) yield ids.slice(i, i + size)
}
const ownCustom = (query, userId) => query.eq('created_by', userId)
  .eq('is_user_generated', true).eq('test_type', 'custom').eq('status', 'published')

// The caller authenticates the user before passing their ID. The service client
// bypasses RLS, so every related read is restricted to IDs obtained by owner.
export async function getDashboardInsights(db, userId, overviewOnly = false) {
  const [units, attempts, tests] = await Promise.all([
    requireRows(() => db.from('units').select('id,name,sort_order').order('sort_order').order('id')),
    requireRows(() => db.from('test_attempts').select('id,status').eq('user_id', userId).order('id')),
    overviewOnly ? [] : requireRows(() => ownCustom(db.from('tests').select('id'), userId).order('id')),
  ])
  const unitIds = new Set(units.map(u => u.id))
  const completed = new Set(attempts.filter(isCompleted).map(a => a.id))
  const active = new Set(overviewOnly ? [] : attempts.filter(a => a.status === 'in_progress').map(a => a.id))
  const progress = Object.fromEntries([...active].map(id => [id, 0]))
  const covered = new Set()
  const customUnits = Object.fromEntries(tests.map(t => [t.id, []]))
  await Promise.all([
    (async () => {
      for (const ids of chunks([...completed, ...active])) {
        const rows = await requireRows(() => db.from('attempt_responses')
          .select('attempt_id,question_id,selected_option_id,is_correct,questions(unit_id)')
          .in('attempt_id', ids).or('selected_option_id.not.is.null,is_correct.eq.true')
          .order('attempt_id').order('question_id'))
        for (const r of rows) {
          if (active.has(r.attempt_id) && r.selected_option_id != null) progress[r.attempt_id]++
          const unit = r.questions?.unit_id
          if (completed.has(r.attempt_id) && (r.selected_option_id != null || r.is_correct === true) && unitIds.has(unit)) covered.add(unit)
        }
      }
    })(),
    (async () => {
      for (const ids of chunks(tests.map(t => t.id))) {
        const rows = await requireRows(() => db.from('test_questions')
          .select('test_id,question_id,questions(unit_id)').in('test_id', ids).order('test_id').order('question_id'))
        for (const r of rows) {
          const unit = r.questions?.unit_id
          if (customUnits[r.test_id] && unitIds.has(unit) && !customUnits[r.test_id].includes(unit)) customUnits[r.test_id].push(unit)
        }
      }
    })(),
  ])
  return { coverage: { covered: covered.size, total: units.length }, units, progress, customUnits }
}

export async function renameCustomTest(db, userId, id, title) {
  const clean = validateRename(id, title)
  if (!clean) return { invalid: true }
  const { data, error } = await ownCustom(db.from('tests').update({ title: clean }).eq('id', id), userId)
    .select('id,title').maybeSingle()
  if (error) throw error
  return { test: data }
}
