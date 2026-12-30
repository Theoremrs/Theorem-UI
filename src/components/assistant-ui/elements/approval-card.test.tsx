// What the card draws for the text a person decides on. Layout (line breaks,
// scrolling, the buttons staying on screen) is also verified in a real browser.
import { act } from 'react'
import { afterEach, expect, test } from 'bun:test'
import { saveProperty } from '../../../../test/restore-property'
import { VisibleText } from '@/components/ui/visible-text'
import { LONG_LINE_LIMIT } from '@/lib/theorem/visible-text'
import { ApprovalCard } from './approval-card'
import { useVisibleSettle } from '../utils/use-visible-settle'
import { cleanup, click, render } from '../../../../test/blocks/render'

const restoreVisibility = saveProperty(document, 'visibilityState')
afterEach(async () => {
  await cleanup()
  restoreVisibility()
})

const wait = (ms: number) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })

const isWaiting = (btn: HTMLButtonElement) =>
  btn.getAttribute('aria-disabled') === 'true'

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
  const restoreHeight = saveProperty(HTMLElement.prototype, 'scrollHeight')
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
    restoreHeight()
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

test('Allow waits 500 ms on first appearance with aria-disabled and no change message, while Deny works at once', async () => {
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

  expect(allowBtn.disabled).toBe(false)
  expect(isWaiting(allowBtn)).toBe(true)
  expect(denyBtn.disabled).toBe(false)
  expect(isWaiting(denyBtn)).toBe(false)
  expect(notice.textContent).toBe('')

  await click(allowBtn)
  expect(allowed).toBe(0)
  await click(denyBtn)
  expect(denied).toBe(1)

  await wait(550)
  expect(isWaiting(allowBtn)).toBe(false)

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
  expect(isWaiting(allowBtn)).toBe(false)
  await click(allowBtn)
  expect(allowed).toBe(1)
})

test('changing what is asked scrolls back to top, keeps focus on Allow, shows one non-repeating change notice, blocks Allow until 500 ms unchanged, and keeps Deny immediate', async () => {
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
  await wait(550)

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
  expect(document.activeElement).toBe(allowBtn)
  expect(allowBtn.disabled).toBe(false)
  expect(alwaysBtn.disabled).toBe(false)
  expect(isWaiting(allowBtn)).toBe(true)
  expect(isWaiting(alwaysBtn)).toBe(true)
  expect(isWaiting(denyBtn)).toBe(false)
  expect(notice.textContent).toBe('This request just changed.')

  // Continuous streaming changes keep Allow blocked with no upper cap and keep
  // the same notice text without repeating.
  const noticeTextNode = notice.firstChild
  for (let i = 0; i < 3; i += 1) {
    await wait(200)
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
    expect(isWaiting(allowBtn)).toBe(true)
    expect(document.activeElement).toBe(allowBtn)
    expect(notice.textContent).toBe('This request just changed.')
    expect(notice.firstChild).toBe(noticeTextNode)
  }

  await click(allowBtn)
  await click(alwaysBtn)
  expect(allowed).toBe(0)
  expect(alwaysAllowed).toBe(0)

  await click(denyBtn)
  expect(denied).toBe(1)

  await wait(550)
  expect(isWaiting(allowBtn)).toBe(false)
  expect(isWaiting(alwaysBtn)).toBe(false)
  expect(notice.textContent).toBe('')
  await click(allowBtn)
  await click(alwaysBtn)
  expect(allowed).toBe(1)
  expect(alwaysAllowed).toBe(1)
})

test('request -> running -> request waits 500 ms again (without change notice for same text, with change notice if changed)', async () => {
  const { container, rerender } = await render(
    <ApprovalCard
      state="request"
      title="Step 1"
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  await wait(550)
  expect(
    isWaiting(
      container.querySelector(
        '[data-slot="approval-card-allow-once"]',
      ) as HTMLButtonElement,
    ),
  ).toBe(false)

  // Return to `request` with the same text: waits 500 ms again, no change notice.
  await rerender(
    <ApprovalCard
      state="running"
      title="Step 1"
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  await rerender(
    <ApprovalCard
      state="request"
      title="Step 1"
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  const allowSame = container.querySelector(
    '[data-slot="approval-card-allow-once"]',
  ) as HTMLButtonElement
  expect(isWaiting(allowSame)).toBe(true)
  expect(
    container.querySelector('[data-slot="approval-card-change-notice"]')!
      .textContent,
  ).toBe('')
  await wait(550)
  expect(isWaiting(allowSame)).toBe(false)

  // Changes while `running`, then returns to `request`: waits 500 ms with change notice.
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
  const allowChanged = container.querySelector(
    '[data-slot="approval-card-allow-once"]',
  ) as HTMLButtonElement
  expect(isWaiting(allowChanged)).toBe(true)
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
  const restoreHeight = saveProperty(HTMLElement.prototype, 'scrollHeight')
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
    restoreHeight()
    if (origFonts) Object.defineProperty(document, 'fonts', origFonts)
    else Reflect.deleteProperty(document, 'fonts')
  }
})

test('re-measures overflow when inner content resizes inside a fixed-height body', async () => {
  let height = 0
  const observed: Element[] = []
  let callback: ResizeObserverCallback | undefined
  const restoreObserver = saveProperty(globalThis, 'ResizeObserver')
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
  const restoreHeight = saveProperty(HTMLElement.prototype, 'scrollHeight')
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
    restoreObserver()
    restoreHeight()
  }
})

test('a question of thousands of lines cuts only at existing newlines and keeps every line without truncation', async () => {
  const lines = Array.from({ length: 3000 }, (_, i) => `line_${i}`)
  const { question } = await card(lines.join('\n'))
  const blocks = question.querySelectorAll<HTMLElement>(
    '[data-slot="visible-text-block"]',
  )
  expect(blocks.length).toBeGreaterThan(1)
  expect(question.querySelector('[data-slot="line-continues"]')).toBeNull()
  for (const block of blocks) {
    expect(block.style.contentVisibility).toBe('auto')
  }
  const reconstructed = Array.from(blocks, (b) => b.textContent).join('\n')
  expect(reconstructed.startsWith('line_0\n')).toBe(true)
  expect(reconstructed.endsWith('\nline_2999')).toBe(true)
  expect(reconstructed.split('\n')).toHaveLength(3000)
})

test('shared VisibleText keeps lines under 64 KB uncut and marks > 64 KB single-line cuts with a dim select-none indicator', async () => {
  // 32 KB alternating unseen string (under 64 KB single-line limit) stays uncut
  const pairs32k = 2_000
  const { container: c32 } = await render(
    <div data-slot="probe">
      <VisibleText text={`Alt ${'\u200B\u200C'.repeat(pairs32k)} end`} />
    </div>,
  )
  const p32 = c32.querySelector('[data-slot="probe"]')!
  expect(p32.querySelectorAll('[data-slot="unseen-char"]')).toHaveLength(200)
  expect(p32.querySelectorAll('[data-slot="visible-text-block"]')).toHaveLength(
    0,
  )
  expect(p32.querySelector('[data-slot="line-continues"]')).toBeNull()
  expect(p32.textContent).toBe(`Alt ${'⟨U+200B⟩⟨U+200C⟩'.repeat(pairs32k)} end`)

  // > 64 KB alternating unseen string cuts between marks with ⟨line continues⟩
  const pairs80k = 5_000
  const { question } = await card(`Alt ${'\u200B\u200C'.repeat(pairs80k)} end`)
  expect(question.querySelectorAll('[data-slot="unseen-char"]')).toHaveLength(
    200,
  )
  const blocks = question.querySelectorAll<HTMLElement>(
    '[data-slot="visible-text-block"]',
  )
  expect(blocks.length).toBeGreaterThan(1)
  for (const block of blocks) {
    expect(block.style.contentVisibility).toBe('auto')
  }
  const marks = question.querySelectorAll<HTMLElement>(
    '[data-slot="line-continues"]',
  )
  expect(marks).toHaveLength(blocks.length - 1)
  for (const mark of marks) {
    expect(mark.textContent).toBe('⟨line continues⟩')
    expect(mark.className).toContain('select-none')
  }
  const withoutMarks = Array.from(blocks, (b) =>
    b.textContent.replace('⟨line continues⟩', ''),
  ).join('')
  expect(withoutMarks).toBe(`Alt ${'⟨U+200B⟩⟨U+200C⟩'.repeat(pairs80k)} end`)
})

test('Allow settle counts only while visible, restarts on hide/visibilitychange/pageshow, and clears on pagehide', async () => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'hidden',
  })
  const { container, rerender } = await render(
    <ApprovalCard
      state="request"
      title="Hidden tab request"
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  const allow = container.querySelector<HTMLButtonElement>(
    '[data-slot="approval-card-allow-once"]',
  )!
  await wait(600)
  expect(isWaiting(allow)).toBe(true)

  // Become visible via `visibilitychange`, wait 300 ms, hide before 500 ms -> clears timer.
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  })
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await wait(300)
  expect(isWaiting(allow)).toBe(true)

  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'hidden',
  })
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await wait(300)
  expect(isWaiting(allow)).toBe(true)

  // Become visible via `visibilitychange` alone -> unlocks after 500 ms.
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  })
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await wait(300)
  expect(isWaiting(allow)).toBe(true)
  await wait(250)
  expect(isWaiting(allow)).toBe(false)

  // Next request starts hidden; `pageshow` (bfcache restore without `visibilitychange`)
  // starts the timer, `pagehide` clears it, and `pageshow` restarts from zero.
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'hidden',
  })
  await rerender(
    <ApprovalCard
      state="request"
      title="Hidden tab request 2"
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(isWaiting(allow)).toBe(true)

  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  })
  await act(async () => {
    window.dispatchEvent(new Event('pageshow'))
  })
  await wait(300)
  expect(isWaiting(allow)).toBe(true)

  await act(async () => {
    window.dispatchEvent(new Event('pagehide'))
  })
  await wait(350)
  expect(isWaiting(allow)).toBe(true)

  await act(async () => {
    window.dispatchEvent(new Event('pageshow'))
  })
  await wait(300)
  expect(isWaiting(allow)).toBe(true)
  await wait(250)
  expect(isWaiting(allow)).toBe(false)
})

test('Allow buttons ignore held Enter/Space (event.repeat) and Space pressed down before a change, while normal presses after settle work', async () => {
  let allowed = 0
  const { container, rerender } = await render(
    <ApprovalCard
      state="request"
      title="First request"
      subtitle="Run code"
      onAllowOnce={() => {
        allowed += 1
      }}
      onDeny={() => {}}
    />,
  )
  const allow = container.querySelector<HTMLButtonElement>(
    '[data-slot="approval-card-allow-once"]',
  )!
  allow.focus()

  // Space while waiting is prevented on keydown, and Enter while waiting does
  // not confirm when its click arrives.
  const spaceWhileWaiting = new KeyboardEvent('keydown', {
    key: ' ',
    bubbles: true,
    cancelable: true,
  })
  const enterWhileWaiting = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  })
  await act(async () => {
    allow.dispatchEvent(spaceWhileWaiting)
    allow.dispatchEvent(enterWhileWaiting)
  })
  expect(spaceWhileWaiting.defaultPrevented).toBe(true)
  await click(allow)
  expect(allowed).toBe(0)

  await wait(550)
  expect(isWaiting(allow)).toBe(false)

  // Held Enter and held Space (`event.repeat: true`) are prevented even after settle.
  for (const key of ['Enter', ' ']) {
    const repeated = new KeyboardEvent('keydown', {
      key,
      repeat: true,
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      allow.dispatchEvent(repeated)
    })
    expect(repeated.defaultPrevented).toBe(true)
  }

  // Space pressed down BEFORE the request changes must not count on release after settle.
  const spaceDownBeforeChange = new KeyboardEvent('keydown', {
    key: ' ',
    bubbles: true,
    cancelable: true,
  })
  await act(async () => {
    allow.dispatchEvent(spaceDownBeforeChange)
  })
  expect(spaceDownBeforeChange.defaultPrevented).toBe(false)

  await rerender(
    <ApprovalCard
      state="request"
      title="Changed while Space held"
      subtitle="Run code"
      onAllowOnce={() => {
        allowed += 1
      }}
      onDeny={() => {}}
    />,
  )
  await wait(550)
  expect(isWaiting(allow)).toBe(false)

  const spaceUpAfterChange = new KeyboardEvent('keyup', {
    key: ' ',
    bubbles: true,
    cancelable: true,
  })
  await act(async () => {
    allow.dispatchEvent(spaceUpAfterChange)
  })
  expect(spaceUpAfterChange.defaultPrevented).toBe(true)
  expect(allowed).toBe(0)

  // A pointer press started before the request settled does not confirm on release.
  await rerender(
    <ApprovalCard
      state="request"
      title="Changed before pointer release"
      subtitle="Run code"
      onAllowOnce={() => {
        allowed += 1
      }}
      onDeny={() => {}}
    />,
  )
  await act(async () => {
    allow.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })
  await wait(550)
  await act(async () => {
    allow.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(allowed).toBe(0)

  // A fresh normal Space press after settle is not prevented and answers once.
  const freshSpaceDown = new KeyboardEvent('keydown', {
    key: ' ',
    bubbles: true,
    cancelable: true,
  })
  const freshSpaceUp = new KeyboardEvent('keyup', {
    key: ' ',
    bubbles: true,
    cancelable: true,
  })
  await act(async () => {
    allow.dispatchEvent(freshSpaceDown)
    allow.dispatchEvent(freshSpaceUp)
  })
  expect(freshSpaceDown.defaultPrevented).toBe(false)
  expect(freshSpaceUp.defaultPrevented).toBe(false)
  await click(allow)
  expect(allowed).toBe(1)
})

test('changing option presence (onDeny, onAllowOnce, onAlwaysAllow), option labels, or details/order re-arms the 500 ms guard, while equal details in order do not', async () => {
  const detailsA = [
    { label: 'Target', value: '/tmp/a' },
    { label: 'Scope', value: 'workspace' },
  ]
  const { container, rerender } = await render(
    <ApprovalCard
      state="request"
      title="Run tool"
      subtitle="Check details"
      details={detailsA}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  const allowOnce = () =>
    container.querySelector<HTMLButtonElement>(
      '[data-slot="approval-card-allow-once"]',
    )!
  await wait(550)
  expect(isWaiting(allowOnce())).toBe(false)

  // Re-rendering with fresh array / equal details in the same order keeps Allow unlocked.
  await rerender(
    <ApprovalCard
      state="request"
      title="Run tool"
      subtitle="Check details"
      details={[
        { label: 'Target', value: '/tmp/a' },
        { label: 'Scope', value: 'workspace' },
      ]}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(isWaiting(allowOnce())).toBe(false)

  // Changing a detail value re-arms the guard.
  await rerender(
    <ApprovalCard
      state="request"
      title="Run tool"
      subtitle="Check details"
      details={[
        { label: 'Target', value: '/etc/passwd' },
        { label: 'Scope', value: 'workspace' },
      ]}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(isWaiting(allowOnce())).toBe(true)
  expect(
    container.querySelector('[data-slot="approval-card-change-notice"]')
      ?.textContent,
  ).toBe('This request just changed.')
  await wait(550)
  expect(isWaiting(allowOnce())).toBe(false)

  // Reordering details counts as a change and re-arms the guard.
  await rerender(
    <ApprovalCard
      state="request"
      title="Run tool"
      subtitle="Check details"
      details={[
        { label: 'Scope', value: 'workspace' },
        { label: 'Target', value: '/etc/passwd' },
      ]}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(isWaiting(allowOnce())).toBe(true)
  await wait(550)
  expect(isWaiting(allowOnce())).toBe(false)

  // Adding onAlwaysAllow after settle re-arms the guard.
  await rerender(
    <ApprovalCard
      state="request"
      title="Run tool"
      subtitle="Check details"
      details={[
        { label: 'Scope', value: 'workspace' },
        { label: 'Target', value: '/etc/passwd' },
      ]}
      onAllowOnce={() => {}}
      onAlwaysAllow={() => {}}
      onDeny={() => {}}
    />,
  )
  const alwaysAllow = () =>
    container.querySelector<HTMLButtonElement>(
      '[data-slot="approval-card-always-allow"]',
    )!
  expect(isWaiting(allowOnce())).toBe(true)
  expect(isWaiting(alwaysAllow())).toBe(true)
  await wait(550)
  expect(isWaiting(alwaysAllow())).toBe(false)

  // Removing onDeny (hasDeny change) re-arms the guard.
  await rerender(
    <ApprovalCard
      state="request"
      title="Run tool"
      subtitle="Check details"
      details={[
        { label: 'Scope', value: 'workspace' },
        { label: 'Target', value: '/etc/passwd' },
      ]}
      onAllowOnce={() => {}}
      onAlwaysAllow={() => {}}
    />,
  )
  expect(isWaiting(allowOnce())).toBe(true)
  await wait(550)
  expect(isWaiting(allowOnce())).toBe(false)

  // Removing onAllowOnce (hasAllowOnce change) re-arms the guard on Always allow.
  await rerender(
    <ApprovalCard
      state="request"
      title="Run tool"
      subtitle="Check details"
      details={[
        { label: 'Scope', value: 'workspace' },
        { label: 'Target', value: '/etc/passwd' },
      ]}
      onAlwaysAllow={() => {}}
    />,
  )
  expect(isWaiting(alwaysAllow())).toBe(true)
  await wait(550)
  expect(isWaiting(alwaysAllow())).toBe(false)

  // Changing allowOnceLabel re-arms the guard.
  await rerender(
    <ApprovalCard
      state="request"
      title="Run tool"
      subtitle="Check details"
      details={[
        { label: 'Scope', value: 'workspace' },
        { label: 'Target', value: '/etc/passwd' },
      ]}
      onAlwaysAllow={() => {}}
      allowOnceLabel="Allow this step"
    />,
  )
  expect(isWaiting(alwaysAllow())).toBe(true)
  await wait(550)
  expect(isWaiting(alwaysAllow())).toBe(false)
})

test('empty statusLabel falls back to the default receipt text', async () => {
  const { container, rerender } = await render(
    <ApprovalCard
      state="running"
      title="Run tool"
      subtitle="Check status"
      statusLabel=""
    />,
  )
  expect(container.textContent).toContain('Approved, running')
  await rerender(
    <ApprovalCard
      state="done"
      title="Run tool"
      subtitle="Check status"
      statusLabel=""
    />,
  )
  expect(container.textContent).toContain('Finished')
  await rerender(
    <ApprovalCard
      state="denied"
      title="Run tool"
      subtitle="Check status"
      statusLabel=""
    />,
  )
  expect(container.textContent).toContain('Denied')
})

test('a styled mark before a > 64 KB piece stays inline in the first block without a false break', async () => {
  const { question } = await card(
    `prefix\u200B${'y'.repeat(LONG_LINE_LIMIT + 500)}`,
  )
  const blocks = question.querySelectorAll('[data-slot="visible-text-block"]')
  expect(blocks.length).toBeGreaterThan(1)
  expect(
    blocks[0]!.querySelector('[data-slot="unseen-char"]')?.textContent,
  ).toBe('⟨U+200B⟩')
  expect(blocks[0]!.textContent.startsWith('prefix⟨U+200B⟩yyy')).toBe(true)
  expect(
    blocks[0]!.querySelector('[data-slot="line-continues"]')?.textContent,
  ).toBe('⟨line continues⟩')
})

test('a very long request is announced briefly, a shorter one in full', async () => {
  const alerts = (container: HTMLElement) =>
    [...container.querySelectorAll('[role="alert"]')].map(
      (el) => el.textContent,
    )
  const short = await card('Delete one file', 'x'.repeat(100))
  expect(
    short.container
      .querySelector('[data-slot="approval-card"]')!
      .getAttribute('role'),
  ).toBe('alert')
  expect(alerts(short.container)).toHaveLength(1)

  const long = await card('Run this program', 'x'.repeat(5_000))
  const box = long.container.querySelector('[data-slot="approval-card"]')!
  expect(box.getAttribute('role')).toBe('group')
  expect(alerts(long.container)).toEqual([
    'A long request is waiting for your approval. Run code',
  ])
  // Nothing is left out of what the person can read.
  expect(long.command!.textContent).toBe('x'.repeat(5_000))
})

test('a long or multi-line question gives the card a short name, a settled record a neutral name, and the scroll region its own name', async () => {
  const nameOf = (container: HTMLElement) => {
    const box = container.querySelector('[data-slot="approval-card"]')!
    const by = box.getAttribute('aria-labelledby')
    return by
      ? container.querySelector(`[id="${by}"]`)!.textContent
      : box.getAttribute('aria-label')
  }
  expect(nameOf((await card('Delete one file')).container)).toBe(
    'Delete one file',
  )
  for (const title of ['x'.repeat(121), 'Run\nthis']) {
    const { container, question } = await card(title)
    expect(nameOf(container)).toBe('Review this request')
    expect(question.textContent).toBe(title)
  }
  const drawnLong = await card('\u200B\u200C'.repeat(60))
  expect(nameOf(drawnLong.container)).toBe('Review this request')
  expect(drawnLong.question.textContent).toBe('⟨U+200B⟩⟨U+200C⟩'.repeat(60))
  expect(nameOf((await card('\u200B'.repeat(200))).container)).toBe(
    '⟨U+200B ×200⟩',
  )
  // Past 4,096 characters a title is long however little it draws.
  const drawsLittle = await card('\u200B'.repeat(4097))
  expect(nameOf(drawsLittle.container)).toBe('Review this request')
  expect(drawsLittle.question.textContent).toBe('⟨U+200B ×4097⟩')

  // An answered/settled long card is named as a record, not "Review this request".
  for (const state of ['running', 'done', 'denied'] as const) {
    for (const title of ['x'.repeat(121), '\u200B\u200C'.repeat(60)]) {
      const { container } = await render(
        <ApprovalCard state={state} title={title} subtitle="Run code" />,
      )
      expect(nameOf(container)).toBe('Approval record')
    }
  }

  // When the body scrolls, its region has its own name distinct from the card's name.
  const restoreHeight = saveProperty(HTMLElement.prototype, 'scrollHeight')
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get: () => 600,
  })
  try {
    const { container } = await render(
      <ApprovalCard
        state="request"
        title={'x'.repeat(121)}
        subtitle="Run code"
        onAllowOnce={() => {}}
        onDeny={() => {}}
      />,
    )
    const body = container.querySelector('[data-slot="approval-card-body"]')!
    expect(nameOf(container)).toBe('Review this request')
    expect(body.getAttribute('role')).toBe('region')
    expect(body.getAttribute('aria-label')).toBe('Request text')
    expect(body.getAttribute('aria-label')).not.toBe(nameOf(container))
  } finally {
    restoreHeight()
  }
})

test('the 600-character limit counts subtitle and only drawn answers, cuts a long subtitle in the brief alert, re-speaks on long change, and keeps content across the boundary', async () => {
  // Unrendered default labels (e.g. alwaysAllowLabel when onAlwaysAllow is absent) do not push a card over 600.
  const { container: nearLimit, rerender: rerenderNear } = await render(
    <ApprovalCard
      state="request"
      title={'x'.repeat(575)}
      subtitle="Run code"
      alwaysAllowLabel="A very long unrendered always-allow label that is never drawn"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  // 575 + 8 ("Run code") + 10 ("Allow once") + 4 ("Deny") = 597 <= 600.
  expect(
    nearLimit
      .querySelector('[data-slot="approval-card"]')!
      .getAttribute('role'),
  ).toBe('alert')

  // A drawn differing option label DOES count and pushes the card over 600.
  await rerenderNear(
    <ApprovalCard
      state="request"
      title={'x'.repeat(575)}
      subtitle="Run code"
      allowOnceLabel="Allow this command right now"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(
    nearLimit
      .querySelector('[data-slot="approval-card"]')!
      .getAttribute('role'),
  ).toBe('group')

  // A long subtitle counts toward 600 and is cut in the brief alert while staying full in the card.
  const longSub = 's'.repeat(650)
  const { container: subCard } = await render(
    <ApprovalCard
      state="request"
      title="Run script"
      subtitle={longSub}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(
    subCard.querySelector('[data-slot="approval-card"]')!.getAttribute('role'),
  ).toBe('group')
  const briefAlert = subCard.querySelector('p[role="alert"]')!
  expect(briefAlert.textContent).toBe(
    `A long request is waiting for your approval. ${'s'.repeat(120)}… The full text is in the card.`,
  )
  expect(
    subCard.querySelector('[data-slot="approval-card-subtitle"]')!.textContent,
  ).toBe(longSub)

  // A multi-line subtitle is cut at its first line with the full-text note, keeping both lines in the card.
  const { container: multiSub } = await render(
    <ApprovalCard
      state="request"
      title="Run script"
      subtitle={'Run code\nextra line'}
      command={'m'.repeat(700)}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(multiSub.querySelector('p[role="alert"]')!.textContent).toBe(
    'A long request is waiting for your approval. Run code… The full text is in the card.',
  )
  expect(
    multiSub.querySelector('[data-slot="approval-card-subtitle"]')!.textContent,
  ).toBe('Run code\nextra line')

  // A single giant grapheme cluster in the subtitle is still bounded in the brief alert.
  const giantClusterSub = `a${'\uFE0F\uFE0E'.repeat(1_000)}`
  const { container: giantSubCard } = await render(
    <ApprovalCard
      state="request"
      title="Run script"
      subtitle={giantClusterSub}
      command={'g'.repeat(700)}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  const giantAlertText =
    giantSubCard.querySelector('p[role="alert"]')!.textContent
  expect(giantAlertText.length).toBeLessThan(300)
  expect(giantAlertText).toEndWith('… The full text is in the card.')

  // The 600-character threshold counts drawn text: expanding hidden characters cross 600,
  // while coalescing hidden-character runs stay under 600.
  const { container: expandedCard } = await render(
    <ApprovalCard
      state="request"
      title={'\u200B\u200C'.repeat(200)}
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(
    expandedCard
      .querySelector('[data-slot="approval-card"]')!
      .getAttribute('role'),
  ).toBe('group')
  expect(expandedCard.querySelector('p[role="alert"]')).not.toBeNull()

  const { container: coalescedCard } = await render(
    <ApprovalCard
      state="request"
      title={'\u200B'.repeat(700)}
      subtitle="Run code"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(
    coalescedCard
      .querySelector('[data-slot="approval-card"]')!
      .getAttribute('role'),
  ).toBe('alert')
  expect(coalescedCard.querySelector('p[role="alert"]')).toBeNull()

  // Streaming chunks of one long request keep the same alert element (no repeated announcements),
  // while a replacement after settling remounts the alert so it is spoken again.
  const { container: live, rerender } = await render(
    <ApprovalCard
      state="request"
      title="First long request"
      subtitle="Run code"
      command={'a'.repeat(700)}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  const firstAlert = live.querySelector('p[role="alert"]')!
  expect(firstAlert).not.toBeNull()

  for (const extra of ['1', '12', '123']) {
    await rerender(
      <ApprovalCard
        state="request"
        title="First long request"
        subtitle="Run code"
        command={'a'.repeat(700) + extra}
        onAllowOnce={() => {}}
        onDeny={() => {}}
      />,
    )
    expect(live.querySelector('p[role="alert"]') === firstAlert).toBe(true)
  }

  await wait(550)
  await rerender(
    <ApprovalCard
      state="request"
      title="Second long request"
      subtitle="Run code"
      command={'b'.repeat(700)}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  const secondAlert = live.querySelector('p[role="alert"]')!
  expect(secondAlert).not.toBeNull()
  expect(secondAlert !== firstAlert).toBe(true)

  // Crossing the 600-character limit while open (long -> short -> long) keeps every part of the card on screen.
  await rerender(
    <ApprovalCard
      state="request"
      title="Short request now"
      subtitle="Run code"
      command="echo hi"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(
    live.querySelector('[data-slot="approval-card"]')!.getAttribute('role'),
  ).toBe('alert')
  expect(live.querySelector('p[role="alert"]')).toBeNull()
  expect(live.querySelector('h5')!.textContent).toBe('Short request now')
  expect(
    live.querySelector('[data-slot="approval-card-command"]')!.textContent,
  ).toBe('echo hi')
  expect(
    live.querySelector('[data-slot="approval-card-allow-once"]'),
  ).not.toBeNull()
  expect(live.querySelector('[data-slot="approval-card-deny"]')).not.toBeNull()

  await rerender(
    <ApprovalCard
      state="request"
      title="Long request again"
      subtitle="Run code"
      command={'c'.repeat(700)}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(
    live.querySelector('[data-slot="approval-card"]')!.getAttribute('role'),
  ).toBe('group')
  expect(live.querySelector('p[role="alert"]')).not.toBeNull()
  expect(live.querySelector('h5')!.textContent).toBe('Long request again')
  expect(
    live.querySelector('[data-slot="approval-card-command"]')!.textContent,
  ).toBe('c'.repeat(700))
  expect(
    live.querySelector('[data-slot="approval-card-allow-once"]'),
  ).not.toBeNull()
  expect(live.querySelector('[data-slot="approval-card-deny"]')).not.toBeNull()

  // Brief subtitle cutting stops segmenting once it has the clusters it needs.
  const origSegment = Intl.Segmenter.prototype.segment
  let steps = 0
  Intl.Segmenter.prototype.segment = function (input: string) {
    const segments = origSegment.call(this, input)
    return {
      containing: (index?: number) => segments.containing(index),
      [Symbol.iterator]() {
        const inner = segments[Symbol.iterator]()
        const stop = inner.return?.bind(inner)
        return {
          [Symbol.iterator]() {
            return this
          },
          next() {
            steps += 1
            return inner.next()
          },
          return: stop && (() => stop()),
        }
      },
    }
  }
  let lazySubtitleCard: HTMLElement
  try {
    const rendered = await render(
      <ApprovalCard
        state="request"
        title="Run script"
        subtitle={'s'.repeat(50_000)}
        onAllowOnce={() => {}}
        onDeny={() => {}}
      />,
    )
    lazySubtitleCard = rendered.container
  } finally {
    Intl.Segmenter.prototype.segment = origSegment
  }
  expect(steps).toBeGreaterThan(0)
  expect(steps).toBeLessThanOrEqual(125)
  expect(lazySubtitleCard.querySelector('p[role="alert"]')!.textContent).toBe(
    `A long request is waiting for your approval. ${'s'.repeat(120)}… The full text is in the card.`,
  )
})

test('a card drawn again with the same very long texts does not read them again', async () => {
  const texts = {
    title: 't'.repeat(5_000),
    subtitle: 's'.repeat(5_000),
    description: 'd'.repeat(5_000),
    command: 'c'.repeat(5_000),
    details: [{ label: 'File', value: 'v'.repeat(5_000) }],
  }
  const drawn = (state: 'request' | 'done', className: string) => (
    <ApprovalCard
      state={state}
      {...texts}
      className={className}
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />
  )
  const exec = RegExp.prototype.exec
  let longReads = 0
  RegExp.prototype.exec = function (text: string) {
    if (text.length >= 5_000) longReads += 1
    return exec.call(this, text)
  }
  try {
    for (const state of ['request', 'done'] as const) {
      const { container, rerender } = await render(drawn(state, 'first'))
      expect(longReads).toBeGreaterThan(0)
      longReads = 0
      await rerender(drawn(state, 'second'))
      expect(
        container.querySelector('[data-slot="approval-card"].second'),
      ).not.toBeNull()
      expect(longReads).toBe(0)
    }
  } finally {
    RegExp.prototype.exec = exec
  }
})

test('pagehide while requesting, transitioning through running (key=null), pageshow, and returning to request does not wedge Allow disabled', async () => {
  let allowed = 0
  const { container, rerender } = await render(
    <ApprovalCard
      state="request"
      title="Run tool?"
      subtitle="Shell"
      onAllowOnce={() => {
        allowed += 1
      }}
      onDeny={() => {}}
    />,
  )
  const allow = () =>
    container.querySelector<HTMLButtonElement>(
      '[data-slot="approval-card-allow-once"]',
    )!
  await wait(550)
  expect(isWaiting(allow())).toBe(false)

  // pagehide marks the page hidden; moving to running drops key to null, then
  // pageshow arrives while key is null. Listeners stay mounted so pageshow
  // clears pageHiddenRef and the next request settles normally after 500 ms.
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'))
  })
  await rerender(
    <ApprovalCard state="running" title="Run tool?" subtitle="Shell" />,
  )
  await act(async () => {
    window.dispatchEvent(new Event('pageshow'))
  })
  await rerender(
    <ApprovalCard
      state="request"
      title="Run tool?"
      subtitle="Shell"
      onAllowOnce={() => {
        allowed += 1
      }}
      onDeny={() => {}}
    />,
  )
  expect(isWaiting(allow())).toBe(true)
  await wait(550)
  expect(isWaiting(allow())).toBe(false)
  await click(allow())
  expect(allowed).toBe(1)
})

test('leaving request after a content change clears the changed notice when returning with the same content', async () => {
  const { container, rerender } = await render(
    <ApprovalCard
      state="request"
      title="First request"
      subtitle="Shell"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  await rerender(
    <ApprovalCard
      state="request"
      title="Updated request"
      subtitle="Shell"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(
    container.querySelector('[data-slot="approval-card-change-notice"]')
      ?.textContent,
  ).toBe('This request just changed.')

  await rerender(
    <ApprovalCard
      state="running"
      title="Updated request"
      subtitle="Shell"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  await rerender(
    <ApprovalCard
      state="request"
      title="Updated request"
      subtitle="Shell"
      onAllowOnce={() => {}}
      onDeny={() => {}}
    />,
  )
  expect(
    container.querySelector('[data-slot="approval-card-change-notice"]')
      ?.textContent,
  ).toBe('')
})

test('useVisibleSettle clears readiness on null so returning to the same key never renders ready before 500 ms', async () => {
  const seen: Array<boolean> = []
  function Probe({
    settleKey,
    onSample,
  }: {
    settleKey: string | null
    onSample: (ready: boolean) => void
  }) {
    const ready = useVisibleSettle(settleKey)
    onSample(ready)
    return <span data-slot="ready">{String(ready)}</span>
  }
  const sample = (ready: boolean) => {
    seen.push(ready)
  }
  const { container, rerender } = await render(
    <Probe settleKey="k1" onSample={sample} />,
  )
  const read = () => container.querySelector('[data-slot="ready"]')!.textContent
  expect(read()).toBe('false')
  await wait(550)
  expect(read()).toBe('true')

  await rerender(<Probe settleKey={null} onSample={sample} />)
  expect(read()).toBe('false')

  // Returning to the exact same key ('k1') must not render ready even for a single frame.
  seen.length = 0
  await rerender(<Probe settleKey="k1" onSample={sample} />)
  expect(seen).not.toContain(true)
  expect(read()).toBe('false')
  await wait(550)
  expect(read()).toBe('true')
})
