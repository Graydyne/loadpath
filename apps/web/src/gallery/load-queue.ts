/**
 * Starts at most `limit` loads at once, in the order they were asked for. Every gallery frame is
 * a whole app on the dev server, and same-origin frames share one main thread: started all at
 * once they finish all at once, late; a few at a time, the first ones show in a second or two.
 */
export interface LoadQueue {
  /**
   * Queues `start`. The returned release frees the slot once the load is done, or withdraws the
   * request if it has not started; calling it again does nothing.
   */
  request(start: () => void): () => void
}

export function createLoadQueue(limit: number): LoadQueue {
  let running = 0
  const waiting: { start: () => void }[] = []
  const pump = () => {
    while (running < limit && waiting.length > 0) {
      running += 1
      waiting.shift()?.start()
    }
  }
  return {
    request(start) {
      const item = { start }
      let state: "waiting" | "running" | "released" = "waiting"
      item.start = () => {
        state = "running"
        start()
      }
      waiting.push(item)
      pump()
      return () => {
        if (state === "waiting") waiting.splice(waiting.indexOf(item), 1)
        if (state === "running") {
          running -= 1
          pump()
        }
        state = "released"
      }
    },
  }
}
