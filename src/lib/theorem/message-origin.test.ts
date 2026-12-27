import { afterEach, expect, test } from 'bun:test'
import {
  cleanOriginName,
  messageOrigin,
  originLabel,
  originLabelParts,
  outgoingOrigin,
  readDisplayOrigin,
  readOrigin,
  validateOriginMessageText,
} from './message-origin'
import { createPressGate } from './person-press'

const saved = Object.getOwnPropertyDescriptor(navigator, 'userActivation')
const activation = (isActive: boolean) =>
  Object.defineProperty(navigator, 'userActivation', {
    configurable: true,
    value: { isActive },
  })
afterEach(() => {
  if (saved) Object.defineProperty(navigator, 'userActivation', saved)
  else delete (navigator as { userActivation?: unknown }).userActivation
})

test('origin names strip controls, bidi marks, invisible fillers and tags, keep emoji sequences, and cap at 200 code points', () => {
  expect(messageOrigin('app', '  Trip\n planner ')).toEqual({
    kind: 'app',
    name: 'Trip planner',
  })
  expect(messageOrigin('app', ' ')).toEqual({ kind: 'app', name: 'App' })
  expect(messageOrigin('card', undefined)).toEqual({
    kind: 'card',
    name: 'card',
  })
  // Controls, bidi controls, invisible fillers and tag characters are removed.
  expect(
    cleanOriginName(
      '\u0007\u202EPlan\u200B\u200C\u200E\u200F\u2060\u2064\uFEFF\u00AD\u2800\u3164\uFFA0\u115F\u1160\u{E0001}\u{E007F}\u0085ner',
    ),
  ).toBe('Plan ner')
  // Only invisible characters fall back to the default App/card label.
  expect(
    messageOrigin(
      'app',
      '\u200B\u200C\u200D\u2060\uFEFF\u00AD\u2800\u3164\uFFA0\u115F\u1160\u{E0020}',
    ),
  ).toEqual({ kind: 'app', name: 'App' })
  expect(messageOrigin('card', '\u0085\u2800\u3164')).toEqual({
    kind: 'card',
    name: 'card',
  })
  // Ordinary scripts and ZWJ emoji sequences remain intact.
  expect(messageOrigin('app', 'Family 👨‍👩‍👧‍👦 👩‍💻 🏳️‍🌈 مرحبا')).toEqual({
    kind: 'app',
    name: 'Family 👨‍👩‍👧‍👦 👩‍💻 🏳️‍🌈 مرحبا',
  })
  // 200 Unicode code points (same unit as Rust chars().count()).
  expect([...messageOrigin('app', '🙂'.repeat(300)).name]).toHaveLength(200)
})

test('display origins always label non-person messages while leaving absent or null unlabelled', () => {
  expect(readDisplayOrigin(undefined)).toBeUndefined()
  expect(readDisplayOrigin(null)).toBeUndefined()

  // Stored app/card shapes with usable names.
  expect(
    readDisplayOrigin({
      kind: 'app',
      name: 'Trip planner',
      from: 'the App "Trip planner"',
      place: 'app',
      agentCarried: true,
    }),
  ).toEqual({ kind: 'app', name: 'Trip planner' })
  expect(
    originLabel(readDisplayOrigin({ kind: 'app', name: 'Trip planner' })!),
  ).toBe('From the App Trip planner')
  expect(
    originLabelParts(readDisplayOrigin({ kind: 'card', name: 'ops' })!),
  ).toEqual({ prefix: 'From the card ', name: 'ops' })

  // Stored app/card without a usable name falls back to "From an App" / "From a card".
  expect(originLabel(readDisplayOrigin({ kind: 'app', name: '\u2800' })!)).toBe(
    'From an App',
  )
  expect(originLabel(readDisplayOrigin({ kind: 'app' })!)).toBe('From an App')
  expect(originLabel(readDisplayOrigin({ kind: 'card', name: '' })!)).toBe(
    'From a card',
  )

  // Stored shapes without kind use cleaned `from`, or "Not written by you".
  expect(
    originLabelParts(
      readDisplayOrigin({
        from: '  \u202EWorkflow bot\u200B ',
        place: 'automation',
        agentCarried: true,
      })!,
    ),
  ).toEqual({ prefix: 'From ', name: 'Workflow bot' })
  expect(
    originLabel(readDisplayOrigin({ from: 'Scheduler', place: 'cron' })!),
  ).toBe('From Scheduler')
  expect(
    originLabel(readDisplayOrigin({ from: '\u200B', place: 'other' })!),
  ).toBe('Not written by you')
  expect(originLabel(readDisplayOrigin('unexpected-string')!)).toBe(
    'Not written by you',
  )
  expect(originLabel(readDisplayOrigin({ unknown: true })!)).toBe(
    'Not written by you',
  )

  // Outgoing origin only allows app/card, never other stored shapes.
  expect(readOrigin({ kind: 'person', name: 'x' })).toBeUndefined()
  expect(readOrigin({ kind: 'app' })).toBeUndefined()
  expect(outgoingOrigin({ kind: 'app', name: 'Planner' })).toEqual({
    kind: 'app',
    name: 'Planner',
  })
  expect(outgoingOrigin({ kind: 'card' })).toEqual({
    kind: 'card',
    name: 'card',
  })
  expect(
    outgoingOrigin({ from: 'Workflow bot', place: 'automation' }),
  ).toBeUndefined()
})

test('origin message validation refuses disallowed characters or invisible-only text without altering valid text', () => {
  // Valid text including tabs, newlines, CR, LRM/RLM, ZWJ and ZWNJ is accepted.
  expect(
    validateOriginMessageText(
      'Line 1\tindented\r\nLine 2 \u200E\u200F 👨‍👩‍👧‍👦 می\u200Cخواهم',
    ),
  ).toBeUndefined()
  // Disallowed control characters (NUL, BEL, DEL, C1).
  expect(validateOriginMessageText('hello\u0000world')).toBeDefined()
  expect(validateOriginMessageText('hello\u0007world')).toBeDefined()
  expect(validateOriginMessageText('hello\u007Fworld')).toBeDefined()
  // Bidi overrides, embeddings and isolates.
  for (const ch of [
    '\u202A',
    '\u202B',
    '\u202C',
    '\u202D',
    '\u202E',
    '\u2066',
    '\u2067',
    '\u2068',
    '\u2069',
  ]) {
    expect(validateOriginMessageText(`hi ${ch} there`)).toBeDefined()
  }
  // Tag characters U+E0000-U+E00FF.
  expect(validateOriginMessageText('hi \u{E0001} there')).toBeDefined()
  expect(validateOriginMessageText('hi \u{E007F} there')).toBeDefined()
  // Nothing visible left (including U+0085 NEL and invisible fillers).
  expect(validateOriginMessageText('   \t\n\r\u0085  ')).toBeDefined()
  expect(validateOriginMessageText('\u200B\u2800\u3164\uFEFF')).toBeDefined()
})

test('card press gate accepts only one trusted pointer or non-repeated Enter/Space press on an enabled action control', () => {
  let now = 10_000
  const gate = createPressGate(() => now)
  const button = document.createElement('button')
  const disabledButton = document.createElement('button')
  disabledButton.disabled = true
  const plainDiv = document.createElement('div')
  document.body.append(button, disabledButton, plainDiv)
  try {
    activation(true)
    expect(gate.consume()).toBe(false)

    // Untrusted event or non-action element or disabled button does not count.
    gate.note({ type: 'click', isTrusted: false, detail: 1, target: button })
    expect(gate.consume()).toBe(false)
    gate.note({ type: 'click', isTrusted: true, detail: 1, target: plainDiv })
    expect(gate.consume()).toBe(false)
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 1,
      target: disabledButton,
    })
    expect(gate.consume()).toBe(false)

    // One trusted pointer press allows exactly one action (single-use).
    gate.note({ type: 'pointerdown', isTrusted: true, target: button })
    gate.note({ type: 'click', isTrusted: true, detail: 1, target: button })
    expect(gate.consume()).toBe(true)
    expect(gate.consume()).toBe(false)

    // Non-repeated Enter / Space counts once; repeated keydown or other keys are rejected.
    gate.note({
      type: 'keydown',
      key: 'a',
      repeat: false,
      isTrusted: true,
      target: button,
    })
    gate.note({ type: 'click', isTrusted: true, detail: 0, target: button })
    expect(gate.consume()).toBe(false)

    gate.note({
      type: 'keydown',
      key: 'Enter',
      repeat: true,
      isTrusted: true,
      target: button,
    })
    gate.note({ type: 'click', isTrusted: true, detail: 0, target: button })
    expect(gate.consume()).toBe(false)

    gate.note({
      type: 'keydown',
      key: ' ',
      repeat: false,
      isTrusted: true,
      target: button,
    })
    gate.note({ type: 'click', isTrusted: true, detail: 0, target: button })
    expect(gate.consume()).toBe(true)
    expect(gate.consume()).toBe(false)

    // Expires after 1000 ms.
    gate.note({ type: 'click', isTrusted: true, detail: 1, target: button })
    now += 1_000
    expect(gate.consume()).toBe(false)

    // Inactive userActivation rejects; absent userActivation (older browser) allows.
    gate.note({ type: 'click', isTrusted: true, detail: 1, target: button })
    activation(false)
    expect(gate.consume()).toBe(false)

    delete (navigator as { userActivation?: unknown }).userActivation
    gate.note({ type: 'click', isTrusted: true, detail: 1, target: button })
    expect(gate.consume()).toBe(true)
  } finally {
    button.remove()
    disabledButton.remove()
    plainDiv.remove()
  }
})
