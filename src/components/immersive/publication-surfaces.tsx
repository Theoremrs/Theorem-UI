// SOURCING: lib/immersive/surfaces (the C3 broker: grants, opaque epoch-scoped
// handles, strict params) and lib/blocks/presentation's exclusion mark, so a
// frame is told where the host's surfaces stand over it. React state for the
// mounted slots; nothing else.
//
// The host side of `theorem.immersive-surfaces/1` for a public publication.
// One broker per mounted frame, a new epoch for each new frame connection. The
// frame names slots and kinds; the host draws each mounted slot itself, over
// the frame, by its declared bounds. No element gets an id from a slot, and no
// handle, thread, branch or workspace id ever reaches the frame from here.
//
// There is no visitor or sign-in principal on this page yet (C4 is design
// only), so a conversation surface is a labelled placeholder that says so. It
// is never a stand-in chat.
import { useCallback, useMemo, useState } from 'react'
import type { CSSProperties } from 'react'
import { PRESENTATION_EXCLUSION } from '@/lib/blocks/presentation'
import { createSurfaceBroker } from '@/lib/immersive/surfaces'
import type {
  SurfaceBroker,
  SurfaceGrants,
  SurfaceKind,
  SurfaceSlot,
} from '@/lib/immersive/surfaces'

/**
 * What the bridge calls for `surfaces.declare/update/release`. It matches the
 * `surfaces` member BridgeHost takes (U4, lib/blocks/bridge.ts), written here
 * as its own type so this file does not depend on when that member lands.
 */
export type PublicationSurfacesHost = Pick<
  SurfaceBroker,
  'declare' | 'update' | 'release'
>

/** The broker for one publication, its bridge member and the slots mounted now. */
export function usePublicationSurfaces(grants: SurfaceGrants): {
  host: PublicationSurfacesHost
  slots: ReadonlyArray<SurfaceSlot>
  /** Starts a new epoch: call when a new frame connects. Every earlier handle stops resolving. */
  reconnect: () => void
} {
  const key = JSON.stringify(grants)
  const broker = useMemo(
    () =>
      createSurfaceBroker({
        grants: JSON.parse(key) as SurfaceGrants,
        epoch: 1,
      }),
    [key],
  )
  const [slots, setSlots] = useState<{
    broker: SurfaceBroker
    mounted: ReadonlyArray<SurfaceSlot>
  }>()
  const publish = useCallback(
    () => setSlots({ broker, mounted: broker.mounted() }),
    [broker],
  )
  const host = useMemo<PublicationSurfacesHost>(
    () => ({
      declare: (params) => {
        const outcome = broker.declare(params)
        publish()
        return outcome
      },
      update: (params) => {
        const outcome = broker.update(params)
        publish()
        return outcome
      },
      release: (params) => {
        const outcome = broker.release(params)
        publish()
        return outcome
      },
    }),
    [broker, publish],
  )
  const reconnect = useCallback(() => {
    broker.nextEpoch()
    publish()
  }, [broker, publish])
  return {
    host,
    slots: slots?.broker === broker ? slots.mounted : [],
    reconnect,
  }
}

const unitFraction = (value: number) =>
  `${Math.min(1, Math.max(0, value)) * 100}%`

/** Where a slot stands over the stage: `viewport` bounds are fractions of it, `px` are CSS pixels. */
export function slotStyle(slot: Pick<SurfaceSlot, 'bounds'>): CSSProperties {
  const { x, y, width, height, unit } = slot.bounds
  if (unit === 'viewport')
    return {
      left: unitFraction(x),
      top: unitFraction(y),
      width: unitFraction(width),
      height: unitFraction(height),
    }
  return { left: x, top: y, width, height }
}

const SURFACE_NAMES: Record<SurfaceKind, string> = {
  thread: 'Conversation',
  composer: 'Message composer',
  'xanadu-branch': 'Xanadu branch',
  'artifact-inspect': 'About this publication',
}

const CONVERSATION_KINDS: ReadonlyArray<SurfaceKind> = [
  'thread',
  'composer',
  'xanadu-branch',
]

/** Whether a kind needs a person's own conversation, which this page cannot hold yet. */
export const needsConversation = (kind: SurfaceKind) =>
  CONVERSATION_KINDS.includes(kind)

/** The publication's safe provenance, for the inspect surface and its accessible alternative. */
export type PublicationProvenance = {
  revision: string
  contentDigest: string
  runtime: { artifactRuntime: string; surfaces: string }
}

export function ProvenanceList({
  provenance,
}: {
  provenance: PublicationProvenance
}) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      <dt className="text-muted-foreground">Version</dt>
      <dd className="font-mono break-all">{provenance.revision}</dd>
      <dt className="text-muted-foreground">App digest</dt>
      <dd className="font-mono break-all">{provenance.contentDigest}</dd>
      <dt className="text-muted-foreground">Runtime</dt>
      <dd className="font-mono break-all">
        {provenance.runtime.artifactRuntime}, {provenance.runtime.surfaces}
      </dd>
    </dl>
  )
}

function SlotContent({
  kind,
  provenance,
}: {
  kind: SurfaceKind
  provenance: PublicationProvenance
}) {
  if (needsConversation(kind))
    return (
      <p className="text-sm">
        Conversations are not available on this page yet. Visitor and sign-in
        sessions are not enabled here, so nothing you type would be kept or
        answered.
      </p>
    )
  return <ProvenanceList provenance={provenance} />
}

/** The host's own regions for the mounted slots, over the stage. */
export function SurfaceOverlay({
  slots,
  provenance,
}: {
  slots: ReadonlyArray<SurfaceSlot>
  provenance: PublicationProvenance
}) {
  if (slots.length === 0) return null
  return (
    <div className="pointer-events-none absolute inset-0">
      {slots.map((slot) => (
        <section
          key={slot.handle}
          aria-label={SURFACE_NAMES[slot.kind]}
          data-surface-kind={slot.kind}
          data-surface-name={slot.name}
          {...{ [PRESENTATION_EXCLUSION]: '' }}
          style={slotStyle(slot)}
          className="pointer-events-auto absolute flex flex-col gap-2 overflow-auto rounded-lg border border-border bg-background/95 p-3 text-foreground shadow-sm"
        >
          <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {SURFACE_NAMES[slot.kind]}
          </h2>
          <SlotContent kind={slot.kind} provenance={provenance} />
        </section>
      ))}
    </div>
  )
}
