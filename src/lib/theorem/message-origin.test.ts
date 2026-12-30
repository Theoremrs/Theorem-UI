import { expect, test } from 'bun:test'
import {
  cleanOriginName,
  messageOrigin,
  originLabelParts,
  outgoingOrigin,
  readDisplayOrigin,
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
  // 200 Unicode scalar values (code points), never splitting multi-code-point clusters.
  expect([...messageOrigin('app', '🙂'.repeat(300)).name]).toHaveLength(200)
  const emojiCut = messageOrigin('app', '👩‍💻'.repeat(150)).name
  expect([...emojiCut].length).toBeLessThanOrEqual(200)
  expect(emojiCut).toBe(`${'👩‍💻'.repeat(66)}…`)
  // Lone surrogates and combining-only prefixes whose visible char falls past the cut are rejected.
  expect(cleanOriginName('a\uD800b')).toBe('ab')
  expect(cleanOriginName(`${'\u0301'.repeat(205)}a`)).toBe('')
  // Embedded Mongolian Free Variation Selectors (U+180B-U+180D, U+180F) and
  // Specials (U+FFF0-U+FFF8) are stripped inside names and rejected standalone.
  for (const ch of [
    '\u180B',
    '\u180C',
    '\u180D',
    '\u180F',
    '\uFFF0',
    '\uFFF4',
    '\uFFF8',
  ]) {
    expect(cleanOriginName(`Board${ch}Name`)).toBe('BoardName')
    expect(cleanOriginName(ch)).toBe('')
  }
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
    originLabelParts(readDisplayOrigin({ kind: 'app', name: 'Trip planner' })!),
  ).toEqual({ prefix: 'From the App “', name: 'Trip planner', suffix: '”' })
  expect(
    originLabelParts(readDisplayOrigin({ kind: 'card', name: 'ops' })!),
  ).toEqual({ prefix: 'From the card “', name: 'ops', suffix: '”' })
  // Embedded quotes inside names are neutralized so names stay quoted the same way everywhere.
  expect(
    originLabelParts(readDisplayOrigin({ kind: 'app', name: '“You” "bot"' })!),
  ).toEqual({ prefix: 'From the App “', name: "‘You’ 'bot'", suffix: '”' })

  // Stored app/card without a usable name falls back to "From an App" / "From a card".
  expect(
    originLabelParts(readDisplayOrigin({ kind: 'app', name: '\u2800' })!),
  ).toEqual({
    prefix: 'From an App',
  })
  expect(originLabelParts(readDisplayOrigin({ kind: 'app' })!)).toEqual({
    prefix: 'From an App',
  })
  expect(
    originLabelParts(readDisplayOrigin({ kind: 'card', name: '' })!),
  ).toEqual({
    prefix: 'From a card',
  })

  // Stored shapes without kind quote cleaned `from` (including "You"/"Theorem"), handle GitHub comments, or fall back to "Not written by you".
  expect(
    originLabelParts(
      readDisplayOrigin({
        from: '  \u202EWorkflow bot\u200B ',
        place: 'automation',
        agentCarried: 'outside_text',
      })!,
    ),
  ).toEqual({ prefix: 'From “', name: 'Workflow bot', suffix: '”' })
  expect(
    originLabelParts(readDisplayOrigin({ from: 'You', place: 'webhook' })!),
  ).toEqual({ prefix: 'From “', name: 'You', suffix: '”' })
  const githubDisplay = readDisplayOrigin({
    from: 'hubot',
    place:
      'a GitHub comment on octo/app#1 (https://github.com/octo/app/issues/1)',
  })!
  expect(readDisplayOrigin(githubDisplay)).toEqual(githubDisplay)
  expect(originLabelParts(githubDisplay)).toEqual({
    prefix: 'GitHub comment by “',
    name: 'hubot',
    suffix: '”',
    item: 'octo/app#1',
  })
  // Item is always returned separately so callers wrap it in its own <bdi> (safe for RTL).
  expect(
    originLabelParts({
      kind: 'other',
      github: true,
      from: 'hubot',
      item: 'مشروع/أ#12',
    }),
  ).toEqual({
    prefix: 'GitHub comment by “',
    name: 'hubot',
    suffix: '”',
    item: 'مشروع/أ#12',
  })
  expect(
    originLabelParts({ kind: 'other', github: true, item: 'مشروع/أ#12' }),
  ).toEqual({
    prefix: 'GitHub comment',
    item: 'مشروع/أ#12',
  })
  expect(
    originLabelParts(readDisplayOrigin({ from: 'Scheduler', place: 'cron' })!),
  ).toEqual({ prefix: 'From “', name: 'Scheduler', suffix: '”' })
  expect(
    originLabelParts(readDisplayOrigin({ from: '\u200B', place: 'other' })!),
  ).toEqual({ prefix: 'Not written by you' })
  expect(originLabelParts(readDisplayOrigin('unexpected-string')!)).toEqual({
    prefix: 'Not written by you',
  })
  expect(originLabelParts(readDisplayOrigin({ unknown: true })!)).toEqual({
    prefix: 'Not written by you',
  })

  // Outgoing origin only allows app/card, never other stored shapes.
  expect(outgoingOrigin({ kind: 'person', name: 'x' })).toBeUndefined()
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
  for (const ch of ['\u180B', '\u180F', '\uFFF0', '\uFFF8']) {
    expect(validateOriginMessageText(ch)).toBeDefined()
  }
})

test('card press gate allows one action per active trusted card event with no time window', async () => {
  const gate = createPressGate()
  const card = document.createElement('div')
  const button = document.createElement('button')
  const select = document.createElement('select')
  const input = document.createElement('input')
  const listContent = document.createElement('div')
  const outside = document.createElement('button')
  card.append(button, select, input, listContent)
  document.body.append(card, outside)
  const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
  const runEvent = (
    target: Element,
    event: Event,
    trusted: boolean,
    during?: () => void,
  ) => {
    Object.defineProperty(event, 'isTrusted', { value: trusted })
    const onCap = (ev: Event) => {
      gate.note({ nativeEvent: ev, currentTarget: card })
    }
    card.addEventListener(event.type, onCap, true)
    if (during) target.addEventListener(event.type, during)
    try {
      target.dispatchEvent(event)
    } finally {
      card.removeEventListener(event.type, onCap, true)
      if (during) target.removeEventListener(event.type, during)
    }
  }
  try {
    expect(gate.consume()).toBe(false)

    // Untrusted event, outer card container itself, or element outside card does not arm.
    let allowed = false
    runEvent(button, new MouseEvent('click', { bubbles: true }), false, () => {
      allowed = gate.consume()
    })
    expect(allowed).toBe(false)
    runEvent(card, new MouseEvent('click', { bubbles: true }), true, () => {
      allowed = gate.consume()
    })
    expect(allowed).toBe(false)
    runEvent(outside, new MouseEvent('click', { bubbles: true }), true, () => {
      allowed = gate.consume()
    })
    expect(allowed).toBe(false)

    // After a trusted event finishes dispatching (eventPhase === 0), no timer/effect can consume it.
    runEvent(listContent, new MouseEvent('click', { bubbles: true }), true)
    expect(gate.consume()).toBe(false)

    // Active trusted delivery consumes once; a second event in the same task is refused until setTimeout(0).
    let first = false
    let second = false
    runEvent(button, new MouseEvent('click', { bubbles: true }), true, () => {
      first = gate.consume()
    })
    runEvent(button, new Event('change', { bubbles: true }), true, () => {
      second = gate.consume()
    })
    expect(first).toBe(true)
    expect(second).toBe(false)
    await nextTask()

    // Clicking non-button content inside the card (e.g. ListViewItem) works once.
    let itemAllowed = false
    runEvent(
      listContent,
      new MouseEvent('click', { bubbles: true }),
      true,
      () => {
        itemAllowed = gate.consume()
      },
    )
    expect(itemAllowed).toBe(true)
    await nextTask()

    // Movement-only keys on keydown allow nothing and do not block a following AT click.
    for (const key of ['Tab', 'ArrowDown', 'Escape']) {
      let keyAllowed = false
      runEvent(
        button,
        new KeyboardEvent('keydown', { key, repeat: false, bubbles: true }),
        true,
        () => {
          keyAllowed = gate.consume()
        },
      )
      expect(keyAllowed).toBe(false)
    }
    let atClickAllowed = false
    runEvent(
      button,
      new MouseEvent('click', { detail: 0, bubbles: true }),
      true,
      () => {
        atClickAllowed = gate.consume()
      },
    )
    expect(atClickAllowed).toBe(true)
    await nextTask()

    // Repeated Enter / Space is refused, including the click it causes in the same task.
    let repeatClickAllowed = false
    runEvent(
      button,
      new KeyboardEvent('keydown', {
        key: 'Enter',
        repeat: true,
        bubbles: true,
      }),
      true,
    )
    runEvent(
      button,
      new MouseEvent('click', { detail: 0, bubbles: true }),
      true,
      () => {
        repeatClickAllowed = gate.consume()
      },
    )
    expect(repeatClickAllowed).toBe(false)
    await nextTask()

    // Native select change works during active delivery.
    let selectAllowed = false
    runEvent(select, new Event('change', { bubbles: true }), true, () => {
      selectAllowed = gate.consume()
    })
    expect(selectAllowed).toBe(true)
    await nextTask()

    // Arrow keyup commits (slider keyboard adjustment), however long held.
    let arrowUpAllowed = false
    runEvent(
      input,
      new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true }),
      true,
      () => {
        arrowUpAllowed = gate.consume()
      },
    )
    expect(arrowUpAllowed).toBe(true)
    await nextTask()

    // Blur/focusout commits only for an input edited with a trusted input/paste/cut/key since last commit.
    let uneditedBlur = false
    runEvent(input, new FocusEvent('focusout', { bubbles: true }), true, () => {
      uneditedBlur = gate.consume()
    })
    expect(uneditedBlur).toBe(false)

    runEvent(input, new Event('input', { bubbles: true }), true)
    let editedBlur = false
    runEvent(input, new FocusEvent('focusout', { bubbles: true }), true, () => {
      editedBlur = gate.consume()
    })
    expect(editedBlur).toBe(true)
    await nextTask()
  } finally {
    card.remove()
    outside.remove()
  }
})
