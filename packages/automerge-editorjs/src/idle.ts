// SOURCING: Editor.js 2.31.7 `BlockManager.composeBlock`, which binds a new block's key listeners from
// `window.requestIdleCallback(..., { timeout: 2000 })`.
//
// A block Editor.js makes has no Enter, Backspace or arrow keys of its own until the browser runs that
// callback, and the browser runs idle callbacks when it has nothing to do (or after two seconds). Typing
// never leaves it idle: the block that Enter made did not answer the next Enter, which fell to the browser
// and put a line break inside the block. So the callbacks Editor.js asks for are remembered and run as soon
// as the next key or input is about to be handled.
//
// Only Editor.js's own are touched. The browser's function stands in `window` except for the short
// synchronous stretches in which Editor.js is running on behalf of this page (a call the binding makes, an
// event dispatched to its holder); in those the replacement hands every request to the browser unchanged, with
// the browser's own handle (so `cancelIdleCallback` is the browser's too), and keeps a note of it. The
// callback the browser later calls does nothing if it was already run here.

type Request = (callback: IdleRequestCallback, options?: IdleRequestOptions) => number

interface Catcher {
  /** Requests made inside a stretch of this page that have not run yet. */
  readonly caught: Set<IdleRequestCallback>
}

export interface IdleCatch {
  /** Run `fn` as a stretch in which Editor.js's idle requests are remembered. */
  during<T>(fn: () => T): T
  /** Open a stretch that `end` closes (an event's dispatch). Returns the token `end` takes. */
  begin(): symbol
  end(token: symbol): void
  /** Run what was remembered, now. */
  runNow(): void
  /** Forget what was remembered (the page is gone). */
  clear(): void
}

/** The stretches open now, innermost last; the window's function is replaced while there is any. */
const open: Array<{ token: symbol; catcher: Catcher }> = []
/** The browser's own function, kept while a stretch has the window's replaced. */
let browsers: Window['requestIdleCallback'] | undefined

const DEADLINE = { didTimeout: false, timeRemaining: () => 50 } as IdleDeadline

function install(win: Window): void {
  const asked = win.requestIdleCallback.bind(win) as Request
  win.requestIdleCallback = ((callback: IdleRequestCallback, options?: IdleRequestOptions) => {
    const catcher = open[open.length - 1]?.catcher
    if (catcher === undefined) return asked(callback, options)
    let done = false
    const once: IdleRequestCallback = (deadline) => {
      if (done) return
      done = true
      catcher.caught.delete(once)
      callback(deadline)
    }
    catcher.caught.add(once)
    return asked(once, options)
  }) as Window['requestIdleCallback']
}

/** One page's: its stretches, and what Editor.js asked for in them. */
export function idleCatch(win: Window): IdleCatch {
  const catcher: Catcher = { caught: new Set() }
  const begin = (): symbol => {
    if (open.length === 0) {
      browsers = win.requestIdleCallback
      install(win)
    }
    const token = Symbol('idle stretch')
    open.push({ token, catcher })
    return token
  }
  const end = (token: symbol): void => {
    const at = open.findIndex((stretch) => stretch.token === token)
    if (at < 0) return
    open.splice(at, 1)
    if (open.length === 0 && browsers !== undefined) {
      win.requestIdleCallback = browsers
      browsers = undefined
    }
  }
  return {
    begin,
    end,
    during<T>(fn: () => T): T {
      const token = begin()
      try {
        return fn()
      } finally {
        end(token)
      }
    },
    runNow() {
      // A callback runs once: what the browser has run, or runs later, does nothing again.
      if (catcher.caught.size === 0) return
      for (const callback of [...catcher.caught]) callback(DEADLINE)
      catcher.caught.clear()
    },
    clear() {
      catcher.caught.clear()
    },
  }
}
