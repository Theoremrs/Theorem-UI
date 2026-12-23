import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import type { ComponentProps } from 'react'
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

function approvalElement(
  title: string,
  extra: Partial<ComponentProps<typeof ApprovalCard>>,
) {
  return (
    <ApprovalCard
      state="request"
      title={title}
      subtitle="Send message · high risk"
      onDeny={() => {}}
      onAlwaysAllow={() => {}}
      onAllowOnce={() => {}}
      {...extra}
    />
  )
}

function render(
  title: string,
  extra: Partial<ComponentProps<typeof ApprovalCard>> = {},
) {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root!.render(approvalElement(title, extra)))
}

const rerender = (title: string) =>
  act(() => root!.render(approvalElement(title, {})))

/**
 * happy-dom lays nothing out: say how tall every element's content and box are.
 * The returned sizes can be changed later.
 */
function heights(content: number, box: number) {
  const size = { scrollHeight: content, clientHeight: box }
  for (const key of ['scrollHeight', 'clientHeight'] as const) {
    const saved = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)
    Object.defineProperty(HTMLElement.prototype, key, {
      configurable: true,
      get: () => size[key],
    })
    undo.push(() => {
      if (saved) Object.defineProperty(HTMLElement.prototype, key, saved)
      else Reflect.deleteProperty(HTMLElement.prototype, key)
    })
  }
  return size
}

/** happy-dom never reports a resize: stand in for the observer and fire it. */
function observers() {
  const watching = new Map<Element, () => void>()
  const saved = globalThis.ResizeObserver
  globalThis.ResizeObserver = class {
    private readonly callback: () => void
    constructor(callback: () => void) {
      this.callback = callback
    }
    observe(element: Element) {
      watching.set(element, this.callback)
    }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  undo.push(() => {
    globalThis.ResizeObserver = saved
  })
  return {
    resized(element: Element) {
      const callback = watching.get(element)
      expect(callback).toBeDefined()
      act(() => callback!())
    },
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

test('a resize or text that grows brings the cue back', () => {
  const observer = observers()
  const size = heights(100, 100)
  render(`Run ${'word '.repeat(40)}`)
  expect(more()).toBeNull()

  // A narrower window: the box no longer holds it.
  size.scrollHeight = 500
  observer.resized(request()!)
  expect(more()!.className).not.toContain('invisible')
  size.scrollHeight = 100
  observer.resized(request()!)
  expect(more()).toBeNull()

  // Late fonts change the text inside a box that keeps its size.
  size.scrollHeight = 500
  observer.resized(request()!.firstElementChild!)
  expect(more()).not.toBeNull()

  // The text itself grows.
  size.scrollHeight = 100
  observer.resized(request()!)
  size.scrollHeight = 900
  rerender(`Run ${'word '.repeat(400)}`)
  expect(more()).not.toBeNull()
})

test('hidden and reordering characters are written out everywhere', () => {
  render('Open \u202egnp.exe and a\u200bb', {
    command: 'rm \u2066x\u2069',
    subtitle: 'sh\u200dell · high risk',
    allowOnceLabel: 'Allow\u202e once',
    details: [{ label: 'pa\u00adth', value: 'a\rb' }],
  })
  expect(name()).toBe('Open \\u{202e}gnp.exe and a\\u{200b}b')
  const said = card().textContent
  for (const spelled of [
    'rm \\u{2066}x\\u{2069}',
    'sh\\u{200d}ell',
    'Allow\\u{202e} once',
    'pa\\u{ad}th',
    'a\\u{d}b',
  ])
    expect(said).toContain(spelled)
  expect(said).not.toMatch(/\u00ad|\u200b|\u200d|\u202e|\u2066|\u2069|\r/)
})

test('characters that draw nothing are written out, tags and selectors too', () => {
  const unseen = [
    0x34f, 0x115f, 0x180b, 0x2800, 0x3164, 0xfe00, 0xfe0f, 0xffa0, 0xfffc, 0xa0,
    0x3000, 0x1d173, 0xe0000, 0xe0041, 0xe007f, 0xe0100, 0xe01ef,
  ]
  render(`a${unseen.map((c) => String.fromCodePoint(c)).join('a')}a`)
  expect(request()!.textContent).toBe(
    `a${unseen.map((c) => `\\u{${c.toString(16)}}`).join('a')}a`,
  )
  // A joiner that would hide beside one of them, or between plain marks.
  rerender('\u{1F468}\u{e0041}\u200d\u{1F469} -\u200d-')
  // Short, so it is the heading.
  expect(name()).toBe('\u{1F468}\\u{e0041}\\u{200d}\u{1F469} -\\u{200d}-')
})

test('only a wrap point stays a zero-width space, and emoji stay whole', () => {
  const family = '\u{1F468}\u200d\u{1F469}\u200d\u{1F467}'
  const wrapped = `${'x'.repeat(40)}\u200b${'y'.repeat(40)}\u200bz ${family}\r\n`
  render(`${wrapped}${'q'.repeat(39)}\u200bend`)
  expect(request()!.textContent).toBe(
    `${'x'.repeat(40)}\u200b${'y'.repeat(40)}\u200bz ${family}\n${'q'.repeat(39)}\\u{200b}end`,
  )
})

test('a short title keeps its repeated spaces', () => {
  render('Run  rm   -rf')
  expect(name()).toBe('Run  rm   -rf')
  expect(
    document.getElementById(card().getAttribute('aria-labelledby')!)!.className,
  ).toContain('whitespace-pre-wrap')
})

test('a very long request is announced briefly, a shorter one in full', () => {
  render(`Run ${'word '.repeat(40)}`)
  expect(card().getAttribute('role')).toBe('alert')
  expect(card().querySelector('[role="alert"]')).toBeNull()
  rerender(`Run ${'word '.repeat(400)}`)
  expect(card().getAttribute('role')).toBe('group')
  const announcement = card().querySelector('[role="alert"]')!
  expect(announcement.textContent).toContain('waiting for your approval')
  expect(announcement.textContent).not.toContain('word')
  expect(announcement.className).toContain('sr-only')
})

test('long arguments scroll in place; short ones look as before', () => {
  heights(500, 100)
  render('Allow this command?', { command: `{"command":"${'x'.repeat(900)}"}` })
  const box = container.querySelector('[data-slot="approval-card-command"]')!
  expect(box.className).toContain('max-h-')
  expect(box.getAttribute('aria-label')).toBe('Arguments')
  expect(more()).not.toBeNull()
  expect(focusOrder()).toEqual(['approval-card-command', ...buttons])
  act(() =>
    root!.render(approvalElement('Allow this command?', { command: 'ls -la' })),
  )
  expect(
    container.querySelector('[data-slot="approval-card-command"]'),
  ).toBeNull()
  expect(card().textContent).toContain('ls -la')
})

test('a joiner or a selector stays only where it shapes an emoji', () => {
  // A red heart, a keycap, a family, a technician with a skin tone.
  const kept =
    '\u2764\ufe0f 1\ufe0f\u20e3 \u{1f468}\u200d\u{1f469} \u{1f469}\u{1f3fd}\u200d\u{1f4bb}'
  render(kept)
  expect(name()).toBe(kept)
  // `.`, a joiner and `./` must not read as `../`; nor a dot leader beside one.
  rerender('.\u200d./ \u2024\u200d./ a\ufe0f 1\ufe0f')
  expect(name()).toBe('.\\u{200d}./ \u2024\\u{200d}./ a\\u{fe0f} 1\\u{fe0f}')
})

test('only the summary has wrap points; anywhere else a zero-width space is written out', () => {
  const sent = `${'x'.repeat(40)}\u200by`
  const spelled = `${'x'.repeat(40)}\\u{200b}y`
  render('Allow this?', {
    command: sent,
    description: sent,
    allowOnceLabel: sent,
    details: [{ label: 'path', value: sent }],
  })
  expect(card().textContent.split(spelled)).toHaveLength(5)
  expect(card().textContent).not.toContain('\u200b')
})

test('short arguments keep their repeated spaces', () => {
  render('Allow this command?', { command: 'rm  -rf   build' })
  const argued = [...card().querySelectorAll('div')].find(
    (box) => box.textContent === 'rm  -rf   build',
  )!
  expect(argued.className).toContain('whitespace-pre-wrap')
})

test('a long run of blanks in a title does not freeze the card', () => {
  const began = performance.now()
  render(`Run a${' '.repeat(128_000)}b`)
  // A pattern anchored at the end takes many seconds here.
  expect(performance.now() - began).toBeLessThan(5000)
  expect(request()!.textContent).toHaveLength('Run ab'.length + 128_000)
}, 20_000)
