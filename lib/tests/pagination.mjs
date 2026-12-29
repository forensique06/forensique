// PostgREST may return fewer rows than requested because of its server-side cap.
// Each caller must use a deterministic, unique order. Never stop on a short page.
export async function fetchAllRows(makeQuery, pageSize = 500) {
  const rows = []
  while (true) {
    const { data, error } = await makeQuery().range(rows.length, rows.length + pageSize - 1)
    if (error) return { data: null, error }
    if (!data?.length) return { data: rows, error: null }
    rows.push(...data)
  }
}

export async function requireRows(makeQuery, pageSize) {
  const { data, error } = await fetchAllRows(makeQuery, pageSize)
  if (error) throw error
  return data
}

export async function writeBatches(rows, write, batchSize = 500) {
  for (let i = 0; i < rows.length; i += batchSize) {
    const { error } = await write(rows.slice(i, i + batchSize))
    if (error) return { error }
  }
  return { error: null }
}

export function chooseRandomIds(pool, count, random = Math.random) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('count must be a positive integer.')
  const ids = [...new Set(pool.map(row => row.id))]
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
  }
  return ids.slice(0, Math.min(count, ids.length))
}

export function assertCompleteTest(rows, expected) {
  if (rows.length !== expected || rows.length === 0 || new Set(rows.map(row => row.question_id)).size !== rows.length) {
    throw new Error('The test question list is incomplete. Please try again or contact support.')
  }
}
