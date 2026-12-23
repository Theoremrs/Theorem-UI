import { describe, expect, mock, test } from 'bun:test'
import { digestBytes } from '../blocks/artifact-runtime'
import {
  createLiveAfmModel,
  extractBinaryBuffersFromPatch,
  injectBinaryBuffersIntoState,
} from './live-comm-protocol'
import { createLiveKernelCommClient } from './live-comm-client'
import type { NotebookCommSnapshot } from './live-comm-protocol'

const enc = new TextEncoder()

async function sha256Prefixed(bytes: Uint8Array): Promise<string> {
  return digestBytes(bytes)
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

describe('live AFM comm protocol and model', () => {
  test('extracts TypedArray/DataView/ArrayBuffer leaves into bufferPaths and rehydrates as DataViews', () => {
    const backing = new Uint8Array([99, 10, 20, 30, 40, 88])
    const subSlice = backing.subarray(1, 5) // exact 4-byte window [10, 20, 30, 40]
    const floats = new Float32Array([1.5, -2.5])

    const extracted = extractBinaryBuffersFromPatch({
      count: 7,
      slice: subSlice,
      nested: { weights: [floats] },
    })

    expect(extracted.jsonPatch).toEqual({
      count: 7,
      slice: null,
      nested: { weights: [null] },
    })
    expect(extracted.bufferPaths).toEqual([
      ['slice'],
      ['nested', 'weights', 0],
    ])
    expect(extracted.buffers).toHaveLength(2)
    expect([...new Uint8Array(extracted.buffers[0]!)]).toEqual([10, 20, 30, 40])
    expect(extracted.buffers[1]!.byteLength).toBe(8)

    const hydrated = injectBinaryBuffersIntoState(
      { count: 1, ...extracted.jsonPatch },
      extracted.buffers,
      extracted.bufferPaths,
    )
    expect(hydrated.changedKeys).toEqual(['slice', 'nested'])
    const sliceView = hydrated.state.slice as DataView
    expect(sliceView).toBeInstanceOf(DataView)
    expect([...new Uint8Array(sliceView.buffer, sliceView.byteOffset, sliceView.byteLength)]).toEqual([
      10, 20, 30, 40,
    ])
    const nestedWeights = (hydrated.state.nested as { weights: Array<DataView> })
      .weights
    expect(nestedWeights[0]).toBeInstanceOf(DataView)
    expect(nestedWeights[0]!.getFloat32(0, true)).toBe(1.5)
    expect(nestedWeights[0]!.getFloat32(4, true)).toBe(-2.5)
  })

  test('live AFM model batches save_changes(), delivers msg:custom DataViews, and fails closed when comm closes', () => {
    const saved: Array<{
      patch: Record<string, unknown>
      buffers: Array<ArrayBuffer>
      bufferPaths: Array<Array<string | number>>
    }> = []
    const customs: Array<{ content: unknown; buffers: Array<ArrayBuffer> }> = []

    const model = createLiveAfmModel({
      initialState: { count: 0, doubled: 0 },
      onSaveChanges: (payload) => saved.push(payload),
      onCustomSend: (content, buffers) => customs.push({ content, buffers }),
    })

    const changes: Array<string> = []
    model.on('change:count', () => changes.push(`count=${String(model.get('count'))}`))
    model.on('change:doubled', () =>
      changes.push(`doubled=${String(model.get('doubled'))}`),
    )
    model.on('change', () => changes.push('any'))

    // Local set fires listeners immediately, does not transmit until save_changes()
    model.set('count', 3)
    model.set('payload', new Uint8Array([7, 8, 9]))
    expect(saved).toHaveLength(0)
    expect(changes).toEqual(['count=3', 'any', 'any'])

    model.save_changes()
    expect(saved).toHaveLength(1)
    expect(saved[0]!.patch).toEqual({ count: 3, payload: null })
    expect(saved[0]!.bufferPaths).toEqual([['payload']])
    expect([...new Uint8Array(saved[0]!.buffers[0]!)]).toEqual([7, 8, 9])

    // Second save_changes() with no new dirty keys is a no-op
    model.save_changes()
    expect(saved).toHaveLength(1)

    // Remote update from kernel updates model + DataView without marking keys dirty
    const remoteBuf = new Uint8Array([1, 2, 3, 4]).buffer
    model.applyRemoteUpdate({ doubled: 6, kernelBin: null }, [remoteBuf], [
      ['kernelBin'],
    ])
    expect(model.get('doubled')).toBe(6)
    expect(model.get('kernelBin')).toBeInstanceOf(DataView)
    model.save_changes()
    expect(saved).toHaveLength(1)

    // Custom message roundtrip with sub-sliced TypedArray
    const raw = new Uint8Array([0, 42, 43, 0])
    const receivedCustom: Array<{ msg: unknown; bytes: Array<number> }> = []
    model.on('msg:custom', ((msg: unknown, bufs?: Array<DataView>) => {
      const dv = bufs?.[0]
      receivedCustom.push({
        msg,
        bytes: dv
          ? [...new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)]
          : [],
      })
    }) as never)

    model.send({ op: 'ping' }, undefined, [raw.subarray(1, 3)])
    expect(customs).toHaveLength(1)
    expect(customs[0]!.content).toEqual({ op: 'ping' })
    expect([...new Uint8Array(customs[0]!.buffers[0]!)]).toEqual([42, 43])

    model.deliverCustomMessage({ op: 'pong' }, [new Uint8Array([9, 8]).buffer])
    expect(receivedCustom).toEqual([{ msg: { op: 'pong' }, bytes: [9, 8] }])

    // Once closed or superseded, save_changes() and send() fail closed (never pretend to sync)
    model.markClosed('Lease superseded by newer kernel runner (409)')
    expect(() => {
      model.set('count', 99)
      model.save_changes()
    }).toThrow(/superseded|closed/i)
    expect(() => model.send({ op: 'after-close' })).toThrow(/superseded|closed/i)
  })
})

describe('LiveKernelCommClient host transport', () => {
  test('debounces scalar state writes, delivers SSE buffers, and surfaces HTTP 409 lease supersession', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = []
    const blobBytes = enc.encode('binary-tensor-payload-from-kernel')
    const blobDigest = await sha256Prefixed(blobBytes)

    let nextStatus = 200
    const initialComm: NotebookCommSnapshot = {
      commId: 'comm-1',
      targetName: 'jupyter.widget',
      modelModule: 'anywidget',
      modelName: 'AnyModel',
      seq: 1,
      state: { count: 0, doubled: 0 },
      bufferPaths: [],
      buffers: [],
      closed: false,
    }

    const remoteUpdates: Array<{
      delta: Record<string, unknown>
      buffers: Array<ArrayBuffer>
      bufferPaths: Array<Array<string | number>>
    }> = []
    const remoteCustoms: Array<{
      content: unknown
      buffers: Array<ArrayBuffer>
    }> = []
    const statuses: Array<string> = []

    const source = Object.assign(new EventTarget(), { close() {} })
    const emit = (type: string, data: Record<string, unknown>) =>
      source.dispatchEvent(new MessageEvent(type, {
        data: JSON.stringify({ type, sessionId: 'sess-1', commId: 'comm-1', leaseEpoch: 3, ...data }),
      }))
    const receivedCustom = Promise.withResolvers<void>()
    const client = createLiveKernelCommClient({
      eventSourceFactory: () => source as unknown as EventSource,
      notebookId: 'nb-1',
      sessionId: 'sess-1',
      commId: 'comm-1',
      leaseEpoch: 3,
      debounceMs: 25,
      fetchFn: async (input, init) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<
          string,
          unknown
        >
        if (init?.method !== 'POST')
          return Response.json({
            schema: 'theorem.notebook-runtime-session/1',
            notebookId: 'nb-1',
            sessionId: 'sess-1',
            leaseEpoch: 3,
            status: 'running',
            comms: { 'comm-1': initialComm },
          })
        requests.push({ url, body })
        if (nextStatus === 409) {
          return Response.json(
            {
              code: 'artifact_outputs_superseded',
              detail: 'Kernel lease epoch 3 superseded by epoch 4',
            },
            { status: 409 },
          )
        }
        if (body.action === 'update') {
          const stateDelta = { count: 5, doubled: 10, tensor: null }
          const event = {
            stateDelta,
            bufferPaths: [['tensor']],
            buffers: [{ digest: blobDigest, bytes: blobBytes.byteLength }],
          }
          emit('comm_update', event)
          return Response.json(event)
        }
        if (body.action === 'custom') {
          const message = {
            content: { reply: 'ack', sent: body.content },
            buffers: [
              {
                digest: await sha256Prefixed(new Uint8Array([5, 6, 7])),
                bytes: 3,
                base64: toBase64(new Uint8Array([5, 6, 7])),
              },
            ],
          }
          emit('comm_custom', message)
          return Response.json({ customMessages: [message] })
        }
        return Response.json({ closed: true, commsHeads: ['head-3'] })
      },
      mutateFn: async (run) =>
        run({
          'X-CSRF-Token': 'csrf-1',
          'Idempotency-Key': 'idem-1',
        }),
      readBlobBytes: async (digest) => {
        if (digest !== blobDigest)
          throw new Error(`unexpected digest ${digest}`)
        return blobBytes
      },
      onRemoteUpdate: (delta, buffers, bufferPaths) =>
        remoteUpdates.push({ delta, buffers, bufferPaths }),
      onRemoteCustom: (content, buffers) => {
        remoteCustoms.push({ content, buffers })
        receivedCustom.resolve()
      },
      onStatusChange: (status) =>
        statuses.push(`${status.state}:${status.reason ?? ''}`),
    })

    client.connectEvents()
    source.dispatchEvent(new Event('open'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(client.status().state).toBe('connected')
    remoteUpdates.length = 0

    // Rapid scalar writes coalesce into 1 HTTP POST
    client.queueStateUpdate({ count: 1, label: 'a' }, [], [])
    client.queueStateUpdate({ count: 5 }, [], [])
    expect(requests).toHaveLength(0)

    await new Promise((r) => setTimeout(r, 60))
    expect(requests).toHaveLength(1)
    expect(requests[0]!.body.leaseEpoch).toBe(3)
    expect(requests[0]!.body.stateDelta).toEqual({ count: 5, label: 'a' })

    // The ordered stream delivers kernel state and the blob-backed tensor.
    expect(remoteUpdates).toHaveLength(1)
    expect(remoteUpdates[0]!.delta).toEqual({ count: 5, doubled: 10, tensor: null })
    expect(remoteUpdates[0]!.bufferPaths).toEqual([['tensor']])
    expect(new TextDecoder().decode(remoteUpdates[0]!.buffers[0])).toBe(
      'binary-tensor-payload-from-kernel',
    )

    // Custom message roundtrip
    await client.sendCustom({ cmd: 'compute' }, [new Uint8Array([1, 2]).buffer])
    expect(requests).toHaveLength(2)
    expect(requests[1]!.body.action).toBe('custom')
    await receivedCustom.promise
    expect(remoteCustoms).toHaveLength(1)
    expect(remoteCustoms[0]!.content).toEqual({
      reply: 'ack',
      sent: { cmd: 'compute' },
    })
    expect([...new Uint8Array(remoteCustoms[0]!.buffers[0]!)]).toEqual([
      5, 6, 7,
    ])

    // Lease supersession (409) transitions client to `superseded` immediately
    nextStatus = 409
    await expect(
      client.sendCustom({ cmd: 'stale-runner-write' }, []),
    ).rejects.toThrow(/superseded|409/i)
    expect(statuses.some((s) => s.startsWith('superseded:'))).toBe(true)

    client.dispose()
  })
})

test('attaches from the native snapshot before allowing writes and re-reads an overlapping update', async () => {
  const source = new EventTarget()
  const remote: Array<unknown> = []
  let reads = 0
  let writes = 0
  const update = (count: number) =>
    new MessageEvent('comm_update', {
      data: JSON.stringify({
        type: 'comm_update',
        sessionId: 's',
        leaseEpoch: 1,
        commId: 'c',
        stateDelta: { count },
        buffers: [],
        bufferPaths: [],
        commsHeads: [],
      }),
    })
  const client = createLiveKernelCommClient({
    notebookId: 'n',
    sessionId: 's',
    commId: 'c',
    leaseEpoch: 1,
    eventSourceFactory: () =>
      Object.assign(source, { close() {} }) as EventSource,
    mutateFn: async (call) =>
      call({ 'X-CSRF-Token': 'csrf', 'Idempotency-Key': 'id' }),
    fetchFn: async (_url, init) => {
      if (init?.method === 'POST') {
        writes++
        return Response.json({})
      }
      const count = ++reads === 1 ? 3 : 4
      if (reads === 1) source.dispatchEvent(update(4))
      return Response.json({
        schema: 'theorem.notebook-runtime-session/1',
        notebookId: 'n',
        sessionId: 's',
        leaseEpoch: 1,
        status: 'running',
        comms: {
          c: {
            commId: 'c',
            closed: false,
            state: { count },
            buffers: [],
            bufferPaths: [],
          },
        },
      })
    },
    onRemoteUpdate: (state) => remote.push(state),
    onRemoteCustom() {},
  })
  try {
    client.connectEvents()
    await expect(client.sendCustom({}, [])).rejects.toThrow(/connecting/)
    source.dispatchEvent(new Event('open'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(remote).toEqual([{ count: 4 }])
    expect(reads).toBe(2)
    expect(writes).toBe(0)
    expect(client.status().state).toBe('connected')
  } finally {
    client.dispose()
  }
})

describe('native snapshot attachment lifecycle', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
  const snapshot = (count: number, leaseEpoch = 1) =>
    Response.json({
      schema: 'theorem.notebook-runtime-session/1',
      notebookId: 'n',
      sessionId: 's',
      leaseEpoch,
      status: 'running',
      comms: {
        c: {
          commId: 'c',
          closed: false,
          state: { count },
          buffers: [],
          bufferPaths: [],
        },
      },
    })

  function attachment(
    fetchFn: NonNullable<
      Parameters<typeof createLiveKernelCommClient>[0]['fetchFn']
    >,
  ) {
    const close = mock(() => {})
    const source = Object.assign(new EventTarget(), { readyState: 1, close })
    const states = mock((_state: Record<string, unknown>) => {})
    const customs = mock((_message: unknown) => {})
    const client = createLiveKernelCommClient({
      notebookId: 'n',
      sessionId: 's',
      commId: 'c',
      leaseEpoch: 1,
      eventSourceFactory: () => source as unknown as EventSource,
      fetchFn,
      onRemoteUpdate: states,
      onRemoteCustom: customs,
    })
    client.connectEvents()
    source.dispatchEvent(new Event('open'))
    return { source, client, states, customs, close }
  }

  test('reconnect hydrates current state and delivers a custom event received during the read', async () => {
    let finish: (response: Response) => void = () => {}
    let reads = 0
    const { source, client, states, customs } = attachment(async () => {
      if (++reads === 1) return snapshot(3)
      return new Promise((resolve) => {
        finish = resolve
      })
    })
    try {
      await tick()
      source.dispatchEvent(new Event('error'))
      expect(client.status().state).toBe('connecting')
      await expect(client.sendCustom({}, [])).rejects.toThrow(/connecting/)
      source.dispatchEvent(new Event('open'))
      source.dispatchEvent(
        new MessageEvent('comm_custom', {
          data: JSON.stringify({
            type: 'comm_custom',
            sessionId: 's',
            leaseEpoch: 1,
            commId: 'c',
            content: { notification: 1 },
            buffers: [],
          }),
        }),
      )
      finish(snapshot(4))
      await tick()
      expect(states.mock.calls.map(([value]) => value)).toEqual([
        { count: 3 },
        { count: 4 },
      ])
      expect(customs).toHaveBeenCalledWith({ notification: 1 }, [])
    } finally {
      client.dispose()
    }
  })

  test.each(['dispose', 'supersede'] as const)(
    '%s aborts an in-flight snapshot and rejects late delivery',
    async (action) => {
      let finish: (response: Response) => void = () => {}
      let signal: AbortSignal | null | undefined
      const { source, client, states, close } = attachment(
        async (_url, init) => {
          signal = init?.signal
          return new Promise((resolve) => {
            finish = resolve
          })
        },
      )
      try {
        if (action === 'dispose') client.dispose()
        else
          source.dispatchEvent(
            new MessageEvent('session_superseded', {
              data: JSON.stringify({
                type: 'session_superseded',
                sessionId: 's',
                leaseEpoch: 1,
                supersededByEpoch: 2,
              }),
            }),
          )
        expect(signal?.aborted).toBe(true)
        expect(close).toHaveBeenCalled()
        finish(snapshot(4))
        await tick()
        expect(states).not.toHaveBeenCalled()
        await expect(client.sendCustom({}, [])).rejects.toThrow()
        if (action === 'supersede')
          expect(client.status().state).toBe('superseded')
      } finally {
        client.dispose()
      }
    },
  )

  test('hydrates snapshot buffers through the same digest-verified transport', async () => {
    const bytes = new Uint8Array([4, 5, 6])
    const value = await snapshot(4).json()
    value.comms.c.bufferPaths = [['tensor']]
    value.comms.c.buffers = [
      {
        digest: await sha256Prefixed(bytes),
        bytes: bytes.length,
        base64: toBase64(bytes),
      },
    ]
    const { client, states } = attachment(async () => Response.json(value))
    try {
      await tick()
      expect(client.status().state).toBe('connected')
      expect(states).toHaveBeenCalledWith(
        { count: 4 },
        [bytes.buffer],
        [['tensor']],
      )
    } finally {
      client.dispose()
    }
  })

  test('refuses a different epoch or a missing session without delivering data', async () => {
    for (const [response, status] of [
      [snapshot(4, 2), 'superseded'],
      [new Response(null, { status: 404 }), 'closed'],
    ] as const) {
      const { client, states, close } = attachment(async () => response)
      try {
        await tick()
        expect(client.status().state).toBe(status)
        expect(states).not.toHaveBeenCalled()
        expect(close).toHaveBeenCalled()
      } finally {
        client.dispose()
      }
    }
  })
})

test.each([
  ['update', 'before'],
  ['update', 'after'],
  ['custom', 'before'],
  ['custom', 'after'],
] as const)(
  'delivers ordered SSE state and custom messages when HTTP %s returns %s SSE',
  async (action, order) => {
    const source = Object.assign(new EventTarget(), { close() {} })
    const reply = Promise.withResolvers<Response>()
    const posted = Promise.withResolvers<void>()
    const counts: Array<unknown> = []
    const messages: Array<unknown> = []
    const binding = {
      notebookId: 'n',
      sessionId: 's',
      commId: 'c',
      leaseEpoch: 1,
    }
    const emit = (type: string, payload: Record<string, unknown>) =>
      source.dispatchEvent(
        new MessageEvent(type, {
          data: JSON.stringify({
            ...binding, type, buffers: [], bufferPaths: [], ...payload,
          }),
        }),
      )
    const client = createLiveKernelCommClient({
      ...binding,
      eventSourceFactory: () => source as unknown as EventSource,
      mutateFn: async (send) =>
        send({ 'X-CSRF-Token': 'csrf', 'Idempotency-Key': 'id' }),
      fetchFn: async (_url, init) => {
        if (init?.method === 'POST') {
          posted.resolve()
          return reply.promise
        }
        return Response.json({
          ...binding,
          schema: 'theorem.notebook-runtime-session/1',
          status: 'running',
          comms: {
            c: {
              commId: 'c',
              closed: false,
              state: { count: 1 },
              buffers: [],
              bufferPaths: [],
            },
          },
        })
      },
      onRemoteUpdate: (delta) => counts.push(delta.count),
      onRemoteCustom: (content) => messages.push(content),
    })
    try {
      client.connectEvents()
      source.dispatchEvent(new Event('open'))
      await Bun.sleep(0)
      expect(client.status().state).toBe('connected')
      if (action === 'update') client.queueStateUpdate({ count: 2 }, [], [])
      const mutation = action === 'update'
        ? client.flushStateUpdates()
        : client.sendCustom({ action: 'increment' }, [])
      await posted.promise
      const finish = async () => {
        reply.resolve(Response.json({
          stateDelta: { count: 2 }, customMessages: [{ content: 'ack' }],
        }))
        await mutation
      }
      if (order === 'before') {
        await finish()
        expect(messages).toEqual([])
      }
      emit('comm_update', { stateDelta: { count: 2 } })
      emit('comm_custom', { content: 'ack' })
      emit('comm_update', { stateDelta: { count: 3 } })
      await Bun.sleep(0)
      if (order === 'after') await finish()
      expect(counts.at(-1)).toBe(3)
      emit('comm_update', { stateDelta: { count: 2 } })
      await Bun.sleep(0)
      expect(counts).toEqual([1, 2, 3, 2])
      expect(messages).toEqual(['ack'])
    } finally {
      client.dispose()
    }
  },
)

test.each(['http-first', 'cut-first', 'close-first', 'stream-first', 'closed-snapshot'] as const)(
  'correlates callbacks across %s without collapsing identical messages',
  async (order) => {
    const source = Object.assign(new EventTarget(), { close() {} })
    const reply = Promise.withResolvers<Response>()
    const posted = Promise.withResolvers<void>()
    const received: Array<unknown> = []
    const binding = { notebookId: 'n', sessionId: 's', commId: 'c', leaseEpoch: 1 }
    const message = (callbackSeq: number) => ({ callbackSeq, content: 'same', buffers: [] })
    const close = order === 'close-first' || order === 'stream-first' || order === 'closed-snapshot'
    let cursor = 0
    const emit = (type: string, data = {}) => source.dispatchEvent(
      new MessageEvent(type, { data: JSON.stringify({ type, ...binding, ...data }) }),
    )
    const client = createLiveKernelCommClient({
      ...binding,
      eventSourceFactory: () => source as unknown as EventSource,
      mutateFn: (send) => send({ 'X-CSRF-Token': 'csrf', 'Idempotency-Key': 'id' }),
      fetchFn: async (_, init) => {
        if (init?.method === 'POST') {
          posted.resolve()
          return reply.promise
        }
        return Response.json({
          ...binding, schema: 'theorem.notebook-runtime-session/1', status: 'running',
          comms: { c: { ...binding, lastCallbackSeq: cursor, closed: cursor > 0 && close,
            state: {}, buffers: [], bufferPaths: [] } },
        })
      },
      onRemoteUpdate() {},
      onRemoteCustom: (content) => received.push(content),
    })
    try {
      client.connectEvents()
      emit('open')
      await Bun.sleep(0)
      const write = client.sendCustom({}, [])
      await posted.promise
      cursor = 2
      const acknowledge = async () => {
        reply.resolve(Response.json({
          closed: close, lastCallbackSeq: 2, customMessages: [message(1), message(2)],
        }))
        await write
      }
      if (order === 'http-first' || order === 'close-first' || order === 'closed-snapshot') await acknowledge()
      if (close && order !== 'closed-snapshot') {
        emit('comm_custom', message(1))
        emit('comm_custom', message(2))
        emit('comm_close', { lastCallbackSeq: 2 })
      } else {
        emit('error')
        emit('open')
      }
      if (order === 'cut-first' || order === 'stream-first') await acknowledge()
      await Bun.sleep(0)
      expect(received).toEqual(['same', 'same'])
      expect(client.status().state).toBe(close ? 'closed' : 'connected')
    } finally {
      client.dispose()
    }
  },
)

test.each(['matching', 'historical', 'wrong-session', 'wrong-lease', 'gap'] as const)(
  'handles an initial terminal snapshot with %s callbacks',
  async (kind) => {
    const source = Object.assign(new EventTarget(), { close() {} })
    const initial = Promise.withResolvers<Response>()
    const received: Array<unknown> = []
    const binding = { notebookId: 'n', sessionId: 's', commId: 'c', leaseEpoch: 1 }
    const emit = (type: string, data: object) => source.dispatchEvent(
      new MessageEvent(type, { data: JSON.stringify({ ...binding, type, ...data }) }),
    )
    const client = createLiveKernelCommClient({
      ...binding,
      fetchFn: () => initial.promise,
      eventSourceFactory: () => source as unknown as EventSource,
      onRemoteUpdate() {},
      onRemoteCustom: (content) => received.push(content),
    })
    try {
      client.connectEvents()
      emit('open', {})
      if (kind !== 'historical') {
        emit('comm_custom', { callbackSeq: 4, buffers: [], content: 'present' })
      }
      const lastCallbackSeq = kind === 'gap' ? 5 : 4
      emit('comm_close', { lastCallbackSeq })
      expect(received).toEqual([])
      expect(client.status().state).toBe('connecting')
      initial.resolve(Response.json({
        ...binding,
        schema: 'theorem.notebook-runtime-session/1',
        status: 'running',
        sessionId: kind === 'wrong-session' ? 'other' : binding.sessionId,
        leaseEpoch: kind === 'wrong-lease' ? 2 : binding.leaseEpoch,
        comms: { c: { ...binding, lastCallbackSeq, closed: true } },
      }))
      await Bun.sleep(0)
      expect(received).toEqual(kind === 'matching' ? ['present'] : [])
      expect(client.status().state).toBe(
        kind === 'wrong-lease' ? 'superseded' :
          kind === 'wrong-session' || kind === 'gap' ? 'error' : 'closed',
      )
      emit('open', {})
      emit('comm_custom', { callbackSeq: 6, buffers: [], content: 'late' })
      await Bun.sleep(0)
      expect(received).toEqual(kind === 'matching' ? ['present'] : [])
    } finally {
      client.dispose()
    }
  },
)

test.each(['open', 'terminal', 'revoked', 'gap'] as const)(
  'keeps the initial cursor provisional through a binary snapshot retry (%s)',
  async (outcome) => {
    const source = Object.assign(new EventTarget(), { close() {} })
    const readStarted = Promise.withResolvers<void>()
    const firstBuffer = Promise.withResolvers<Uint8Array>()
    const second = Promise.withResolvers<Response>()
    const observed: Array<unknown> = []
    const bytes = new Uint8Array([0, 128, 255])
    const digest = await sha256Prefixed(bytes)
    const binary = { digest, bytes: bytes.length }
    const callbackBuffer = { ...binary, base64: toBase64(bytes) }
    const binding = { notebookId: 'n', sessionId: 's', commId: 'c', leaseEpoch: 1 }
    const emit = (type: string, detail: object = {}) => source.dispatchEvent(
      new MessageEvent(type, { data: JSON.stringify({ ...binding, type, ...detail }) }),
    )
    const snapshot = (count: number, closed = false, lastCallbackSeq = 2) => Response.json({
      ...binding,
      schema: 'theorem.notebook-runtime-session/1',
      status: 'running',
      comms: { c: {
        commId: 'c', closed, lastCallbackSeq, state: { count },
        buffers: [count === 1 ? binary : callbackBuffer], bufferPaths: [['tensor']],
      } },
    })
    let reads = 0
    const client = createLiveKernelCommClient({
      ...binding,
      eventSourceFactory: () => source as unknown as EventSource,
      fetchFn: async () => ++reads === 1 ? snapshot(1) : second.promise,
      readBlobBytes: () => {
        readStarted.resolve()
        return firstBuffer.promise
      },
      onRemoteUpdate: (state, buffers) => observed.push([state.count, [...new Uint8Array(buffers[0]!)]]),
      onRemoteCustom: (content, buffers) => observed.push([content, [...new Uint8Array(buffers[0]!)]]),
    })
    try {
      client.connectEvents()
      emit('open')
      await readStarted.promise
      emit('comm_update', { stateDelta: { count: 2 } })
      for (const callbackSeq of [1, 2]) {
        emit('comm_custom', { callbackSeq, content: 'same', buffers: [callbackBuffer] })
      }
      firstBuffer.resolve(bytes)
      await Bun.sleep(0)
      expect(reads).toBe(2)
      expect(observed).toEqual([])
      const closed = outcome === 'terminal' || outcome === 'gap'
      const lastCallbackSeq = outcome === 'gap' ? 3 : 2
      if (closed) emit('comm_close', { lastCallbackSeq })
      second.resolve(outcome === 'revoked'
        ? new Response(null, { status: 403 })
        : snapshot(2, closed, lastCallbackSeq))
      for (let attempt = 0; attempt < 100 &&
        (client.status().state === 'connecting' || (outcome === 'open' && observed.length < 3)); attempt++) {
        await Bun.sleep(1)
      }
      const messages = [['same', [...bytes]], ['same', [...bytes]]]
      expect(observed).toEqual(
        outcome === 'open' ? [[2, [...bytes]], ...messages] :
          outcome === 'terminal' ? messages : [],
      )
      expect(client.status().state).toBe(
        outcome === 'open' ? 'connected' : outcome === 'terminal' ? 'closed' : 'error',
      )
    } finally {
      client.dispose()
    }
  },
)

test.each(['pre-snapshot', 'open', 'terminal'] as const)(
  'retains an observed binary callback through repeated invalidation (%s)',
  async (mode) => {
    const source = Object.assign(new EventTarget(), { close() {} })
    const initial = Promise.withResolvers<Response>()
    const attempts = Array.from({ length: 3 }, () => Promise.withResolvers<Uint8Array>())
    const started = Array.from({ length: 3 }, () => Promise.withResolvers<void>())
    const delivered = Promise.withResolvers<void>()
    const closed = Promise.withResolvers<void>()
    let reads = 0
    let blobs = 0
    const observed: Array<unknown> = []
    const bytes = new Uint8Array([42])
    const digest = await sha256Prefixed(bytes)
    const binding = { notebookId: 'n', sessionId: 's', commId: 'c', leaseEpoch: 1 }
    const emit = (type: string, detail: object = {}) => source.dispatchEvent(
      new MessageEvent(type, { data: JSON.stringify({ ...binding, type, ...detail }) }),
    )
    const snapshot = () => Response.json({
      ...binding, schema: 'theorem.notebook-runtime-session/1', status: 'running',
      comms: { c: { commId: 'c', lastCallbackSeq: 4, closed: mode === 'terminal',
        state: {}, buffers: [], bufferPaths: [] } },
    })
    const client = createLiveKernelCommClient({
      ...binding,
      eventSourceFactory: () => source as unknown as EventSource,
      fetchFn: async () => ++reads === 1 ? initial.promise : snapshot(),
      readBlobBytes: () => {
        const index = blobs++
        started[index]!.resolve()
        return attempts[index]!.promise
      },
      onRemoteUpdate() {},
      onRemoteCustom: (value, buffers) => {
        observed.push([value, [...new Uint8Array(buffers[0]!)]])
        delivered.resolve()
      },
      onStatusChange: (status) => {
        if (status.state === 'closed') closed.resolve()
      },
    })
    const callback = { callbackSeq: 4, content: 'observed', buffers: [{ digest, bytes: 1 }] }
    try {
      client.connectEvents()
      emit('open')
      emit('comm_custom', callback)
      if (mode === 'terminal') emit('comm_close', { lastCallbackSeq: 4 })
      if (mode === 'pre-snapshot') {
        emit('error')
        emit('open')
      }
      initial.resolve(snapshot())
      await started[0]!.promise
      emit('error')
      emit('open')
      await started[1]!.promise
      emit('comm_custom', callback)
      emit('resync')
      await started[2]!.promise
      attempts[0]!.resolve(bytes)
      attempts[1]!.resolve(bytes)
      await Bun.sleep(0)
      expect(observed).toEqual([])
      attempts[2]!.resolve(bytes)
      await delivered.promise
      if (mode === 'terminal') await closed.promise
      emit('comm_custom', callback)
      await Bun.sleep(0)
      expect(observed).toEqual([['observed', [42]]])
      expect(blobs).toBe(3)
    } finally {
      client.dispose()
    }
  },
)

const refusalCode = 'notebook_comm_callback_failed'
const detail = 'RuntimeError: deliberate callback refusal'
const bytes = new Uint8Array([42, 128])
const digest = await sha256Prefixed(bytes)
test.each(['custom', 'update'] as const)('%s failure arrival orders', async action => {
  for (const order of ['http-first', 'sse-first-binary', 'sse-first-closed', 'open', 'legacy-open', 'cut', 'cut-binary', 'superseded', 'disposed'] as const) {
    let closes = 0
    let refusals = 0
    let snapshotClosed = false
    const cut = order === 'cut' || order === 'cut-binary'
    const source = Object.assign(new EventTarget(), { close() { closes++ } })
    const connected = Promise.withResolvers<void>()
    const posted = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const blob = Promise.withResolvers<Uint8Array>()
    const response = Promise.withResolvers<Response>()
    const terminal = Promise.withResolvers<void>()
    const timeline: unknown[] = []
    const binding = { notebookId: 'n', sessionId: 's', commId: 'c', leaseEpoch: 1 }
    const emit = (type: string, more = {}) => source.dispatchEvent(new MessageEvent(type, {
      data: JSON.stringify({ ...binding, type, ...more }),
    }))
    const finish = () => {
      emit('comm_custom', { callbackSeq: 1, content: 'final', buffers: [{ digest, bytes: bytes.length }] })
      emit('comm_close', { lastCallbackSeq: 1 })
    }
    const client = createLiveKernelCommClient({
      ...binding,
      eventSourceFactory: () => source as unknown as EventSource,
      mutateFn: send => send({ 'X-CSRF-Token': 'witness', 'Idempotency-Key': 'witness' }),
      fetchFn: async (_, init) => {
        if (init?.method === 'POST') {
          expect(JSON.parse(String(init.body)).action).toBe(action)
          posted.resolve()
          return response.promise
        }
        return Response.json({ ...binding, schema: 'theorem.notebook-runtime-session/1', status: 'running',
          comms: { c: { commId: 'c', closed: snapshotClosed, lastCallbackSeq: order === 'legacy-open' ? undefined : snapshotClosed ? 1 : 0, state: {}, buffers: [], bufferPaths: [] } } })
      },
      readBlobBytes: () => { started.resolve(); return blob.promise },
      onWriteRefused: () => { refusals++ },
      onRemoteUpdate() {},
      onRemoteCustom: (content, buffers) => timeline.push([content, [...new Uint8Array(buffers[0]!)]]),
      onStatusChange(status) {
        timeline.push(status.state)
        if (status.state === 'connected') connected.resolve()
        if (status.state === 'closed') terminal.resolve()
      },
    })
    try {
      client.connectEvents()
      emit('open')
      await connected.promise
      if (action === 'update') client.queueStateUpdate({ count: 2 }, [], [])
      const write = (action === 'custom' ? client.sendCustom({}, []) : client.flushStateUpdates())
        .then(() => 'fulfilled', (error: Error) => error.message)
      await posted.promise
      if (order.startsWith('sse-first') || order === 'cut-binary') {
        finish()
        await started.promise
        if (order === 'sse-first-closed') {
          blob.resolve(bytes)
          await terminal.promise
        }
      }
      if (cut) {
        emit('error')
        snapshotClosed = true
        emit('open')
      }
      if (order === 'superseded') emit('session_superseded')
      if (order === 'disposed') client.dispose()
      response.resolve(Response.json({
        code: refusalCode,
        detail,
        ...(cut || order === 'http-first' || order === 'sse-first-binary' ? { closed: true, lastCallbackSeq: 1,
          customMessages: [{ callbackSeq: 1, content: 'final', buffers: [{ digest, bytes: bytes.length }] }],
        } : {}),
      }, { status: 422 }))
      const refusal = await write
      if (order === 'http-first') finish()
      blob.resolve(bytes)
      if (order === 'sse-first-binary' || cut) await terminal.promise
      if (cut) finish()
      await Bun.sleep(0)
      expect(refusal).toContain(refusalCode)
      const fenced = order === 'superseded' || order === 'disposed'
      const open = order === 'open' || order === 'legacy-open'
      expect(refusals).toBe(fenced ? 0 : 1)
      expect(closes).toBe(open ? 0 : 1)
      expect(timeline).toEqual(open || order === 'disposed' ? ['connected'] :
        order === 'superseded' ? ['connected', 'superseded'] :
          cut ? ['connected', 'connecting', 'connecting', ['final', [42, 128]], 'closed'] :
            ['connected', ['final', [42, 128]], 'closed'])
    } finally {
      client.dispose()
    }
  }
})
