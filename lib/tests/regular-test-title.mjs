// The import payload's session is the exam session, not necessarily the date
// on which the paper was held. Never infer a shift from an arbitrary ID suffix.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December']

function monthName(value) {
  const text = String(value ?? '').trim().replace(/\.$/, '').toLowerCase()
  if (/^\d{1,2}$/.test(text)) return MONTHS[Number(text) - 1]
  return MONTHS.find(m => m.toLowerCase() === text || m.slice(0, 3).toLowerCase() === text ||
    (m === 'September' && text === 'sept'))
}

function shiftNumber(value) {
  if (value == null || String(value).trim() === '') return null
  const match = String(value).trim().match(/^(?:shift[\s-]*)?([1-9]\d*)$/i)
  if (!match) throw new Error('Shift must be a positive number (for example, Shift 1).')
  return match[1]
}

export function regularTestTitle(payload) {
  const idDate = String(payload.test_id ?? '').match(/(?:^|_)(\d{4})_([a-z]+|\d{1,2})(?:_|$)/i)
  const month = monthName(payload.session == null || payload.session === '' ? idDate?.[2] : payload.session)
  const year = String(payload.year == null || payload.year === '' ? idDate?.[1] ?? '' : payload.year).trim()
  if (!month || !/^\d{4}$/.test(year)) {
    throw new Error('Previous-year tests require a valid exam session month and four-digit year.')
  }

  let paper = String(payload.paper || 'Paper II').trim()
  const suffix = paper.match(/\s*\(\s*(shift[\s-]*[1-9]\d*)\s*\)\s*$/i)
  if (suffix) paper = paper.slice(0, suffix.index).trim()
  const explicitShift = shiftNumber(payload.shift)
  const paperShift = shiftNumber(suffix?.[1])
  if (explicitShift && paperShift && explicitShift !== paperShift) {
    throw new Error('The paper and shift fields specify different shifts.')
  }

  const normalized = paper.toUpperCase().replace(/[-–—]/g, ' ').replace(/\s+/g, ' ').trim()
  let paperName
  if (/^(?:PAPERS? )?(?:II|2)$/.test(normalized)) {
    paperName = 'Paper II'
  } else if (/^(?:PAPERS? )?(?:II|2)\s*(?:&|AND|\+)\s*(?:PAPERS? )?(?:III|3)(?: COMBINED)?$/.test(normalized)) {
    paperName = 'Papers II & III'
  } else {
    throw new Error('Previous-year tests must specify Paper II or Papers II & III.')
  }

  const shift = explicitShift || paperShift
  return `${month} ${year} — ${paperName}${shift ? ` (Shift ${shift})` : ''}`
}

export function importedTestTitle(payload) {
  if (payload.test_type === 'previous_year') return regularTestTitle(payload)
  // Preserve the existing importer behavior for other test types.
  return `${payload.exam_name || 'Test'}${payload.session ? ' ' + payload.session : ''}${payload.year ? ' ' + payload.year : ''} — ${payload.paper || 'Paper II'}`
}
