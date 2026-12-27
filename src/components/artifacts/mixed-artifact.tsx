// SOURCING: lib/program/media-api (react-query over Theorem's mixed artifact and media
// routes), components/program/media-image for the authenticated bytes, lib/program/reuse,
// the artifact panel's own store to open the larger view, coss Input and ui Button. An edit
// binds a stored asset or its crop (./crop-editor) to a slot: a new revision of the
// artifact, never a new generation.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useContext, useState } from 'react'
import { VideoPlayer } from '@/components/assistant-ui/elements/media-player'
import { Input } from '@/components/coss/input'
import { useOpenMode } from '@/components/shell/modes'
import type { RendererProps } from './artifact-registry'
import { CropEditor } from './crop-editor'
import { ArtifactPlacement, useArtifactView } from './artifact-view'
import { ImageFileButton, MediaImage } from '@/components/program/media-image'
import { SourcesList } from '@/components/program/source-assets'
import { Button } from '@/components/ui/button'
import {
  assetUrl,
  bindSlot,
  isRevisionConflict,
  mixedKey,
  uploadImage,
  useMixedArtifact,
} from '@/lib/program/media-api'
import type { MixedSlot, SlotEdit } from '@/lib/program/media-api'
import {
  assetMediaKind,
  downloadFilename,
  readSources,
} from '@/lib/program/media-contracts'
import { useReuseImage } from '@/lib/program/reuse'
import { describeError } from '@/lib/theorem/client'

type SlotChange = Omit<SlotEdit, 'expectedRevision'>

function Failure({ error }: { error: unknown }) {
  return error ? (
    <p role="alert" className="text-xs text-destructive">
      {describeError(error)}
    </p>
  ) : null
}

function Slot({
  artifactId,
  revision,
  slot,
}: {
  artifactId: string
  revision: number
  slot: MixedSlot
}) {
  const client = useQueryClient()
  const [another, setAnother] = useState('')
  const [cropping, setCropping] = useState<string>()
  // An upload the slot did not take yet, kept so a refused edit loses nothing.
  const [uploaded, setUploaded] = useState<string>()
  const edit = useMutation({
    mutationFn: ({ target, change }: { target: string; change: SlotChange }) =>
      bindSlot(artifactId, target, {
        ...change,
        expectedRevision: revision,
      }),
    onSuccess: (artifact) => {
      client.setQueryData(mixedKey(artifactId), artifact)
      setUploaded(undefined)
    },
    // Someone else changed the print: show what it is now and let the person decide.
    onError: (error) => {
      if (isRevisionConflict(error))
        void client.invalidateQueries({ queryKey: mixedKey(artifactId) })
    },
  })
  const upload = useMutation({
    mutationFn: uploadImage,
    onSuccess: (asset) => {
      setUploaded(asset.assetId)
      edit.mutate({ target: slot.slotId, change: { assetId: asset.assetId } })
    },
  })
  const reuse = useReuseImage()
  const busy = upload.isPending || edit.isPending
  // A server that answers without the rectangle it was sent did not store it, and
  // the selection left on screen would otherwise read as saved.
  const cropDropped = Boolean(
    edit.variables?.change.crop &&
    edit.data &&
    !edit.data.mediaSlots[edit.variables.target]?.crop,
  )
  const conflict = isRevisionConflict(edit.error)
  const kind = assetMediaKind(slot.mediaType)
  if (kind === 'video') {
    const filename = downloadFilename(slot.slotId, slot.mediaType)
    return (
      <li className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-medium text-ink">{slot.slotId}</p>
          <Button
            size="xs"
            variant="ghost"
            nativeButton={false}
            render={<a href={assetUrl(slot.assetId)} download={filename} />}
          >
            Download
          </Button>
        </div>
        <VideoPlayer
          src={assetUrl(slot.assetId)}
          poster={
            slot.posterAssetId ? assetUrl(slot.posterAssetId) : undefined
          }
          title={slot.prompt || slot.slotId}
        />
      </li>
    )
  }
  if (kind === 'unsupported') {
    return (
      <li className="flex flex-col gap-1">
        <p className="text-xs font-medium text-ink">{slot.slotId}</p>
        <p role="alert" className="text-xs text-destructive">
          Slot {slot.slotId} has unsupported media type {slot.mediaType}.
        </p>
      </li>
    )
  }
  const alt = slot.prompt || `Image in slot ${slot.slotId}`
  return (
    <li className="flex flex-col gap-2">
      <p className="text-xs font-medium text-ink">{slot.slotId}</p>
      {/* The draft belongs to the image it was drawn on: a replaced image ends it. */}
      {cropping === slot.assetId ? (
        <CropEditor
          assetId={slot.assetId}
          alt={alt}
          crop={slot.crop}
          saving={edit.isPending}
          onSave={(crop) =>
            edit.mutate({
              target: slot.slotId,
              change: { assetId: slot.assetId, crop },
            })
          }
          onCancel={() => setCropping(undefined)}
        />
      ) : (
        <MediaImage assetId={slot.assetId} crop={slot.crop} alt={alt} />
      )}
      {cropping && cropping !== slot.assetId && (
        <p role="status" className="text-xs">
          The image in this slot was replaced, so the crop you were drawing no
          longer applies.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <Button
          size="xs"
          variant="outline"
          aria-pressed={cropping === slot.assetId}
          onClick={() =>
            setCropping(cropping === slot.assetId ? undefined : slot.assetId)
          }
        >
          Crop
        </Button>
        <ImageFileButton
          label={`Replace the image in ${slot.slotId}`}
          text="Replace image"
          disabled={busy}
          onPick={(file) => upload.mutate(file)}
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
          const target = another.trim()
          if (target)
            edit.mutate(
              {
                target,
                change: {
                  assetId: slot.assetId,
                  // What is placed is what is shown.
                  ...(slot.crop && { crop: slot.crop }),
                },
              },
              { onSuccess: () => setAnother('') },
            )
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
          disabled={!another.trim() || busy}
        >
          Place there too
        </Button>
      </form>
      {conflict ? (
        <p role="alert" className="text-xs text-destructive">
          This print changed elsewhere, so your change was not saved. Revision{' '}
          {revision} is shown; check it and apply your change again.
        </p>
      ) : (
        <Failure error={edit.error} />
      )}
      {cropDropped && (
        <p role="alert" className="text-xs text-destructive">
          Theorem saved the print but did not keep the crop, so it still shows
          the whole image.
        </p>
      )}
      {uploaded && !busy && edit.error && (
        <Button
          size="xs"
          variant="outline"
          className="self-start"
          onClick={() =>
            edit.mutate({
              target: slot.slotId,
              change: { assetId: uploaded },
            })
          }
        >
          Place the image you chose
        </Button>
      )}
      <Failure error={upload.error ?? reuse.error} />
    </li>
  )
}

/** The print's slots as they are now, each image drawn as cropped and each video playable. */
export function PrintImages({ artifactId }: { artifactId: string }) {
  const found = useMixedArtifact(artifactId)
  if (found.error)
    return (
      <p role="alert" className="text-xs text-destructive">
        Could not open this artifact. {describeError(found.error)}
      </p>
    )
  if (!found.data)
    return (
      <p role="status" className="text-xs text-ink-faint">
        Opening the artifact
      </p>
    )
  const sources = readSources(found.data.sources)
  return (
    <>
      {Object.values(found.data.mediaSlots).map((slot) => {
        const kind = assetMediaKind(slot.mediaType)
        if (kind === 'video') {
          return (
            <VideoPlayer
              key={slot.slotId}
              src={assetUrl(slot.assetId)}
              poster={
                slot.posterAssetId ? assetUrl(slot.posterAssetId) : undefined
              }
              title={slot.prompt || slot.slotId}
            />
          )
        }
        if (kind === 'unsupported') {
          return (
            <p
              key={slot.slotId}
              role="alert"
              className="text-xs text-destructive"
            >
              Slot {slot.slotId} has unsupported media type {slot.mediaType}.
            </p>
          )
        }
        return (
          <MediaImage
            key={slot.slotId}
            assetId={slot.assetId}
            crop={slot.crop}
            alt={slot.prompt || `Image in slot ${slot.slotId}`}
          />
        )
      })}
      {sources.length > 0 && <SourcesList sources={sources} />}
    </>
  )
}

/** The editable print: its current revision, read from Theorem, with its slots. */
export function MixedArtifactEditor({
  artifactId,
  title,
}: {
  artifactId: string
  /** What the surface that opened the editor calls this print. */
  title?: string
}) {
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
  const sources = readSources(found.sources)
  return (
    <div data-slot="mixed-artifact" className="flex flex-col gap-3">
      <header className="flex items-baseline justify-between gap-2">
        <h4 className="min-w-0 truncate text-sm font-medium text-ink">
          {title ?? found.title}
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
          <Slot
            key={slot.slotId}
            artifactId={artifactId}
            revision={found.revision}
            slot={slot}
          />
        ))}
      </ul>
      {sources.length > 0 && <SourcesList sources={sources} />}
    </div>
  )
}

/** The graph that made the print, when a program did. */
function OpenGraph({ nodeId }: { nodeId: string | undefined }) {
  const navigate = useNavigate()
  if (!nodeId) return null
  return (
    <Button
      size="xs"
      variant="ghost"
      className="self-start"
      onClick={() =>
        void navigate({ to: '/spaces', search: { mediaGraph: nodeId } })
      }
    >
      Open graph
    </Button>
  )
}

/** The reply's own card: the artifact's images as they are now, Edit and its graph. */
export function MixedArtifactReply({ artifact, latest }: RendererProps) {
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
      <PrintImages artifactId={artifact.artifactId} />
      <OpenGraph nodeId={artifact.graphNodeId} />
    </div>
  )
}

/** The panel's view of the same artifact, editable. */
// A declaration, not a const: the renderer table reads it, and this module and that one
// import each other through the shell.
export function MixedArtifactPanel({ artifact }: RendererProps) {
  return (
    <div className="flex flex-col gap-3">
      <OpenGraph nodeId={artifact.graphNodeId} />
      <MixedArtifactEditor artifactId={artifact.artifactId} />
    </div>
  )
}
