// SOURCING: lib/program/media-api (react-query over Theorem's mixed artifact and media
// routes), components/program/media-image for the authenticated bytes, lib/program/reuse,
// the artifact panel's own store to open the larger view, coss Input and ui Button. An edit
// binds a stored asset to a slot: a new revision of the artifact, never a new generation.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useContext, useState } from 'react'
import { Input } from '@/components/coss/input'
import { useOpenMode } from '@/components/shell/modes'
import type { RendererProps } from './artifact-registry'
import { ArtifactPlacement, useArtifactView } from './artifact-view'
import { ImageFileButton, MediaImage } from '@/components/program/media-image'
import { Button } from '@/components/ui/button'
import {
  bindSlot,
  mixedKey,
  uploadImage,
  useMixedArtifact,
} from '@/lib/program/media-api'
import type { MixedArtifact, MixedSlot } from '@/lib/program/media-api'
import { useReuseImage } from '@/lib/program/reuse'
import { describeError } from '@/lib/theorem/client'

function Failure({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="text-xs text-destructive">
      {describeError(error)}
    </p>
  ) : null
}

function Slot({ artifactId, slot }: { artifactId: string; slot: MixedSlot }) {
  const client = useQueryClient()
  const [another, setAnother] = useState('')
  const adopt = (artifact: MixedArtifact) =>
    client.setQueryData(mixedKey(artifactId), artifact)
  const replace = useMutation({
    mutationFn: async (file: File) =>
      bindSlot(artifactId, slot.slotId, (await uploadImage(file)).assetId),
    onSuccess: adopt,
  })
  const place = useMutation({
    mutationFn: (target: string) => bindSlot(artifactId, target, slot.assetId),
    onSuccess: (artifact) => {
      adopt(artifact)
      setAnother('')
    },
  })
  const reuse = useReuseImage()
  return (
    <li className="flex flex-col gap-2">
      <p className="text-xs font-medium text-ink">{slot.slotId}</p>
      <MediaImage
        assetId={slot.assetId}
        alt={slot.prompt || `Image in slot ${slot.slotId}`}
      />
      <div className="flex flex-wrap items-center gap-1">
        <ImageFileButton
          label={`Replace the image in ${slot.slotId}`}
          text="Replace image"
          disabled={replace.isPending}
          onPick={(file) => replace.mutate(file)}
        />
        <Button
          size="xs"
          variant="ghost"
          disabled={reuse.isPending}
          onClick={() => reuse.mutate(slot.assetId)}
        >
          Use as input
        </Button>
      </div>
      <form
        className="flex items-center gap-1"
        onSubmit={(event) => {
          event.preventDefault()
          if (another.trim()) place.mutate(another.trim())
        }}
      >
        <Input
          size="sm"
          aria-label={`Name of another slot for the image in ${slot.slotId}`}
          placeholder="Another slot"
          value={another}
          onChange={(event) => setAnother(event.target.value)}
        />
        <Button
          type="submit"
          size="xs"
          variant="outline"
          disabled={!another.trim() || place.isPending}
        >
          Place there too
        </Button>
      </form>
      <Failure error={replace.error ?? place.error ?? reuse.error} />
    </li>
  )
}

/** The editable print: its current revision, read from Theorem, with its slots. */
export function MixedArtifactEditor({ artifactId }: { artifactId: string }) {
  const artifact = useMixedArtifact(artifactId)
  if (artifact.error)
    return (
      <div role="alert" className="flex flex-col items-start gap-2 text-sm">
        <p className="text-destructive">
          Could not open this artifact. {describeError(artifact.error)}
        </p>
        <Button size="xs" variant="outline" onClick={() => artifact.refetch()}>
          Try again
        </Button>
      </div>
    )
  const found = artifact.data
  if (!found)
    return (
      <p role="status" className="text-sm text-ink-faint">
        Opening the artifact
      </p>
    )
  const slots = Object.values(found.mediaSlots)
  return (
    <div data-slot="mixed-artifact" className="flex flex-col gap-3">
      <header className="flex items-baseline justify-between gap-2">
        <h4 className="min-w-0 truncate text-sm font-medium text-ink">
          {found.title}
        </h4>
        <span className="shrink-0 text-xs text-ink-faint">
          Revision {found.revision}
        </span>
      </header>
      {slots.length === 0 && (
        <p className="text-xs text-ink-muted">No image is placed yet.</p>
      )}
      <ul className="flex flex-col gap-3">
        {slots.map((slot) => (
          <Slot key={slot.slotId} artifactId={artifactId} slot={slot} />
        ))}
      </ul>
    </div>
  )
}

/** The reply's own card: the artifact's images as they are now, and Edit. */
export function MixedArtifactReply({ artifact, latest }: RendererProps) {
  const found = useMixedArtifact(artifact.artifactId)
  const inline = useContext(ArtifactPlacement) === 'inline'
  const openMode = useOpenMode()
  const edit = () => {
    useArtifactView
      .getState()
      .open(artifact.artifactId, latest ? undefined : artifact.revision)
    // The dock is chat's; from a page the larger view is there.
    if (inline) void openMode('chat')
  }
  return (
    <div
      data-slot="mixed-artifact-card"
      className="my-3 flex w-full max-w-md flex-col gap-2 rounded-artifact border border-separator bg-artifact p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-sm font-medium">{artifact.title}</p>
        <Button size="xs" variant="outline" onClick={edit}>
          Edit
        </Button>
      </div>
      {found.error ? (
        <p role="alert" className="text-xs text-destructive">
          Could not open this artifact. {describeError(found.error)}
        </p>
      ) : !found.data ? (
        <p role="status" className="text-xs text-ink-faint">
          Opening the artifact
        </p>
      ) : (
        Object.values(found.data.mediaSlots).map((slot) => (
          <MediaImage
            key={slot.slotId}
            assetId={slot.assetId}
            alt={slot.prompt || `Image in slot ${slot.slotId}`}
          />
        ))
      )}
    </div>
  )
}

/** The panel's view of the same artifact, editable. */
// A declaration, not a const: the renderer table reads it, and this module and that one
// import each other through the shell.
export function MixedArtifactPanel({ artifact }: RendererProps) {
  return <MixedArtifactEditor artifactId={artifact.artifactId} />
}
