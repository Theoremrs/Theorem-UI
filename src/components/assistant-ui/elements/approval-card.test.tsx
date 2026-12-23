import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { ApprovalCard } from './approval-card'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let root: Root | undefined
let container: HTMLDivElement
const undo: (() => void)[] = []

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  container.remove()
  for (const restore of undo.splice(0)) restore()
})

function render(title: string) {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() =>
    root!.render(
      <ApprovalCard
        state="request"
        title={title}
        subtitle="Send message · high risk"
        onDeny={() => {}}
        onAlwaysAllow={() => {}}
        onAllowOnce={() => {}}
      />,
    ),
  )
}

/** happy-dom lays nothing out: say how tall every element's content and box are. */
function heights(content: number, box: number) {
  for (const [key, value] of [
    ['scrollHeight', content],
    ['clientHeight', box],
  ] as const) {
    const saved = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get: () => value,
    })
    undo.push(() => {
      if (saved) Object.defineProperty(HTMLElement.prototype, key, saved)
      else Reflect.deleteProperty(HTMLElement.prototype, key)
    })
  }
}

const card = () => container.querySelector('[data-slot="approval-card"]')!
const request = () =>
  container.querySelector<HTMLElement>('[data-slot="approval-card-request"]')
const more = () =>
  container.querySelector<HTMLElement>('[data-slot="approval-card-more"]')
const name = () =>
  document.getElementById(card().getAttribute('aria-labelledby')!)!.textContent
const focusOrder = () =>
  [...card().querySelectorAll<HTMLElement>('button, [tabindex="0"]')].map(
    (element) => element.dataset.slot,
  )

const buttons = [
  'approval-card-deny',
  'approval-card-always-allow',
  'approval-card-allow-once',
]

test('a short summary is the card’s title, with nothing added', () => {
  heights(500, 100)
  render('Allow Theorem to run this command?')
  expect(name()).toBe('Allow Theorem to run this command?')
  expect(request()).toBeNull()
  expect(more()).toBeNull()
  expect(focusOrder()).toEqual(buttons)
})

test('a multi-line summary keeps its lines, under a short name', () => {
  const text = 'Send this message?\n\n  Hello team,\nDelete the old folder.'
  render(text)
  expect(name()).toBe('Review this request')
  expect(request()!.textContent).toBe(text)
  expect(request()!.firstElementChild!.className).toContain(
    'whitespace-pre-wrap',
  )
  expect(request()!.getAttribute('aria-label')).toBe('Full request')
  expect(focusOrder()).toEqual(['approval-card-request', ...buttons])
  expect(card().getAttribute('aria-describedby')).toBeNull()
})

test('a very long single line wraps and scrolls, and says there is more', () => {
  heights(500, 100)
  const text = `Run ${'x'.repeat(4000)} then delete everything`
  render(text)
  expect(name()).toBe('Review this request')
  expect(request()!.textContent).toBe(text)
  expect(request()!.className).toContain('overflow-y-auto')
  expect(request()!.className).toContain('max-h-')
  expect(request()!.firstElementChild!.className).toContain(
    '[overflow-wrap:anywhere]',
  )
  expect(request()!.querySelector('button')).toBeNull()
  expect(more()!.textContent).toContain('More below')
  expect(more()!.className).not.toContain('invisible')

  // Read to the end: the cue goes, and its line stays so nothing jumps.
  request()!.scrollTop = 400
  act(() => {
    request()!.dispatchEvent(new Event('scroll', { bubbles: true }))
  })
  expect(more()!.className).toContain('invisible')
})

test('a long summary that fits on screen claims nothing below', () => {
  heights(100, 100)
  render(`Run ${'word '.repeat(40)}`)
  expect(request()).not.toBeNull()
  expect(more()).toBeNull()
})

test('text that looks like markup stays text', () => {
  const text =
    '<img src=x onerror=alert(1)>\n**Safe** [click](https://example.com) &amp; <b>ok</b>'
  render(text)
  expect(request()!.textContent).toBe(text)
  expect(request()!.querySelectorAll('img, a, b, strong')).toHaveLength(0)
  expect(request()!.firstElementChild!.children).toHaveLength(0)
})
