import { expect, test } from 'bun:test'
import { rpcOver, call } from './protocol'
import type { PageMethods, Rpc } from './protocol'
import { DroppedByRestore, holdRestoreWrites } from './restore-writes'

/** A frame's side of the bridge, with what it sends to the page. */
function frame() {
  const sent: Array<string> = []
  let restoring = false
  const rpc: Rpc = rpcOver({
    postMessage: (message) => {
      sent.push((message as { method: string }).method)
    },
    onmessage: null,
  })
  holdRestoreWrites(rpc, () => restoring)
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

test('a write made in answer to a restore is not sent, then or later', async () => {
  const { rpc, sent, restore } = frame()
  restore(true)

  await ask(rpc, 'state.set', { name: 's', key: 'last', value: 'x' })
  await ask(rpc, 'state.delete', { name: 's', key: 'last' })
  await ask(rpc, 'files.write', { path: 'a', text: 'b' })
  await ask(rpc, 'dossier.ask', { text: 'q', context: {} })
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
  expect(
    ask(rpc, 'compute.call', { request: { action: 'run' } }),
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

  expect(sent).toEqual(['state.open', 'db.call', 'compute.call', 'state.set'])
})
