import { afterEach, beforeEach, expect, test } from 'bun:test'
import { actOnControl, listControls, registerControl } from './controls'
import { createViews } from './views'

type D3 = Parameters<typeof createViews>[0]
type Plot = Parameters<typeof createViews>[1]

/** The views a reply's cells reach, with the notebook's own d3 and Plot (which `param` does not use). */
const views = () => createViews({} as unknown as D3, {} as unknown as Plot)

beforeEach(() => {
  // The frame's bridge is the page's one control registry (app-bridge.ts), and
  // a view registers its parameter through it (`theorem.controls`), never
  // through a registry of the notebook runtime's own.
  Object.defineProperty(window, 'theorem', {
    value: { controls: { register: registerControl, list: listControls } },
    writable: true,
    configurable: true,
  })
})

afterEach(async () => {
  // Every view leaves the page, as a cell that ran again leaves it, so one
  // test's controls are not the next one's. The views' stylesheet goes with
  // them: `createViews` puts it in the page's head, and a copy of a page
  // carries every style the document holds, so one left behind is read by
  // every suite that runs after this file in the same process.
  document.body.innerHTML = ''
  document.querySelector('style[data-theorem-views]')?.remove()
  delete (window as { theorem?: unknown }).theorem
  await new Promise((resolve) => setTimeout(resolve, 0))
})

/**
 * The page's mutation observers, counted while a test works: how many were made,
 * and how many still watch.
 */
function countingObservers() {
  const Real = globalThis.MutationObserver
  const made: Array<{ watching: boolean }> = []
  class Counted extends Real {
    private readonly entry = { watching: false }
    constructor(callback: MutationCallback) {
      super(callback)
      made.push(this.entry)
    }
    override observe(target: Node, options?: MutationObserverInit) {
      this.entry.watching = true
      super.observe(target, options)
    }
    override disconnect() {
      this.entry.watching = false
      super.disconnect()
    }
  }
  globalThis.MutationObserver = Counted
  return {
    made,
    watching: () => made.filter((one) => one.watching).length,
    restore: () => {
      globalThis.MutationObserver = Real
    },
  }
}

const range = (value = '5') => {
  const input = document.createElement('input')
  input.type = 'range'
  input.min = '0'
  input.max = '10'
  input.step = '1'
  input.value = value
  return input
}

test('a view input is a control the agent drives through the person’s own setter (contract §7)', async () => {
  const input = range()
  document.body.append(views().param(input, 'rate'))
  expect(listControls()).toEqual([
    {
      name: 'rate',
      label: 'rate',
      kind: 'number',
      value: '5',
      min: 0,
      max: 10,
      step: 1,
    },
  ])
  // The agent sets it as the slider's own input event would: the element
  // moves, and the cell that reads it hears the change.
  const heard: Array<string> = []
  input.addEventListener('input', () => heard.push(input.value))
  const moved = await actOnControl({ name: 'rate', action: 'set', value: 8 })
  expect(moved.value).toBe('8')
  expect(heard).toEqual(['8'])
})

test('a param registers with the page bridge when there is one, so the agent reaches the setter the pointer calls', async () => {
  // A frame's page has the App bridge (`window.theorem`): it owns what the
  // agent reads, and the notebook runtime is a bundle of its own, so a
  // registration kept beside it would be one no `app.control` could see.
  const registered = new Map<string, unknown>()
  ;(window as { theorem?: unknown }).theorem = {
    controls: {
      register: (spec: { name: string }) => {
        registered.set(spec.name, spec)
        return () => registered.delete(spec.name)
      },
    },
  }
  try {
    const wrap = views().param(range(), 'rate')
    document.body.append(wrap)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect([...registered.keys()]).toEqual(['rate'])
    // The cell runs again and its element leaves the page: the control goes.
    wrap.remove()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect([...registered.keys()]).toEqual([])
  } finally {
    delete (window as { theorem?: unknown }).theorem
  }
})

test('a choice input is a control with its options (contract §7)', async () => {
  const select = document.createElement('select')
  for (const name of ['a', 'b']) {
    const option = document.createElement('option')
    option.value = name
    option.textContent = name
    select.append(option)
  }
  document.body.append(views().param(select, 'pick'))
  expect(listControls()).toEqual([
    {
      name: 'pick',
      label: 'pick',
      kind: 'choice',
      value: 'a',
      options: ['a', 'b'],
    },
  ])
  expect(
    (await actOnControl({ name: 'pick', action: 'set', value: 'b' })).value,
  ).toBe('b')
  // A value the control cannot take is refused, not silently applied.
  await expect(
    actOnControl({ name: 'pick', action: 'set', value: 'c' }),
  ).rejects.toThrow('pick takes one of')
})

test('a cell that runs again takes its control with it (AP-15)', async () => {
  const input = range()
  const wrap = views().param(input, 'rate')
  document.body.append(wrap)
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(listControls()).toHaveLength(1)
  // The cell reruns and replaces its output: the element the control belonged
  // to is gone, and no registration is left behind.
  wrap.remove()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(listControls()).toEqual([])
})

test('one watch follows every control on the page, and leaves with the last (AP-15)', async () => {
  const observers = countingObservers()
  try {
    // Three cells, three controls, one page: a control brings no observer of
    // its own, so a page of controls is not a page of observers that each run
    // on every mutation the page makes.
    const wraps = ['rate', 'limit', 'scale'].map((name) =>
      views().param(range(), name),
    )
    document.body.append(...wraps)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(listControls()).toHaveLength(3)
    expect(observers.made).toHaveLength(1)
    expect(observers.watching()).toBe(1)
    // The cells run again and replace them all: the registrations go, and so
    // does the watch — disposal releases the observer, not just the element.
    for (const wrap of wraps) wrap.remove()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(listControls()).toEqual([])
    expect(observers.watching()).toBe(0)
  } finally {
    observers.restore()
  }
})

test('the tests above leave no view stylesheet in the page', () => {
  // `createViews` puts the views' stylesheet in the page's head once, and a
  // copy of a page carries every style the document holds (`snapshotHtml`),
  // so one left behind after its frames are gone changes what a later suite
  // reads: display.test.ts's copy gains a stylesheet the page never had. This
  // runs last on purpose, after the tests that made views.
  expect(document.querySelector('style[data-theorem-views]')).toBeNull()
})
