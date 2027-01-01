const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
const sessionPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/
export const ALL_PAPERS = Object.freeze({ mode: 'all' })

export function examSession(exam) {
  const year = Number(exam?.year)
  if (!Number.isInteger(year) || year < 1000 || year > 9999) return null
  const session = String(exam?.session ?? '').trim().replace(/\.$/, '').toLowerCase()
  const month = /^\d{1,2}$/.test(session) ? Number(session) :
    MONTHS.findIndex(m => m.toLowerCase() === session || m.slice(0, 3).toLowerCase() === session ||
      (m === 'September' && session === 'sept')) + 1
  if (month < 1 || month > 12) return null
  return { key: year + '-' + String(month).padStart(2, '0'), year, month, label: MONTHS[month - 1] + ' ' + year }
}

// Only the declared exam session is authoritative. An exam-day date can differ
// substantially from the session (e.g. postponed June papers).
export function buildPaperCatalogue(exams, tests) {
  const byId = new Map(exams.map(e => [e.id, e]))
  const bySession = new Map()
  const seen = new Set()
  for (const test of tests) {
    if (!test.id || seen.has(test.id) || !test.exam_id) continue
    seen.add(test.id)
    if (test.test_type !== 'previous_year' || test.is_user_generated !== false || test.status !== 'published') continue
    const session = examSession(byId.get(test.exam_id))
    if (!session) continue
    const row = bySession.get(session.key) || { ...session, paperCount: 0, examIds: [] }
    row.paperCount++
    if (!row.examIds.includes(test.exam_id)) row.examIds.push(test.exam_id)
    bySession.set(session.key, row)
  }
  return [...bySession.values()].sort((a,b) => a.key.localeCompare(b.key))
}

export function parsePaperRange(value) {
  if (value == null) return { ...ALL_PAPERS }
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid paper range.')
  if (value.mode === 'all') return { ...ALL_PAPERS }
  const { mode, from, to } = value
  if (mode === 'year') {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1000 || to > 9999 || from > to) {
      throw new Error('Select a valid start and end year in chronological order.')
    }
    return { mode, from, to }
  }
  if (mode === 'session') {
    if (typeof from !== 'string' || typeof to !== 'string' || !sessionPattern.test(from) || !sessionPattern.test(to) || from > to) {
      throw new Error('Select valid start and end sessions in chronological order.')
    }
    return { mode, from, to }
  }
  throw new Error('Choose All papers, Year-wise or Month-year-wise.')
}

export function sessionsInRange(catalogue, range) {
  if (range.mode === 'all') return catalogue
  const field = range.mode === 'year' ? 'year' : 'key'
  return catalogue.filter(s => s[field] >= range.from && s[field] <= range.to)
}

export function resolvePaperRange(range, catalogue) {
  if (range.mode === 'all') return null // No exam restriction, including unclassified questions.
  const field = range.mode === 'year' ? 'year' : 'key'
  if (!catalogue.some(s => s[field] === range.from) || !catalogue.some(s => s[field] === range.to)) {
    throw new Error('The selected paper range is no longer available. Please refresh and select again.')
  }
  return [...new Set(sessionsInRange(catalogue, range).flatMap(s => s.examIds))]
}

export function paperRangeLabel(value) {
  if (value == null) return null // Older tests did not store their selection.
  try {
    const range = parsePaperRange(value)
    if (range.mode === 'all') return 'All papers'
    const label = v => range.mode === 'year' ? String(v) : MONTHS[Number(v.slice(5)) - 1] + ' ' + v.slice(0,4)
    return range.from === range.to ? label(range.from) : label(range.from) + ' – ' + label(range.to)
  } catch { return null }
}
