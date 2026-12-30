// SOURCING: bun:test over happy-dom with the repo's render helpers (test/blocks/render);
// the real useWritingView over an assistant-ui external-store runtime, with a ResizeObserver
// the test drives by hand so the observer's lifetime and what it reports can be counted.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AssistantRuntimeProvider,
  useAui,
  useExternalStoreRuntime,
} from '@assistant-ui/react'
import type { ThreadMessageLike } from '@assistant-ui/react'
import { cleanup, render, waitFor } from '../../../test/blocks/render'
import {
  caretScrollDelta,
  grewByWriting,
  useWritingView,
} from './use-writing-view'

const LINE = 24

class FakeResizeObserver {
  static created = 0
  static live = new Set<FakeResizeObserver>()
  targets = new Set<Element>()
  constructor(private callback: ResizeObserverCallback) {
    FakeResizeObserver.created++
    FakeResizeObserver.live.add(this)
  }
  observe(target: Element) {
    this.targets.add(target)
  }
  unobserve(target: Element) {
    this.targets.delete(target)
  }
  disconnect() {
    this.targets.clear()
    FakeResizeObserver.live.delete(this)
  }
  fire() {
    this.callback([], this)
  }
}

const NativeResizeObserver = globalThis.ResizeObserver
beforeEach(() => {
  FakeResizeObserver.created = 0
  FakeResizeObserver.live.clear()
  globalThis.ResizeObserver = FakeResizeObserver
})
afterEach(async () => {
  globalThis.ResizeObserver = NativeResizeObserver
  await cleanup()
})

/** The block's height is what the test says it is, and every read is counted. */
let heightReads = 0
let written = 0
function block(lines: number) {
  const element = document.createElement('div')
  element.className = 'ce-block'
  element.textContent = `written ${++written}`
  Object.defineProperty(element, 'offsetHeight', {
    configurable: true,
    get: () => {
      heightReads++
      return lines * LINE
    },
  })
  return element
}

/** What the mounted probe last rendered, for the test to read. */
const live: {
  composer?: ReturnType<typeof useAui>['composer']
  writing?: ReturnType<typeof useWritingView>
  swap?: (editorKey: string) => void
} = {}

function Probe() {
  const aui = useAui()
  const shellRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const [key, setKey] = useState('a')
  const writing = useWritingView({ shellRef, trackRef, lineBudget: 6 })
  useLayoutEffect(() => {
    live.swap = setKey
    live.writing = writing
  }, [writing])
  useEffect(() => {
    live.composer = aui.composer
  }, [aui])
  return (
    <div ref={shellRef}>
      <div ref={trackRef}>
        <div key={key} className="theorem-composer-engine" data-editor={key}>
          <div className="codex-editor">
            <div className="codex-editor__redactor" />
          </div>
        </div>
      </div>
    </div>
  )
}

function Harness() {
  const runtime = useExternalStoreRuntime({
    messages: [],
    convertMessage: (message: ThreadMessageLike) => message,
    onNew: async () => {},
  })
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Probe />
    </AssistantRuntimeProvider>
  )
}

/** Delivers an observer report as the browser does, outside any act() batch. */
function report() {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const was = env.IS_REACT_ACT_ENVIRONMENT
  env.IS_REACT_ACT_ENVIRONMENT = false
  try {
    ;[...FakeResizeObserver.live][0]!.fire()
  } finally {
    env.IS_REACT_ACT_ENVIRONMENT = was
  }
}

const observer = () => [...FakeResizeObserver.live][0]!
const editor = (container: HTMLElement) =>
  container.querySelector<HTMLElement>('.theorem-composer-engine')!

const redactor = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('.codex-editor__redactor')!

test('typing does not rebuild the observer or read block heights', async () => {
  const { container } = await render(<Harness />)
  const surface = editor(container)
  redactor(surface).append(block(1))
  await act(async () => {
    observer().fire()
  })
  const created = FakeResizeObserver.created
  expect(FakeResizeObserver.live.size).toBe(1)
  // The first character leaves the empty state, which is one real re-measure.
  await act(async () => live.composer!.setText('h'))
  heightReads = 0
  const afterFirst = FakeResizeObserver.created
  for (const text of ['he', 'hel', 'hell', 'hello', 'hello ', 'hello w']) {
    await act(async () => live.composer!.setText(text))
  }
  expect(FakeResizeObserver.created).toBe(afterFirst)
  expect(afterFirst).toBeGreaterThanOrEqual(created)
  expect(FakeResizeObserver.live.size).toBe(1)
  expect(heightReads).toBe(0)
})

test('a pasted long draft switches to the writing view inside the observer callback', async () => {
  const { container } = await render(<Harness />)
  const surface = editor(container)
  redactor(surface).append(block(1))
  await act(async () => live.composer!.setText('x'))
  expect(live.writing!.view).toBe('compact')
  // The paste lands as a tall block; the next observer report is committed
  // synchronously, so no clipped frame is painted before the view changes.
  redactor(surface).append(block(20))
  report()
  expect(live.writing!.view).toBe('full')
  expect(live.writing!.lines).toBe(21)
})

test('a swapped editor is observed, and a long draft in it still switches the view', async () => {
  const { container } = await render(<Harness />)
  const first = editor(container)
  redactor(first).append(block(1))
  await act(async () => live.composer!.setText('x'))
  expect(live.writing!.view).toBe('compact')
  expect(observer().targets.has(first)).toBe(true)

  await act(async () => live.swap!('b'))
  const second = editor(container)
  expect(second).not.toBe(first)
  expect(second.dataset.editor).toBe('b')
  // Let the structure observer see the swap.
  await act(async () => {
    await Promise.resolve()
  })
  expect(observer().targets.has(second)).toBe(true)
  expect(observer().targets.has(first)).toBe(false)

  redactor(second).append(block(30))
  report()
  expect(live.writing!.view).toBe('full')
})

test('blocks added to the editor are observed and removed ones are released', async () => {
  const { container } = await render(<Harness />)
  const surface = editor(container)
  const one = block(1)
  redactor(surface).append(one)
  await act(async () => {
    await Promise.resolve()
  })
  expect(observer().targets.has(one)).toBe(true)
  const two = block(2)
  await act(async () => {
    redactor(surface).append(two)
    await Promise.resolve()
  })
  expect(observer().targets.has(two)).toBe(true)
  await act(async () => {
    one.remove()
    await Promise.resolve()
  })
  expect(observer().targets.has(one)).toBe(false)
})

test('the page scrolls only as far as the caret needs', () => {
  const page = { top: 50, bottom: 800 }
  expect(caretScrollDelta({ top: 300, bottom: 324 }, page)).toBe(0)
  expect(caretScrollDelta({ top: 1476, bottom: 1500 }, page)).toBe(700)
  expect(caretScrollDelta({ top: 10, bottom: 34 }, page)).toBe(-40)
})

test('only writing opens the writing view, not a change of width around the same words', async () => {
  const at = (text: string, width: number) => ({ text, width })
  expect(grewByWriting(null, at('long', 700))).toBe(true)
  expect(grewByWriting(at('a', 700), at('a b', 700))).toBe(true)
  // The page's scrollbar arrived with the new line.
  expect(grewByWriting(at('a', 700), at('a b', 685))).toBe(true)
  expect(grewByWriting(at('a', 700), at('a', 120))).toBe(false)
  // Typed since the last reading, but it is the resize that rewrapped it.
  expect(grewByWriting(at('', 700), at('a', 120))).toBe(false)

  const { container } = await render(<Harness />)
  const line = block(1)
  line.textContent = 'One short line.'
  let lines = 1
  Object.defineProperty(line, 'offsetHeight', { get: () => lines * LINE })
  const surface = editor(container)
  redactor(surface).append(line)
  await act(async () => live.composer!.setText('One short line.'))
  await act(async () => observer().fire())
  expect(live.writing!.view).toBe('compact')
  // A pane squeezed for a frame wraps it far past the budget.
  lines = 30
  await act(async () => observer().fire())
  expect(live.writing!.view).toBe('compact')
  lines = 1
  await act(async () => observer().fire())
  line.textContent = 'Now a long draft.'
  lines = 9
  await act(async () => observer().fire())
  expect(live.writing!.view).toBe('full')
})

test('a paste that reaches the page before the store still opens the writing view', async () => {
  const { container } = await render(<Harness />)
  // The editor holds the pasted lines and is measured while the store still
  // says the draft is empty.
  redactor(editor(container)).append(block(20))
  await act(async () => observer().fire())
  expect(live.writing!.view).toBe('compact')
  await act(async () => live.composer!.setText('Twenty pasted paragraphs'))
  expect(live.writing!.view).toBe('full')
})

test('opening writing view before typing stays open and returns to the remembered block', async () => {
  const { container } = await render(<Harness />)
  const surface = editor(container)
  const first = block(1)
  const last = block(1)
  first.contentEditable = last.contentEditable = 'true'
  first.tabIndex = -1
  last.tabIndex = 0
  redactor(surface).append(first, last)

  await act(async () => live.writing!.expand())
  expect(live.writing!.view).toBe('full')
  await waitFor(() => document.activeElement === last)
  await act(async () => live.writing!.returnToChat())
  expect(live.writing!.view).toBe('compact')
})
