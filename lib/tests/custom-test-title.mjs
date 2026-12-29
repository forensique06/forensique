// The server resolves selected IDs from the unit catalogue, never from
// client-supplied titles. Empty selection means all units (the existing filter).
export function customTestScope(selectedIds, catalogue) {
  if (!selectedIds.length) return 'All units'
  const selected = new Set(selectedIds)
  const found = catalogue.filter(unit => selected.has(unit.id))
  if (found.length !== selected.size) throw new Error('One or more selected units are unavailable.')
  if (found.length === catalogue.length) return 'All units'
  const ordered = [...found].sort((a, b) =>
    (a.sort_order ?? Number.MAX_SAFE_INTEGER) - (b.sort_order ?? Number.MAX_SAFE_INTEGER) ||
    a.name.localeCompare(b.name, 'en', { numeric: true }) ||
    String(a.id).localeCompare(String(b.id)))
  const numbers = ordered.map(unit => /^Unit\s+(\d+)$/i.exec(unit.name.trim())?.[1])
  return numbers.every(Boolean) ? 'Unit ' + numbers.join(', ') : ordered.map(unit => unit.name).join(', ')
}

export function customTestTitle(scope, total) {
  return `${scope} · ${total} Q`
}
