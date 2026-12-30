export const COMPLETED = ['submitted', 'auto_submitted']
export const isCompleted = a => COMPLETED.includes(a.status)
export const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
const number = v => Number.isFinite(Number(v)) ? Number(v) : 0
export function performanceSummary(attempts, coverage) {
  const completed = attempts.filter(isCompleted)
  const total = key => completed.reduce((sum, a) => sum + number(a[key]), 0)
  const correct = total('correct_count'), incorrect = total('incorrect_count')
  const attempted = correct + incorrect
  return { completed: completed.length, attempted, correct, incorrect,
    unattempted: total('unattempted_count'), seconds: total('time_taken_seconds'),
    accuracy: attempted ? Math.round(1000 * correct / attempted) / 10 : null, coverage }
}
export function customAttemptStats(attempts) {
  const stats = new Map()
  for (const a of attempts.filter(isCompleted)) {
    const current = stats.get(a.test_id) || { count: 0, best: null }
    current.count++
    if (a.score != null && Number.isFinite(Number(a.score))) current.best = current.best == null ? Number(a.score) : Math.max(current.best, Number(a.score))
    stats.set(a.test_id, current)
  }
  return stats
}
export function examDate(test) {
  const id = String(test.test_id || ''), title = String(test.title || '')
  // Standard titles use the declared session, which may differ from the
  // actual exam date or an external identifier. Preserve legacy ID fallback.
  const canonical = title.match(new RegExp('^(' + MONTHS.join('|') + ') (\\d{4}) — Papers? II(?: & III)?(?: \\(Shift [1-9]\\d*\\))?$', 'i'))
  if (canonical) return { year: +canonical[2], month: MONTHS.findIndex(m => m.toLowerCase() === canonical[1].toLowerCase()) + 1 }
  const match = id.match(/(?:^|_)(\d{4})_(\d{1,2})(?:_|$)/)
  if (match && +match[2] >= 1 && +match[2] <= 12) return { year: +match[1], month: +match[2] }
  const found = title.match(new RegExp('\\b(' + MONTHS.join('|') + ')\\b\\D*(\\d{4})\\b', 'i'))
  if (found) return { year: +found[2], month: MONTHS.findIndex(m => m.toLowerCase() === found[1].toLowerCase()) + 1 }
  const year = title.match(/\b(?:19|20)\d{2}\b/)
  return { year: year ? +year[0] : null, month: null }
}
const dateOrder = (a,b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) || String(a.id).localeCompare(String(b.id))
const matches = (test, search) => [test.title,test.test_id].some(v => String(v || '').toLowerCase().includes(search.trim().toLowerCase()))
// Retain familiar searches for the old exam prefixes and hyphenated paper
// labels, even though those words are now omitted from the displayed title.
const searchable = value => String(value || '').toLowerCase().replace(/[_–—-]/g, ' ').replace(/\s+/g, ' ').trim()
function matchesOfficial(test, search) {
  if (matches(test, search)) return true
  if (test.test_type !== 'previous_year' || !searchable(search)) return false
  const title = String(test.title || '').replace(/^UGC NET(?: Forensic Science)?\s+/i, '')
  const legacyPaper = title.replace(/Papers II & III/i, 'Paper II & Paper III')
  const aliases = [test.test_id, title, legacyPaper, 'UGC NET ' + title, 'UGC NET Forensic Science ' + title,
    'UGC NET ' + legacyPaper, 'UGC NET Forensic Science ' + legacyPaper]
  return aliases.some(alias => searchable(alias).includes(searchable(search)))
}

export function filterOfficial(tests, { search='', year='', month='', access='', sort='newest' } = {}) {
  const direction = sort === 'oldest' ? -1 : 1
  return tests.filter(t => {
    const d = examDate(t)
    return matchesOfficial(t, search) && (!year || d.year === +year) && (!month || d.month === +month) &&
      (!access || t.is_premium === (access === 'premium'))
  }).sort((a,b) => {
    const ad = examDate(a), bd = examDate(b)
    if (!ad.year !== !bd.year) return ad.year ? -1 : 1
    return direction * (((bd.year || 0)*100+(bd.month || 0)) - ((ad.year || 0)*100+(ad.month || 0)) || dateOrder(a,b))
  })
}
export function filterCustom(tests, { search='', unit='', sort='newest' } = {}, memberships = {}) {
  return tests.filter(t => matches(t, search) && (!unit || memberships[t.id]?.includes(unit)))
    .sort((a,b) => (sort === 'oldest' ? -1 : 1) * dateOrder(a,b))
}
export function validateRename(testId, title) {
  if (typeof testId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(testId)) return null
  if (typeof title !== 'string' || /[\x00-\x1f\x7f]/.test(title)) return null
  const clean = title.trim()
  return clean && Array.from(clean).length <= 120 ? clean : null
}
