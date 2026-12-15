// SOURCING: TanStack Router's ClientOnly (the stage exists only after
// hydration; the server render is the fallback text) and the C2 public read
// (lib/theorem/immersive-publication). The page of one immersive publication,
// outside the signed-in shell: no session, no sign-in gate, nothing of the app.
//
// A visitor stays on the revision they loaded. Its address carries
// `?revision=`, so a reload or a shared link opens the same one; a newer active
// revision is offered by an explicit action and never swapped in.
import { ClientOnly } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  readPublicProjection,
  revisionOffer,
  runtimeSupport,
} from '@/lib/theorem/immersive-publication'
import type { PublicationLoad } from '@/lib/immersive/public-load'
import {
  FALLBACK_ID,
  PublicationFallback,
  PublicationUnavailable,
} from './publication-fallback'
import { PublicationStage } from './publication-stage'

const SKIP_LINK =
  'sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:shadow-md focus:outline-2 focus:outline-ring'

const ACTION =
  'rounded-md border border-border bg-background px-3 py-1.5 text-sm shadow-sm motion-safe:transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/**
 * The active revision, read again when the page is shown again, as an offer:
 * the newer revision's id, or null while the loaded one is current.
 */
export function useNewerRevision(
  slug: string,
  loaded: string,
  read: typeof readPublicProjection = readPublicProjection,
): string | null {
  const [offer, setOffer] = useState<{
    loaded: string
    revision: string | null
  }>()
  useEffect(() => {
    let active = true
    const check = () => {
      if (document.visibilityState === 'hidden') return
      void read(slug).then((current) => {
        if (active)
          setOffer({ loaded, revision: revisionOffer(loaded, current) })
      })
    }
    check()
    document.addEventListener('visibilitychange', check)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', check)
    }
  }, [slug, loaded, read])
  return offer?.loaded === loaded ? offer.revision : null
}

/** "A new version is available", with the action that opens it. */
export function NewVersionOffer({
  revision,
  onOpen,
  onDismiss,
}: {
  revision: string
  onOpen: (revision: string) => void
  onDismiss: () => void
}) {
  return (
    <div
      role="status"
      data-runtime-exclusion=""
      className="fixed inset-x-3 top-3 z-40 mx-auto flex max-w-xl flex-wrap items-center gap-3 rounded-lg border border-border bg-background/95 px-4 py-3 text-sm text-foreground shadow-md"
    >
      <span className="flex-1">A new version is available.</span>
      <button type="button" className={ACTION} onClick={() => onOpen(revision)}>
        Open the new version
      </button>
      <button type="button" className={ACTION} onClick={onDismiss}>
        Stay on this version
      </button>
    </div>
  )
}

/** Keeps the address on the revision shown, without loading anything again. */
function usePinnedAddress(
  revision: string,
  requested: string | undefined,
  pin: (revision: string) => void,
) {
  useEffect(() => {
    if (requested !== revision) pin(revision)
  }, [revision, requested, pin])
}

function ReadyPage({
  load,
  onPin,
  onOpenRevision,
}: {
  load: Extract<PublicationLoad, { state: 'ready' }>
  onPin: (revision: string) => void
  onOpenRevision: (revision: string) => void
}) {
  const { projection } = load
  usePinnedAddress(projection.revision, load.requested, onPin)
  const newer = useNewerRevision(load.slug, projection.revision)
  const [dismissed, setDismissed] = useState<string>()
  const support = runtimeSupport(projection)
  const notice: ReactNode = support.supported ? undefined : (
    <p
      role="note"
      className="mt-6 rounded-md border border-border px-3 py-2 text-sm"
    >
      The interactive version needs a runtime this site does not have (
      {support.missing.join(', ')}), so only its text is shown.
    </p>
  )
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <a href={`#${FALLBACK_ID}`} className={SKIP_LINK}>
        Skip to the text version
      </a>
      {support.supported && (
        <ClientOnly fallback={null}>
          <PublicationStage projection={projection} />
        </ClientOnly>
      )}
      {newer && newer !== dismissed && (
        <NewVersionOffer
          revision={newer}
          onOpen={onOpenRevision}
          onDismiss={() => setDismissed(newer)}
        />
      )}
      <main>
        <PublicationFallback
          title={projection.title}
          description={projection.description}
          text={projection.fallback.text}
          revision={projection.revision}
          notice={notice}
        />
      </main>
    </div>
  )
}

/** One publication's page, in whatever state its read left it. */
export function PublicationPage({
  load,
  onPin,
  onOpenRevision,
  currentHref,
}: {
  load: PublicationLoad
  /** Puts `revision` in the address in place, loading nothing. */
  onPin: (revision: string) => void
  /** Opens `revision`: the person asked for it. */
  onOpenRevision: (revision: string) => void
  /** The active revision's address, for a pinned one that is gone. */
  currentHref: string
}) {
  if (load.state === 'ready')
    return (
      <ReadyPage load={load} onPin={onPin} onOpenRevision={onOpenRevision} />
    )
  if (load.state === 'missing')
    return load.requested ? (
      <PublicationUnavailable title="This version is not available">
        <p>
          This version of the publication was never published here, or it is no
          longer offered.{' '}
          <a
            href={currentHref}
            className="text-link underline underline-offset-2"
          >
            Open the current version
          </a>
        </p>
      </PublicationUnavailable>
    ) : (
      <PublicationUnavailable title="Nothing is published here">
        <p>There is no publication at this address.</p>
      </PublicationUnavailable>
    )
  return (
    <PublicationUnavailable title="This publication could not be loaded">
      <p>{load.reason}</p>
      <p className="mt-3">
        <a href="" className="text-link underline underline-offset-2">
          Try again
        </a>
      </p>
    </PublicationUnavailable>
  )
}
