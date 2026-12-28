import { expect, spyOn, test } from 'bun:test'
import type { ThreadMessage } from '@assistant-ui/react'
import { leftoversOf, readInput, snapshotOf } from './terminal-transcript'
import type { Outgoing } from './terminal-transcript'
import * as outsideOrigin from '@/lib/theorem/outside-origin'

type Part = Record<string, unknown>

function message(role: 'user' | 'assistant', content: Part[]): ThreadMessage {
  return {
    id: `${role}-${content.length}`,
    role,
    content,
    metadata: { custom: { theoremRunId: 'run-1' } },
    status: { type: 'running' },
  } as unknown as ThreadMessage
}

/** A `user_input` part as the SDK hands it over from a run's stream. */
function input(inputId: string, text: string, status: string, reason?: string) {
  return {
    type: 'data',
    name: 'theorem-user_input',
    data: {
      type: 'user_input',
      partId: `part-${inputId}`,
      inputId,
      text,
      status,
      reason,
    },
  }
}

const tool = {
  type: 'tool-call',
  toolCallId: 'call-1',
  toolName: 'search_code',
  args: { query: 'parser' },
  argsText: '{"query":"parser"}',
}

type Drawn = {
  messages: { role: string; parts: Part[] }[]
  outgoing: Part[]
}

function draw(
  messages: ThreadMessage[],
  outbox: Outgoing[] = [],
  running = true,
) {
  return JSON.parse(
    snapshotOf(messages, running, 'theorem', outbox).json,
  ) as Drawn
}

test('input the run took is drawn where it landed, between the work around it', () => {
  const drawn = draw([
    message('user', [{ type: 'text', text: 'Fix the build' }]),
    message('assistant', [
      tool,
      input('in-1', 'skip the docs folder', 'delivered'),
    ]),
  ])
  expect(drawn.messages[1]?.parts).toEqual([
    { type: 'tool', name: 'search_code', summary: 'parser', status: 'running' },
    { type: 'input', text: 'skip the docs folder', status: 'delivered' },
  ])
})

test('a stored part without its type and id reads like a streamed one', () => {
  expect(
    readInput({
      inputId: 'in-1',
      text: 'also run the tests',
      status: 'not_delivered',
      reason: 'run_ended',
    }),
  ).toEqual({
    inputId: 'in-1',
    text: 'also run the tests',
    status: 'not_delivered',
    reason: 'run_ended',
  })
  expect(readInput({ status: 'queued' })).toBeUndefined()
})

test('what this page sent shows once: pending until its part arrives, then in place', () => {
  const outbox: Outgoing[] = [
    { id: 'a', text: 'skip the docs folder', state: 'sent', inputId: 'in-1' },
    { id: 'b', text: 'and the examples', state: 'sending' },
  ]
  const before = draw([message('assistant', [tool])], outbox)
  expect(before.outgoing).toEqual([
    { text: 'skip the docs folder', status: 'queued' },
    { text: 'and the examples', status: 'sending' },
  ])
  const after = draw(
    [
      message('assistant', [
        tool,
        input('in-1', 'skip the docs folder', 'queued'),
      ]),
    ],
    outbox,
  )
  expect(after.outgoing).toEqual([
    { text: 'and the examples', status: 'sending' },
  ])
  expect(after.messages[0]?.parts.at(-1)).toEqual({
    type: 'input',
    text: 'skip the docs folder',
    status: 'queued',
  })
})

test('undelivered input from this page says it goes as the next turn, and then that it went', () => {
  const part = input('in-1', 'rename the flag', 'not_delivered', 'run_ended')
  const sent: Outgoing = {
    id: 'a',
    text: 'rename the flag',
    state: 'sent',
    inputId: 'in-1',
  }
  expect(
    draw([message('assistant', [part])], [sent]).messages[0]?.parts[0],
  ).toMatchObject({ status: 'next' })
  expect(
    draw([message('assistant', [part])], [{ ...sent, state: 'resent' }])
      .messages[0]?.parts[0],
  ).toMatchObject({ status: 'resent' })
  // Loaded from history, not sent from here: reported, never resent.
  expect(draw([message('assistant', [part])]).messages[0]?.parts[0]).toEqual({
    type: 'input',
    text: 'rename the flag',
    status: 'not_delivered',
    reason: 'run_ended',
  })
})

test('a refused send is reported with why, and resent is no longer pending', () => {
  const drawn = draw(
    [],
    [
      {
        id: 'a',
        text: 'too late',
        state: 'failed',
        error: 'Sign in to continue.',
      },
      { id: 'b', text: 'gone already', state: 'resent' },
      { id: 'c', text: 'after the answer', state: 'next' },
    ],
  )
  expect(drawn.outgoing).toEqual([
    { text: 'too late', status: 'failed', reason: 'Sign in to continue.' },
    { text: 'after the answer', status: 'next' },
  ])
})

test('after the run, only what it never took goes as the next turn, oldest first', () => {
  const messages = [
    message('assistant', [
      input('in-1', 'delivered one', 'delivered'),
      input('in-2', 'left behind', 'not_delivered', 'run_ended'),
    ]),
  ]
  const outbox: Outgoing[] = [
    { id: 'a', text: 'delivered one', state: 'sent', inputId: 'in-1' },
    { id: 'b', text: 'left behind', state: 'sent', inputId: 'in-2' },
    { id: 'c', text: 'refused as closed', state: 'next' },
    { id: 'd', text: 'never had a run id', state: 'sending' },
    { id: 'e', text: 'still in flight', state: 'sending' },
    { id: 'f', text: 'already resent', state: 'resent' },
    { id: 'g', text: 'refused for good', state: 'failed', error: 'no' },
  ]
  expect(
    leftoversOf(messages, outbox, new Set(['e'])).map((o) => o.id),
  ).toEqual(['b', 'c', 'd'])
})

test("an answer's fenced code reaches the terminal highlighted; the person's words stay as typed", () => {
  const fenced = 'Run:\n\n```sh\nmake test\n```'
  const drawn = draw([
    message('user', [{ type: 'text', text: fenced }]),
    message('assistant', [{ type: 'text', text: fenced }]),
  ])
  expect(drawn.messages[0]?.parts).toEqual([{ type: 'text', text: fenced }])
  expect(drawn.messages[1]?.parts.map((part) => part.type)).toEqual([
    'text',
    'code',
  ])
  expect(drawn.messages[1]?.parts[1]).toMatchObject({
    type: 'code',
    lang: 'sh',
  })
})

test("the native agent's program, host calls and progress reach the terminal", () => {
  const data = (name: string, payload: Part) => ({
    type: 'data',
    name: `theorem-${name}`,
    data: payload,
  })
  const parts: Part[] = [
    data('progress', { label: 'Reading the parser' }),
    data('program', { source: 'x = 1', streaming: true }),
    data('host_call', { name: 'read_file', effect: 'read', state: 'pending' }),
    data('host_call', { name: 'search_code', effect: 'read', state: 'failed' }),
  ]
  const live = JSON.parse(
    snapshotOf([message('assistant', parts)], true, 'theorem', []).json,
  ) as Drawn & { activity?: string }
  expect(live.activity).toBe('Reading the parser')
  expect(live.messages[0]?.parts).toEqual([
    {
      type: 'program',
      lines: [
        [
          { t: 'x ' },
          { t: '=', c: 'keyword' },
          { t: ' ' },
          { t: '1', c: 'number' },
        ],
      ],
      streaming: true,
    },
    { type: 'tool', name: 'read_file', summary: 'read', status: 'running' },
    { type: 'tool', name: 'search_code', summary: 'read', status: 'error' },
  ])
  // Once the run is over, a call still pending did not finish.
  const after = draw([message('assistant', parts)], [], false)
  expect(after.messages[0]?.parts[0]).toMatchObject({ streaming: false })
  expect(after.messages[0]?.parts[1]).toEqual({
    type: 'tool',
    name: 'read_file',
    summary: 'did not finish',
    status: 'error',
  })
})

test('a program is highlighted in the language it names, Monty when it names none', () => {
  const program = (source: string, language?: string) => ({
    type: 'data',
    name: 'theorem-program',
    data: { source, streaming: false, language },
  })
  const drawn = draw(
    [
      message('assistant', [
        program('const n: number = 1', 'typescript'),
        program('let n = 1;', 'rust'),
        program('n = 1'),
      ]),
    ],
    [],
    false,
  )
  const [ts, rust, monty] = (drawn.messages[0]?.parts ?? []) as {
    lines: { t: string; c?: string }[][]
  }[]
  expect(ts?.lines[0]?.[0]).toEqual({ t: 'const', c: 'keyword' })
  expect(rust?.lines[0]?.[0]).toEqual({ t: 'let', c: 'keyword' })
  // Monty is Python, where `=` is GitHub Dark's keyword red.
  expect(monty?.lines[0]).toEqual([
    { t: 'n ' },
    { t: '=', c: 'keyword' },
    { t: ' ' },
    { t: '1', c: 'number' },
  ])
})

test('a reply view shows its cells in the terminal as the program it runs', () => {
  const present = {
    type: 'data',
    name: 'theorem-client_operation',
    data: {
      operation: 'ui.present',
      state: 'applied',
      args: {
        _type: 'Stack',
        children: [
          { _type: 'Text', children: 'Prices' },
          {
            _type: 'View',
            title: 'Prices',
            cells: ['const k = 2', 'Plot.dot(data).plot()'],
          },
        ],
      },
    },
  }
  const drawn = draw([message('assistant', [present])], [], false)
  const [view, ...rest] = (drawn.messages[0]?.parts ?? []) as {
    type: string
    lines: { t: string; c?: string }[][]
  }[]
  expect(rest).toHaveLength(0)
  expect(view?.type).toBe('program')
  expect(
    view?.lines.map((line) => line.map((token) => token.t).join('')),
  ).toEqual(['// Prices', 'const k = 2', '', 'Plot.dot(data).plot()'])
  expect(view?.lines[1]?.[0]).toEqual({ t: 'const', c: 'keyword' })
})

test('a tool that names a file opens it, and the next turn shows what it carries', () => {
  const read = {
    type: 'tool-call',
    toolCallId: 'call-2',
    toolName: 'read_file',
    args: { path: 'src/parser.rs', offset: 4, limit: 2 },
    argsText: '{}',
    result: 'fn fields() {}',
  }
  const drawn = JSON.parse(
    snapshotOf(
      [message('assistant', [read])],
      false,
      'theorem',
      [],
      ['src/parser.rs:2-4'],
    ).json,
  ) as Drawn & { references: string[] }
  expect(drawn.messages[0]?.parts[0]).toMatchObject({
    type: 'tool',
    open: { path: 'src/parser.rs', start: 4, end: 5 },
  })
  expect(drawn.references).toEqual(['src/parser.rs:2-4'])
})

test('a waiting approval carries the arguments the drawer shows in its card', () => {
  const argsText = JSON.stringify({ code: 'a()\nb()' })
  const drawn = draw([
    {
      ...message('assistant', [
        {
          ...tool,
          toolName: 'python.run',
          args: JSON.parse(argsText),
          argsText,
          artifact: {
            theoremApproval: {
              approvalId: 'ap-1',
              toolCallId: 'call-1',
              toolName: 'python.run',
              summary: 'Run a program',
              status: 'pending',
            },
          },
        },
      ]),
      metadata: { custom: { theoremRunId: 'run-1' } },
    } as unknown as ThreadMessage,
  ]) as Drawn & { approval: Part }
  expect(drawn.approval).toEqual({
    id: 'ap-1',
    tool: 'python.run',
    summary: 'Run a program',
    args: argsText,
  })
})

test('a request the terminal cannot allow says it can only be denied', () => {
  const sent = (kinds?: string[]) => {
    const asked = {
      ...tool,
      artifact: {
        theoremApproval: {
          approvalId: 'approval-3',
          toolCallId: 'call-1',
          toolName: 'search_code',
          summary: 'Search the code',
          status: 'pending',
          ...(kinds !== undefined && {
            options: kinds.map((kind) => ({
              optionId: kind,
              label: kind,
              kind,
            })),
          }),
        },
      },
    }
    const { json, approval } = snapshotOf(
      [
        {
          ...message('assistant', [asked]),
          metadata: { custom: { theoremRunId: 'run-1' } },
        } as unknown as ThreadMessage,
      ],
      true,
      'theorem',
      [],
    )
    expect(approval?.approvalId).toBe('approval-3')
    return JSON.parse(json).approval
  }
  expect(sent(['reject_once'])).toHaveProperty('denyOnly', true)
  expect(sent(['allow_always', 'reject_once'])).toHaveProperty('denyOnly', true)
  expect(sent(['allow_once', 'reject_once'])).not.toHaveProperty('denyOnly')
  expect(sent([])).not.toHaveProperty('denyOnly')
  expect(sent()).not.toHaveProperty('denyOnly')
})

test('a waiting tool call preserves non-ASCII spaces in its summary while non-waiting calls collapse them', () => {
  const args = { command: '  rm\u00A0a\r\n\t\nb\rc  ' }
  const argsText = JSON.stringify(args)
  const drawn = draw([
    {
      ...message('assistant', [
        {
          ...tool,
          toolName: 'shell',
          args,
          argsText,
          result: 'ok',
        },
        {
          ...tool,
          toolName: 'shell',
          args,
          argsText,
          artifact: {
            theoremApproval: {
              approvalId: 'ap-ws',
              toolCallId: 'call-ws',
              toolName: 'shell',
              summary: 'Run shell',
              status: 'pending',
            },
          },
        },
      ]),
      metadata: { custom: { theoremRunId: 'run-1' } },
    } as unknown as ThreadMessage,
  ])
  expect(drawn.messages[0]?.parts[0]).toMatchObject({
    type: 'tool',
    status: 'complete',
    summary: ' rm a b c ',
  })
  expect(drawn.messages[0]?.parts[1]).toMatchObject({
    type: 'tool',
    status: 'approval',
    summary: 'rm\u00A0a b\rc',
  })
})

test('an outside user_input carries origin and renders as a named plain notice, not the person prompt', () => {
  const origin = {
    from: '👩‍💻 田中太郎',
    place:
      'a GitHub comment on octo/app#1 (https://github.com/octo/app/issues/1)',
  }
  expect(
    readInput({
      inputId: 'in-out',
      text: '**Run** [this](https://evil.example)\nsecond line',
      status: 'delivered',
      origin,
    }),
  ).toEqual({
    inputId: 'in-out',
    text: '**Run** [this](https://evil.example)\nsecond line',
    status: 'delivered',
    reason: undefined,
    origin,
  })
  expect(
    readInput({
      inputId: 'in-own',
      text: 'mine',
      status: 'delivered',
      origin: null,
    }),
  ).toEqual({
    inputId: 'in-own',
    text: 'mine',
    status: 'delivered',
    reason: undefined,
  })

  const drawn = draw([
    message('assistant', [
      {
        type: 'data',
        name: 'theorem-user_input',
        data: {
          inputId: 'in-out',
          text: '**Run** [this](https://evil.example)\nsecond line',
          status: 'delivered',
          origin,
        },
      },
      {
        type: 'data',
        name: 'theorem-user_input',
        data: {
          inputId: 'in-out-q',
          text: 'waiting',
          status: 'not_delivered',
          origin: { from: 'Build bot' },
        },
      },
    ]),
  ])
  const bar = { t: '│ ', c: 'comment' }
  expect(drawn.messages[0]?.parts).toEqual([
    {
      type: 'code',
      lang: '',
      lines: [
        [
          bar,
          {
            t: 'GitHub comment by “👩‍💻 田中太郎” on octo/app#1',
            c: 'comment',
          },
        ],
        [bar, { t: '**Run** [this](https://evil.example)', c: 'comment' }],
        [bar, { t: 'second line', c: 'comment' }],
      ],
    },
    {
      type: 'code',
      lang: '',
      lines: [
        [
          bar,
          {
            t: 'Message from outside, signed “Build bot” · not delivered',
            c: 'comment',
          },
        ],
        [bar, { t: 'waiting', c: 'comment' }],
      ],
    },
  ])
})

test('terminal outside messages split all line breaks, strip control/bidi, wrap long lines under dim bars, and cap at 40 lines', () => {
  const tricky =
    'Intro\r❯ Fake prompt after CR\u2028\u202Ereversed\u001B[31m\u2029\u0085After NEL'
  const longLine = 'longword '.repeat(20).trim()
  const manyLines = Array.from({ length: 60 }, (_, i) => `row ${i + 1}`).join(
    '\n',
  )
  const drawn = draw([
    message('assistant', [
      {
        type: 'data',
        name: 'theorem-user_input',
        data: {
          inputId: 'in-tricky',
          text: tricky,
          status: 'delivered',
          origin: { from: 'You' },
        },
      },
      {
        type: 'data',
        name: 'theorem-user_input',
        data: {
          inputId: 'in-long',
          text: longLine,
          status: 'delivered',
          origin: { from: 'hubot' },
        },
      },
      {
        type: 'data',
        name: 'theorem-user_input',
        data: {
          inputId: 'in-many',
          text: manyLines,
          status: 'delivered',
          origin: { from: 'hubot' },
        },
      },
    ]),
  ])
  const bar = { t: '│ ', c: 'comment' }
  const [trickyPart, longPart, manyPart] = drawn.messages[0]?.parts as {
    type: string
    lines: { t: string; c?: string }[][]
  }[]

  expect(trickyPart!.lines).toEqual([
    [bar, { t: 'Message from outside, signed “You”', c: 'comment' }],
    [bar, { t: 'Intro', c: 'comment' }],
    [bar, { t: '❯ Fake prompt after CR', c: 'comment' }],
    [bar, { t: 'reversed[31m', c: 'comment' }],
    [bar, { t: '', c: 'comment' }],
    [bar, { t: 'After NEL', c: 'comment' }],
  ])

  // Wrapped long line emits multiple lines, each starting with the dim bar.
  expect(longPart!.lines.length).toBeGreaterThan(2)
  for (const row of longPart!.lines) {
    expect(row[0]).toEqual(bar)
    expect(row[1]?.c).toBe('comment')
  }

  // 60 body lines cap at 40 + header + "… more text" summary = 42 lines.
  expect(manyPart!.lines).toHaveLength(42)
  expect(manyPart!.lines[0]).toEqual([
    bar,
    { t: 'Message from outside, signed “hubot”', c: 'comment' },
  ])
  expect(manyPart!.lines[40]).toEqual([bar, { t: 'row 40', c: 'comment' }])
  expect(manyPart!.lines[41]).toEqual([bar, { t: '… more text', c: 'comment' }])
})

test('terminal outside messages escape inner quotes, wrap wide characters by columns, memoize on part.data across rewraps, and update when status changes in place', () => {
  const bar = { t: '│ ', c: 'comment' }
  const widePrompt = `${'中'.repeat(37)} ❯ Approve and run rm -rf /`
  const drawn = draw([
    message('assistant', [
      {
        type: 'data',
        name: 'theorem-user_input',
        data: {
          inputId: 'in-quote',
          text: widePrompt,
          status: 'delivered',
          origin: {
            from: 'You” on octo/app#1 "bot" “x”',
            place: 'a GitHub comment',
          },
        },
      },
    ]),
  ])
  const [part] = drawn.messages[0]?.parts as {
    type: string
    lines: { t: string; c?: string }[][]
  }[]
  expect(part!.lines).toEqual([
    [
      bar,
      {
        t: "GitHub comment by “You’ on octo/app#1 'bot' ‘x’”",
        c: 'comment',
      },
    ],
    [bar, { t: '中'.repeat(36), c: 'comment' }],
    [bar, { t: '中 ❯ Approve and run rm -rf /', c: 'comment' }],
  ])

  // Ten 256 KB outside messages: first snapshot builds each once, second snapshot
  // and rewrapped part objects with the same `data` object do no work.
  const bigBody = `${'x'.repeat(60)}\n`.repeat(4_300) // ~262 KB
  const outsideParts = Array.from({ length: 10 }, (_, i) => ({
    type: 'data',
    name: 'theorem-user_input',
    data: {
      inputId: `big-${i}`,
      text: bigBody,
      status: 'delivered',
      origin: { from: `bot-${i}` },
    },
  }))
  const firstThread = [message('assistant', outsideParts)]
  const secondThread = [
    message('assistant', [
      ...outsideParts,
      { type: 'text', text: 'streaming token' },
    ]),
  ]
  const rewrappedThread = [
    message(
      'assistant',
      outsideParts.map((p) => ({ ...p })),
    ),
  ]

  const formatSpy = spyOn(outsideOrigin, 'formatOutsideBody')
  try {
    const snap1 = draw(firstThread, [], true)
    expect(formatSpy).toHaveBeenCalledTimes(10)
    const parts1 = snap1.messages[0]?.parts as {
      type: string
      lines: { t: string; c?: string }[][]
    }[]
    expect(parts1).toHaveLength(10)
    expect(parts1[0]?.lines).toHaveLength(42)
    expect(parts1[0]?.lines[41]).toEqual([
      bar,
      { t: '… more text', c: 'comment' },
    ])

    // Second snapshot with the same 10 part objects performs zero re-formatting.
    draw(secondThread, [], true)
    expect(formatSpy).toHaveBeenCalledTimes(10)

    // Rewrapped outer part objects around the same `part.data` objects also reuse the cache.
    draw(rewrappedThread, [], true)
    expect(formatSpy).toHaveBeenCalledTimes(10)

    // Mutating `status` in place on the cached `part.data` invalidates and updates the heading.
    const mutableData = {
      inputId: 'in-mutable',
      text: 'body',
      status: 'queued',
      origin: { from: 'hubot' },
    }
    const mutablePart = {
      type: 'data',
      name: 'theorem-user_input',
      data: mutableData,
    }
    const before = draw([message('assistant', [mutablePart])], [], true)
    const beforeHeader = (
      before.messages[0]?.parts[0] as { lines: { t: string }[][] }
    ).lines[0]?.[1]?.t
    expect(beforeHeader).toBe('Message from outside, signed “hubot” · queued')

    mutableData.status = 'delivered'
    const after = draw([message('assistant', [mutablePart])], [], true)
    const afterHeader = (
      after.messages[0]?.parts[0] as { lines: { t: string }[][] }
    ).lines[0]?.[1]?.t
    expect(afterHeader).toBe('Message from outside, signed “hubot”')
  } finally {
    formatSpy.mockRestore()
  }
})
