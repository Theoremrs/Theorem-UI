// The account's device store (`createLocalStore`, as the notes open it), written to as the notes write
// to it, until the page is killed. `window.probe` is driven by scripts/e2e/store-kill.mjs.
import type { Database } from '@rustyreddb/browser'
import { repairingStore, storedGenerations } from '../../../src/components/notes/engine/store-repair'
import { createLocalStore, openInBrowser } from '../../../src/lib/workbench/layout/checkpoint'

const noise = (bytes: number) => {
  let text = ''
  while (text.length < bytes) text += Math.random().toString(36).slice(2)
  return text.slice(0, bytes)
}

declare global {
  interface Window {
    probe: {
      open: (directory: string) => Promise<unknown>
      health: () => Promise<unknown>
      chains: (count: number, sizes: [number, number]) => void
      stats: () => unknown
      /** Whether every write the last page was told was durable is there: head:<chain>.n at least the number it saw. */
      check: (acked: number[]) => Promise<unknown>
      replaced: () => unknown
      diagnose: (directory: string) => Promise<unknown>
      scanCheck: (directory: string, count: number) => Promise<unknown>
    }
  }
}

const stats = { writes: 0, accepted: 0, outcomes: {} as Record<string, number>, first: null as unknown, acked: [] as number[] }
const replaced: unknown[] = []
let store: ReturnType<typeof createLocalStore> | undefined
let sequence = 0

window.probe = {
  async open(directory) {
    // `--repair 1` runs the store as the notes open it: replaced by a copy when its file cannot be committed to.
    store = new URLSearchParams(location.search).has('repair')
      ? repairingStore({
          account: 'probe-account',
          directory: (generation) => (generation === 0 ? directory : `${directory}.g${generation}`),
          make: (name) => createLocalStore({ directory: name, account: 'probe-account' }),
          generations: storedGenerations('probe-account', localStorage, window),
          labels: ['Segment', 'Head'],
          lock: (name, run) => navigator.locks.request(name, { mode: 'exclusive' }, run),
          onReplaced: (event) => replaced.push(event),
        })
      : createLocalStore({ directory, account: 'probe-account' })
    return this.health()
  },
  /** One read of the head record and one write: what a person's next edit would meet. */
  async health() {
    const read = await store!.read('head')
    const write = await store!.write('Head', 'head', { at: Date.now(), n: sequence++ })
    return { read, write }
  },
  chains(count, [low, high]) {
    for (let chain = 0; chain < count; chain += 1) {
      void (async () => {
        let n = 0
        for (;;) {
          const size = low + Math.floor(Math.random() * (high - low))
          const outcome = await store!.writeBatch({
            delete: n > 3 ? [`seg:${chain}:${n - 3}`] : [],
            upsert: [
              { label: 'Segment', id: `seg:${chain}:${n}`, properties: { payload: noise(size), n } },
              { label: 'Head', id: `head:${chain}`, properties: { n, at: Date.now() } },
            ],
          })
          n += 1
          stats.writes += 1
          const key = outcome.outcome === 'accepted' ? 'accepted' : `${outcome.outcome}:${(outcome as { code?: string }).code ?? ''}:${(outcome as { reason?: string }).reason ?? ''}`
          stats.outcomes[key] = (stats.outcomes[key] ?? 0) + 1
          if (outcome.outcome === 'accepted') stats.acked[chain] = n - 1
          if (outcome.outcome !== 'accepted' && stats.first === null) stats.first = outcome
        }
      })()
    }
  },
  stats: () => ({ ...stats, acked: [...stats.acked] }),
  replaced: () => replaced,
  async check(acked) {
    const lost: string[] = []
    for (let chain = 0; chain < acked.length; chain += 1) {
      if (acked[chain] === undefined) continue
      const done = await store!.read(`head:${chain}`)
      const n = done.outcome === 'accepted' ? (done.value?.n as number | undefined) : undefined
      if (n === undefined || n < acked[chain]!) lost.push(`chain ${chain}: told ${acked[chain]}, holds ${n}`)
    }
    return lost
  },
  /** Does a read of every node, with no label, return all of them? */
  async scanCheck(directory, count) {
    const db = (await openInBrowser(directory)) as unknown as Database
    for (let at = 0; at < count; at += 50) {
      await db.mutate({
        upsertNodes: Array.from({ length: Math.min(50, count - at) }, (_, i) => ({
          id: `n:${at + i}`, labels: [(at + i) % 2 ? 'A' : 'B'], properties: { v: at + i },
        })),
      })
    }
    const all = await db.queryNodes({})
    const a = await db.queryNodes({ label: 'A' })
    const b = await db.queryNodes({ label: 'B' })
    return { count, all: all.length, a: a.length, b: b.length }
  },
  /** What a store that refuses writes still answers, read straight from the database. */
  async diagnose(directory) {
    const report: Record<string, unknown> = {}
    const attempt = async (name: string, run: () => Promise<unknown>) => {
      try {
        report[name] = await run()
      } catch (error) {
        report[name] = { error: String((error as { code?: string }).code ?? ''), message: (error instanceof Error ? error.message : String(error)).replace(/sha256:[0-9a-f]+/g, 'sha256:..') }
      }
    }
    await attempt('open', async () => {
      const db = (await openInBrowser(directory)) as unknown as Database
      await attempt('inspect', () => db.inspect())
      await attempt('segments', async () => (await db.queryNodes({ label: 'Segment' })).length)
      await attempt('heads', async () => (await db.queryNodes({ label: 'Head' })).length)
      await attempt('getHead', () => db.getNode('head:0'))
      await attempt('write', () => db.mutate({ upsertNodes: [{ id: 'diag', labels: ['Head'], properties: { at: Date.now() } }] }))
      await attempt('writeAgain', () => db.mutate({ upsertNodes: [{ id: 'diag', labels: ['Head'], properties: { at: Date.now() } }] }))
      await attempt('compact', () => db.compact())
      await attempt('writeAfterCompact', () => db.mutate({ upsertNodes: [{ id: 'diag2', labels: ['Head'], properties: { at: Date.now() } }] }))
      return 'opened'
    })
    return report
  },
}
