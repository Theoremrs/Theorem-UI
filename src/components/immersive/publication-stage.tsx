// SOURCING: the existing App runtime pieces, reused as they are: the hosted
// App page (artifacts/hosted-page), BlockFrame (an opaque-origin sandboxed
// frame, LIMITED_SANDBOX: scripts only, no `allow` features, a blob URL, no referrer, one
// MessagePort bridge), the pinned revision's session-free host
// (lib/blocks/pinned-source: its own source, read-only, no runs) and
// followTheme. Additions: the `surfaces` member, served by this publication's
// broker (publication-surfaces); the `immersiveEvents` member, the page's log
// of what its host adapter sealed (immersive/event-log, host-events); App state
// kept as the presentation checkpoint (immersive/presentation-checkpoint); and
// the live workspace (publication-workspace), loaded on demand.
//
// Browser only: the route renders it after hydration. The server render is the
// fallback text, which stays on the page below the stage.
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { createPortal } from 'react-dom'
import type { Part } from '@/lib/patch/part'
import { useHostedPage } from '@/components/artifacts/hosted-page'
import {
  BlockFrame,
  detectExplicitReadinessPolicy,
} from '@/components/blocks/block-frame'
import type { BridgeHost } from '@/lib/blocks/bridge'
import type { FrameConnection } from '@/lib/blocks/executor'
import { followTheme } from '@/lib/blocks/hosted-app'
import { pinnedSourceHost } from '@/lib/blocks/pinned-source'
import { createImmersiveEventLog } from '@/lib/immersive/event-log'
import { createHostEventAdapter } from '@/lib/immersive/host-events'
import {
  checkpointAppState,
  checkpointKey,
} from '@/lib/immersive/presentation-checkpoint'
import { brokerGrants } from '@/lib/theorem/immersive-publication'
import type { PublicProjection } from '@/lib/theorem/immersive-publication'
import { SurfaceOverlay, usePublicationSurfaces } from './publication-surfaces'
import type {
  PublicationProvenance,
  PublicationSurfacesHost,
} from './publication-surfaces'
import { StudySession } from './study-session'
import { studyEntry } from '@/lib/immersive/study-entry'
import { draftChannel, DraftContext } from './publication-draft'
import { FALLBACK_ID } from './publication-fallback'

// The thread, composer and Xanadu workspace load only on a page that shows them.
const PublicationWorkspace = lazy(() => import('./publication-workspace'))
const PublicationCadPart = lazy(() =>
  import('./publication-cad-part').then((module) => ({
    default: module.PublicationCadPart,
  })),
)

/** One part the publication's own page carries, by name, on the host's kernel. */
function PublicationPart({
  source,
  name,
  storageKey,
}: {
  source: string
  name: string
  storageKey: string
}) {
  const [part, setPart] = useState<Part | null | undefined>(undefined)
  useEffect(() => {
    let current = true
    void import('./publication-cad-part').then(({ readPublicationPart }) => {
      if (current) setPart(readPublicationPart(source, name) ?? null)
    })
    return () => {
      current = false
    }
  }, [source, name])
  if (part === undefined) return null
  if (part === null)
    return (
      <p role="note" className="p-3 text-xs text-ink-muted">
        This page asked for a part named “{name}” that it does not carry.
      </p>
    )
  return (
    <Suspense fallback={null}>
      <PublicationCadPart
        part={part}
        storageKey={storageKey}
        title={`The ${name}: a CADrs part you can change`}
      />
    </Suspense>
  )
}

/**
 * The publication's art direction, while it is shown: Theorem's light warm
 * neutral palette (ember), which the landing's gallery white is drawn to. The
 * palette's tokens resolve at the root, so it is set there, and the visitor's
 * own palette and mode come back when the page goes.
 */
function usePublicationPalette() {
  useEffect(() => {
    const root = document.documentElement
    const palette = root.dataset.palette
    const dark = root.classList.contains('dark')
    root.dataset.palette = 'ember'
    root.classList.remove('dark')
    return () => {
      if (palette === undefined) delete root.dataset.palette
      else root.dataset.palette = palette
      if (dark) root.classList.add('dark')
    }
  }, [])
}

/** App state for one revision: the presentation checkpoint this browser keeps for it. */
function useFrameState(slug: string, revision: string, study: boolean) {
  const [held, setHeld] = useState<{
    revision: string
    state: ReturnType<typeof checkpointAppState> & { study?: StudySession }
  }>()
  useEffect(() => {
    const kept = checkpointAppState(
      checkpointKey(slug, revision),
      study ? null : undefined,
    )
    const session = study
      ? new StudySession(slug, revision, kept.state)
      : undefined
    let active = true
    void kept.ready.then(async () => {
      if (!active) return
      if (session) {
        await session.open()
        if (!active) return
        const last = history.state?.observatory
        const hash =
          window.location.hash ||
          (last?.revision === revision &&
          last.slug === slug &&
          typeof last.hash === 'string'
            ? last.hash
            : '')
        const entry = studyEntry(hash)
        const previous = kept.state.snapshot('landing')
        if (
          (entry || hash.startsWith('#study=')) &&
          !previous.study &&
          !previous.scene
        ) {
          await kept.state.set('landing', 'entry', entry ?? 'unsupported')
        }
        if (active && entry && window.location.hash === hash)
          history.replaceState(
            { ...history.state, observatory: { hash, revision, slug } },
            '',
            location.pathname + location.search,
          )
      }
      if (active) setHeld({ revision, state: { ...kept, study: session } })
    })
    return () => {
      active = false
      session?.dispose()
      kept.dispose()
    }
  }, [slug, revision, study])
  return held?.revision === revision ? held.state : undefined
}

/** One adapter and one log per revision shown: the scene events this page has sealed. */
function useSceneEvents(revision: string) {
  return useMemo(() => {
    void revision
    const adapter = createHostEventAdapter()
    return { adapter, log: createImmersiveEventLog(adapter.workspace) }
  }, [revision])
}

/**
 * Whether a pointer that went down on a host surface is still held: while it
 * is, the frame takes no pointer events, so a drag from the conversation to
 * "Expand here" crosses the App without the App swallowing it.
 */
function usePointerHeldOnHost() {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!held) return
    const release = () => setHeld(false)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
    }
  }, [held])
  return [held, () => setHeld(true)] as const
}

const NAV_ACTION =
  'rounded-full px-2.5 py-1 text-xs text-ink-muted motion-safe:transition-colors hover:bg-[var(--surface-composer)]/90 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/** The publication's App, full page, with the host's surfaces over it. */
export function PublicationStage({
  projection,
}: {
  projection: PublicProjection
}) {
  const [room, setRoom] = useState<HTMLElement | null>(null)
  const frameBox = useRef<HTMLDivElement>(null)
  const source = projection.artifact.source
  usePublicationPalette()
  // Bytes that are not the ones Theorem recorded for this revision never run:
  // the page checks the source's digest before it builds anything.
  const page = useHostedPage(source, projection.artifact.sourceDigest)
  const study =
    (['join', 'theorem', 'theorem-landing'].includes(projection.slug) ||
      (import.meta.env.DEV && projection.slug === 'landing-preview')) &&
    source.includes('<meta name="theorem-study" content="v1">')
  const state = useFrameState(projection.slug, projection.revision, study)
  const channel = useMemo(
    () => draftChannel(study ? state?.state : undefined, state?.study),
    [state, study],
  )
  useEffect(() => channel.watch(), [channel])
  const scene = useSceneEvents(projection.revision)
  const grants = useMemo(() => brokerGrants(projection), [projection])
  const surfaces = usePublicationSurfaces(grants)
  const host = useMemo(() => {
    if (!state) return undefined
    // BridgeHost's `surfaces` member (lib/blocks/bridge.ts) serves the frame's
    // surfaces.declare/update/release from this broker; `immersiveEvents`
    // lends the frame this page's scene events for its workspace only.
    const lent: BridgeHost & { surfaces: PublicationSurfacesHost } = {
      ...pinnedSourceHost(
        source,
        `publication:${projection.revision}`,
        state.state,
      ),
      surfaces: surfaces.host,
      immersiveEvents: scene.log.source,
    }
    return lent
  }, [source, projection.revision, state, surfaces.host, scene.log])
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
  const [slotElements, setSlotElements] = useState<
    Readonly<Record<string, HTMLElement | null>>
  >({})
  // A region's ref is told null and then the element again whenever its ref
  // callback is remade; only the element is kept, and a slot's region leaves
  // with the slot (below), so that churn never changes state.
  const onSlotElement = useCallback(
    (name: string, element: HTMLElement | null) => {
      if (element)
        setSlotElements((known) =>
          known[name] === element ? known : { ...known, [name]: element },
        )
    },
    [],
  )
  const elementOf = (kind: string) => {
    const slot = surfaces.slots.find((one) => one.kind === kind)
    const element = slot ? slotElements[slot.name] : undefined
    return element?.isConnected ? element : null
  }
  const [pointerHeld, holdPointer] = usePointerHeldOnHost()
  const failure = page.error
  const returnTo =
    typeof window === 'undefined'
      ? `/p/${projection.slug}`
      : window.location.pathname + window.location.search
  // Focus enters the frame only when the person asks.
  const enter = () => frameBox.current?.querySelector('iframe')?.focus()
  return (
    <DraftContext.Provider value={channel}>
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
          <div
            ref={frameBox}
            className="h-full w-full"
            style={pointerHeld ? { pointerEvents: 'none' } : undefined}
          >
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
        <div onPointerDownCapture={holdPointer} className="contents">
          <SurfaceOverlay
            slots={surfaces.slots}
            provenance={provenance}
            live
            onSlotElement={onSlotElement}
          />
        </div>
        {/* The live workspace mounts only over an App that runs: its slots are
          where the App asked for them. */}
        {page.src && host && !failure && (
          <Suspense fallback={null}>
            <PublicationWorkspace
              slug={projection.slug}
              threadElement={elementOf('thread')}
              composerElement={elementOf('composer')}
              branchElement={elementOf('xanadu-branch')}
              adapter={scene.adapter}
              log={scene.log}
              returnTo={returnTo}
            />
          </Suspense>
        )}
        {/* Each part the App placed, run on the host's CADrs kernel. */}
        {surfaces.slots.map((slot) => {
          const element = slotElements[slot.name]
          if (slot.kind !== 'cad-part' || !slot.part || !element?.isConnected)
            return null
          return createPortal(
            <PublicationPart
              key={slot.name}
              source={source}
              name={slot.part}
              storageKey={`theorem:publication-part:${projection.slug}:${slot.part}`}
            />,
            element,
            slot.name,
          )
        })}
        <nav
          aria-label="Publication"
          data-runtime-exclusion=""
          className="absolute top-1.5 right-2 flex items-center gap-1 whitespace-nowrap max-sm:gap-0 max-sm:[&>*]:px-1.5 max-sm:[&>*]:text-[11px]"
        >
          {page.src && host && !failure && (
            <button
              type="button"
              onClick={enter}
              className={
                NAV_ACTION +
                (study ? ' max-sm:sr-only max-sm:focus:not-sr-only' : '')
              }
            >
              Interact
            </button>
          )}
          {state?.study && (
            <StudySave session={state.study} returnTo={returnTo} />
          )}
          <a href={`#${FALLBACK_ID}`} className={NAV_ACTION}>
            Text version
          </a>
          <a
            href={
              state?.study?.account
                ? '/'
                : `/login?${new URLSearchParams({ returnTo })}`
            }
            className={
              NAV_ACTION +
              (study ? ' max-sm:sr-only max-sm:focus:not-sr-only' : '')
            }
          >
            {state?.study?.account ? 'Workspace' : 'Sign in'}
          </a>
        </nav>
      </section>
    </DraftContext.Provider>
  )
}

function StudySave({
  session,
  returnTo,
}: {
  session: StudySession
  returnTo: string
}) {
  const status = useSyncExternalStore(session.subscribe, session.snapshot)
  const [problem, setProblem] = useState(false)
  const keep = async () => {
    setProblem(false)
    if (status === 'Restore failed') {
      location.reload()
      return
    }
    try {
      await session.save()
      const response = await fetch('/api/guest/v1/session', {
        cache: 'no-store',
      })
      if (!response.ok) throw Error()
      const { signedIn, guest } = await response.json()
      if (signedIn) return
      if (!guest || guest.budget.heldMicros > 0) throw Error()
      location.assign('/login?' + new URLSearchParams({ returnTo }))
    } catch {
      setProblem(true)
    }
  }
  return (
    <button
      type="button"
      disabled={status === 'Saving…'}
      onClick={keep}
      className={NAV_ACTION}
      title={status}
    >
      {problem ? (
        'Not kept · Retry'
      ) : status === 'Restore failed' ? (
        'Restore failed · Reload'
      ) : status === 'Saved' ? (
        session.account ? (
          'Saved'
        ) : (
          'Saved · Keep'
        )
      ) : status === 'Save failed' ? (
        'Save failed · Retry'
      ) : status === 'Saving…' ? (
        status
      ) : (
        <>
          <span className="max-sm:hidden">On this device · </span>Keep this
          study
        </>
      )}
    </button>
  )
}
