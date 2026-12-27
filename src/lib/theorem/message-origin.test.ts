import { expect, test } from 'bun:test'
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
  // Only invisible or format characters fall back to the default App/card label.
  expect(
    messageOrigin(
      'app',
      '\u034F\u0600\u06DD\u070F\u0890\u08E2\u17B4\u180B\u180E\u200B\u200C\u200D\u2060\u2065\u206A\uFEFF\u00AD\u2800\u3164\uFFA0\u115F\u1160\uFFF9\u{110BD}\u{110CD}\u{13430}\u{1BCA0}\u{1D173}\u{E0020}\u{E0100}',
    ),
  ).toEqual({ kind: 'app', name: 'App' })
  expect(messageOrigin('card', '\u0085\u2800\u3164\u034F\u180E')).toEqual({
    kind: 'card',
    name: 'card',
  })
  // Ordinary scripts and ZWJ emoji sequences remain intact.
  expect(messageOrigin('app', 'Family 👨‍👩‍👧‍👦 👩‍💻 🏳️‍🌈 مرحبا')).toEqual({
    kind: 'app',
    name: 'Family 👨‍👩‍👧‍👦 👩‍💻 🏳️‍🌈 مرحبا',
  })
  // 200 Unicode scalar values (code points).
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
      agentCarried: 'outside_text',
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
        agentCarried: 'outside_text',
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
  // Nothing visible left (including U+0085 NEL, format controls, variation selectors, and invisible fillers).
  expect(validateOriginMessageText('   \t\n\r\u0085  ')).toBeDefined()
  expect(validateOriginMessageText('\u200B\u2800\u3164\uFEFF')).toBeDefined()
  expect(
    validateOriginMessageText(
      '\u034F\u0600\u06DD\u070F\u0890\u08E2\u17B4\u180B\u180E\u2065\u206A\uFFF9\u{110BD}\u{110CD}\u{13430}\u{1BCA0}\u{1D173}\u{E0100}',
    ),
  ).toBeDefined()
})

test('card press gate allows one action per trusted card interaction without enumerating control types', () => {
  let now = 10_000
  const gate = createPressGate(() => now)
  const card = document.createElement('div')
  const button = document.createElement('button')
  button.setAttribute('data-aui', 'button')
  const select = document.createElement('select')
  const listContent = document.createElement('div')
  const outside = document.createElement('button')
  card.append(button, select, listContent)
  document.body.append(card, outside)
  try {
    expect(gate.consume()).toBe(false)

    // Untrusted event, outer card container itself, or element outside card does not arm.
    gate.note({
      type: 'click',
      isTrusted: false,
      detail: 1,
      target: button,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(false)
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 1,
      target: card,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(false)
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 1,
      target: outside,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(false)

    // Multi-event pointer interaction (pointerdown -> pointerup -> click -> change)
    // yields one action, and a second action in the same interaction is refused.
    gate.note({
      type: 'pointerdown',
      isTrusted: true,
      target: button,
      currentTarget: card,
    })
    gate.note({
      type: 'pointerup',
      isTrusted: true,
      target: button,
      currentTarget: card,
    })
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 1,
      target: button,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(true)
    gate.note({
      type: 'change',
      isTrusted: true,
      target: button,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(false)

    // Clicking a non-button item inside the card (e.g. ListViewItem content) works once.
    gate.note({
      type: 'pointerdown',
      isTrusted: true,
      target: listContent,
      currentTarget: card,
    })
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 1,
      target: listContent,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(true)
    expect(gate.consume()).toBe(false)

    // Movement-only keys (Tab, arrows, Escape) allow nothing and block nothing (including AT click).
    for (const key of ['Tab', 'ArrowDown', 'Escape']) {
      gate.note({
        type: 'keydown',
        key,
        repeat: false,
        isTrusted: true,
        target: button,
        currentTarget: card,
      })
      expect(gate.consume()).toBe(false)
    }
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 0,
      target: button,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(true)
    expect(gate.consume()).toBe(false)

    // Repeated Enter / Space is refused, even if followed by click(detail: 0).
    gate.note({
      type: 'keydown',
      key: 'Enter',
      repeat: true,
      isTrusted: true,
      target: button,
      currentTarget: card,
    })
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 0,
      target: button,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(false)

    // Native select/date change works even after a menu stayed open for a long time.
    now += 60_000
    gate.note({
      type: 'change',
      isTrusted: true,
      target: select,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(true)
    expect(gate.consume()).toBe(false)

    // Undoable button acts once when its 5s countdown finishes if started by the person.
    gate.note({
      type: 'pointerdown',
      isTrusted: true,
      target: button,
      currentTarget: card,
    })
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 1,
      target: button,
      currentTarget: card,
    })
    button.setAttribute('data-aui-state', 'pending')
    now += 5_000
    expect(gate.consume()).toBe(true)
    expect(gate.consume()).toBe(false)
    button.removeAttribute('data-aui-state')

    // Clicking again (or pressing Escape) while pending cancels the undo countdown.
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 1,
      target: button,
      currentTarget: card,
    })
    button.setAttribute('data-aui-state', 'pending')
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 1,
      target: button,
      currentTarget: card,
    })
    now += 5_000
    expect(gate.consume()).toBe(false)
    button.removeAttribute('data-aui-state')

    // Untrusted event clears any stale arming and never allows an action.
    gate.note({
      type: 'pointerdown',
      isTrusted: true,
      target: button,
      currentTarget: card,
    })
    gate.note({
      type: 'click',
      isTrusted: false,
      detail: 1,
      target: button,
      currentTarget: card,
    })
    expect(gate.consume()).toBe(false)

    // Expires after 1000 ms without an undo countdown.
    gate.note({
      type: 'click',
      isTrusted: true,
      detail: 1,
      target: button,
      currentTarget: card,
    })
    now += 1_000
    expect(gate.consume()).toBe(false)
  } finally {
    card.remove()
    outside.remove()
  }
})
