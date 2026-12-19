// SOURCING: bun:test over the Automerge state document (state-document.ts),
// saved to a temporary folder.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as A from '@automerge/automerge'
import { workspaceStateCodec } from '#/lib/blocks/state-codec'
import { closeStateDocument, stateDocument } from './state-document'

const dirs: Array<string> = []
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true })
})

async function dataDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'theorem-state-'))
  dirs.push(dir)
  return dir
}

/** The change a view's last edit made, as a replica would push it. */
function change(doc: A.Doc<Record<string, unknown>>): Uint8Array {
  const update = A.getLastLocalChange(doc)
  if (!update) throw new Error('the edit made no change')
  return update
}

describe('the workspace state document', () => {
  test('merges updates from two views and passes each on', async () => {
    const dir = await dataDir()
    const document = await stateDocument('ws_merge', dir)
    const heard: Array<Uint8Array> = []
    document.subscribe((update) => heard.push(update))

    const first = workspaceStateCodec.set(
      A.load(document.snapshot()),
      'habits',
      '2026-10-21',
      { read: true },
    )
    const second = workspaceStateCodec.set(
      A.load(document.snapshot()),
      'habits',
      '2026-10-22',
      { read: false },
    )
    document.apply(change(first))
    document.apply(change(second))

    expect(heard).toHaveLength(2)
    expect(document.toJSON()).toEqual({
      habits: { '2026-10-21': { read: true }, '2026-10-22': { read: false } },
    })
    await closeStateDocument('ws_merge')
  })

  test('is saved in the data folder and read back when it opens again', async () => {
    const dir = await dataDir()
    const document = await stateDocument('ws_saved', dir)
    const view = workspaceStateCodec.set(
      A.load(document.snapshot()),
      'counter',
      'n',
      3,
    )
    document.apply(change(view))
    await closeStateDocument('ws_saved')

    expect(await Bun.file(path.join(dir, 'state.automerge')).exists()).toBe(
      true,
    )
    const reopened = await stateDocument('ws_saved', dir)
    expect(reopened).not.toBe(document)
    expect(reopened.toJSON()).toEqual({ counter: { n: 3 } })
    await closeStateDocument('ws_saved')
  })
})
