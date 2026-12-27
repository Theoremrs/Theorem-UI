// SOURCING: components/program/media-image for the bytes, the installed coss Sheet (Base UI
// Dialog) around components/artifacts/mixed-artifact for Edit, the platform's details element
// for provenance, lib/program/reuse, and ui Button.
import { useState } from 'react'
import { VideoPlayer } from '@/components/assistant-ui/elements/media-player'
import {
  MixedArtifactEditor,
  PrintImages,
} from '@/components/artifacts/mixed-artifact'
import {
  Sheet,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
} from '@/components/coss/sheet'
import { Button } from '@/components/ui/button'
import { assetUrl } from '@/lib/program/media-api'
import {
  assetDigest,
  downloadFilename,
  recordingValue,
  mediaValue,
  mixedValue,
  publishedValue,
  unsupportedMediaType,
  videoValue,
} from '@/lib/program/media-contracts'
import type {
  MediaValue,
  ProgramOutput,
  VideoValue,
} from '@/lib/program/media-contracts'
import { useOperations } from '@/lib/program/operations'
import { resultTitle } from '@/lib/program/outputs'
import { useReuseImage } from '@/lib/program/reuse'
import type { ProgramNode } from '@/lib/program/contracts'
import { describeError } from '@/lib/theorem/client'
import { MediaImage } from './media-image'
import { SourcesList, formatBytes, videoRatio } from './source-assets'

export type RunOrigin = {
  runId?: string
  programId?: string
  /** The node behind a result, when the graph is at hand to say. */
  nodeOf?: (nodeId: string) => ProgramNode | undefined
}

function Provenance({ rows }: { rows: Array<[string, string | undefined]> }) {
  return (
    <details className="text-xs text-ink-muted">
      <summary className="cursor-default">Provenance</summary>
      <dl className="flex flex-col gap-0.5 pt-1">
        {rows.map(([label, value]) =>
          value ? (
            <div key={label} className="flex justify-between gap-3">
              <dt className="shrink-0">{label}</dt>
              <dd className="min-w-0 truncate text-ink" title={value}>
                {value}
              </dd>
            </div>
          ) : null,
        )}
      </dl>
    </details>
  )
}

const originRows = (
  output: ProgramOutput,
  origin: RunOrigin,
): Array<[string, string | undefined]> => [
  ['Operation', origin.nodeOf?.(output.nodeId)?.block_id ?? output.nodeId],
  ['Program revision', origin.programId],
  ['Run', origin.runId],
]

function ImageOutput({
  output,
  name,
  media,
  origin,
}: {
  output: ProgramOutput
  name: string
  media: MediaValue
  origin: RunOrigin
}) {
  const reuse = useReuseImage()
  return (
    <figure className="flex flex-col gap-1">
      <MediaImage
        assetId={media.assetId}
        alt={media.prompt ?? `Image output ${name}`}
      />
      <figcaption className="flex flex-wrap items-center gap-1 text-xs">
        <span className="min-w-0 flex-1 truncate text-ink">{name}</span>
        <Button
          size="xs"
          variant="ghost"
          nativeButton={false}
          render={<a href={assetUrl(media.assetId)} download />}
        >
          Download
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={reuse.isPending}
          onClick={() => reuse.mutate(media.assetId)}
        >
          Use as input
        </Button>
      </figcaption>
      {reuse.error && (
        <p role="alert" className="text-xs text-destructive">
          {describeError(reuse.error)}
        </p>
      )}
      <Provenance
        rows={[
          ...originRows(output, origin),
          ['Digest', assetDigest(media.assetId)],
          ['Model', media.modelId],
          ['Prompt', media.prompt],
        ]}
      />
    </figure>
  )
}

function VideoOutput({
  output,
  name,
  video,
  origin,
}: {
  output: ProgramOutput
  name: string
  video: VideoValue
  origin: RunOrigin
}) {
  const filename = downloadFilename(name, video.mediaType)
  const metaParts = [
    video.width && video.height ? `${video.width} × ${video.height}` : undefined,
    video.fps !== undefined ? `${video.fps} fps` : undefined,
    video.codec,
    video.byteLength !== undefined ? formatBytes(video.byteLength) : undefined,
  ].filter(Boolean)

  return (
    <figure className="flex flex-col gap-1.5">
      <VideoPlayer
        src={assetUrl(video.assetId)}
        poster={video.posterAssetId ? assetUrl(video.posterAssetId) : undefined}
        title={name}
        durationMs={
          video.durationS !== undefined ? video.durationS * 1000 : undefined
        }
        ratio={videoRatio(video.width, video.height)}
      />
      <figcaption className="flex flex-wrap items-center gap-1 text-xs">
        <span className="min-w-0 flex-1 truncate text-ink-muted tabular-nums">
          {metaParts.length > 0 ? metaParts.join(' · ') : video.mediaType}
        </span>
        <Button
          size="xs"
          variant="ghost"
          nativeButton={false}
          render={<a href={assetUrl(video.assetId)} download={filename} />}
        >
          Download
        </Button>
      </figcaption>
      {video.sources && video.sources.length > 0 && (
        <SourcesList sources={video.sources} />
      )}
      <Provenance
        rows={[
          ...originRows(output, origin),
          ['Digest', assetDigest(video.assetId)],
          ['Type', video.mediaType],
          [
            'Dimensions',
            video.width && video.height
              ? `${video.width} × ${video.height}`
              : undefined,
          ],
          [
            'Duration',
            video.durationS !== undefined ? `${video.durationS}s` : undefined,
          ],
          [
            'Frame rate',
            video.fps !== undefined ? `${video.fps} fps` : undefined,
          ],
          [
            'Frames',
            video.frameCount !== undefined
              ? String(video.frameCount)
              : undefined,
          ],
          ['Codec', video.codec],
          ['Model', video.modelId],
          ['Prompt', video.prompt],
        ]}
      />
    </figure>
  )
}

function ArtifactOutput({
  output,
  artifactId,
  title,
  revision,
  origin,
}: {
  output: ProgramOutput
  artifactId: string
  title: string
  revision?: number
  origin: RunOrigin
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate text-ink">
          {title}
          {revision !== undefined && `, revision ${revision}`}
        </span>
        <Button size="xs" variant="outline" onClick={() => setOpen(true)}>
          Edit
        </Button>
      </div>
      <PrintImages artifactId={artifactId} />
      <Provenance
        rows={[...originRows(output, origin), ['Artifact', artifactId]]}
      />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetPopup side="right">
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
          </SheetHeader>
          <SheetPanel>
            {open && (
              <MixedArtifactEditor artifactId={artifactId} title={title} />
            )}
          </SheetPanel>
        </SheetPopup>
      </Sheet>
    </div>
  )
}

/** A run's named results as things to look at, edit and reuse, not as JSON. */
export function RunOutputs({
  outputs,
  origin,
  live = false,
}: {
  outputs: Array<ProgramOutput>
  origin: RunOrigin
  /** The run is still going, so a result that is missing may yet come. */
  live?: boolean
}) {
  const operations = useOperations()
  const named = outputs.map((output) => {
    const node = origin.nodeOf?.(output.nodeId)
    const value = mixedValue(output.value) ?? publishedValue(output.value)
    const title =
      resultTitle(node, node && operations.get(node.block_id)) ??
      // With no graph at hand, what Theorem called it.
      value?.title ??
      output.name
    return { output, title }
  })
  // Two results of the same block are told apart by their node.
  const nameOf = (title: string, nodeId: string) =>
    named.filter((other) => other.title === title).length > 1
      ? `${title} (${nodeId})`
      : title
  return (
    <ul className="flex flex-col gap-3">
      {named.map(({ output, title }) => {
        const name = nameOf(title, output.nodeId)
        const mixed = mixedValue(output.value)
        const media = mixed ? undefined : mediaValue(output.value)
        const video = mixed || media ? undefined : videoValue(output.value)
        const published = publishedValue(output.value)
        const recording = recordingValue(output.value)
        const missing = output.value === undefined || output.value === null
        const unknownType =
          mixed || media || video || published || recording
            ? undefined
            : unsupportedMediaType(output.value)
        return (
          <li key={`${output.nodeId}:${output.name}`}>
            {media ? (
              <ImageOutput
                output={output}
                name={name}
                media={media}
                origin={origin}
              />
            ) : video ? (
              <VideoOutput
                output={output}
                name={name}
                video={video}
                origin={origin}
              />
            ) : mixed ? (
              <ArtifactOutput
                output={output}
                artifactId={mixed.artifactId}
                title={name}
                revision={mixed.revision}
                origin={origin}
              />
            ) : published ? (
              <div className="flex flex-col gap-1">
                <p className="text-xs text-ink">
                  {name}, published as a page. It has no print to edit here.
                </p>
                <Provenance
                  rows={[
                    ...originRows(output, origin),
                    ['Artifact', published.artifactId],
                  ]}
                />
              </div>
            ) : recording ? (
              <div className="flex flex-col gap-1">
                <p className="text-xs text-ink">
                  {name}: {recording.samples} samples of {recording.parts} parts
                </p>
                <Provenance
                  rows={[
                    ...originRows(output, origin),
                    ['Recording', recording.recordingId],
                    ['Digest', recording.contentDigest],
                  ]}
                />
              </div>
            ) : missing ? (
              <p className="text-xs text-ink-muted">
                {name}: {live ? 'not made yet' : 'not made in this run'}
              </p>
            ) : unknownType ? (
              <p role="alert" className="text-xs text-destructive">
                {output.name} has unsupported media type {unknownType} and
                cannot be opened.
              </p>
            ) : (
              <p role="alert" className="text-xs text-destructive">
                {output.name} has no result that can be opened.
              </p>
            )}
          </li>
        )
      })}
    </ul>
  )
}
