// SOURCING: @automerge/automerge through StateReplica (the page-root `appState`
// collection) and the existing sandbox bridge; no library models an App
// document's bridge host.
// Adapt the existing sandbox bridge to one revisioned Documents SDK owner.
import { useEffect, useState } from 'react'
import type { AppDocument, AppSnapshot } from '../theorem/apps'
import { describeError } from '../theorem/client'
import { appArtifacts } from '../theorem/app-artifacts'
import { appCompute } from '../theorem/app-compute'
import { traceRecording } from '../theorem/app-traces'
import { contentDigest } from '../theorem/note-canonical'
import { BridgeDenied } from './bridge'
import type { AppDatabases, BridgeHost, StateCollections } from './bridge'
import { appStateCodec } from './state-codec'
import { StateReplica } from './state'

function collections(
  replica: StateReplica,
  saved: () => Promise<void>,
  owner: object = replica,
): StateCollections {
  return {
    owner,
    snapshot: (name) => replica.snapshot(name),
    set: async (name, id, value) => {
      replica.set(name, id, value)
      await saved()
    },
    delete: async (name, id) => {
      replica.delete(name, id)
      await saved()
    },
    subscribe: (name, listener) => replica.subscribe(name, listener),
  }
}

export function documentAppState(app: AppDocument) {
  const replica = new StateReplica(
    {
      load: async () => (await app.load()).canonical,
      push: (update) => app.pushState(update),
      subscribe: (onUpdate) =>
        app.subscribe(() => {
          const snapshot = app.getSnapshot()
          if (snapshot) onUpdate(snapshot.canonical)
        }),
    },
    appStateCodec,
  )
  return {
    state: collections(replica, () => app.flush(), app),
    ready: replica.ready,
    dispose: () => replica.dispose(),
  }
}

/**
 * An App document's state as a view holds it while mounted: the replica,
 * once it has read the document, or why it could not. Every view of one
 * document reads and saves the same collections through its one owner.
 */
export function useDocumentReplica(app: AppDocument | undefined): {
  state?: ReturnType<typeof documentAppState>
  error?: string
} {
  const [held, setHeld] = useState<{
    app: AppDocument
    state?: ReturnType<typeof documentAppState>
    error?: string
  }>()
  useEffect(() => {
    if (!app) return
    let active = true
    const replica = documentAppState(app)
    void replica.ready.then(
      () => {
        if (active) setHeld({ app, state: replica })
      },
      (failure: unknown) => {
        if (active) setHeld({ app, error: describeError(failure, 'document') })
      },
    )
    return () => {
      active = false
      replica.dispose()
    }
  }, [app])
  // A replica read for another document is not this one's.
  return held && held.app === app ? held : {}
}

/**
 * State for a pinned revision shown outside its live document: it starts from
 * `seed` (the saved document, when the revision is still current) and keeps
 * changes in this frame only. Nothing reaches the App's document.
 */
export function pinnedAppState(seed: Uint8Array | null) {
  const replica = new StateReplica(
    {
      load: async () => seed,
      push: async () => {},
      subscribe: () => () => {},
    },
    appStateCodec,
  )
  return {
    state: collections(replica, async () => {}),
    ready: replica.ready,
    dispose: () => replica.dispose(),
  }
}

/** An App's page read back as its only file, which it cannot change. */
function pinnedSource(html: string, documentId: string): BridgeHost['client'] {
  const source = new TextEncoder().encode(html)
  return {
    async read(path) {
      if (path !== 'index.html')
        throw new BridgeDenied('This App contains only index.html.')
      return { bytes: source, hash: await contentDigest(source) }
    },
    async tree() {
      return [
        {
          id: documentId,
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
  }
}

const noAgentRuns = async (): Promise<never> => {
  throw new BridgeDenied(
    'Agent blocks are not available inside a conversation App. Ask in the conversation to start work.',
  )
}

/**
 * The host for a pinned revision: its own source, no writes, no agent runs.
 * `db`, when given, is the App's databases opened for reading only.
 */
export function pinnedAppHost(
  html: string,
  documentId: string,
  state: StateCollections,
  db?: AppDatabases,
  revision?: Pick<AppSnapshot['revision'], 'position' | 'contentDigest'>,
): BridgeHost {
  const artifacts = revision
    ? appArtifacts({ documentId, revision })
    : undefined
  return {
    state,
    db,
    recording: traceRecording,
    compute: appCompute(),
    artifacts,
    client: pinnedSource(html, documentId),
    run: noAgentRuns,
  }
}

const notWhileChecked = async (): Promise<never> => {
  throw new BridgeDenied(
    'An App being checked has no server computations or recordings. They run when the App is opened.',
  )
}

/**
 * The host for an App being checked, which nobody has opened: its own source,
 * and the state and databases it is given, which the check keeps in memory.
 * It lends nothing of the person's account. Each thing it lends is named
 * here, so that what an opened App is given does not reach a check by default.
 */
export function checkedAppHost(
  html: string,
  state: StateCollections,
  db: AppDatabases,
): BridgeHost {
  return {
    state,
    db,
    recording: notWhileChecked,
    compute: { call: notWhileChecked, output: notWhileChecked },
    client: pinnedSource(html, 'check'),
    run: noAgentRuns,
  }
}

export function documentAppHost(
  app: AppDocument,
  snapshot: AppSnapshot,
  state: StateCollections,
  db?: AppDatabases,
): BridgeHost {
  const source = new TextEncoder().encode(snapshot.html)
  const artifacts = appArtifacts(snapshot)
  const onlySource = (path: string) => {
    if (path !== 'index.html')
      throw new Error(
        'This App contains only index.html; use declared state collections for saved data.',
      )
  }
  return {
    state,
    db,
    recording: traceRecording,
    compute: appCompute(),
    artifacts,
    client: {
      async read(path) {
        onlySource(path)
        return { bytes: source, hash: await contentDigest(source) }
      },
      async tree() {
        return [
          {
            id: app.documentId,
            path: 'index.html',
            kind: 'file' as const,
            size: source.length,
            mtimeMs: 0,
          },
        ]
      },
      async write(path, data) {
        onlySource(path)
        const html =
          typeof data === 'string' ? data : new TextDecoder().decode(data)
        const current = app.getSnapshot()
        await app.saveSource(
          html,
          current?.html === snapshot.html
            ? current.revision
            : snapshot.revision,
        )
        return { hash: await contentDigest(new TextEncoder().encode(html)) }
      },
    },
    run: async () => {
      throw new Error(
        'Agent blocks are not available inside a conversation App. Ask in the conversation to start work.',
      )
    },
  }
}
