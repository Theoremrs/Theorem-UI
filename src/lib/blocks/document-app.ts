// SOURCING: loro-crdt through StateReplica (state collections) and the existing sandbox bridge; no library models an App document's bridge host
// Adapt the existing sandbox bridge to one revisioned Documents SDK owner.
import { useEffect, useState } from 'react'
import type { AppDocument, AppSnapshot } from '../theorem/apps'
import { describeError } from '../theorem/client'
import { appArtifacts } from '../theorem/app-artifacts'
import { appCompute } from '../theorem/app-compute'
import { traceRecording } from '../theorem/app-traces'
import { contentDigest } from '../theorem/note-canonical'
import type { AppDatabases, BridgeHost, StateCollections } from './bridge'
import { pinnedSourceHost, stateCollections } from './pinned-source'
import { StateReplica } from './state'

// The session-free half of a pinned revision lives in pinned-source.ts, so a
// page with no signed-in session can run it; it is re-exported here for the
// callers that already read it from this module.
export { pinnedAppState } from './pinned-source'

const collections = stateCollections

export function documentAppState(app: AppDocument) {
  const replica = new StateReplica({
    load: async () => (await app.load()).canonical,
    push: (update) => app.pushState(update),
    subscribe: (onUpdate) =>
      app.subscribe(() => {
        const snapshot = app.getSnapshot()
        if (snapshot) onUpdate(snapshot.canonical)
      }),
  })
  return {
    state: collections(replica, () => app.flush()),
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
    ...pinnedSourceHost(html, documentId, state),
    db,
    recording: traceRecording,
    compute: appCompute(),
    artifacts,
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
