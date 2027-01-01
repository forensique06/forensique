// Debounce per question and serialize writes; only dirty responses are retried.
// Flush never invokes scoring and fails if any pending save is unsuccessful.
export function createResponseSaver(write, onError = () => {}, delay = 400, options = {}) {
  const dirty = new Map(), timers = new Map(), running = new Map(), failures = new Map(), attempts = new Map()
  let disposed = false
  const { onState = () => {}, retryDelay = 1200, onAcknowledged = () => {} } = options
  function publish() {
    if (disposed) return
    const error = failures.values().next().value || null
    onError(error)
    onState({ pending: dirty.size, saving: running.size > 0, error })
  }
  function cancel(id) { clearTimeout(timers.get(id)); timers.delete(id) }
  function arm(id, ms) {
    cancel(id)
    if (disposed) return
    timers.set(id, setTimeout(() => { timers.delete(id); drain(id).catch(() => {}) }, ms))
  }
  function drain(id) {
    if (running.has(id)) return running.get(id)
    if (!dirty.has(id)) return Promise.resolve()
    const task = Promise.resolve().then(async () => {
      while (dirty.has(id) && !disposed) {
        const value = dirty.get(id)
        try {
          await write(id, value.response)
          // A newer edit may have arrived while the earlier write was running.
          onAcknowledged(id, value.token)
          if (dirty.get(id) === value) dirty.delete(id)
          failures.delete(id); attempts.delete(id)
        } catch (error) {
          failures.set(id,error)
          const n = (attempts.get(id) || 0) + 1
          attempts.set(id,n)
          arm(id, Math.min(15000,retryDelay * 2 ** Math.min(n-1,4)))
          throw error
        }
      }
    }).finally(() => { running.delete(id); publish() })
    running.set(id, task); publish()
    return task
  }
  return {
    schedule(id, response, token = null) {
      if (disposed) return
      dirty.set(id, {response,token})
      arm(id,delay); publish()
    },
    async flush() {
      if (disposed) throw new Error('Response saver is closed.')
      for (const id of timers.keys()) cancel(id)
      while (dirty.size || running.size) {
        const ids = [...new Set([...dirty.keys(), ...running.keys()])]
        for (let i = 0; i < ids.length; i += 8) {
          // Wait for every started write before another flush or submission.
          const results = await Promise.allSettled(ids.slice(i,i+8).map(drain))
          const failure = results.find(r=>r.status==='rejected')
          if (failure) {
            // A failed batch must not strand the unscheduled remainder.
            for (const id of dirty.keys()) if (!running.has(id) && !timers.has(id)) arm(id,retryDelay)
            throw failure.reason
          }
        }
      }
    },
    hasPending() { return dirty.size > 0 || running.size > 0 },
    dispose() {
      disposed = true
      for (const id of timers.keys()) cancel(id)
    },
  }
}
