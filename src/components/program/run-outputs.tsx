// SOURCING: components/program/media-image for the bytes, the installed coss Sheet (Base UI
// Dialog) around components/artifacts/mixed-artifact for Edit, the platform's details element
// for provenance, lib/program/reuse, and ui Button.
import { useState } from 'react'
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
  mediaValue,
  mixedValue,
  publishedValue,
} from '@/lib/program/media-contracts'
import type { MediaValue, ProgramOutput } from '@/lib/program/media-contracts'
import { useReuseImage } from '@/lib/program/reuse'
import { describeError } from '@/lib/theorem/client'
import { MediaImage } from './media-image'

export type RunOrigin = {
  runId?: string
  programId?: string
  /** The operation behind a node, when the graph is at hand to say. */
  operationOf?: (nodeId: string) => string | undefined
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
  ['Operation', origin.operationOf?.(output.nodeId) ?? output.nodeId],
  ['Program revision', origin.programId],
  ['Run', origin.runId],
]

function ImageOutput({
  output,
  media,
  origin,
}: {
  output: ProgramOutput
  media: MediaValue
  origin: RunOrigin
}) {
  const reuse = useReuseImage()
  return (
    <figure className="flex flex-col gap-1">
      <MediaImage
        assetId={media.assetId}
        alt={media.prompt ?? `Image output ${output.name}`}
      />
      <figcaption className="flex flex-wrap items-center gap-1 text-xs">
        <span className="min-w-0 flex-1 truncate text-ink">{output.name}</span>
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

function ArtifactOutput({
  output,
  artifactId,
  title,
  revision,
  origin,
}: {
  output: ProgramOutput
  artifactId: string
  title?: string
  revision?: number
  origin: RunOrigin
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate text-ink">
          {title ?? output.name}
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
            <SheetTitle>{title ?? output.name}</SheetTitle>
          </SheetHeader>
          <SheetPanel>
            {open && <MixedArtifactEditor artifactId={artifactId} />}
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
}: {
  outputs: Array<ProgramOutput>
  origin: RunOrigin
}) {
  return (
    <ul className="flex flex-col gap-3">
      {outputs.map((output) => {
        const mixed = mixedValue(output.value)
        const media = mixed ? undefined : mediaValue(output.value)
        const published = publishedValue(output.value)
        return (
          <li key={`${output.nodeId}:${output.name}`}>
            {media ? (
              <ImageOutput output={output} media={media} origin={origin} />
            ) : mixed ? (
              <ArtifactOutput
                output={output}
                artifactId={mixed.artifactId}
                title={mixed.title}
                revision={mixed.revision}
                origin={origin}
              />
            ) : published ? (
              <div className="flex flex-col gap-1">
                <p className="text-xs text-ink">
                  {published.title ?? output.name}, published as a page. It has
                  no print to edit here.
                </p>
                <Provenance
                  rows={[
                    ...originRows(output, origin),
                    ['Artifact', published.artifactId],
                  ]}
                />
              </div>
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
