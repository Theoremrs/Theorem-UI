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
function frame(gate?: Parameters<typeof holdRestoreWrites>[1]) {
  const sent: Array<{ method: string; params: unknown }> = []
  let restoring = false
  const rpc: Rpc = rpcOver({
    postMessage: (message) => {
      const req = message as { id?: number; method?: string; params?: unknown }
      if (req.method) sent.push({ method: req.method, params: req.params })
      if (req.id !== undefined) {
        // Resolve sent requests so callers awaiting them finish in unit tests.
        void rpc.receiveAndSend(
          { jsonrpc: '2.0', id: req.id, result: null },
          undefined,
          undefined,
        )
      }
    },
    onmessage: null,
  })
  holdRestoreWrites(rpc, gate ?? (() => restoring))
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

test('a write made in answer to a restore is never sent and never presented as saved', async () => {
  const { rpc, sent, restore } = frame()
  restore(true)

  await expect(
    ask(rpc, 'state.set', { name: 's', key: 'last', value: 'x' }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  await expect(
    ask(rpc, 'state.delete', { name: 's', key: 'last' }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  await expect(
    ask(rpc, 'files.write', { path: 'a', text: 'b' }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  await expect(
    ask(rpc, 'dossier.ask', { text: 'q', context: {} }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  await expect(
    ask(rpc, 'db.call', { name: 'd', method: 'mutate' }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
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

test('a dropped Collection write rolls back its local value instead of claiming it is saved', async () => {
  const { rpc, sent, restore } = frame()
  const collection = new Collection('recent', rpc, { last: 'saved' })
  restore(true)

  let reportedSaved = false
  await expect(
    collection.set('last', 'unsaved').then(() => {
      reportedSaved = true
    }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  expect(reportedSaved).toBe(false)
  expect(collection.get('last')).toBe('saved')

  await expect(collection.delete('last')).rejects.toBeInstanceOf(
    DroppedByRestore,
  )
  expect(collection.get('last')).toBe('saved')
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

test('an unsaved delayed persistence write goes out after activation, while actions and already-saved writes stay held', async () => {
  document.body.innerHTML = '<input type="checkbox" id="c"><input id="q">'
  const old = keepPlace(document, () => true)
  const oldFrame = frame(old)
  document.querySelector<HTMLInputElement>('#c')!.click()
  await ask(oldFrame.rpc, 'state.set', { name: 's', key: 'done', value: true })
  const input = document.querySelector<HTMLInputElement>('#q')!
  input.value = 'invoice 7'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  // Swap lands before any persistence write for #q.
  const place = old.read()

  document.body.innerHTML = '<input type="checkbox" id="c"><input id="q">'
  const next = keepPlace(document, () => true)
  const nextFrame = frame(next)
  await next.restore(place, undefined, undefined, true)

  // Already-saved field's write stays held; action writes stay held.
  await expect(
    ask(nextFrame.rpc, 'state.set', { name: 's', key: 'done', value: true }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  await expect(
    ask(nextFrame.rpc, 'dossier.ask', { text: 'invoice 7', context: {} }),
  ).rejects.toBeInstanceOf(DroppedByRestore)
  expect(
    await ask(nextFrame.rpc, 'run.request', { target: 'invoice 7' }),
  ).toMatchObject({ status: 'not-wired' })

  // Unsaved field's delayed persistence write waits while still in standby, then sends on activation.
  const delayed = ask(nextFrame.rpc, 'state.set', {
    name: 'recent',
    key: 'last',
    value: 'invoice 7',
  })
  await Promise.resolve()
  expect(nextFrame.sent).toEqual([])

  next.focus(true)
  await delayed
  expect(nextFrame.sent).toEqual([
    {
      method: 'state.set',
      params: { name: 'recent', key: 'last', value: 'invoice 7' },
    },
  ])
  next.release()
})
