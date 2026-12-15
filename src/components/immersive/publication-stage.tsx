// SOURCING: the existing App runtime pieces, reused as they are: the hosted
// App page (artifacts/hosted-page), BlockFrame (an opaque-origin sandboxed
// frame, LIMITED_SANDBOX: scripts only, no `allow` features, a blob URL, no referrer, one
// MessagePort bridge), the pinned revision's session-free host
// (lib/blocks/pinned-source: its own source, read-only, state kept in the
// frame, no runs) and followTheme. The only addition is the `surfaces` member,
// served by this publication's broker (publication-surfaces).
//
// Browser only: the route renders it after hydration. The server render is the
// fallback text, which stays on the page below the stage.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useHostedPage } from '@/components/artifacts/hosted-page'
import {
  BlockFrame,
  detectExplicitReadinessPolicy,
} from '@/components/blocks/block-frame'
import type { BridgeHost } from '@/lib/blocks/bridge'
import type { FrameConnection } from '@/lib/blocks/executor'
import { followTheme } from '@/lib/blocks/hosted-app'
import { pinnedAppState, pinnedSourceHost } from '@/lib/blocks/pinned-source'
import { brokerGrants } from '@/lib/theorem/immersive-publication'
import type { PublicProjection } from '@/lib/theorem/immersive-publication'
import { SurfaceOverlay, usePublicationSurfaces } from './publication-surfaces'
import type {
  PublicationProvenance,
  PublicationSurfacesHost,
} from './publication-surfaces'
import { FALLBACK_ID } from './publication-fallback'

/** In-frame state for one revision: it starts empty and never leaves the frame. */
function useFrameState(revision: string) {
  const [held, setHeld] = useState<{
    revision: string
    state: ReturnType<typeof pinnedAppState>
  }>()
  useEffect(() => {
    const pinned = pinnedAppState(null)
    let active = true
    void pinned.ready.then(() => {
      if (active) setHeld({ revision, state: pinned })
    })
    return () => {
      active = false
      pinned.dispose()
    }
  }, [revision])
  return held?.revision === revision ? held.state : undefined
}

/** The publication's App, full page, with the host's surfaces over it. */
export function PublicationStage({
  projection,
}: {
  projection: PublicProjection
}) {
  const [room, setRoom] = useState<HTMLElement | null>(null)
  const frameBox = useRef<HTMLDivElement>(null)
  const source = projection.artifact.source
  // Bytes that are not the ones Theorem recorded for this revision never run:
  // the page checks the source's digest before it builds anything.
  const page = useHostedPage(source, projection.artifact.sourceDigest)
  const state = useFrameState(projection.revision)
  const grants = useMemo(() => brokerGrants(projection), [projection])
  const surfaces = usePublicationSurfaces(grants)
  const host = useMemo(() => {
    if (!state) return undefined
    // BridgeHost's `surfaces` member (lib/blocks/bridge.ts) serves the frame's
    // surfaces.declare/update/release from this broker. The intersection keeps
    // this compiling on a bridge without that member, which then serves none.
    const lent: BridgeHost & { surfaces: PublicationSurfacesHost } = {
      ...pinnedSourceHost(
        source,
        `publication:${projection.revision}`,
        state.state,
      ),
      surfaces: surfaces.host,
    }
    return lent
  }, [source, projection.revision, state, surfaces.host])
  const { reconnect } = surfaces
  const onConnection = useCallback(
    (connection: FrameConnection) => {
      // A new frame is a new epoch: handles the last one held stop resolving.
      reconnect()
      return followTheme(connection)
    },
    [reconnect],
  )
  const readinessPolicy = useMemo(
    () => detectExplicitReadinessPolicy(source),
    [source],
  )
  const presentation = useMemo(
    () => ({ mode: 'expanded' as const, room }),
    [room],
  )
  const provenance: PublicationProvenance = {
    revision: projection.revision,
    contentDigest: projection.artifact.contentDigest,
    runtime: projection.runtime,
  }
  const failure = page.error
  // Focus enters the frame only when the person asks.
  const enter = () => frameBox.current?.querySelector('iframe')?.focus()
  return (
    <section
      ref={setRoom}
      aria-label={`${projection.title}, interactive version`}
      className="relative h-dvh w-full overflow-hidden bg-background"
    >
      {failure ? (
        <p role="alert" className="p-6 text-sm">
          The interactive version could not start here: {failure} The text
          version is below.
        </p>
      ) : !page.src || !host ? (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          Starting the interactive version…
        </p>
      ) : (
        <div ref={frameBox} className="h-full w-full">
          <BlockFrame
            src={page.src}
            host={host}
            // A publisher's code on a visitor's screen gets scripts and
            // nothing else: no `allow` features (a permission the person
            // granted this origin for their own Apps never reaches it), no
            // popups, forms or top navigation.
            limited
            title={projection.title}
            presentation={presentation}
            readinessPolicy={readinessPolicy}
            onConnection={onConnection}
            className="h-full"
          />
        </div>
      )}
      <SurfaceOverlay slots={surfaces.slots} provenance={provenance} />
      <nav
        aria-label="Publication"
        data-runtime-exclusion=""
        className="absolute right-3 bottom-3 flex gap-2"
      >
        {page.src && host && !failure && (
          <button
            type="button"
            onClick={enter}
            className="rounded-md border border-border bg-background/90 px-3 py-1.5 text-sm shadow-sm motion-safe:transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Interact
          </button>
        )}
        <a
          href={`#${FALLBACK_ID}`}
          className="rounded-md border border-border bg-background/90 px-3 py-1.5 text-sm shadow-sm motion-safe:transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Read the text version
        </a>
      </nav>
    </section>
  )
}
