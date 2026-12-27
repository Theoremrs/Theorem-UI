import { afterEach, expect, test } from 'bun:test'
import { Collection } from './cell'
import { keepPlace } from './place'
import { rpcOver, call } from './protocol'
import type { PageMethods, Rpc } from './protocol'
import { DroppedByRestore, holdRestoreWrites } from './restore-writes'

afterEach(() => {
  document.body.innerHTML = ''
})

/** A frame's side of the bridge, with what it sends to the page. */
function frame(restoringGate?: () => boolean) {
  const sent: Array<{ method: string; params: unknown }> = []
  let restoring = false
  const rpc: Rpc = rpcOver({
    postMessage: (message) => {
      const req = message as { id?: number; method?: string; params?: unknown }
      if (req.method) sent.push({ method: req.method, params: req.params })
      if (req.id !== undefined) {
        void rpc.receiveAndSend(
          { jsonrpc: '2.0', id: req.id, result: null },
          undefined,
          undefined,
        )
      }
    },
    onmessage: null,
  })
  holdRestoreWrites(rpc, restoringGate ?? (() => restoring))
  return {
    rpc,
    sent,
    restore: (on: boolean) => (restoring = on),
  }
}

const ask = <TMethod extends keyof PageMethods>(
  rpc: Rpc,
  method: TMethod,
  params: PageMethods[TMethod]['params'],
) => call<PageMethods, TMethod>(rpc, method, params)

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

test('a write made in answer to a restore is never sent', async () => {
  const { rpc, sent, restore } = frame()
  restore(true)

  expect(
    await ask(rpc, 'state.set', { name: 's', key: 'last', value: 'x' }),
  ).toBeNull()
  expect(await ask(rpc, 'state.delete', { name: 's', key: 'last' })).toBeNull()
  expect(await ask(rpc, 'files.write', { path: 'a', text: 'b' })).toBeNull()
  expect(await ask(rpc, 'dossier.ask', { text: 'q', context: {} })).toBeNull()
  expect(
    await ask(rpc, 'db.call', { name: 'd', method: 'mutate' }),
  ).toMatchObject({ ok: true })
  expect(await ask(rpc, 'run.request', { target: 't' })).toMatchObject({
    status: 'not-wired',
    target: 't',
  })
  expect(
    await ask(rpc, 'capability.invoke', {
      instanceId: 'i',
      action: 'a',
    } as unknown as PageMethods['capability.invoke']['params']),
  ).toMatchObject({ ok: false, error: { code: 'restoring' } })
  await expect(
    ask(rpc, 'compute.call', { request: { action: 'run' } }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  await expect(
    ask(rpc, 'artifacts.record', { run: {}, domain: 'd', observations: [] }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  await expect(
    ask(rpc, 'artifacts.result', { result: {}, bytes: new Uint8Array([1]) }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  await expect(
    ask(rpc, 'trace.recording', { recordingId: 'r', frames: [] }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  restore(false)

  expect(sent).toEqual([])
})

test('reads go to the page, and so does every write outside a restore', () => {
  const { rpc, sent, restore } = frame()
  restore(true)
  void ask(rpc, 'state.open', { name: 's' })
  void ask(rpc, 'db.call', { name: 'd', method: 'query' })
  void ask(rpc, 'compute.call', { request: { action: 'status' } })
  restore(false)
  void ask(rpc, 'state.set', { name: 's', key: 'k', value: 1 })

  expect(sent.map((one) => one.method)).toEqual([
    'state.open',
    'db.call',
    'compute.call',
    'state.set',
  ])
})

test('standby holds every write until activation, then replays unsaved fields once hold ends', async () => {
  document.body.innerHTML = '<input id="a"><input id="b">'
  const old = keepPlace(document, () => true)
  for (const [id, val] of [
    ['#a', 'alpha'],
    ['#b', 'beta'],
  ] as const) {
    const el = document.querySelector<HTMLInputElement>(id)!
    el.value = val
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const place = old.read()

  document.body.innerHTML = '<input id="a"><input id="b">'
  const next = keepPlace(document, () => true)
  const { rpc, sent } = frame(next.restoring)
  const col = new Collection('recent', rpc, {})
  let timerA: ReturnType<typeof setTimeout> | undefined
  let timerB: ReturnType<typeof setTimeout> | undefined
  document.querySelector('#a')!.addEventListener('input', (e) => {
    const val = (e.target as HTMLInputElement).value
    clearTimeout(timerA)
    timerA = setTimeout(() => void col.set('a', val), 10)
  })
  document.querySelector('#b')!.addEventListener('input', (e) => {
    const val = (e.target as HTMLInputElement).value
    clearTimeout(timerB)
    timerB = setTimeout(() => void col.set('b', val), 30)
  })

  await next.restore(place, undefined, undefined, true)
  // While still in standby, release() cannot end the hold and nothing is sent.
  next.release()
  await tick(50)
  expect(sent).toEqual([])
  expect(next.restoring()).toBe(true)

  // Activate, then end the hold: both fields replay and both delayed writes go out.
  next.focus(true)
  next.release()
  await tick(50)
  expect(sent).toEqual([
    {
      method: 'state.set',
      params: { name: 'recent', key: 'a', value: 'alpha' },
    },
    {
      method: 'state.set',
      params: { name: 'recent', key: 'b', value: 'beta' },
    },
  ])
})

test('aborted standby never replays or sends any write', async () => {
  document.body.innerHTML = '<input id="q">'
  const old = keepPlace(document, () => true)
  const q = document.querySelector<HTMLInputElement>('#q')!
  q.value = 'draft'
  q.dispatchEvent(new Event('input', { bubbles: true }))
  const place = old.read()

  document.body.innerHTML = '<input id="q">'
  const standby = keepPlace(document, () => true)
  const { rpc, sent } = frame(standby.restoring)
  const col = new Collection('recent', rpc, {})
  document.querySelector('#q')!.addEventListener('input', (e) => {
    void col.set('last', (e.target as HTMLInputElement).value)
  })

  await standby.restore(place, undefined, undefined, true)
  standby.release()
  await tick(40)
  expect(sent).toEqual([])
  expect(standby.restoring()).toBe(true)
})

test('replay saves sequential awaited writes and trimmed, numeric, upper-cased, escaped, empty and one-letter values while holding unrelated writes', async () => {
  const cases: Array<{
    typed: string
    initial?: string
    save: (val: string, col: Collection, rpc: Rpc) => Promise<void>
    expectSent: Array<{ method: string; params: unknown }>
  }> = [
    {
      typed: 'invoice 7 ',
      save: async (val, col) => {
        await Promise.resolve()
        await col.set('trimmed', val.trim())
        await Promise.resolve()
        await col.set('count', 1)
      },
      expectSent: [
        {
          method: 'state.set',
          params: { name: 's', key: 'trimmed', value: 'invoice 7' },
        },
        { method: 'state.set', params: { name: 's', key: 'count', value: 1 } },
      ],
    },
    {
      typed: '42',
      save: async (val, col) => {
        await col.set('n', Number(val))
      },
      expectSent: [
        { method: 'state.set', params: { name: 's', key: 'n', value: 42 } },
      ],
    },
    {
      typed: 'abc-9',
      save: async (val, col) => {
        await col.set('code', val.toUpperCase())
      },
      expectSent: [
        {
          method: 'state.set',
          params: { name: 's', key: 'code', value: 'ABC-9' },
        },
      ],
    },
    {
      typed: 'say "hi"',
      save: async (val, _col, rpc) => {
        await ask(rpc, 'files.write', {
          path: 'note.json',
          text: JSON.stringify({ val }),
        })
      },
      expectSent: [
        {
          method: 'files.write',
          params: { path: 'note.json', text: '{"val":"say \\"hi\\""}' },
        },
      ],
    },
    {
      typed: '',
      initial: 'was set',
      save: async (val, col) => {
        if (val === '') await col.delete('last')
        else await col.set('last', val)
      },
      expectSent: [
        { method: 'state.delete', params: { name: 's', key: 'last' } },
      ],
    },
    {
      typed: 'e',
      save: async (val, col) => {
        await col.set('letter', val)
      },
      expectSent: [
        {
          method: 'state.set',
          params: { name: 's', key: 'letter', value: 'e' },
        },
      ],
    },
  ]

  for (const one of cases) {
    document.body.innerHTML = '<input id="q"><input type="checkbox" id="c">'
    const old = keepPlace(document, () => true)
    const oldQ = document.querySelector<HTMLInputElement>('#q')!
    oldQ.value = one.initial ?? ''
    old.remember()
    document.querySelector<HTMLInputElement>('#c')!.click()
    oldQ.value = one.typed
    oldQ.dispatchEvent(new Event('input', { bubbles: true }))
    const place = old.read()

    document.body.innerHTML = '<input id="q"><input type="checkbox" id="c">'
    const next = keepPlace(document, () => true)
    const { rpc, sent } = frame(next.restoring)
    const col = new Collection('s', rpc, { last: one.initial ?? '' })
    // Checkbox restore write is unrelated and must stay held.
    document.querySelector('#c')!.addEventListener('change', () => {
      void col.set('checked', true)
      void ask(rpc, 'dossier.ask', { text: 'noise', context: {} })
    })
    document.querySelector('#q')!.addEventListener('input', (e) => {
      void one.save((e.target as HTMLInputElement).value, col, rpc)
    })

    await next.restore(place, undefined, undefined, true)
    await tick(10)
    // Nothing leaked during restore, even for one-letter text 'e'.
    expect(sent).toEqual([])

    next.focus(true)
    next.release()
    await tick(10)
    expect(sent).toEqual(one.expectSent)
  }
})

test('try/catch and retrying Apps on an already-saved field do not error, wipe text, or duplicate writes', async () => {
  const realNow = Date.now
  let clock = 10_000
  Date.now = () => clock
  try {
    document.body.innerHTML = '<input id="q">'
    const old = keepPlace(document, () => true)
    const oldQ = document.querySelector<HTMLInputElement>('#q')!
    oldQ.value = 'invoice 7'
    oldQ.dispatchEvent(new Event('input', { bubbles: true }))
    // Past the 5 s window: field is settled and already saved.
    clock += 6000
    const place = old.read()
    expect(place.fields[0]?.unsaved).toBeUndefined()

    document.body.innerHTML = '<input id="q">'
    const next = keepPlace(document, () => true)
    const { rpc, sent } = frame(next.restoring)
    const col = new Collection('recent', rpc, { last: 'invoice 7' })
    let status = 'Idle'
    let retries = 0
    const nextQ = document.querySelector<HTMLInputElement>('#q')!
    nextQ.addEventListener('input', () => {
      const attempt = async () => {
        try {
          await col.set('last', nextQ.value)
          status = `Saved ${nextQ.value}`
        } catch {
          retries++
          status = 'Could not save'
          nextQ.value = ''
          setTimeout(() => void attempt(), 20)
        }
      }
      void attempt()
    })

    await next.restore(place, undefined, undefined, true)
    next.focus(true)
    await tick(40)
    next.release()
    await tick(40)

    expect(status).toBe('Saved invoice 7')
    expect(nextQ.value).toBe('invoice 7')
    expect(retries).toBe(0)
    expect(sent).toEqual([])
  } finally {
    Date.now = realNow
  }
})

test('a newer value pushed by the page while standby waits is never clobbered', async () => {
  document.body.innerHTML = '<input id="q">'
  const old = keepPlace(document, () => true)
  const oldQ = document.querySelector<HTMLInputElement>('#q')!
  oldQ.value = 'old draft'
  oldQ.dispatchEvent(new Event('input', { bubbles: true }))
  const place = old.read()

  document.body.innerHTML = '<input id="q">'
  const next = keepPlace(document, () => true)
  const { rpc } = frame(next.restoring)
  const col = new Collection('recent', rpc, { last: 'old' })
  document.querySelector('#q')!.addEventListener('input', (e) => {
    void col.set('last', (e.target as HTMLInputElement).value)
  })

  await next.restore(place, undefined, undefined, true)
  // Page pushes newer authoritative state while v2 is still in standby.
  col.replace({ last: 'newer from page' })
  expect(col.get('last')).toBe('newer from page')
  next.release()
  await tick(10)
  expect(col.get('last')).toBe('newer from page')
})

test('v1 delayed write landing before swap replays idempotently in a keyed store without doubling a change-appending handler', async () => {
  const store: Record<string, unknown> = {}
  const appended: Array<string> = []

  document.body.innerHTML = '<input id="q">'
  const v1 = keepPlace(document, () => true)
  const q1 = document.querySelector<HTMLInputElement>('#q')!
  q1.value = 'invoice 7'
  q1.dispatchEvent(new Event('input', { bubbles: true }))
  // v1's delayed write lands right before the swap.
  store.last = 'invoice 7'
  const place = v1.read()
  expect(place.fields[0]?.unsaved).toBe(true)
  expect(place.fields[0]?.uncommitted).toBe(true)

  document.body.innerHTML = '<input id="q">'
  const v2 = keepPlace(document, () => true)
  const { rpc, sent } = frame(v2.restoring)
  const col = new Collection('recent', rpc, { ...store })
  const q2 = document.querySelector<HTMLInputElement>('#q')!
  q2.addEventListener('input', () => {
    store.last = q2.value
    void col.set('last', q2.value)
  })
  q2.addEventListener('change', () => {
    appended.push(q2.value)
  })

  await v2.restore(place, undefined, undefined, true)
  v2.focus(true)
  v2.release()
  await tick(10)

  // Keyed store has the same value once; change-appending handler has not run yet.
  expect(store).toEqual({ last: 'invoice 7' })
  expect(sent).toEqual([
    {
      method: 'state.set',
      params: { name: 'recent', key: 'last', value: 'invoice 7' },
    },
  ])
  expect(appended).toEqual([])

  // Person commits once: change-appending handler runs exactly once.
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  q2.blur()
  expect(appended).toEqual(['invoice 7'])
})

test('a person button press replays unsaved state synchronously before click, while typing in the same field skips its replay', async () => {
  document.body.innerHTML =
    '<input id="a"><input id="b"><button id="go">Go</button>'
  const old = keepPlace(document, () => true)
  for (const [id, val] of [
    ['#a', 'one'],
    ['#b', 'two'],
  ] as const) {
    const el = document.querySelector<HTMLInputElement>(id)!
    el.value = val
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const place = old.read()

  // Case 1: clicking a button replays both unsaved fields synchronously before click runs.
  document.body.innerHTML =
    '<input id="a"><input id="b"><button id="go">Go</button>'
  const next1 = keepPlace(document, () => true)
  const order: Array<string> = []
  document.querySelector('#a')!.addEventListener('input', () => {
    if (!next1.restoring()) order.push('replay:a')
  })
  document.querySelector('#b')!.addEventListener('input', () => {
    if (!next1.restoring()) order.push('replay:b')
  })
  document.querySelector('#go')!.addEventListener('click', () => {
    order.push('click:go')
  })
  await next1.restore(place, undefined, undefined, true)
  next1.focus(true)
  document
    .querySelector('#go')!
    .dispatchEvent(new Event('pointerdown', { bubbles: true }))
  document.querySelector<HTMLButtonElement>('#go')!.click()
  expect(order).toEqual(['replay:a', 'replay:b', 'click:go'])

  // Case 2: direct input (e.g. paste/dictation) in #a skips replaying #a so the person's text wins, while still replaying #b.
  document.body.innerHTML =
    '<input id="a"><input id="b"><button id="go">Go</button>'
  const next2 = keepPlace(document, () => true)
  const replayed: Array<string> = []
  document.querySelector('#a')!.addEventListener('input', (e) => {
    if (!next2.restoring())
      replayed.push(`a:${(e.target as HTMLInputElement).value}`)
  })
  document.querySelector('#b')!.addEventListener('input', (e) => {
    if (!next2.restoring())
      replayed.push(`b:${(e.target as HTMLInputElement).value}`)
  })
  await next2.restore(place, undefined, undefined, true)
  next2.focus(true)
  const a2 = document.querySelector<HTMLInputElement>('#a')!
  a2.value = 'pasted'
  a2.dispatchEvent(new Event('input', { bubbles: true }))
  expect(replayed).toEqual(['b:two', 'a:pasted'])
})

test('dirty-checked input handlers (Collection.get guard and local lastSaved cache) save unsaved text after hold', async () => {
  document.body.innerHTML = '<input id="q">'
  const old = keepPlace(document, () => true)
  const oldQ = document.querySelector<HTMLInputElement>('#q')!
  oldQ.value = 'invoice 7'
  oldQ.dispatchEvent(new Event('input', { bubbles: true }))
  const place = old.read()

  // Case 1: if (col.get('last') !== val) col.set('last', val) with < 1500 ms debounce.
  document.body.innerHTML = '<input id="q">'
  const next1 = keepPlace(document, () => true)
  const fr1 = frame(next1.restoring)
  const col1 = new Collection('recent', fr1.rpc, { last: '' })
  let timer1: ReturnType<typeof setTimeout> | undefined
  document.querySelector('#q')!.addEventListener('input', (e) => {
    const val = (e.target as HTMLInputElement).value
    clearTimeout(timer1)
    timer1 = setTimeout(() => {
      if (col1.get('last') !== val) void col1.set('last', val)
    }, 20)
  })
  await next1.restore(place, undefined, undefined, true)
  next1.focus(true)
  await tick(40)
  expect(col1.get('last')).toBe('')
  expect(fr1.sent).toEqual([])
  next1.release()
  await tick(40)
  expect(col1.get('last')).toBe('invoice 7')
  expect(fr1.sent).toEqual([
    {
      method: 'state.set',
      params: { name: 'recent', key: 'last', value: 'invoice 7' },
    },
  ])

  // Case 2: local `lastSaved` cache around `await col.set('last', val)`.
  document.body.innerHTML = '<input id="q">'
  const next2 = keepPlace(document, () => true)
  const fr2 = frame(next2.restoring)
  const col2 = new Collection('recent', fr2.rpc, { last: '' })
  let lastSaved = ''
  let timer2: ReturnType<typeof setTimeout> | undefined
  document.querySelector('#q')!.addEventListener('input', (e) => {
    const val = (e.target as HTMLInputElement).value
    clearTimeout(timer2)
    timer2 = setTimeout(() => {
      void (async () => {
        if (val === lastSaved) return
        await col2.set('last', val)
        lastSaved = val
      })()
    }, 20)
  })
  await next2.restore(place, undefined, undefined, true)
  next2.focus(true)
  await tick(40)
  expect(lastSaved).toBe('')
  expect(fr2.sent).toEqual([])
  next2.release()
  await tick(40)
  expect(lastSaved).toBe('invoice 7')
  expect(fr2.sent).toEqual([
    {
      method: 'state.set',
      params: { name: 'recent', key: 'last', value: 'invoice 7' },
    },
  ])
})
