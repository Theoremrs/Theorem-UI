// SOURCING: loro-crdt through StateReplica (state collections) and the existing
// sandbox bridge's BridgeHost. The session-free part of a pinned App revision's
// host, factored out of document-app.ts so a page with no signed-in session (a
// public immersive publication) runs the same frame and bridge: the revision's
// own source, read-only, with state that stays in the frame. Nothing here
// reaches a Theorem backend; the signed-in pinned host adds that on top.
import { contentDigest } from '../theorem/note-canonical'
import { BridgeDenied } from './bridge'
import type { BridgeHost, StateCollections } from './bridge'
import { StateReplica } from './state'

/** An App's declared state collection lives in its document under this key. */
const stateKey = (name: string) => `app-state:${name}`

/** A replica's collections, as the bridge reaches them; `saved` settles once a change is kept. */
export function stateCollections(
  replica: StateReplica,
  saved: () => Promise<void>,
): StateCollections {
  return {
    snapshot: (name) => replica.snapshot(stateKey(name)),
    set: async (name, id, value) => {
      replica.set(stateKey(name), id, value)
      await saved()
    },
    delete: async (name, id) => {
      replica.delete(stateKey(name), id)
      await saved()
    },
    subscribe: (name, listener) => replica.subscribe(stateKey(name), listener),
  }
}

/**
 * State for a pinned revision shown outside its live document: it starts from
 * `seed` (the saved document, when the revision is still current) and keeps
 * changes in this frame only. Nothing reaches the App's document.
 */
export function pinnedAppState(seed: Uint8Array | null) {
  const replica = new StateReplica({
    load: async () => seed,
    push: async () => {},
    subscribe: () => () => {},
  })
  return {
    state: stateCollections(replica, async () => {}),
    ready: replica.ready,
    dispose: () => replica.dispose(),
  }
}

/**
 * What a pinned revision lends its frame with no session: its own source to
 * read, no writes and no agent runs. No databases, recordings, computations or
 * durable artifacts: each needs a Theorem backend reached as someone, so the
 * bridge refuses those calls by their own "not available here" answers.
 */
export function pinnedSourceHost(
  html: string,
  id: string,
  state: StateCollections,
): Pick<BridgeHost, 'client' | 'state' | 'run'> {
  const source = new TextEncoder().encode(html)
  return {
    state,
    client: {
      async read(path) {
        if (path !== 'index.html')
          throw new BridgeDenied('This App contains only index.html.')
        return { bytes: source, hash: await contentDigest(source) }
      },
      async tree() {
        return [
          {
            id,
            path: 'index.html',
            kind: 'file' as const,
            size: source.length,
            mtimeMs: 0,
          },
        ]
      },
      async write() {
        throw new BridgeDenied(
          'This is a saved revision of the App. Open the App to change its source.',
        )
      },
    },
    run: async () => {
      throw new BridgeDenied(
        'Agent blocks are not available inside a conversation App. Ask in the conversation to start work.',
      )
    },
  }
}
