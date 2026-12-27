// What the card draws for the text a person decides on. Layout (line breaks,
// scrolling, the buttons staying on screen) is also verified in a real browser.
import { act } from 'react'
import { afterEach, expect, test } from 'bun:test'
import { ApprovalCard } from './approval-card'
import { cleanup, click, render } from '../../../../test/blocks/render'

afterEach(cleanup)

const HINT = 'Scroll to read all of it.'
const OPTIONS_HINT = 'Scroll options to read all of them.'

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
  const written = 'for f in files:⟨U+000D⟩\n    remove(f)\n\tdone'
  expect(question.textContent).toBe(written)
  expect(command.textContent).toBe(written)
  expect(subtitle.textContent).toBe('Run\ncode')
  expect(dt.textContent).toBe('Path\nLine2')
  for (const el of [question, command, subtitle, dt]) {
    expect(el.className).toContain('whitespace-pre-wrap')
  }
})

test('a bounded scrolling body says when there is more, takes the keyboard, and keeps buttons and supplied option labels outside it', async () => {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 500,
  })
  try {
    const { container } = await render(
      <ApprovalCard
        state="request"
        title="program"
        subtitle="Run code"
        command="arguments"
        allowOnceLabel="Allow for every project"
        onAllowOnce={() => {}}
        onDeny={() => {}}
      />,
    )
    const body = container.querySelector('[data-slot="approval-card-body"]')!
    const options = container.querySelector(
      '[data-slot="approval-card-option-labels"]',
    )!
    expect(body.className).toContain('overflow-y-auto')
    expect(body.getAttribute('tabindex')).toBe('0')
    expect(body.getAttribute('role')).toBe('region')
    const hintId = body.getAttribute('aria-describedby')
    expect(hintId).toBeTruthy()
    expect(
      container.querySelector(`#${CSS.escape(hintId!)}`)?.textContent,
    ).toBe(HINT)
    // Differing option labels sit OUTSIDE the scrolling body with their own scroll hint.
    expect(body.contains(options)).toBe(false)
    expect(options.textContent).toContain('Allow once:')
    expect(options.textContent).toContain('Allow for every project')
    expect(options.getAttribute('tabindex')).toBe('0')
    expect(options.getAttribute('role')).toBe('region')
    const optHintId = options.getAttribute('aria-describedby')
    expect(optHintId).toBeTruthy()
    expect(
      container.querySelector(`#${CSS.escape(optHintId!)}`)?.textContent,
    ).toBe(OPTIONS_HINT)
    const allowBtn = container.querySelector(
      '[data-slot="approval-card-allow-once"]',
    )!
    expect(body.contains(allowBtn)).toBe(false)
    expect(options.contains(allowBtn)).toBe(false)
  } finally {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollHeight')
  }
})

test('a body that shows everything reserves its hint slot height without showing text or taking focus', async () => {
  const { body, container } = await card('Allow this tool to run?', '{}')
  expect(body).not.toBeNull()
  expect(body!.getAttribute('tabindex')).toBeNull()
  expect(body!.getAttribute('role')).toBeNull()
  expect(container.textContent).not.toContain(HINT)
  const hintSlot = container.querySelector(
    '[data-slot="approval-card-hint-slot"]',
  )!
  expect(hintSlot.className).toContain('min-h-4')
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

test('visible sequences keep their shape while redundant selectors and fake sequences are shown', async () => {
  const visible = 'Send ⚠️ to 👩🏽‍💻, 👨‍👩‍👧, 1️⃣ #️⃣ *️⃣, 🏴󠁧󠁢󠁥󠁮󠁧󠁿 🏴󠁧󠁢󠁳󠁣󠁴󠁿 🏴󠁧󠁢󠁷󠁬󠁳󠁿, می‌خواهم, क्\u200Dष'
  const { question } = await card(visible)
  expect(question.textContent).toBe(visible)

  const redundant = await card('😀\uFE0F ⚠️\uFE0F a\u200Db')
  expect(redundant.question.textContent).toBe(
    '😀⟨U+FE0F⟩ ⚠️⟨U+FE0F⟩ a⟨U+200D⟩b',
  )
})

test('spelled-out tokens are marked apart from literal ⟨U+202E⟩ text, with runs coalesced and styled marks capped at 200', async () => {
  const { question } = await card('literal ⟨U+202E⟩ vs real \u202E!')
  expect(question.textContent).toBe('literal ⟨U+202E⟩ vs real ⟨U+202E⟩!')
  const tokens = question.querySelectorAll('[data-slot="unseen-char"]')
  expect(tokens).toHaveLength(1)
  expect(tokens[0]?.textContent).toBe('⟨U+202E⟩')

  const repeated = await card('\u200B'.repeat(5000))
  expect(repeated.question.textContent).toBe('⟨U+200B ×5000⟩')
  expect(
    repeated.question.querySelectorAll('[data-slot="unseen-char"]'),
  ).toHaveLength(1)

  const alternating = await card('\u0007\u0008'.repeat(250))
  expect(
    alternating.question.querySelectorAll('[data-slot="unseen-char"]'),
  ).toHaveLength(200)
  expect(alternating.question.textContent.split('⟨U+0007⟩')).toHaveLength(251)
  expect(alternating.question.textContent.split('⟨U+0008⟩')).toHaveLength(251)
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

test('Allow waits 500 ms on first appearance with no change message, while Deny works at once', async () => {
  let allowed = 0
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
      onDeny={() => {
        denied += 1
      }}
    />,
  )
  const allowBtn = container.querySelector(
    '[data-slot="approval-card-allow-once"]',
  ) as HTMLButtonElement
  const denyBtn = container.querySelector(
    '[data-slot="approval-card-deny"]',
  ) as HTMLButtonElement
  const notice = container.querySelector(
    '[data-slot="approval-card-change-notice"]',
  )!

  expect(allowBtn.disabled).toBe(true)
  expect(denyBtn.disabled).toBe(false)
  expect(notice.textContent).toBe('')

  await click(allowBtn)
  expect(allowed).toBe(0)
  await click(denyBtn)
  expect(denied).toBe(1)

  await act(() => new Promise((resolve) => setTimeout(resolve, 550)))
  expect(allowBtn.disabled).toBe(false)

  // Unrelated prop changes (className, callback identity) do not re-block Allow.
  await rerender(
    <ApprovalCard
      state="request"
      className="max-w-lg"
      title="Read notes.txt"
      subtitle="Run code"
      command="cat notes.txt"
      onAllowOnce={() => {
        allowed += 1
      }}
      onDeny={() => {
        denied += 1
      }}
    />,
  )
  expect(allowBtn.disabled).toBe(false)
  await click(allowBtn)
  expect(allowed).toBe(1)
})

test('changing what is asked scrolls back to top, blurs Allow, shows change notice, blocks Allow until 500 ms unchanged, and keeps Deny immediate', async () => {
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
  await act(() => new Promise((resolve) => setTimeout(resolve, 550)))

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
  const notice = container.querySelector(
    '[data-slot="approval-card-change-notice"]',
  )!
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
  expect(notice.textContent).toBe('This request just changed.')

  // Continuous changes keep Allow blocked with no upper cap.
  for (let i = 0; i < 3; i += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)))
    await rerender(
      <ApprovalCard
        state="request"
        title={`Delete everything ${i}`}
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
    expect(allowBtn.disabled).toBe(true)
    expect(notice.textContent).toBe('This request just changed.')
  }

  await click(allowBtn)
  await click(alwaysBtn)
  expect(allowed).toBe(0)
  expect(alwaysAllowed).toBe(0)

  await click(denyBtn)
  expect(denied).toBe(1)

  await act(() => new Promise((resolve) => setTimeout(resolve, 550)))
  expect(allowBtn.disabled).toBe(false)
  expect(alwaysBtn.disabled).toBe(false)
  expect(notice.textContent).toBe('')
  await click(allowBtn)
  await click(alwaysBtn)
  expect(allowed).toBe(1)
  expect(alwaysAllowed).toBe(1)
})

test('a change made while not in request state still blocks Allow for 500 ms on return to request', async () => {
  const { container, rerender } = await render(
    <ApprovalCard
      state="request"
      title="Step 1"
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 550)))
  expect(
    (
      container.querySelector(
        '[data-slot="approval-card-allow-once"]',
      ) as HTMLButtonElement
    ).disabled,
  ).toBe(false)

  // Changes while `running`, then returns to `request` (e.g. failed round-trip).
  await rerender(
    <ApprovalCard
      state="running"
      title="Step 2 (changed while running)"
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  await rerender(
    <ApprovalCard
      state="request"
      title="Step 2 (changed while running)"
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  const allowBtn = container.querySelector(
    '[data-slot="approval-card-allow-once"]',
  ) as HTMLButtonElement
  expect(allowBtn.disabled).toBe(true)
  expect(
    container.querySelector('[data-slot="approval-card-change-notice"]')!
      .textContent,
  ).toBe('This request just changed.')
})

test('re-measures overflow when fonts finish loading or loadingdone fires', async () => {
  let height = 0
  let resolveFonts!: () => void
  const listeners = new Set<() => void>()
  const origFonts = Object.getOwnPropertyDescriptor(document, 'fonts')
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: {
      ready: new Promise<void>((r) => {
        resolveFonts = r
      }),
      addEventListener: (event: string, fn: () => void) => {
        if (event === 'loadingdone') listeners.add(fn)
      },
      removeEventListener: (event: string, fn: () => void) => {
        if (event === 'loadingdone') listeners.delete(fn)
      },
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

    // Now simulate a late font swap via `loadingdone` after `ready` already resolved.
    height = 0
    await act(async () => {
      for (const fn of listeners) fn()
    })
    expect(container.textContent).not.toContain(HINT)
    expect(body!.getAttribute('tabindex')).toBeNull()

    height = 500
    await act(async () => {
      for (const fn of listeners) fn()
    })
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

test('very long alternating unseen runs chunk fallback text with content-visibility: auto without dropping characters', async () => {
  const pairs = 2_000 // 4,000 unseen chars -> 200 styled marks + ~30,400 chars of plain fallback text
  const { question } = await card(`Alt ${'\u200B\u200C'.repeat(pairs)} end`)
  expect(question.querySelectorAll('[data-slot="unseen-char"]')).toHaveLength(
    200,
  )
  const chunks = question.querySelectorAll<HTMLElement>(
    '[data-slot="visible-text-chunk"]',
  )
  expect(chunks.length).toBeGreaterThan(1)
  for (const chunk of chunks) {
    expect(chunk.style.contentVisibility).toBe('auto')
  }
  expect(question.textContent).toBe(
    `Alt ${'⟨U+200B⟩⟨U+200C⟩'.repeat(pairs)} end`,
  )
})
