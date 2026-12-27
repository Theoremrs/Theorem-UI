// What the card draws for the text a person decides on. Layout (line breaks,
// scrolling, the buttons staying on screen) is also verified in a real browser.
import { act } from 'react'
import { afterEach, expect, test } from 'bun:test'
import { ApprovalCard } from './approval-card'
import { cleanup, click, render } from '../../../../test/blocks/render'

afterEach(cleanup)

const HINT = 'Scroll to read all of it.'

async function card(title: string, command?: string) {
  const { container } = await render(
    <ApprovalCard
      state="request"
      title={title}
      subtitle="Run code"
      command={command}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  return {
    container,
    body: container.querySelector('[data-slot="approval-card-body"]'),
    question: container.querySelector('h5')!,
    command: container.querySelector('[data-slot="approval-card-command"]'),
  }
}

test('the question, subtitle, command, and detail labels keep their lines and indentation', async () => {
  const program = 'for f in files:\r\n    remove(f)\n\tdone'
  const { container } = await render(
    <ApprovalCard
      state="request"
      title={program}
      subtitle={'Run\ncode'}
      description={'Line 1\n  Line 2'}
      command={program}
      details={[{ label: 'Path\nLine2', value: 'a\n  b' }]}
      onAllowOnce={() => {}}
    />,
  )
  const question = container.querySelector('h5')!
  const command = container.querySelector(
    '[data-slot="approval-card-command"]',
  )!
  const dt = container.querySelector('dt')!
  const subtitle = container.querySelector(
    '[data-slot="approval-card-subtitle"]',
  )!
  // Carriage returns are shown explicitly so CRLF cannot disguise itself as LF.
  const written = 'for f in files:⟨U+000D⟩\n    remove(f)\n\tdone'
  expect(question.textContent).toBe(written)
  expect(command.textContent).toBe(written)
  expect(subtitle.textContent).toBe('Run\ncode')
  expect(dt.textContent).toBe('Path\nLine2')
  for (const el of [question, command, subtitle, dt]) {
    expect(el.className).toContain('whitespace-pre-wrap')
  }
})

test('a bounded scrolling body says when there is more, takes the keyboard, and keeps buttons outside it', async () => {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 500,
  })
  try {
    const { body, container } = await card('program', 'arguments')
    expect(body).not.toBeNull()
    expect(body!.className).toContain('overflow-y-auto')
    expect(body!.getAttribute('tabindex')).toBe('0')
    expect(body!.getAttribute('role')).toBe('region')
    const hintId = body!.getAttribute('aria-describedby')
    expect(hintId).toBeTruthy()
    expect(
      container.querySelector(`#${CSS.escape(hintId!)}`)?.textContent,
    ).toBe(HINT)
    expect(container.textContent.split(HINT)).toHaveLength(2)
    const allowBtn = container.querySelector(
      '[data-slot="approval-card-allow-once"]',
    )!
    expect(body!.contains(allowBtn)).toBe(false)
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
  }
})

test('a body that shows everything has no hint and does not take focus', async () => {
  const { body, container } = await card('Allow this tool to run?', '{}')
  expect(body).not.toBeNull()
  expect(body!.getAttribute('tabindex')).toBeNull()
  expect(body!.getAttribute('role')).toBeNull()
  expect(container.textContent).not.toContain(HINT)
})

test.each([
  ['a right-to-left override', '\u202E', '⟨U+202E⟩'],
  ['a right-to-left mark', '\u200F', '⟨U+200F⟩'],
  ['a left-to-right mark', '\u200E', '⟨U+200E⟩'],
  ['a zero-width space', '\u200B', '⟨U+200B⟩'],
  ['a lone carriage return', '\r', '⟨U+000D⟩'],
  ['an escape', '\u001B', '⟨U+001B⟩'],
  ['a line separator', '\u2028', '⟨U+2028⟩'],
  ['a non-breaking space', '\u00A0', '⟨U+00A0⟩'],
  ['a hair space', '\u200A', '⟨U+200A⟩'],
  ['a braille blank', '\u2800', '⟨U+2800⟩'],
  ['a filler that draws blank', '\u3164', '⟨U+3164⟩'],
  ['a tag character', '\u{E0041}', '⟨U+E0041⟩'],
  ['a joiner outside an emoji', '\u200D', '⟨U+200D⟩'],
  ['a noncharacter', '\uFDD0', '⟨U+FDD0⟩'],
  ['an unpaired surrogate', '\uD800', '⟨U+D800⟩'],
])('%s is shown, not obeyed', async (_name, hidden, shown) => {
  const { question, command } = await card(`rm ${hidden}a`, `x${hidden}`)
  expect(question.textContent).toBe(`rm ${shown}a`)
  expect(command!.textContent).toBe(`x${shown}`)
})

test('visible sequences keep their shape while redundant or fake sequences are shown', async () => {
  const visible = 'Send ⚠️ to 👩🏽‍💻, 👨‍👩‍👧, 1️⃣ #️⃣ *️⃣, 🏴󠁧󠁢󠁥󠁮󠁧󠁿 🏴󠁧󠁢󠁳󠁣󠁴󠁿 🏴󠁧󠁢󠁷󠁬󠁳󠁿, می‌خواهم, क्\u200Dष'
  const { question } = await card(visible)
  expect(question.textContent).toBe(visible)

  const redundant = await card('😀\uFE0F ⚠️\uFE0F 😀\u200D😀')
  expect(redundant.question.textContent).toBe(
    '😀⟨U+FE0F⟩ ⚠️⟨U+FE0F⟩ 😀⟨U+200D⟩😀',
  )
})

test('spelled-out tokens are marked apart from literal ⟨U+202E⟩ text', async () => {
  const { question } = await card('literal ⟨U+202E⟩ vs real \u202E!')
  expect(question.textContent).toBe('literal ⟨U+202E⟩ vs real ⟨U+202E⟩!')
  const tokens = question.querySelectorAll('[data-slot="unseen-char"]')
  expect(tokens).toHaveLength(1)
  expect(tokens[0]?.textContent).toBe('⟨U+202E⟩')
})

test('hidden characters in subtitle, description, details, statusLabel, and custom button labels are shown', async () => {
  const { container, rerender } = await render(
    <ApprovalCard
      state="request"
      title="Allow tool?"
      subtitle={'Run\u202Ecode'}
      description={'Desc\u202Ebody'}
      details={[{ label: 'Path\u200B', value: 'a\u202Eb' }]}
      allowOnceLabel={'Allow\u202E yneD'}
      alwaysAllowLabel="Deny"
      denyLabel={'No\u200Bway'}
      onAllowOnce={() => {}}
      onAlwaysAllow={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(container.textContent).toContain('Run⟨U+202E⟩code')
  expect(container.textContent).toContain('Desc⟨U+202E⟩body')
  expect(container.textContent).toContain('Path⟨U+200B⟩')
  expect(container.textContent).toContain('a⟨U+202E⟩b')
  expect(container.textContent).toContain('Allow⟨U+202E⟩ yneD')
  expect(container.textContent).toContain('No⟨U+200B⟩way')
  expect(container.textContent).not.toContain('\u202E')

  // Fixed words remain on the buttons so a person can always tell yes from no.
  const allowOnceBtn = container.querySelector(
    '[data-slot="approval-card-allow-once"]',
  )!
  const alwaysAllowBtn = container.querySelector(
    '[data-slot="approval-card-always-allow"]',
  )!
  const denyBtn = container.querySelector('[data-slot="approval-card-deny"]')!
  expect(allowOnceBtn.textContent).toBe('Allow once')
  expect(alwaysAllowBtn.textContent).toBe('Always allow')
  expect(denyBtn.textContent).toBe('Deny')
  expect(allowOnceBtn.className).not.toContain('whitespace-nowrap')

  await rerender(
    <ApprovalCard
      state="denied"
      title="Allow tool?"
      subtitle="Run code"
      statusLabel={'Blocked\u202Enow'}
    />,
  )
  expect(container.textContent).toContain('Blocked⟨U+202E⟩now')
  expect(container.textContent).not.toContain('\u202E')
})

test('changing what is asked scrolls back to top, blurs Allow, blocks Allow for 500 ms, and keeps Deny immediate', async () => {
  let allowed = 0
  let alwaysAllowed = 0
  let denied = 0
  const { container, rerender } = await render(
    <ApprovalCard
      state="request"
      title="Read notes.txt"
      subtitle="Run code"
      command="cat notes.txt"
      onAllowOnce={() => {
        allowed += 1
      }}
      onAlwaysAllow={() => {
        alwaysAllowed += 1
      }}
      onDeny={() => {
        denied += 1
      }}
    />,
  )
  const body = container.querySelector('[data-slot="approval-card-body"]')!
  const allowBtn = container.querySelector(
    '[data-slot="approval-card-allow-once"]',
  ) as HTMLButtonElement
  const alwaysBtn = container.querySelector(
    '[data-slot="approval-card-always-allow"]',
  ) as HTMLButtonElement
  const denyBtn = container.querySelector(
    '[data-slot="approval-card-deny"]',
  ) as HTMLButtonElement
  body.scrollTop = 200
  allowBtn.focus()
  expect(document.activeElement).toBe(allowBtn)

  await rerender(
    <ApprovalCard
      state="request"
      title="Delete everything"
      subtitle="Run code"
      command="rm -rf /"
      onAllowOnce={() => {
        allowed += 1
      }}
      onAlwaysAllow={() => {
        alwaysAllowed += 1
      }}
      onDeny={() => {
        denied += 1
      }}
    />,
  )

  expect(body.scrollTop).toBe(0)
  expect(document.activeElement).not.toBe(allowBtn)
  expect(allowBtn.disabled).toBe(true)
  expect(alwaysBtn.disabled).toBe(true)
  expect(denyBtn.disabled).toBe(false)

  await click(allowBtn)
  await click(alwaysBtn)
  expect(allowed).toBe(0)
  expect(alwaysAllowed).toBe(0)

  await click(denyBtn)
  expect(denied).toBe(1)

  await act(() => new Promise((resolve) => setTimeout(resolve, 550)))
  expect(allowBtn.disabled).toBe(false)
  expect(alwaysBtn.disabled).toBe(false)
  await click(allowBtn)
  await click(alwaysBtn)
  expect(allowed).toBe(1)
  expect(alwaysAllowed).toBe(1)
})

test('re-measures overflow when fonts finish loading', async () => {
  let height = 0
  let resolveFonts!: () => void
  const origFonts = Object.getOwnPropertyDescriptor(document, 'fonts')
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      ready: new Promise<void>((r) => {
        resolveFonts = r
      }),
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => height,
  })
  try {
    const { container, body } = await card('Wait for fonts')
    expect(container.textContent).not.toContain(HINT)
    expect(body!.getAttribute('tabindex')).toBeNull()

    height = 500
    resolveFonts()
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
    expect(container.textContent).toContain(HINT)
    expect(body!.getAttribute('tabindex')).toBe('0')
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
    if (origFonts) Object.defineProperty(document, 'fonts', origFonts)
    else Reflect.deleteProperty(document, 'fonts')
  }
})

test('re-measures overflow when inner content resizes inside a fixed-height body', async () => {
  let height = 0
  const observed: Element[] = []
  let callback: ResizeObserverCallback | undefined
  const OrigRO = globalThis.ResizeObserver
  globalThis.ResizeObserver = class {
    constructor(cb: ResizeObserverCallback) {
      callback = cb
    }
    observe(target: Element) {
      observed.push(target)
    }
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => height,
  })
  try {
    const { container, body } = await card('Content grows later')
    expect(container.textContent).not.toContain(HINT)
    const content = container.querySelector(
      '[data-slot="approval-card-content"]',
    )
    expect(content).not.toBeNull()
    expect(observed).toContain(body!)
    expect(observed).toContain(content!)

    height = 500
    await act(async () => {
      callback!([], {} as ResizeObserver)
    })
    expect(container.textContent).toContain(HINT)
    expect(body!.getAttribute('tabindex')).toBe('0')
  } finally {
    globalThis.ResizeObserver = OrigRO
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
  }
})

test('a question of thousands of lines keeps every line without truncation', async () => {
  const lines = Array.from({ length: 3000 }, (_, i) => `line_${i}`)
  const { question } = await card(lines.join('\n'))
  expect(question.textContent.startsWith('line_0\n')).toBe(true)
  expect(question.textContent.endsWith('\nline_2999')).toBe(true)
  expect(question.textContent.split('\n')).toHaveLength(3000)
})
