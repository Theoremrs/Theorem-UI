// SOURCING: loro-crdt (the same document StateReplica keeps; a shadow copy
// here folds each local change so the whole document can be saved), the
// browser's localStorage, and pinned-source.ts stateCollections. The durable
// form of the publication's presentation checkpoint (SPEC 1.1 §5.2): the beat,
// the visitor's allowed visual changes and the other presentation fields an App
// keeps in `theorem.state(...)`, saved in this browser for this publication
// revision so a reload restores them. It holds presentation only: work stays
// with its canonical owners, and restoring never replays a prompt or a paid
// operation. Nothing here reaches a Theorem backend.
import { LoroDoc } from 'loro-crdt/base64'
import { stateCollections } from '@/lib/blocks/pinned-source'
import { StateReplica } from '@/lib/blocks/state'

/** The most bytes one publication's checkpoint keeps; a larger document is not saved. */
export const MAX_CHECKPOINT_BYTES = 32 * 1024

const PREFIX = 'theorem:publication-checkpoint:'

/** The storage key of one publication revision's checkpoint. */
export const checkpointKey = (slug: string, revision: string) =>
  `${PREFIX}${slug}:${revision}`

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const toBase64 = (bytes: Uint8Array) => {
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000)
    text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}

const fromBase64 = (text: string) =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0))

function readCheckpoint(store: KeyValueStore | undefined, key: string) {
  try {
    const text = store?.getItem(key)
    if (!text) return null
    const bytes = fromBase64(text)
    // A checkpoint that no longer opens is dropped, never half-applied.
    new LoroDoc().import(bytes)
    return bytes
  } catch {
    store?.removeItem(key)
    return null
  }
}

function browserStore(): KeyValueStore | undefined {
  try {
    return globalThis.localStorage
  } catch {
    // Storage the browser refuses (a private window's policy): nothing is kept.
    return undefined
  }
}

/**
 * App state for one publication revision that outlives the page load: it
 * starts from the saved checkpoint and saves each change, whole, up to
 * MAX_CHECKPOINT_BYTES. Without browser storage it behaves as the pinned
 * in-memory state does.
 */
export function checkpointAppState(
  key: string,
  store: KeyValueStore | null | undefined = browserStore(),
) {
  const saved = readCheckpoint(store ?? undefined, key)
  const shadow = new LoroDoc()
  if (saved) shadow.import(saved)
  const replica = new StateReplica({
    load: async () => saved,
    push: async (update) => {
      shadow.import(update)
      const bytes = shadow.export({ mode: 'snapshot' })
      if (bytes.length > MAX_CHECKPOINT_BYTES) return
      try {
        store?.setItem(key, toBase64(bytes))
      } catch {
        // A full or refused store keeps the change for this page load only.
      }
    },
    subscribe: () => () => {},
  })
  return {
    state: stateCollections(replica, async () => {}),
    ready: replica.ready,
    dispose: () => replica.dispose(),
  }
}
