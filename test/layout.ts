// SOURCING: React Flow's own test shim, mockReactFlow() from
// https://reactflow.dev/learn/advanced-use/testing (ResizeObserver,
// DOMMatrixReadOnly, offset sizes from inline styles, SVG getBBox), with the
// client sizes TanStack Virtual reads added, and made undoable: bun runs every
// test file in one process, and the other files should keep happy-dom as it
// is. happy-dom does no layout, so nothing measures without this.

class ResizeObserver {
  constructor(private callback: ResizeObserverCallback) {}

  observe(target: HTMLElement) {
    setTimeout(() => {
      // Later React Flow reads the entry's contentRect, which the guide's
      // shim leaves out.
      const contentRect = {
        width: target.offsetWidth,
        height: target.offsetHeight,
      }
      this.callback(
        [{ target, contentRect } as unknown as ResizeObserverEntry],
        this,
      )
    }, 0)
  }

  unobserve() {}

  disconnect() {}
}

/**
 * The page's ResizeObserver as a test drives it: what each observer watches,
 * and the way to say a watched element changed size. happy-dom lays nothing
 * out, so nothing fires on its own — which is exactly the case code that must
 * re-measure when something over it changes has to be tested for.
 */
export function observeSizes() {
  /** One observer: what it watches, and how to speak for it. */
  type Running = {
    targets: Set<Element>
    say: (target: Element) => void
  }
  const running: Array<Running> = []
  const saved = globalThis.ResizeObserver
  class Observed {
    private readonly one: Running
    constructor(callback: ResizeObserverCallback) {
      this.one = {
        targets: new Set<Element>(),
        say: (target) =>
          callback(
            [{ target } as unknown as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          ),
      }
      running.push(this.one)
    }
    observe(target: Element) {
      const arrived = !this.one.targets.has(target)
      this.one.targets.add(target)
      // A browser tells an observer what it has just started watching; so does
      // this, once the test lets the page run.
      if (arrived)
        setTimeout(() => {
          if (this.one.targets.has(target)) this.one.say(target)
        }, 0)
    }
    unobserve(target: Element) {
      this.one.targets.delete(target)
    }
    disconnect() {
      this.one.targets.clear()
    }
  }
  Object.assign(globalThis, { ResizeObserver: Observed })
  return {
    /** Says that `target` changed size, to every observer watching it. */
    fire(target: Element) {
      for (const one of running) if (one.targets.has(target)) one.say(target)
    },
    /** Whether anything is watching `target` now. */
    watching: (target: Element) =>
      running.some((one) => one.targets.has(target)),
    stop() {
      Object.assign(globalThis, { ResizeObserver: saved })
      running.length = 0
    },
  }
}

class DOMMatrixReadOnly {
  m22: number
  constructor(transform?: string) {
    const scale = transform?.match(/scale\(([1-9.])\)/)?.[1]
    this.m22 = scale !== undefined ? +scale : 1
  }
}

const SIZES = [
  'offsetWidth',
  'offsetHeight',
  'clientWidth',
  'clientHeight',
] as const

/**
 * Gives elements sizes in happy-dom; returns the undo. Elements sized in
 * pixels measure as their style says; the rest (React Flow's panes, a
 * virtualized list's scroller, sized in percent or by flex) measure as
 * `viewport`, where the guide's shim gives 1, so `fitView` has a window to
 * fit into and a list has rows to show.
 */
export function mockLayout(viewport = { width: 1600, height: 1000 }) {
  const size = (value: string, fallback: number) =>
    value.endsWith('px') ? parseFloat(value) : fallback
  const saved = {
    ResizeObserver: globalThis.ResizeObserver,
    DOMMatrixReadOnly: globalThis.DOMMatrixReadOnly,
    getBBox: Object.getOwnPropertyDescriptor(SVGElement.prototype, 'getBBox'),
    sizes: SIZES.map((key) =>
      Object.getOwnPropertyDescriptor(HTMLElement.prototype, key),
    ),
  }
  Object.assign(globalThis, { ResizeObserver, DOMMatrixReadOnly })
  for (const key of SIZES) {
    const width = key.endsWith('Width')
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get(this: HTMLElement) {
        return width
          ? size(this.style.width, viewport.width)
          : size(this.style.height, viewport.height)
      },
    })
  }
  Object.defineProperty(SVGElement.prototype, 'getBBox', {
    configurable: true,
    value: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  })

  return () => {
    Object.assign(globalThis, {
      ResizeObserver: saved.ResizeObserver,
      DOMMatrixReadOnly: saved.DOMMatrixReadOnly,
    })
    const restore = (
      target: object,
      key: string,
      descriptor?: PropertyDescriptor,
    ) => {
      if (descriptor) Object.defineProperty(target, key, descriptor)
      else Reflect.deleteProperty(target, key)
    }
    SIZES.forEach((key, i) =>
      restore(HTMLElement.prototype, key, saved.sizes[i]),
    )
    restore(SVGElement.prototype, 'getBBox', saved.getBBox)
  }
}
