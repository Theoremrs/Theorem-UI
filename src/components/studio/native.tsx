// SOURCING: lib/studio/native.ts, one session per native document. The picture is
// the engine's own render, by its bytes' digest; the buttons are the app's.
import { useState } from 'react'
import { useStore } from 'zustand'
import { Button } from '@/components/ui/button'
import { bytesUrl } from '@/lib/studio/graphene'
import type { Control } from '@/lib/studio/contract'
import type { Native } from '@/lib/studio/native'

export const DRAWINGS_OFF = 'Artwork controls are off in Settings.'

/** The document's picture: the accepted one, or the look being tried, which says so. */
export function Artwork({ native, label }: { native?: Native; label: string }) {
  if (!native) return <p className="w-full py-6 text-center text-xs text-ink-muted">{DRAWINGS_OFF}</p>
  return <Picture native={native} label={label} />
}

function Picture({ native, label }: { native: Native; label: string }) {
  const { render, look, stale, problem, status, source } = useStore(native.store)
  const [lost, setLost] = useState<string>()
  const shown = look?.render ?? render
  const file = source && (
    <a href={bytesUrl(source)} download={`${label}.graphite`} className="text-link underline underline-offset-2">
      Download the drawing
    </a>
  )
  if (!shown)
    return (
      <p role={problem ? 'alert' : 'status'} className="w-full py-6 text-center text-xs text-ink-muted">
        {problem ?? 'Opening the drawing…'} {file}
      </p>
    )
  return (
    <figure
      className="flex w-full min-w-0 flex-col gap-1"
      data-digest={shown.digest}
      data-rasterizer={shown.rasterizer}
      data-look={look ? '' : undefined}
      data-stale={stale ? '' : undefined}
    >
      {/* The last picture stays until the next one is ready to show. */}
      <img
        src={bytesUrl(shown.digest)}
        alt={label}
        width={shown.width}
        height={shown.height}
        decoding="async"
        onError={() => setLost(shown.digest)}
        className="h-auto w-full rounded-md"
      />
      <figcaption className="min-h-4 text-xs text-ink-muted">
        {lost === shown.digest
          ? 'The picture could not be loaded.'
          : look
            ? 'Not applied yet'
            : status === 'looking'
              ? 'Drawing…'
              : (stale ?? '')}{' '}
        {file}
      </figcaption>
    </figure>
  )
}

const said = (value: unknown): string =>
  typeof value === 'number'
    ? String(Number(value.toPrecision(6)))
    : Array.isArray(value)
      ? value.map(said).join(', ')
      : value === true
        ? 'on'
        : value === false
          ? 'off'
          : String(value)

/** What is being tried on a document, and the ways to keep it, drop it or take it back. */
export function NativeBar({
  native,
  controls,
  labelOf,
  disabled,
}: {
  native: Native
  controls: ReadonlyArray<Control>
  labelOf: (control: string) => string
  disabled: boolean
}) {
  const { look, status, problem, moved, before, drafts } = useStore(native.store)
  const busy = disabled || status !== 'ready'
  const trying = Object.keys(drafts).length > 0
  const named = (nodeId: string, inputIndex: number, name: string) => {
    const own = controls.find(({ target }) => target.kind === 'nativeInput' && target.nodeId === nodeId && target.inputIndex === inputIndex)
    return own ? labelOf(own.id) : name
  }
  if (!trying && !problem && !before && status !== 'restoring') return null
  return (
    <div
      role="group"
      aria-label="Changes to the drawing"
      className="mx-4 mb-4 flex flex-wrap items-center gap-2 border-t border-separator pt-3 text-xs text-ink"
    >
      <div className="min-w-40 flex-1" role={problem ? 'alert' : 'status'}>
        {problem ? (
          <p>
            {problem}
            {trying && ' Your values are kept here.'}
          </p>
        ) : look ? (
          <ul>
            {look.changes.map((one) => (
              <li key={`${one.nodeId}/${one.inputIndex}`}>
                {named(one.nodeId, one.inputIndex, one.name)}: {said(one.before)} to {said(one.after)}
              </li>
            ))}
          </ul>
        ) : status === 'applying' ? (
          'Applying…'
        ) : status === 'restoring' ? (
          'Restoring…'
        ) : trying ? (
          'Drawing…'
        ) : (
          'Applied to the drawing.'
        )}
      </div>
      {trying && (
        <Button size="sm" variant="ghost" disabled={disabled || status === 'applying'} onClick={native.discard}>
          Discard
        </Button>
      )}
      {moved ? (
        <Button size="sm" disabled={busy} onClick={() => void native.open()}>
          Show it as it is now
        </Button>
      ) : problem ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void native.retry()}>
          Try again
        </Button>
      ) : trying ? (
        <Button size="sm" disabled={busy || !look} onClick={() => void native.apply()}>
          Apply
        </Button>
      ) : (
        before && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void native.restore()}>
            Restore the one before
          </Button>
        )
      )}
    </div>
  )
}
