/**
 * The named timers of one owner. Setting a name again replaces its timer, and `end` stops them all
 * for good: nothing set later fires either, so work still awaiting when its owner ended does
 * nothing.
 */
export interface Timers<Name extends string> {
  readonly set: (name: Name, ms: number, fire: () => void) => void
  readonly clear: (name: Name) => void
  readonly end: () => void
  readonly ended: () => boolean
}

export function createTimers<Name extends string>(): Timers<Name> {
  const running = new Map<Name, ReturnType<typeof setTimeout>>()
  let ended = false
  const clear = (name: Name) => {
    clearTimeout(running.get(name))
    running.delete(name)
  }
  return {
    set: (name, ms, fire) => {
      clear(name)
      if (ended) return
      running.set(
        name,
        setTimeout(() => {
          running.delete(name)
          fire()
        }, ms),
      )
    },
    clear,
    end: () => {
      ended = true
      for (const name of running.keys()) clear(name)
    },
    ended: () => ended,
  }
}
