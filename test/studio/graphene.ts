// SOURCING: none. A document owner kept to `theorem.graphene/1` for tests: revisions,
// a head, 409 with where it is now, and schema digests. The engine itself is proven
// through scripts/e2e/studio.mjs against Theorem's own routes.
import { NativeRefused } from '@/lib/studio/graphene'
import type { Graphene, NativeEdit, NativeInput } from '@/lib/studio/graphene'

export const sha = (text: string) => `sha256:${new Bun.CryptoHasher('sha256').update(text).digest('hex')}`
export const SHAPE = sha('number')
export const dune = (nodeId: string, value: unknown, over: Partial<NativeInput> = {}): NativeInput => ({
  nodeId, inputIndex: 2, nodeName: 'Dune', name: 'Y', kind: 'number', value, scope: 'instance', instances: 1, schema: SHAPE, ...over,
})

/** One document with a head, as Theorem keeps it. */
export function owner(start: Array<NativeInput>) {
  const revisions = new Map([[sha('0'), start]])
  let head = sha('0')
  const candidates = new Map<string, Array<NativeInput>>()
  const calls: Array<string> = []
  const keys: Array<string> = []
  let away: NativeRefused | Error | undefined
  let hold: Promise<void> | undefined
  const picture = (inputs: Array<NativeInput>) => ({
    mediaType: 'image/png', digest: sha(JSON.stringify(inputs.map(({ value }) => value))), width: 1200, height: 600, rasterizer: 'gpu',
  })
  const call = async (name: string) => {
    calls.push(name)
    const wait = hold
    if (wait) await wait
    if (away) throw away
  }
  const at = (revision: string) => {
    if (revision !== head) throw new NativeRefused('graphene_revision_conflict', 409, head)
    return revisions.get(revision)!
  }
  const move = (inputs: Array<NativeInput>) => {
    head = sha(`${revisions.size}/${JSON.stringify(inputs)}`)
    revisions.set(head, inputs)
    return head
  }
  const port: Graphene = {
    add: async () => { throw new Error('unused') },
    inspect: async (documentId, revision = head) => {
      await call('inspect')
      return { documentId, revision, headRevision: head, inputs: revisions.get(revision)! }
    },
    render: async (_, revision) => {
      await call('render')
      return { revision, render: picture(revisions.get(revision)!) }
    },
    // Theorem's own record of the head: it does not need the engine.
    kept: async () => ({ revision: head, archive: sha(`archive/${head}`), render: picture(revisions.get(head)!) }),
    preview: async (_, base, edits: ReadonlyArray<NativeEdit>) => {
      await call('preview')
      const now = at(base)
      const next = now.map((one) => {
        const edit = edits.find((e) => e.nodeId === one.nodeId && e.inputIndex === one.inputIndex)
        return edit ? { ...one, value: edit.value } : one
      })
      const archive = sha(`archive/${JSON.stringify(next)}`)
      candidates.set(archive, next)
      return {
        candidate: { baseRevision: base, archive },
        changes: now.flatMap((one, i) => (one.value === next[i]!.value ? [] : [{ nodeId: one.nodeId, inputIndex: one.inputIndex, name: one.name, before: one.value, after: next[i]!.value }])),
        render: picture(next),
      }
    },
    commit: async (_, base, archive, key) => {
      keys.push(key)
      await call('commit')
      at(base)
      const staged = candidates.get(archive)
      if (!staged) throw new NativeRefused('artifact_blob_not_found', 404)
      const revision = move(staged)
      return { revision, previousRevision: base, changes: [], render: picture(revisions.get(revision)!), replayed: false }
    },
    discard: async (_, archive) => {
      await call('discard')
      return { deleted: candidates.delete(archive) ? 2 : 0 }
    },
    restore: async (_, base, before) => {
      await call('restore')
      at(base)
      const revision = move(revisions.get(before)!)
      return { revision, previousRevision: base, changes: [], render: picture(revisions.get(revision)!), replayed: false }
    },
  }
  return {
    port, calls, keys, move,
    now: () => revisions.get(head)!,
    head: () => head,
    /** The looks Theorem still holds, and what a day does to them. */
    staged: () => [...candidates.keys()],
    expire: () => candidates.clear(),
    fail: (error?: Error) => (away = error),
    pause: () => {
      let go!: () => void
      hold = new Promise((resolve) => (go = resolve))
      return () => { hold = undefined; go() }
    },
  }
}
