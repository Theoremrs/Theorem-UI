import { describe, expect, test } from 'bun:test'
import { DEFAULT_APPEARANCE, useAppearance } from '@/lib/appearance'
import { tellAppearance } from '../appearance/appearance'
import { terminalHost } from './host'
import type { TerminalDeps } from './host'
import { TerminalSession, watchAnnouncements } from './session'
import type { TerminalEvent } from './session'
import { profileById } from './terminal-profile'

class HostError extends Error {
  constructor(
    readonly statusCode: number | undefined,
    readonly body?: unknown,
  ) {
    super(`HTTP ${statusCode}`)
  }
}

const b64 = (text: string) => btoa(text)
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

type Call = Record<string, unknown> & { op: string }

/** A client with the SDK's method shapes and a live stream we can drive, with no network. */
const OFFERED = [
  'terminal.kill',
  'terminal.input.bytes',
  'terminal.list',
  'terminal.admit',
]

function rig(options: { offers?: boolean | string[] } = {}) {
  const calls: Call[] = []
  const handlers: Record<
    string,
    (request: Record<string, unknown>) => unknown
  > = {}
  const call = (op: string) => async (request: Record<string, unknown>) => {
    calls.push({ op, ...request })
    const handler = handlers[op]
    if (!handler) {
      throw new Error(`no stub for ${op}`)
    }
    return handler(request)
  }
  const any = new Set<
    (event: { cursor: string; kind: string; data: unknown }) => void
  >()
  const resync = new Set<
    (resync: {
      reason: string
      epoch: string
      cursor: string
    }) => void | Promise<void>
  >()
  const state = new Set<(state: string) => void>()
  const deps = {
    client: {
      ide: {
        terminal: {
          open: call('open'),
          attach: call('attach'),
          input: call('input'),
          inputBytes: call('inputBytes'),
          resize: call('resize'),
          paste: call('paste'),
          close: call('close'),
          kill: call('kill'),
          list: call('list'),
          admit: call('admit'),
        },
      },
    },
    live: {
      onAny: (listener: never) => (
        any.add(listener),
        () => any.delete(listener)
      ),
      onResync: (listener: never) => (
        resync.add(listener),
        () => resync.delete(listener)
      ),
      onState: (listener: never) => (
        state.add(listener),
        () => state.delete(listener)
      ),
    },
    workspaceId: 'ws-1',
    csrfToken: () => 'csrf-1',
    backend: async () => ({
      ready: true,
      generation: 1,
      version: '0.1.17',
    }),
    offers: async (operation: string) =>
      options.offers === false
        ? false
        : (Array.isArray(options.offers) ? options.offers : OFFERED).includes(
            operation,
          ),
  } as unknown as TerminalDeps
  const host = terminalHost(deps)
  const session = new TerminalSession(host)
  const events: TerminalEvent[] = []
  session.subscribe((event) => events.push(event))
  return {
    calls,
    handlers,
    host,
    session,
    events,
    live: (kind: string, data: Record<string, unknown>) =>
      any.forEach((listener) => listener({ cursor: '1:1', kind, data })),
    resync: async (epoch: string) => {
      for (const listener of resync) {
        await listener({ reason: 'epoch_changed', epoch, cursor: `${epoch}:0` })
      }
    },
    link: (next: string) => state.forEach((listener) => listener(next)),
    of: (op: string) => calls.filter((entry) => entry.op === op),
  }
}

const attachReply = (extra: Record<string, unknown> = {}) => ({
  session: 'pty-1',
  attachment: 'ta-1',
  epoch: 1,
  binding: { epoch: 1, program: 1 },
  formatted: '',
  offset_start: 0,
  offset_end: 0,
  data: '',
  ...extra,
})

/** An opened, attached view on binding epoch 1, program 1. */
async function opened(r: ReturnType<typeof rig>, profile = 'Herdr shell') {
  r.handlers.open = () => ({
    session: 'pty-1',
    cols: 80,
    rows: 24,
    binding: { epoch: 1, program: 1 },
  })
  r.handlers.attach = () => attachReply()
  const result = await r.session.open({
    profile: profileById(profile),
    cols: 80,
    rows: 24,
  })
  expect(result.outcome).toBe('accepted')
  return result
}

describe('open', () => {
  test('sends the launch body each profile defines, with the workspace, token and an idempotency key', async () => {
    const bodies: Record<string, unknown>[] = []
    for (const [id, name] of [
      ['Shell', undefined],
      ['Herdr shell', 'build'],
      ['Claude Code (Herdr)', undefined],
      ['Codex (Herdr)', undefined],
    ] as const) {
      const r = rig()
      r.handlers.open = () => ({
        session: 'pty-1',
        binding: { epoch: 1, program: 1 },
      })
      r.handlers.attach = () => attachReply()
      await r.session.open({
        profile: profileById(id),
        cols: 100,
        rows: 30,
        ...(name ? { name } : {}),
      })
      const sent = r.of('open')[0]!
      expect(sent.workspaceId).toBe('ws-1')
      expect(sent['X-CSRF-Token']).toBe('csrf-1')
      expect(typeof sent['Idempotency-Key']).toBe('string')
      // The launch's operation id is the idempotency key: one value per launch intent.
      const { operation_id, ...rest } = sent.body as Record<string, unknown>
      expect(operation_id).toBe(sent['Idempotency-Key'])
      bodies.push(rest)
    }
    expect(bodies).toEqual([
      { cols: 100, rows: 30 },
      { cols: 100, rows: 30, backend: 'herdr', name: 'build' },
      { cols: 100, rows: 30, backend: 'herdr', argv: ['claude'] },
      { cols: 100, rows: 30, backend: 'herdr', argv: ['codex'] },
    ])
  })

  test('an attachment named on open goes to the host with the first attach, unchanged', async () => {
    const r = rig()
    r.handlers.open = () => ({
      session: 'pty-1',
      cols: 80,
      rows: 24,
      binding: { epoch: 1, program: 1 },
    })
    r.handlers.attach = () => attachReply()
    await r.session.open({
      profile: profileById('Herdr shell'),
      cols: 80,
      rows: 24,
      attachment: 'pane-7',
    })
    expect(r.of('attach')[0]).toMatchObject({ attachment: 'pane-7' })
  })

  test('attaches from offset 0 and reports what it answers', async () => {
    const r = rig()
    const result = await opened(r)
    expect(r.of('attach')[0]).toMatchObject({
      session: 'pty-1',
      from_offset: 0,
    })
    expect(r.of('attach')[0]).not.toHaveProperty('role')
    expect(result).toMatchObject({
      terminalId: 'pty-1',
      bindingEpoch: 1,
      value: { program: 1 },
    })
    expect(r.session.state).toMatchObject({
      phase: 'attached',
      origin: 'launched',
      attachment: 'ta-1',
    })
    expect(r.events[0]).toMatchObject({ type: 'opened', origin: 'launched' })
  })

  test('an unavailable backend is a typed refusal and starts nothing else', async () => {
    const r = rig()
    r.handlers.open = () => {
      throw new HostError(503, {
        code: 'terminal_backend_unavailable',
        backend: 'herdr',
        cause: 'hc not found',
      })
    }
    const result = await r.session.open({
      profile: profileById('Herdr shell'),
      cols: 80,
      rows: 24,
    })
    expect(result).toMatchObject({
      outcome: 'refused',
      code: 'terminal_backend_unavailable',
      backend: 'herdr',
      reason: 'hc not found',
      terminalId: undefined,
    })
    expect(r.of('open')).toHaveLength(1)
    expect(r.session.state.phase).toBe('idle')
  })

  test('a launch with no reply is uncertain and is not repeated', async () => {
    const r = rig()
    r.handlers.open = () => {
      throw new HostError(undefined)
    }
    const result = await r.session.open({
      profile: profileById('Codex (Herdr)'),
      cols: 80,
      rows: 24,
    })
    expect(result.outcome).toBe('uncertain')
    expect(r.of('open')).toHaveLength(1)
  })
})

describe('three versions', () => {
  test('a reset and a reattach move only the field each one owns', async () => {
    const r = rig()
    await opened(r)
    r.link('reconnecting')
    await r.resync('stream-b')
    expect(r.session.state).toMatchObject({
      streamEpoch: 'stream-b',
      bindingEpoch: 1,
      program: 1,
    })

    // The host rebinds: a replacement program under epoch 2.
    r.handlers.attach = () =>
      attachReply({
        epoch: 2,
        binding: { epoch: 2, program: 2 },
        formatted: 'REPAINT',
        offset_start: 0,
        offset_end: 7,
      })
    r.live('terminal.opened', {
      session: 'pty-1',
      epoch: 2,
      program: 2,
      origin: 'replacement',
    })
    await flush()
    expect(r.session.state).toMatchObject({
      streamEpoch: 'stream-b',
      bindingEpoch: 2,
      program: 2,
      origin: 'replacement',
      offset: 7,
    })
    expect(r.events).toContainEqual({
      type: 'reset',
      formatted: 'REPAINT',
      epoch: 2,
    })
    expect(r.of('attach').at(-1)).toMatchObject({ from_offset: 0 })
  })

  test('a program replaced while the link was down is said as another one, before its screen', async () => {
    const r = rig()
    await opened(r)
    const heard = r.events.length
    r.handlers.attach = () =>
      attachReply({
        epoch: 2,
        binding: { epoch: 2, program: 2 },
        formatted: 'ANOTHER',
        offset_start: 0,
        offset_end: 7,
      })
    // No `terminal.opened` reached this view: the attach that catches it up is all it has.
    await r.resync('stream-b')
    await flush()
    expect(r.events.slice(heard)).toEqual([
      {
        type: 'opened',
        terminalId: 'pty-1',
        origin: 'replacement',
        bindingEpoch: 2,
        program: 2,
      },
      { type: 'reset', formatted: 'ANOTHER', epoch: 2 },
    ])

    // The same program bound again is not a new one.
    r.handlers.attach = () =>
      attachReply({
        epoch: 3,
        binding: { epoch: 3, program: 2 },
        formatted: 'THE SAME',
        offset_start: 0,
        offset_end: 8,
      })
    const before = r.events.length
    await r.resync('stream-c')
    await flush()
    expect(r.events.slice(before)).toEqual([
      { type: 'reset', formatted: 'THE SAME', epoch: 3 },
    ])
  })

  test('output from an older binding epoch is dropped and one from a newer epoch asks for a repaint', async () => {
    const r = rig()
    await opened(r)
    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 1,
      offset: 0,
      data: b64('hi'),
    })
    expect(
      r.events
        .filter((e) => e.type === 'output')
        .map((e) => text((e as { bytes: Uint8Array }).bytes)),
    ).toEqual(['hi'])

    r.handlers.attach = () =>
      attachReply({
        epoch: 2,
        binding: { epoch: 2, program: 1 },
        formatted: 'NEW',
        offset_end: 3,
      })
    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 2,
      offset: 0,
      data: b64('new'),
    })
    await flush()
    expect(r.events.filter((e) => e.type === 'output')).toHaveLength(1)
    expect(r.events).toContainEqual({
      type: 'reset',
      formatted: 'NEW',
      epoch: 2,
    })

    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 1,
      offset: 2,
      data: b64('old'),
    })
    expect(r.events.filter((e) => e.type === 'output')).toHaveLength(1)
  })
})

describe('output and reconnect', () => {
  test('a rebind during the first attach reads the replacement after the old reply settles', async () => {
    const r = rig()
    let finishOld!: (reply: ReturnType<typeof attachReply>) => void
    r.handlers.attach = (request) => {
      if (request.from_offset === 0 && r.of('attach').length === 1) {
        return new Promise((resolve) => {
          finishOld = resolve
        })
      }
      return attachReply({
        epoch: 2,
        binding: { epoch: 2, program: 2 },
        formatted: 'REPLACEMENT',
        offset_start: 0,
        offset_end: 11,
      })
    }
    const first = r.session.attach({ terminalId: 'pty-1', fromOffset: 0 })
    await flush()
    console.log('DEBUG BEFORE EVENT', r.of('attach').length, r.session.state)
    r.live('terminal.opened', {
      session: 'pty-1',
      epoch: 2,
      program: 2,
      origin: 'replacement',
    })
    finishOld(attachReply())
    await first
    await flush()
    expect(r.of('attach').length).toBeGreaterThanOrEqual(2)
    expect(r.session.state).toMatchObject({ bindingEpoch: 2, program: 2 })
    expect(r.events).toContainEqual({
      type: 'reset',
      formatted: 'REPLACEMENT',
      epoch: 2,
    })
  })

  test('bytes arrive in order and once', async () => {
    const r = rig()
    await opened(r)
    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 1,
      offset: 0,
      data: b64('abc'),
    })
    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 1,
      offset: 0,
      data: b64('abc'),
    })
    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 1,
      offset: 2,
      data: b64('cde'),
    })
    expect(
      r.events
        .filter((e) => e.type === 'output')
        .map((e) => text((e as { bytes: Uint8Array }).bytes)),
    ).toEqual(['abc', 'de'])
    expect(r.session.state.offset).toBe(5)
  })

  test('keys typed without waiting reach the host in typed order and coalesce while a send is in flight', async () => {
    const r = rig()
    await opened(r)
    r.handlers.input = () => ({ accepted: true })
    // First key dispatches immediately; keys typed while that send is in flight coalesce into one
    // follow-up request in exact typed order instead of queuing N sequential round trips.
    const keys = ['l', 's', ' ', '-', 'a', '\n']
    await Promise.all(keys.map((key) => r.session.input(key, 'human')))
    expect(r.of('input').map((call) => call.bytes)).toEqual(['l', 's -a\n'])
    expect(r.of('input').map((call) => call.bytes).join('')).toBe('ls -a\n')
  })

  test('after a dropped connection it reattaches from the last applied offset and says so', async () => {
    const r = rig()
    await opened(r)
    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 1,
      offset: 0,
      data: b64('abc'),
    })
    r.link('reconnecting')
    expect(r.session.state.connection).toBe('reconnecting')
    r.handlers.attach = () =>
      attachReply({ offset_start: 3, offset_end: 5, data: b64('de') })
    r.link('open')
    await flush()
    expect(r.of('attach').at(-1)).toMatchObject({
      from_offset: 3,
      attachment: 'ta-1',
    })
    expect(r.of('attach').at(-1)).not.toHaveProperty('role')
    expect(
      r.events
        .filter((e) => e.type === 'output')
        .map((e) => text((e as { bytes: Uint8Array }).bytes)),
    ).toEqual(['abc', 'de'])
    expect(r.events.at(-1)).toEqual({ type: 'reconnected' })
    expect(r.session.state.connection).toBe('connected')
  })

  test('an offset the host no longer holds becomes a reset, not a silent jump', async () => {
    const r = rig()
    await opened(r)
    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 1,
      offset: 0,
      data: b64('abc'),
    })
    r.handlers.attach = () =>
      attachReply({
        truncated: true,
        formatted: 'SCREEN',
        offset_start: 9000,
        offset_end: 9100,
        data: b64('x'),
      })
    r.link('reconnecting')
    r.link('open')
    await flush()
    expect(r.events).toContainEqual({
      type: 'reset',
      formatted: 'SCREEN',
      epoch: 1,
    })
    expect(r.events.filter((e) => e.type === 'output')).toHaveLength(1)
    expect(r.session.state.offset).toBe(9100)
  })

  test('a duplicate or overlapping delivery of live bytes is applied once, and the offset moves only by what was new (SDK-028)', async () => {
    const r = rig()
    await opened(r)
    const send = (offset: number, data: string) =>
      r.live('terminal.output', {
        session: 'pty-1',
        epoch: 1,
        offset,
        data: b64(data),
      })
    send(0, 'abc')
    send(0, 'abc')
    send(1, 'bcd')
    await flush()
    const heard = r.events
      .filter((e) => e.type === 'output')
      .map((e) => text((e as { bytes: Uint8Array }).bytes))
    expect(heard).toEqual(['abc', 'd'])
    expect(r.session.state.offset).toBe(4)
    expect(r.of('attach')).toHaveLength(1)
  })

  test('a gap in the live bytes is closed by an attach from the applied offset', async () => {
    const r = rig()
    await opened(r)
    r.handlers.attach = () =>
      attachReply({ offset_start: 0, offset_end: 6, data: b64('abcdef') })
    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 1,
      offset: 4,
      data: b64('ef'),
    })
    await flush()
    expect(r.of('attach').at(-1)).toMatchObject({ from_offset: 0 })
    expect(
      text(
        (
          r.events.filter((e) => e.type === 'output').at(-1) as {
            bytes: Uint8Array
          }
        ).bytes,
      ),
    ).toBe('abcdef')
  })
})

describe('input', () => {
  test('input carries the claim and a fresh id', async () => {
    const r = rig()
    await opened(r)
    r.handlers.input = () => ({ accepted: true })
    const first = await r.session.input('ls\r')
    const second = await r.session.input('pwd\r')
    expect(first).toMatchObject({
      outcome: 'accepted',
      terminalId: 'pty-1',
      bindingEpoch: 1,
      value: { duplicate: false },
    })
    const [a, b] = r.of('input')
    expect(a).toMatchObject({
      session: 'pty-1',
      bytes: 'ls\r',
      kind: 'human',
      attachment: 'ta-1',
      epoch: 1,
    })
    expect(a).not.toHaveProperty('generation')
    expect(a!.input_id).not.toBe(b!.input_id)
    expect(second.outcome).toBe('accepted')
  })

  test('keys typed faster than the host answers coalesce in typed order into one follow-up request', async () => {
    // First key leaves immediately; keys typed while it is over the wire batch into one next request.
    const r = rig()
    await opened(r)
    const answers: (() => void)[] = []
    r.handlers.input = () =>
      new Promise((resolve) => answers.push(() => resolve({ accepted: true })))
    const sent = ['e', 'c', 'h', 'o'].map((key) => r.session.input(key))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(r.of('input').map((c) => c.bytes)).toEqual(['e'])
    while (answers.length) {
      answers.shift()!()
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect((await Promise.all(sent)).map((o) => o.outcome)).toEqual([
      'accepted',
      'accepted',
      'accepted',
      'accepted',
    ])
    expect(r.of('input').map((c) => c.bytes)).toEqual(['e', 'cho'])
    expect(r.of('input').map((c) => c.bytes).join('')).toBe('echo')
  })

  test('an attach takes the size the host says, and a size another view holds is the one that counts', async () => {
    const r = rig()
    r.handlers.attach = () => attachReply({ cols: 120, rows: 30 })
    await r.session.attach({ terminalId: 'pty-1', fromOffset: 0 })
    expect(r.session.state).toMatchObject({ cols: 120, rows: 30 })
    expect(r.events.filter((event) => event.type === 'resized')).toEqual([])

    r.handlers.resize = () => ({ applied: false, pty_cols: 90, pty_rows: 20 })
    expect(await r.session.resize(180, 48)).toMatchObject({
      outcome: 'accepted',
      value: { cols: 90, rows: 20 },
    })
    expect(r.session.state).toMatchObject({ cols: 90, rows: 20 })
    expect(r.events.at(-1)).toEqual({ type: 'resized', cols: 90, rows: 20 })
    expect(r.of('resize')).toHaveLength(1)

    r.handlers.resize = () => ({ applied: true, pty_cols: 180, pty_rows: 48 })
    await r.session.resize(180, 48)
    expect(r.session.state).toMatchObject({ cols: 180, rows: 48 })
  })

  test('a size announced while the host answers an attach is not undone by the answer', async () => {
    const r = rig()
    r.handlers.attach = () => {
      r.live('terminal.resized', {
        session: 'pty-1',
        epoch: 1,
        cols: 70,
        rows: 20,
      })
      return attachReply({ cols: 120, rows: 30 })
    }
    await r.session.attach({ terminalId: 'pty-1', fromOffset: 0 })
    expect(r.session.state).toMatchObject({ cols: 70, rows: 20 })
  })

  test('a size that overtook what was typed is asked for again once that has arrived', async () => {
    const r = rig()
    r.handlers.attach = () => attachReply({ cols: 120, rows: 30 })
    await r.session.attach({ terminalId: 'pty-1', fromOffset: 0 })
    const typed = Promise.withResolvers<{ accepted: boolean }>()
    let mine = false
    r.handlers.input = () => typed.promise
    r.handlers.resize = () =>
      mine
        ? { applied: true, pty_cols: 180, pty_rows: 48 }
        : { applied: false, pty_cols: 120, pty_rows: 30 }
    const input = r.session.input('h')
    await flush()
    const sized = r.session.resize(180, 48)
    await flush()
    expect(r.of('resize')).toHaveLength(1)
    mine = true
    typed.resolve({ accepted: true })
    await input
    expect(await sized).toMatchObject({ value: { cols: 180, rows: 48 } })
    expect(r.of('resize')).toHaveLength(2)
  })

  test('a view of a terminal another view also has types, pastes and resizes', async () => {
    const r = rig()
    r.handlers.attach = () =>
      // An older host still reports that some other attachment holds control.
      attachReply({
        control: {
          attachment: 'ta-1',
          role: 'observer',
          controlling: false,
          controlled: true,
          generation: 3,
          epoch: 1,
        },
      })
    expect(
      (
        await r.session.attach({
          terminalId: 'pty-1',
          fromOffset: 0,
          attachment: 'ta-1',
        })
      ).outcome,
    ).toBe('accepted')
    expect(r.of('attach')[0]).not.toHaveProperty('role')
    r.handlers.input = () => ({ accepted: true })
    r.handlers.paste = () => ({ accepted: true })
    r.handlers.resize = () => ({})
    for (const result of [
      await r.session.input('x'),
      await r.session.paste('y'),
      await r.session.resize(100, 30),
    ]) {
      expect(result.outcome).toBe('accepted')
    }
    const claim = { attachment: 'ta-1', epoch: 1 }
    const [typed] = r.of('input')
    const [pasted] = r.of('paste')
    const [resized] = r.of('resize')
    expect(typed).toMatchObject({ bytes: 'x', ...claim })
    expect(pasted!.body).toMatchObject({ text: 'y', ...claim })
    expect(resized!.body).toMatchObject({ cols: 100, rows: 30, ...claim })
    for (const sent of [typed, pasted!.body, resized!.body]) {
      expect(sent).not.toHaveProperty('generation')
      expect(sent).not.toHaveProperty('role')
    }
  })

  test('the host refusing a write drawn against an older binding is a typed refusal', async () => {
    const r = rig()
    await opened(r)
    r.handlers.input = () => {
      throw new HostError(409, {
        code: 'terminal_control_refused',
        reason: 'stale_epoch',
      })
    }
    expect(await r.session.input('x')).toMatchObject({
      outcome: 'refused',
      code: 'terminal_control_refused',
      reason: 'stale_epoch',
      terminalId: 'pty-1',
      bindingEpoch: 1,
    })
  })

  test.each(['held', 'observer', 'stale_generation', 'unknown_attachment'])(
    'the host refusing for %s is a failed send in its own word, and the next input still goes',
    async (word) => {
      const r = rig()
      await opened(r)
      r.handlers.input = () => {
        throw new HostError(409, {
          code: 'terminal_control_refused',
          reason: word,
        })
      }
      const refused = await r.session.input('x')
      expect(refused.outcome).toBe('failed')
      expect((refused as { reason: string }).reason).toContain(word)
      r.handlers.input = () => ({ accepted: true })
      expect((await r.session.input('y')).outcome).toBe('accepted')
      expect(r.of('input')).toHaveLength(2)
    },
  )

  test('a retry after a lost acknowledgement reuses the id and the host acknowledges a duplicate', async () => {
    const r = rig()
    await opened(r)
    r.handlers.input = () => {
      throw new HostError(undefined)
    }
    const lost = await r.session.input('rm -i x\r')
    expect(lost.outcome).toBe('uncertain')
    r.handlers.input = () => ({ accepted: false, duplicate: true })
    const retried = await r.session.input('rm -i x\r', 'human', {
      inputId: r.of('input')[0]!.input_id as string,
    })
    expect(retried).toMatchObject({
      outcome: 'accepted',
      value: { duplicate: true },
    })
    const [first, second] = r.of('input')
    expect(second).toMatchObject({
      input_id: first!.input_id,
      bytes: 'rm -i x\r',
      epoch: 1,
    })
    // Answered now: a second retry sends nothing.
    expect(
      (
        await r.session.input('rm -i x\r', 'human', {
          inputId: first!.input_id as string,
        })
      ).outcome,
    ).toBe('uncertain')
    expect(r.of('input')).toHaveLength(2)
  })

  test('a resize carries the claim the caller names, and the session own claim when it names none', async () => {
    const r = rig()
    await opened(r)
    const claim = { attachment: 'ta-9', epoch: 1 }
    await r.session.resize(90, 20, { claim })
    await r.session.resize(91, 21)
    const [named, own] = r.of('resize')
    expect(named!.body).toMatchObject({
      cols: 90,
      rows: 20,
      attachment: 'ta-9',
      epoch: 1,
    })
    expect(own!.body).toMatchObject({ cols: 91, rows: 21 })
    expect((own!.body as { attachment: string }).attachment).not.toBe('ta-9')
  })

  test('the caller names the id and the claim, and a repeat resends the original body', async () => {
    const r = rig()
    await opened(r)
    r.handlers.input = () => {
      throw new HostError(undefined)
    }
    const claim = { attachment: 'ta-9', epoch: 1 }
    await r.session.input('first', 'human', { inputId: 'panel-1', claim })
    r.handlers.input = () => ({ accepted: true })
    // Other input under the same id is refused and sends nothing (SDK-004); the exact repeat resends the original.
    expect(
      await r.session.input('changed', 'human', { inputId: 'panel-1' }),
    ).toMatchObject({ outcome: 'refused', code: 'idempotency_key_reused' })
    expect(r.of('input')).toHaveLength(1)
    await r.session.input('first', 'human', { inputId: 'panel-1' })
    const [a, b] = r.of('input')
    expect(a).toMatchObject({
      input_id: 'panel-1',
      attachment: 'ta-9',
      epoch: 1,
    })
    expect(b).toMatchObject({
      input_id: 'panel-1',
      bytes: 'first',
      attachment: 'ta-9',
      epoch: 1,
    })
  })

  test('an input id reused for other bytes, kind or claim is refused, sends nothing and leaves the first input as it was (SDK-004)', async () => {
    const r = rig()
    await opened(r)
    r.handlers.input = () => ({ accepted: true })
    await r.session.input('ls\n', 'human', { inputId: 'k1' })
    for (const [bytes, kind] of [
      ['rm -rf /\n', 'human'],
      ['ls\n', 'reply'],
    ] as const)
      expect(
        await r.session.input(bytes, kind, { inputId: 'k1' }),
      ).toMatchObject({ outcome: 'refused', code: 'idempotency_key_reused' })
    expect(
      await r.session.input('ls\n', 'human', {
        inputId: 'k1',
        claim: { attachment: 'other', epoch: 9 },
      }),
    ).toMatchObject({ outcome: 'refused', code: 'idempotency_key_reused' })
    // Bytes under the id that carried text are another input too.
    expect(
      await r.session.inputBytes(btoa('ls\n'), 'human', { inputId: 'k1' }),
    ).toMatchObject({ outcome: 'refused', code: 'idempotency_key_reused' })
    expect(r.of('input')).toHaveLength(1)
    expect(r.of('inputBytes')).toHaveLength(0)
    // The first input is answered and stays so: its own repeat sends nothing and says so.
    expect(
      await r.session.input('ls\n', 'human', { inputId: 'k1' }),
    ).toMatchObject({ outcome: 'uncertain' })
    expect(r.of('input')).toHaveLength(1)
  })

  describe('the destination is checked again before text is committed (SDK-022)', () => {
    const rebind = async (r: ReturnType<typeof rig>, terminalId: string) => {
      r.handlers.attach = () => attachReply()
      const done = await r.session.attach({ terminalId, fromOffset: 0 })
      expect(done.outcome).toBe('accepted')
    }

    test('dictated text for a terminal the session is no longer bound to reaches no terminal', async () => {
      const r = rig()
      await opened(r)
      r.handlers.input = () => ({ accepted: true })
      const chosen = { terminalId: 'pty-1', bindingEpoch: 1 }
      // The person moved to another terminal while the words were being recognised.
      await rebind(r, 'pty-2')
      const done = await r.session.input('git status', 'human', {
        inputId: 'dictation-1',
        target: chosen,
      })
      expect(done).toMatchObject({
        outcome: 'refused',
        code: 'terminal_target_changed',
      })
      expect(r.of('input')).toHaveLength(0)
      // The same words, aimed at where the person is now, go there.
      expect(
        await r.session.input('git status', 'human', {
          inputId: 'dictation-1',
          target: { terminalId: 'pty-2' },
        }),
      ).toMatchObject({ outcome: 'accepted' })
      expect(r.of('input')).toHaveLength(1)
      expect(r.of('input')[0]).toMatchObject({ session: 'pty-2' })
    })

    test('a binding epoch that moved on refuses the text too, and a matching target is sent', async () => {
      const r = rig()
      await opened(r)
      r.handlers.input = () => ({ accepted: true })
      expect(
        await r.session.input('x', 'human', {
          target: { terminalId: 'pty-1', bindingEpoch: 7 },
        }),
      ).toMatchObject({ outcome: 'refused', code: 'terminal_target_changed' })
      expect(r.of('input')).toHaveLength(0)
      expect(
        await r.session.input('x', 'human', {
          target: { terminalId: 'pty-1', bindingEpoch: 1 },
        }),
      ).toMatchObject({ outcome: 'accepted' })
    })

    test('text waiting behind earlier input is checked when its turn comes, not when it was asked for', async () => {
      const r = rig()
      await opened(r)
      let release: () => void = () => {}
      const held = new Promise<void>((resolve) => (release = resolve))
      let first = true
      r.handlers.input = async () => {
        if (first) {
          first = false
          await held
        }
        return { accepted: true }
      }
      const slow = r.session.input('first', 'human', { inputId: 'a' })
      const waiting = r.session.input('dictated', 'human', {
        inputId: 'b',
        target: { terminalId: 'pty-1' },
      })
      // Both are asked for while pty-1 is bound; focus moves before the second one's turn.
      await Promise.resolve()
      await rebind(r, 'pty-2')
      release()
      expect((await slow).outcome).toBe('accepted')
      expect(await waiting).toMatchObject({
        outcome: 'refused',
        code: 'terminal_target_changed',
      })
      expect(r.of('input').map((call) => call.input_id)).toEqual(['a'])
    })
  })

  test('a theme, syntax or motion change while input is unanswered keeps the session, its ledger and the input as they were (SDK-024)', async () => {
    useAppearance.getState().loadSelection(DEFAULT_APPEARANCE)
    const r = rig()
    await opened(r)
    r.handlers.input = () => {
      throw new HostError(undefined)
    }
    // Work in flight: an input whose answer was lost, so it is uncertain and held for the person.
    expect(
      (await r.session.input('make test\r', 'human', { inputId: 'w1' }))
        .outcome,
    ).toBe('uncertain')
    const before = JSON.stringify(r.session.state)
    const callsBefore = r.calls.length
    const told: string[] = []
    const stop = tellAppearance(useAppearance, (selection) =>
      told.push(selection),
    )
    const store = useAppearance.getState()
    store.selectPreset('expressive')
    useAppearance.getState().setOverrides({ palette: 'github-sharp' })
    // Syntax colours and motion live in the same selection, and change through the same setter.
    useAppearance.getState().setOverrides({ motion: 'reduced' })
    useAppearance
      .getState()
      .setOverrides({ terminal: { colors: { bg: '#101010' } } })
    stop()
    // The appearance was told, once per change, and nothing else was asked of the terminal.
    expect(told.length).toBeGreaterThanOrEqual(4)
    expect(r.calls).toHaveLength(callsBefore)
    expect(JSON.stringify(r.session.state)).toBe(before)
    // The unanswered input is still held: its exact repeat is the same input, not a new one.
    r.handlers.input = () => ({ accepted: true })
    expect(
      await r.session.input('make test\r', 'human', { inputId: 'w1' }),
    ).toMatchObject({ outcome: 'accepted' })
    expect(r.of('input').map((call) => call.input_id)).toEqual(['w1', 'w1'])
    useAppearance.getState().loadSelection(DEFAULT_APPEARANCE)
  })

  test('a launch id reused for another program is refused before anything is sent (SDK-004)', async () => {
    const r = rig()
    r.handlers.open = () => ({
      session: 'pty-1',
      cols: 80,
      rows: 24,
      binding: { epoch: 1, program: 1 },
    })
    r.handlers.attach = () => attachReply()
    const first = await r.session.open({
      profile: profileById('Herdr shell'),
      cols: 80,
      rows: 24,
      idempotencyKey: 'launch-1',
    })
    expect(first.outcome).toBe('accepted')
    const other = await r.session.open({
      profile: profileById('Herdr shell'),
      cols: 100,
      rows: 30,
      idempotencyKey: 'launch-1',
    })
    expect(other).toMatchObject({
      outcome: 'refused',
      code: 'idempotency_key_reused',
    })
    expect(r.of('open')).toHaveLength(1)
  })

  describe('bytes that are not text', () => {
    // 1b 5b 4d 20 e0 f0: an X10 mouse report, which is not valid UTF-8.
    const raw = btoa(String.fromCharCode(0x1b, 0x5b, 0x4d, 0x20, 0xe0, 0xf0))

    test('go as bytes_base64 on the bytes input, under the panel id and claim', async () => {
      const r = rig()
      await opened(r)
      r.handlers.inputBytes = () => ({ accepted: true })
      const claim = { attachment: 'ta-9', epoch: 1 }
      expect(
        await r.session.inputBytes(raw, 'human', { inputId: 'panel-7', claim }),
      ).toMatchObject({ outcome: 'accepted', value: { inputId: 'panel-7' } })
      expect(r.of('input')).toHaveLength(0)
      const [sent] = r.of('inputBytes')
      expect(sent).toMatchObject({
        session: 'pty-1',
        bytes_base64: raw,
        input_id: 'panel-7',
        'Idempotency-Key': 'panel-7',
        kind: 'human',
        attachment: 'ta-9',
        epoch: 1,
      })
      expect(sent).not.toHaveProperty('bytes')
    })

    test('a lost answer is uncertain and a repeat of the id resends the same bytes once', async () => {
      const r = rig()
      await opened(r)
      r.handlers.inputBytes = () => {
        throw new HostError(undefined)
      }
      expect(
        (await r.session.inputBytes(raw, 'human', { inputId: 'panel-8' }))
          .outcome,
      ).toBe('uncertain')
      r.handlers.inputBytes = () => ({ accepted: false, duplicate: true })
      expect(
        await r.session.inputBytes('AAAA', 'human', { inputId: 'panel-8' }),
      ).toMatchObject({ outcome: 'refused', code: 'idempotency_key_reused' })
      expect(r.of('inputBytes')).toHaveLength(1)
      expect(
        await r.session.inputBytes(raw, 'human', { inputId: 'panel-8' }),
      ).toMatchObject({ outcome: 'accepted', value: { duplicate: true } })
      const [first, second] = r.of('inputBytes')
      expect(second).toMatchObject({
        input_id: 'panel-8',
        bytes_base64: first!.bytes_base64,
      })
      expect(r.of('inputBytes')).toHaveLength(2)
    })

    test('a host that does not list terminal.input.bytes gets UTF-8 text as text and refuses the rest', async () => {
      const r = rig({ offers: ['terminal.kill'] })
      await opened(r)
      r.handlers.input = () => ({ accepted: true })
      expect(
        (await r.session.inputBytes(btoa('ls\n'), 'human', { inputId: 'a' }))
          .outcome,
      ).toBe('accepted')
      expect(r.of('input')[0]).toMatchObject({ bytes: 'ls\n', input_id: 'a' })
      expect(
        await r.session.inputBytes(raw, 'human', { inputId: 'b' }),
      ).toMatchObject({
        outcome: 'refused',
        code: 'missing_capability',
      })
      expect(r.of('inputBytes')).toHaveLength(0)
      expect(r.of('input')).toHaveLength(1)
    })
  })

  test('a query reply the host discards is an acknowledgement, not an error', async () => {
    const r = rig()
    await opened(r)
    r.handlers.input = () => ({ accepted: false, discarded: true })
    expect(await r.session.input('\x1b[0n', 'reply')).toMatchObject({
      outcome: 'accepted',
      value: { discarded: true },
    })
    expect(r.of('input')[0]).toMatchObject({ kind: 'reply' })
  })
})

describe('detach and kill', () => {
  test('detach closes the attachment and never kills', async () => {
    const r = rig()
    await opened(r)
    r.handlers.close = () => ({
      attachment_closed: true,
      process_killed: false,
      session_live: true,
    })
    const result = await r.session.detach()
    expect(result.outcome).toBe('accepted')
    expect(r.of('close')[0]).toMatchObject({
      body: { session: 'pty-1', attachment: 'ta-1' },
    })
    expect(r.of('kill')).toHaveLength(0)
    expect(r.session.state.phase).toBe('detached')
    // Live events after a detach are not applied.
    r.live('terminal.output', {
      session: 'pty-1',
      epoch: 1,
      offset: 0,
      data: b64('late'),
    })
    expect(r.events.filter((e) => e.type === 'output')).toHaveLength(0)
  })

  test('kill is the host’s typed terminal.kill, and only when the host advertises it', async () => {
    const r = rig()
    await opened(r)
    r.handlers.kill = () => ({ process_killed: true, session_live: false })
    const result = await r.session.kill()
    expect(result).toMatchObject({
      outcome: 'accepted',
      value: { processKilled: true, sessionLive: false },
    })
    expect(r.of('kill')).toHaveLength(1)
    expect(r.of('kill')[0]).toMatchObject({
      workspaceId: 'ws-1',
      body: { session: 'pty-1' },
    })
    expect(r.of('close')).toHaveLength(0)
  })

  test('kill is refused with a typed reason when the host does not advertise terminal.kill', async () => {
    const r = rig({ offers: false })
    await opened(r)
    expect(await r.session.kill()).toMatchObject({
      outcome: 'refused',
      code: 'kill_unavailable',
      terminalId: 'pty-1',
    })
    expect(r.of('kill')).toHaveLength(0)
    expect(r.of('close')).toHaveLength(0)
  })
})

describe('exit, loss and adoption', () => {
  test('a program exit reports its reason and code', async () => {
    const r = rig()
    await opened(r)
    r.live('terminal.exited', {
      session: 'pty-1',
      epoch: 1,
      exit_code: 2,
      signal: null,
      reason: 'exited',
    })
    expect(r.events.at(-1)).toEqual({
      type: 'exited',
      reason: 'exited',
      code: 2,
      signal: null,
    })
    expect(r.session.state).toMatchObject({
      phase: 'exited',
      exit: { reason: 'exited', code: 2 },
    })
    expect(await r.session.input('x')).toMatchObject({ outcome: 'failed' })
  })

  test('a lost program is reported as lost and no shell is opened for it', async () => {
    const r = rig()
    await opened(r, 'Claude Code (Herdr)')
    r.live('terminal.exited', { session: 'pty-1', epoch: 1, reason: 'lost' })
    expect(r.events.at(-1)).toEqual({ type: 'lost', cause: 'program_lost' })
    expect(r.session.state).toMatchObject({
      phase: 'lost',
      profile: { id: 'Claude Code (Herdr)' },
    })
    await flush()
    expect(r.of('open')).toHaveLength(1)
    // Starting a new program is a separate call that takes the same profile and a new session object.
    const again = rig()
    again.handlers.open = () => ({
      session: 'pty-2',
      binding: { epoch: 1, program: 1 },
    })
    again.handlers.attach = () => attachReply()
    await again.session.open({
      profile: r.session.state.profile,
      cols: 80,
      rows: 24,
    })
    expect(again.of('open')[0]!.body).toMatchObject({
      backend: 'herdr',
      argv: ['claude'],
    })
  })

  test('a session the host no longer has ends the stream as lost', async () => {
    const r = rig()
    await opened(r)
    r.handlers.attach = () => {
      throw new HostError(404, { code: 'terminal_session_not_found' })
    }
    r.link('reconnecting')
    r.link('open')
    await flush()
    expect(r.events.at(-1)).toEqual({ type: 'lost', cause: 'session_gone' })
    expect(r.session.state.phase).toBe('lost')
    expect(r.of('open')).toHaveLength(1)
    expect(await r.session.resize(10, 10)).toMatchObject({ outcome: 'failed' })
  })

  test('a live stream that closes for good is lost', async () => {
    const r = rig()
    await opened(r)
    r.link('closed')
    expect(r.events.at(-1)).toEqual({ type: 'lost', cause: 'stream_closed' })
  })

  test('a terminal the host announces as adopted is surfaced once per binding and program', () => {
    const r = rig()
    const seen: unknown[] = []
    watchAnnouncements(r.host, (announcement) => seen.push(announcement))
    const adopted = {
      session: 'hc-9',
      epoch: 3,
      program: 1,
      origin: 'adopted',
      backend: 'herdr',
      cols: 120,
      rows: 40,
    }
    r.live('terminal.opened', adopted)
    r.live('terminal.opened', adopted)
    r.live('terminal.opened', { ...adopted, epoch: 4 })
    r.live('terminal.output', {
      session: 'hc-9',
      epoch: 3,
      offset: 0,
      data: '',
    })
    expect(seen).toEqual([
      {
        terminalId: 'hc-9',
        origin: 'adopted',
        backend: 'herdr',
        bindingEpoch: 3,
        program: 1,
        cols: 120,
        rows: 40,
      },
      {
        terminalId: 'hc-9',
        origin: 'adopted',
        backend: 'herdr',
        bindingEpoch: 4,
        program: 1,
        cols: 120,
        rows: 40,
      },
    ])
  })

  test('attaching to an adopted terminal reports adoption when the host announces it', async () => {
    const r = rig()
    r.handlers.attach = () =>
      attachReply({
        session: 'hc-9',
        epoch: 3,
        binding: { epoch: 3, program: 1 },
      })
    const result = await r.session.attach({ terminalId: 'hc-9', fromOffset: 0 })
    expect(result).toMatchObject({
      outcome: 'accepted',
      terminalId: 'hc-9',
      bindingEpoch: 3,
    })
    expect(r.of('attach')[0]).toMatchObject({ from_offset: 0 })
    r.live('terminal.opened', {
      session: 'hc-9',
      epoch: 4,
      program: 2,
      origin: 'adopted',
    })
    expect(r.events).toContainEqual({
      type: 'adopted',
      terminalId: 'hc-9',
      bindingEpoch: 4,
      program: 2,
    })
  })

  test("an attach names the caller's attachment and sends it unchanged", async () => {
    const r = rig()
    r.handlers.attach = () =>
      attachReply({
        session: 'hc-9',
        epoch: 3,
        binding: { epoch: 3, program: 1 },
      })
    await r.session.attach({
      terminalId: 'hc-9',
      fromOffset: 0,
      attachment: 'att-mine',
    })
    expect(r.of('attach')[0]).toMatchObject({ attachment: 'att-mine' })
  })
})

describe('the host’s terminal list', () => {
  test('is read with the workspace headers and a free body, and only offered when the host lists it', async () => {
    const r = rig()
    const answer = {
      sessions: [],
      adoption: {
        state: 'unavailable' as const,
        reason: 'core_unavailable' as const,
        next_step: 'retry' as const,
      },
    }
    r.handlers.list = () => answer
    expect(await r.host.canList()).toBe(true)
    expect(await r.host.list()).toEqual(answer)
    expect(r.of('list')[0]).toMatchObject({
      workspaceId: 'ws-1',
      'X-CSRF-Token': 'csrf-1',
      body: {},
    })
    expect(await rig({ offers: ['terminal.kill'] }).host.canList()).toBe(false)
  })

  test('the person’s own terminals the host offers come through with their program reports', async () => {
    const r = rig()
    const adoption = { state: 'settled' as const }
    const mine = {
      session: 'hc-mine',
      terminal: 't7',
      backend: 'herdr' as const,
      state: 'running' as const,
      cols: 120,
      rows: 40,
      name: 'agent',
      command: 'claude',
      cwd: '/work/app',
    }
    r.handlers.list = () => ({ sessions: [], adoption, unadmitted: [mine] })
    expect((await r.host.list()).unadmitted).toEqual([
      { ...mine, programReport: { kind: 'unavailable' } },
    ])
    // A host that does not say (an older one, or one whose core is away) says nothing here either.
    r.handlers.list = () => ({ sessions: [], adoption })
    expect(await r.host.list()).not.toHaveProperty('unadmitted')
  })

  test('a terminal is admitted by its id with the workspace headers, where the host lists terminal.admit', async () => {
    const r = rig()
    r.handlers.admit = () => ({
      session: 'hc-mine',
      admitted: true,
      already_admitted: false,
    })
    expect(await r.host.canAdmit()).toBe(true)
    await r.host.admit('hc-mine')
    expect(r.of('admit')).toHaveLength(1)
    expect(r.of('admit')[0]).toMatchObject({
      workspaceId: 'ws-1',
      'X-CSRF-Token': 'csrf-1',
      session: 'hc-mine',
    })
    expect(r.of('admit')[0]).not.toHaveProperty('body')
    expect(await rig({ offers: ['terminal.list'] }).host.canAdmit()).toBe(false)
  })

  test('the adoption event is the workspace’s, so no terminal binding reacts to it', async () => {
    const r = rig()
    await opened(r)
    const before = r.events.length
    r.live('terminal.adoption', { state: 'pending' })
    expect(r.events).toHaveLength(before)
    expect(r.session.state.phase).toBe('attached')
  })
})
