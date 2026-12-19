import { describe, expect, jest, test } from 'bun:test'
import { terminalHost } from './host'
import { TerminalSession } from './session'
import { createTerminalStream } from './stream'
import type { TerminalLiveEvent } from './wire'

class MockSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSED = 3

  readyState = MockSocket.CONNECTING
  sent: string[] = []
  private listeners = new Map<string, Set<(event: unknown) => void>>()

  addEventListener(type: string, fn: (event: unknown) => void) {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(fn)
  }

  send(data: string) {
    if (this.readyState !== MockSocket.OPEN) {
      throw new Error('socket not open')
    }
    this.sent.push(data)
  }

  close() {
    this.readyState = MockSocket.CLOSED
    this.emit('close', {})
  }

  open(sendReady = true) {
    this.readyState = MockSocket.OPEN
    this.emit('open', {})
    if (sendReady) {
      this.receive({ type: 'ready', protocol: 1 })
    }
  }

  receive(payload: unknown) {
    this.emit('message', { data: JSON.stringify(payload) })
  }

  drop() {
    this.readyState = MockSocket.CLOSED
    this.emit('close', {})
  }

  private emit(type: string, event: unknown) {
    for (const fn of this.listeners.get(type) ?? []) fn(event)
  }
}

function createRig(options: { maxInFlight?: number } = {}) {
  const sockets: MockSocket[] = []
  const stream = createTerminalStream({
    workspaceId: 'ws-1',
    maxInFlight: options.maxInFlight ?? 4,
    socketFactory: () => {
      const s = new MockSocket()
      sockets.push(s)
      return s as unknown as WebSocket
    },
  })

  const httpInputs: Array<Record<string, unknown>> = []
  let httpInputImpl: (
    req: Record<string, unknown>,
  ) => Promise<unknown> = async () => ({
    duplicate: false,
    discarded: false,
  })
  const liveListeners = new Set<(e: TerminalLiveEvent) => void>()

  const host = terminalHost({
    workspaceId: 'ws-1',
    csrfToken: () => 'csrf-1',
    stream,
    offers: async () => true,
    client: {
      ide: {
        terminal: {
          open: async () => ({
            session: 'hc-1',
            cols: 80,
            rows: 24,
            binding: { epoch: 1, program: 1 },
          }),
          attach: async () => ({
            session: 'hc-1',
            cols: 80,
            rows: 24,
            offset_start: 0,
            offset_end: 0,
            data: '',
            formatted: '',
            epoch: 1,
            binding: { epoch: 1, program: 1 },
            attachment: 'att-1',
          }),
          input: async (req: Record<string, unknown>) => {
            httpInputs.push(req)
            return (await httpInputImpl(req)) as never
          },
          inputBytes: async (req: Record<string, unknown>) => {
            httpInputs.push(req)
            return (await httpInputImpl(req)) as never
          },
          resize: async () => ({}),
          paste: async () => ({ accepted: true }),
          close: async () => ({}),
          kill: async () => ({ process_killed: true, session_live: false }),
          list: async () => ({ sessions: [], adoption: { state: 'settled' } }),
          admit: async () => ({}),
        } as never,
      },
    },
    live: {
      onAny: (listener) => {
        liveListeners.add(listener as never)
        return () => liveListeners.delete(listener as never)
      },
      onResync: () => () => {},
      onState: () => () => {},
    },
  })

  const session = new TerminalSession(host)
  return {
    stream,
    sockets,
    host,
    session,
    httpInputs,
    setHttpInputImpl(fn: (req: Record<string, unknown>) => Promise<unknown>) {
      httpInputImpl = fn
    },
  }
}

async function attachRig(rig: ReturnType<typeof createRig>) {
  const attached = await rig.session.attach({
    terminalId: 'hc-1',
    fromOffset: 0,
    attachment: 'att-1',
  })
  expect(attached.outcome).toBe('accepted')
}

describe('persistent pipelined WebSocket terminal stream', () => {
  test('pipelines interactive human keystrokes in strict FIFO order without waiting per keystroke', async () => {
    const r = createRig({ maxInFlight: 8 })
    await attachRig(r)
    const ws = r.sockets[0]!
    ws.open()

    // Initial credit frame advertised on open
    expect(JSON.parse(ws.sent[0]!)).toMatchObject({ type: 'credit' })

    // Fire 4 keystrokes without waiting for acks: all 4 hit the wire immediately in order.
    const p1 = r.session.input('e', 'human', { inputId: 'k1' })
    const p2 = r.session.input('c', 'human', { inputId: 'k2' })
    const p3 = r.session.input('h', 'human', { inputId: 'k3' })
    const p4 = r.session.input('o', 'human', { inputId: 'k4' })

    // Allow enter() microtasks to run (body() resolves in one microtask)
    await Promise.resolve()
    await Promise.resolve()

    const frames = ws.sent.slice(1).map((s) => JSON.parse(s))
    expect(frames).toHaveLength(4)
    expect(frames.map((f) => f.bytes)).toEqual(['e', 'c', 'h', 'o'])
    expect(frames.map((f) => f.seq)).toEqual([1, 2, 3, 4])
    expect(frames.map((f) => f.input_id)).toEqual(['k1', 'k2', 'k3', 'k4'])
    expect(r.httpInputs).toHaveLength(0)

    // Acknowledge all 4 in order
    for (const f of frames) {
      ws.receive({
        type: 'ack',
        seq: f.seq,
        ok: true,
        result: { duplicate: false, discarded: false },
      })
    }
    const results = await Promise.all([p1, p2, p3, p4])
    expect(results.every((res) => res.outcome === 'accepted')).toBe(true)
    r.stream.close()
  })

  test('applies bounded backpressure when window is full and coalesces overflow without reordering', async () => {
    const r = createRig({ maxInFlight: 2 })
    await attachRig(r)
    const ws = r.sockets[0]!
    ws.open()

    const p1 = r.session.input('a', 'human', { inputId: 'k1' })
    const p2 = r.session.input('b', 'human', { inputId: 'k2' })
    const p3 = r.session.input('c', 'human', { inputId: 'k3' })
    const p4 = r.session.input('d', 'human', { inputId: 'k4' })

    await Promise.resolve()
    await Promise.resolve()

    // Only 2 frames in flight; 'c' and 'd' are held behind backpressure and coalesced.
    const initialFrames = ws.sent.slice(1).map((s) => JSON.parse(s))
    expect(initialFrames.map((f) => f.bytes)).toEqual(['a', 'b'])

    ws.receive({ type: 'ack', seq: 1, ok: true, result: {} })
    ws.receive({ type: 'ack', seq: 2, ok: true, result: {} })

    await new Promise((resolve) => setTimeout(resolve, 0))

    const allFrames = ws.sent.slice(1).map((s) => JSON.parse(s))
    expect(allFrames).toHaveLength(3)
    expect(allFrames[2]).toMatchObject({ bytes: 'cd', seq: 3 })

    ws.receive({ type: 'ack', seq: 3, ok: true, result: {} })
    const outcomes = await Promise.all([p1, p2, p3, p4])
    expect(outcomes.every((o) => o.outcome === 'accepted')).toBe(true)
    r.stream.close()
  })

  test('disconnect marks in-flight frames uncertain without blind replay, then falls back cleanly to HTTP', async () => {
    const r = createRig({ maxInFlight: 4 })
    await attachRig(r)
    const ws = r.sockets[0]!
    ws.open()

    const p1 = r.session.input('x', 'human', { inputId: 'k1' })
    await Promise.resolve()
    await Promise.resolve()
    expect(ws.sent.slice(1)).toHaveLength(1)

    // Drop connection before ack arrives
    ws.drop()
    const res1 = await p1
    expect(res1.outcome).toBe('uncertain')
    // Crucially: NO automatic HTTP replay of 'x'
    expect(r.httpInputs).toHaveLength(0)

    // Subsequent new input falls back cleanly to HTTP while stream is closed
    const res2 = await r.session.input('y', 'human', { inputId: 'k2' })
    expect(res2.outcome).toBe('accepted')
    expect(r.httpInputs).toHaveLength(1)
    expect(r.httpInputs[0]).toMatchObject({ bytes: 'y', input_id: 'k2' })
    r.stream.close()
  })

  test('a dropped channel tells its owner once and stays down until it is enabled again', () => {
    jest.useFakeTimers()
    try {
      const sockets: MockSocket[] = []
      let drops = 0
      const stream = createTerminalStream({
        workspaceId: 'ws-1',
        autoConnect: false,
        onDropped: () => (drops += 1),
        socketFactory: () => {
          const socket = new MockSocket()
          sockets.push(socket)
          return socket as unknown as WebSocket
        },
      })
      expect(sockets).toHaveLength(0)
      stream.enable()
      sockets[0]!.open()
      expect(stream.isOpen()).toBe(true)

      sockets[0]!.drop()
      jest.advanceTimersByTime(60 * 60_000)
      expect(drops).toBe(1)
      expect(sockets).toHaveLength(1)

      stream.enable()
      sockets[1]!.open()
      expect(stream.isOpen()).toBe(true)

      // Closing it is not losing it.
      stream.close()
      stream.enable()
      expect(drops).toBe(1)
      expect(sockets).toHaveLength(2)
    } finally {
      jest.useRealTimers()
    }
  })

  test('a server without the channel is asked twice, and its owner is never told of a loss', () => {
    const sockets: MockSocket[] = []
    let drops = 0
    const stream = createTerminalStream({
      workspaceId: 'ws-1',
      autoConnect: false,
      onDropped: () => (drops += 1),
      socketFactory: () => {
        const socket = new MockSocket()
        sockets.push(socket)
        return socket as unknown as WebSocket
      },
    })
    for (let up = 0; up < 5; up += 1) {
      stream.enable()
      sockets.at(-1)!.drop()
    }
    expect(sockets).toHaveLength(2)
    expect(drops).toBe(0)
  })

  test('a channel that was served and then refused is a loss its owner hears of', () => {
    const sockets: MockSocket[] = []
    let drops = 0
    const stream = createTerminalStream({
      workspaceId: 'ws-1',
      autoConnect: false,
      onDropped: () => (drops += 1),
      socketFactory: () => {
        const socket = new MockSocket()
        sockets.push(socket)
        return socket as unknown as WebSocket
      },
    })
    stream.enable()
    sockets[0]!.open()
    sockets[0]!.drop()
    stream.enable()
    sockets[1]!.drop()
    stream.enable()
    sockets[2]!.drop()
    expect(drops).toBe(3)
    stream.enable()
    sockets[3]!.open()
    expect(stream.isOpen()).toBe(true)
    stream.close()
  })

  test('preserves typed host refusals such as stale_epoch over WebSocket', async () => {
    const r = createRig({ maxInFlight: 4 })
    await attachRig(r)
    const ws = r.sockets[0]!
    ws.open()

    const p1 = r.session.input('z', 'human', { inputId: 'k1' })
    await Promise.resolve()
    await Promise.resolve()

    ws.receive({
      type: 'ack',
      seq: 1,
      ok: false,
      status: 409,
      code: 'terminal_control_refused',
      reason: 'stale_epoch',
      body: {
        code: 'terminal_control_refused',
        detail: { reason: 'stale_epoch' },
      },
    })

    const res = await p1
    expect(res).toMatchObject({
      outcome: 'refused',
      code: 'terminal_control_refused',
      reason: 'stale_epoch',
    })
    r.stream.close()
  })

  test('never sends keystrokes onto an unready proxy socket before ready handshake; falls back cleanly to HTTP', async () => {
    const r = createRig({ maxInFlight: 4 })
    await attachRig(r)
    const ws = r.sockets[0]!
    // Proxy accepted TCP upgrade, but upstream server has NOT sent `{ type: "ready" }`
    ws.open(false)
    expect(r.stream.isOpen()).toBe(false)
    expect(r.stream.canPipeline()).toBe(false)

    const res = await r.session.input('echo ok', 'human', { inputId: 'k-http' })
    expect(res.outcome).toBe('accepted')
    expect(r.httpInputs).toHaveLength(1)
    expect(r.httpInputs[0]).toMatchObject({
      bytes: 'echo ok',
      input_id: 'k-http',
    })
    // Only the credit frame went to the unready socket, zero input frames dropped
    expect(ws.sent).toHaveLength(1)
    r.stream.close()
  })
})
