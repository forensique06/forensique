// Presentation and browser-local recovery only; no attempt/scoring rules.
export const PALETTE_SIZE = 50
export const STATUS_INFO = [
  { key: 'answered', label: 'Answered', symbol: '✓' },
  { key: 'not_answered', label: 'Not answered', symbol: '–' },
  { key: 'not_visited', label: 'Not visited', symbol: '·' },
  { key: 'marked_for_review', label: 'Marked for review', symbol: '⚑' },
  { key: 'answered_and_marked', label: 'Answered & marked', symbol: '✓⚑' },
]
export const statusInfo = status => STATUS_INFO.find(s => s.key === status) || STATUS_INFO[2]
export const formatTimer = seconds => seconds == null ? '—' :
  [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
export const formatQuestionType = format => ({
  assertion_reason: 'Assertion & Reason', assertion_and_reason: 'Assertion & Reason',
  match: 'Match the Following', match_following: 'Match the Following', match_the_following: 'Match the Following',
  arrangement: 'Arrangement', statement: 'Statement Based', statements: 'Statement Based', statement_based: 'Statement Based',
  passage: 'Passage Based', passage_based: 'Passage Based', comprehension: 'Passage Based',
}[format] || null)
export function getAttemptStats(members, responses) {
  const counts = Object.fromEntries(STATUS_INFO.map(s => [s.key,0]))
  let answered = 0
  for (const q of members) {
    const r = responses[q.id]
    counts[statusInfo(r?.status).key]++
    if (r?.selected_option_id != null) answered++
  }
  return { counts, answered, unanswered: members.length - answered,
    marked: counts.marked_for_review + counts.answered_and_marked,
    percent: members.length ? Math.floor(answered / members.length * 1000) / 10 : 0 }
}
export function findNextQuestion(members, responses, current, type) {
  for (let step = 1; step <= members.length; step++) {
    const i = (current + step) % members.length
    const r = responses[members[i].id]
    if (type === 'unanswered' ? r?.selected_option_id == null :
        ['marked_for_review','answered_and_marked'].includes(r?.status)) return i
  }
  return -1
}
export function parseJump(value, total) {
  if (!/^\d+$/.test(String(value).trim())) return null
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= 1 && n <= total ? n - 1 : null
}

// One browser-local record per pending response, removed only on acknowledgement.
// No access token, question content, answer key, or submitted responses are stored.
// Keys include account and attempt; stale/non-manifest records are never replayed.
export function createAttemptStorage(storage, userId, attemptId) {
  const prefix = 'forensique:attempt:v1:' + userId + ':' + attemptId + ':'
  const questionKey = id => prefix + 'response:' + id
  const read = key => { try { return storage?.getItem(key) ?? null } catch { return null } }
  const write = (key,value) => { try { if (!storage) return false; storage.setItem(key,value); return true } catch { return false } }
  const remove = key => { try { storage?.removeItem(key) } catch {} }
  return {
    position(total) {
      const value = read(prefix+'position')
      return value === null ? 0 : (parseJump(value,total) ?? 0)
    },
    setPosition(index) { return write(prefix+'position',String(index+1)) },
    save(id,response) {
      const raw = JSON.stringify({ response, nonce: globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) })
      return write(questionKey(id),raw) ? raw : null
    },
    acknowledge(id,raw) { if (raw && read(questionKey(id)) === raw) remove(questionKey(id)) },
    pending(members) {
      const result = []
      for (const {id} of members) {
        const raw = read(questionKey(id))
        if (!raw) continue
        try {
          const item = JSON.parse(raw)
          const r = item.response
          if (!r || !STATUS_INFO.some(s=>s.key===r.status) || (r.selected_option_id !== null && typeof r.selected_option_id !== 'string')) continue
          // not_visited is never an unsent user edit; answer/status must agree.
          if (r.status === 'not_visited' || (r.selected_option_id !== null) !== ['answered','answered_and_marked'].includes(r.status)) continue
          result.push({ id, response: { selected_option_id:r.selected_option_id,status:r.status }, raw })
        } catch {}
      }
      return result
    },
    clear(members) { remove(prefix+'position'); members.forEach(({id})=>remove(questionKey(id))) },
  }
}
