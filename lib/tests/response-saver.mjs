// Debounce autosaves per question, serialize writes to the same question, and
// ensure the final RPC cannot run while a more recent answer is unsaved.
export function createResponseSaver(write, onError = () => {}, delay = 400) {
  const dirty = new Map(), timers = new Map(), running = new Map()
  let disposed = false
  function cancel(id) { clearTimeout(timers.get(id)); timers.delete(id) }
  async function drain(id) {
    if (running.has(id)) return running.get(id)
    const task = (async () => {
      while (dirty.has(id)) {
        const value = dirty.get(id)
        try {
          await write(id, value)
          if (dirty.get(id) === value) dirty.delete(id)
        } catch (error) {
          if (!disposed) onError(error)
          throw error
        }
      }
      if (!disposed) onError(null)
    })()
    running.set(id, task)
    try { await task } finally { running.delete(id) }
  }
  return {
    schedule(id, response) {
      if (disposed) return
      dirty.set(id, response)
      cancel(id)
      timers.set(id, setTimeout(() => { timers.delete(id); drain(id).catch(() => {}) }, delay))
    },
    async flush() {
      for (const id of timers.keys()) cancel(id)
      while (dirty.size || running.size) {
        const ids = [...new Set([...dirty.keys(), ...running.keys()])]
        // Bound concurrency so very large tests do not flood the API.
        for (let i = 0; i < ids.length; i += 8) await Promise.all(ids.slice(i, i + 8).map(drain))
      }
    },
    dispose() {
      disposed = true
      for (const id of timers.keys()) cancel(id)
    },
  }
}
