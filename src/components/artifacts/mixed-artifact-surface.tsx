// Mixed editable artifact surface (procedural/structured source + durable
// generated image slots) & progressive zero-program -> program-backed App
// composer with isolated installations (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0
// W-06, W-07, W-08, I-08; CAN-030..032, AC-14, AC-18, AC-27).
import { useState } from 'react'
import { ImageActions } from '@/components/assistant-ui/elements/image'
import { VideoPlayer } from '@/components/assistant-ui/elements/media-player'
import { SourcesList } from '@/components/program/source-assets'
import { Button } from '@/components/ui/button'
import { assetUrl } from '@/lib/program/media-api'
import {
  assetMediaKind,
  downloadFilename,
  readSources,
} from '@/lib/program/media-contracts'
import type { SourceAsset } from '@/lib/program/media-contracts'
import { SpatialConditioningPanel } from './spatial-conditioning-panel'

export type DurableMediaSlot = {
  slotId: string
  label: string
  assetId: string
  contentUrl: string
  mediaType?: string
  posterAssetId?: string
  prompt: string
  modelId: string
  generationId: string
  originAssetId?: string
}

export type ArtifactFeedbackItem = {
  feedbackId: string
  artifactRevision: number
  slotId?: string
  source: string
  status: 'open' | 'addressed' | 'approved' | 'rejected'
  summary: string
  issues?: string[]
  authorPrincipal: string
  addressedByRevision?: number
}

export type MixedEditableArtifactModel = {
  artifactId: string
  title: string
  revision?: number
  /** Structured/procedural source (e.g. scene graph, layout spec, diagram code). */
  proceduralSource: string
  /** Editable parameters preserved independently of generated images. */
  parameters: Record<string, string | number>
  /** Durable generated media slots (regenerating updates only the slot ref). */
  mediaSlots: DurableMediaSlot[]
  /** Downloadable source assets associated with this artifact. */
  sources?: SourceAsset[]
  /** Structured review/visual feedback attached to specific revisions or slots. */
  feedback?: ArtifactFeedbackItem[]
}

export type AppInstallationState = {
  installationId: string
  appCompositionId: string
  label: string
  boundProgramIds: string[]
  grants: string[]
  isolatedState: Record<string, string>
}

export type MixedArtifactSurfaceProps = {
  artifact: MixedEditableArtifactModel
  installations?: AppInstallationState[]
  onUpdateProceduralSource: (nextSource: string) => void
  onUpdateParameter: (key: string, value: string | number) => void
  onRegenerateSlot: (slotId: string, prompt: string) => Promise<void> | void
  onEditSlot?: (slotId: string, prompt: string) => Promise<void> | void
  onUploadSlotImage?: (slotId: string, file: File) => Promise<void> | void
  onSubmitFeedback?: (payload: { summary: string; slotId?: string }) => Promise<void> | void
  onRefreshArtifact?: () => void
  onUpdateInstallationState?: (
    installationId: string,
    key: string,
    value: string,
  ) => void
}

export function MixedArtifactSurface({
  artifact,
  installations = [],
  onUpdateProceduralSource,
  onUpdateParameter,
  onRegenerateSlot,
  onEditSlot,
  onUploadSlotImage,
  onSubmitFeedback,
  onRefreshArtifact,
  onUpdateInstallationState,
}: MixedArtifactSurfaceProps) {
  const [slotPrompts, setSlotPrompts] = useState<Record<string, string>>(() =>
    Object.fromEntries(artifact.mediaSlots.map((slot) => [slot.slotId, slot.prompt])),
  )
  const [regeneratingSlotId, setRegeneratingSlotId] = useState<string | null>(null)
  const [dragTargetSlotId, setDragTargetSlotId] = useState<string | null>(null)
  const [inspectedProvenanceSlotId, setInspectedProvenanceSlotId] = useState<string | null>(null)
  const [feedbackDraft, setFeedbackDraft] = useState('')
  const [feedbackSlot, setFeedbackSlot] = useState('')

  const promptFor = (slotId: string) =>
    slotPrompts[slotId] ??
    artifact.mediaSlots.find((slot) => slot.slotId === slotId)?.prompt ??
    ''

  async function triggerRegenerate(slotId: string) {
    setRegeneratingSlotId(slotId)
    try {
      await onRegenerateSlot(slotId, promptFor(slotId))
    } finally {
      setRegeneratingSlotId(null)
    }
  }

  async function triggerEdit(slotId: string) {
    if (!onEditSlot) return
    setRegeneratingSlotId(slotId)
    try {
      await onEditSlot(slotId, promptFor(slotId))
    } finally {
      setRegeneratingSlotId(null)
    }
  }

  async function triggerUpload(slotId: string, file: File) {
    if (!onUploadSlotImage) return
    setRegeneratingSlotId(slotId)
    try {
      await onUploadSlotImage(slotId, file)
    } finally {
      setRegeneratingSlotId(null)
    }
  }

  const imageSlots = artifact.mediaSlots.filter(
    (slot) => assetMediaKind(slot.mediaType) === 'image',
  )
  const sources = readSources(artifact.sources)

  return (
    <section
      aria-label={`Mixed editable artifact: ${artifact.title}`}
      data-slot="mixed-artifact-surface"
      data-artifact-id={artifact.artifactId}
      className="@container space-y-5 text-xs"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border pb-3">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">{artifact.title}</h3>
          <p className="text-[11px] opacity-75">
            Procedural source &amp; parameters stay editable independently of generated image slots.
          </p>
        </div>
      </header>

      <div className="grid gap-5 @3xl:grid-cols-2">
        <div className="min-w-0 space-y-4" data-slot="procedural-editor">
          <label className="block space-y-1.5">
            <span className="font-medium">Procedural / structured source</span>
            <textarea
              aria-label="Procedural source"
              rows={6}
              value={artifact.proceduralSource}
              onChange={(event) => onUpdateProceduralSource(event.target.value)}
              className="w-full rounded-md border border-border bg-raised/50 p-2.5 font-mono text-[11px]"
            />
          </label>

          <div className="space-y-2 border-t border-border pt-3">
            <span className="font-medium">Editable parameters</span>
            {Object.entries(artifact.parameters).map(([key, value]) => (
              <label key={key} className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-[11px] opacity-80">{key}</span>
                <input
                  aria-label={`Parameter ${key}`}
                  type={typeof value === 'number' ? 'number' : 'text'}
                  value={value}
                  onChange={(event) =>
                    onUpdateParameter(
                      key,
                      typeof value === 'number'
                        ? Number(event.target.value)
                        : event.target.value,
                    )
                  }
                  className="w-40 max-w-[55%] rounded bg-muted/60 px-2 py-1 focus:outline-1 focus:outline-ring"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="min-w-0 space-y-3" data-slot="media-slots">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">
              Durable media slots ({artifact.mediaSlots.length})
            </span>
            {onUploadSlotImage ? (
              <label className="cursor-pointer rounded bg-muted px-2 py-0.5 text-[11px] font-medium hover:bg-hover">
                Upload image
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  aria-label="Upload image into media slot"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (!file) return
                    const targetSlot =
                      imageSlots[0]?.slotId ??
                      `upload-${artifact.mediaSlots.length + 1}`
                    void triggerUpload(targetSlot, file)
                  }}
                />
              </label>
            ) : null}
          </div>
          {onUploadSlotImage && artifact.mediaSlots.length === 0 ? (
            <div
              data-slot="media-upload-dropzone"
              onDragOver={(event) => {
                event.preventDefault()
                setDragTargetSlotId('__new__')
              }}
              onDragLeave={() => setDragTargetSlotId(null)}
              onDrop={(event) => {
                event.preventDefault()
                setDragTargetSlotId(null)
                const file = Array.from(event.dataTransfer.files).find((f) =>
                  f.type.startsWith('image/'),
                )
                if (file) void triggerUpload('hero', file)
              }}
              className={`rounded-lg border border-dashed px-4 py-6 text-center text-[11px] transition-colors ${
                dragTargetSlotId === '__new__'
                  ? 'border-ring bg-muted/60 text-ink'
                  : 'border-border bg-raised/30 text-ink-muted'
              }`}
            >
              Drop a PNG, JPEG, WebP, or GIF here to seed slot <span className="font-mono">hero</span> for iterative editing.
            </div>
          ) : null}
          <div className="grid gap-3 @xl:grid-cols-2 @3xl:grid-cols-1">
            {artifact.mediaSlots.map((slot) => {
              const kind = assetMediaKind(slot.mediaType)
              if (kind === 'video') {
                const filename = downloadFilename(slot.label, slot.mediaType)
                return (
                  <article
                    key={slot.slotId}
                    data-media-slot-id={slot.slotId}
                    data-asset-id={slot.assetId}
                    className="min-w-0 space-y-2.5 overflow-hidden rounded-lg border border-border bg-raised/40 p-3"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                      <span className="font-medium">{slot.label}</span>
                      <span className="min-w-0 truncate font-mono text-[10px] opacity-70">
                        {slot.assetId}
                      </span>
                    </div>
                    <VideoPlayer
                      src={slot.contentUrl}
                      poster={
                        slot.posterAssetId
                          ? assetUrl(slot.posterAssetId)
                          : undefined
                      }
                      title={slot.label}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-[10px] opacity-70">
                        {slot.mediaType}
                      </span>
                      <Button
                        size="xs"
                        variant="ghost"
                        nativeButton={false}
                        render={<a href={slot.contentUrl} download={filename} />}
                      >
                        Download
                      </Button>
                    </div>
                  </article>
                )
              }
              if (kind === 'unsupported') {
                return (
                  <article
                    key={slot.slotId}
                    data-media-slot-id={slot.slotId}
                    data-asset-id={slot.assetId}
                    className="min-w-0 space-y-1.5 overflow-hidden rounded-lg border border-border bg-raised/40 p-3"
                  >
                    <span className="font-medium">{slot.label}</span>
                    <p role="alert" className="text-xs text-destructive">
                      Slot {slot.label} has unsupported media type{' '}
                      {slot.mediaType}.
                    </p>
                  </article>
                )
              }
              return (
              <article
                key={slot.slotId}
                data-media-slot-id={slot.slotId}
                data-asset-id={slot.assetId}
                onDragOver={
                  onUploadSlotImage
                    ? (event) => {
                        event.preventDefault()
                        setDragTargetSlotId(slot.slotId)
                      }
                    : undefined
                }
                onDragLeave={
                  onUploadSlotImage ? () => setDragTargetSlotId(null) : undefined
                }
                onDrop={
                  onUploadSlotImage
                    ? (event) => {
                        event.preventDefault()
                        setDragTargetSlotId(null)
                        const file = Array.from(event.dataTransfer.files).find((f) =>
                          f.type.startsWith('image/'),
                        )
                        if (file) void triggerUpload(slot.slotId, file)
                      }
                    : undefined
                }
                className={`min-w-0 space-y-2.5 overflow-hidden rounded-lg border bg-raised/40 p-3 transition-colors ${
                  dragTargetSlotId === slot.slotId ? 'border-ring bg-muted/50' : 'border-border'
                }`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                  <span className="font-medium">{slot.label}</span>
                  <span className="min-w-0 truncate font-mono text-[10px] opacity-70">
                    {slot.assetId} · {slot.modelId}
                  </span>
                </div>
                <img
                  src={slot.contentUrl}
                  alt={slot.label}
                  className="max-h-40 w-full rounded-md bg-artifact object-contain"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="min-w-0 truncate text-[10px] opacity-70"
                    title={
                      slot.originAssetId
                        ? `${slot.generationId} · edited from ${slot.originAssetId}`
                        : slot.generationId
                    }
                  >
                    gen: {slot.generationId}
                    {slot.originAssetId ? ` · edited from ${slot.originAssetId}` : ''}
                  </span>
                  <ImageActions
                    part={{
                      type: 'image',
                      image: slot.contentUrl,
                      filename: `${slot.slotId}.png`,
                    }}
                    editingAvailable={Boolean(onEditSlot)}
                    onRegenerate={() => void triggerRegenerate(slot.slotId)}
                    onEdit={onEditSlot ? () => void triggerEdit(slot.slotId) : undefined}
                    onInspectProvenance={() =>
                      setInspectedProvenanceSlotId((current) =>
                        current === slot.slotId ? null : slot.slotId,
                      )
                    }
                  />
                </div>
                {inspectedProvenanceSlotId === slot.slotId ? (
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded bg-artifact px-2.5 py-2 font-mono text-[10px] text-ink-muted">
                    <dt>Asset</dt>
                    <dd className="truncate text-ink">{slot.assetId}</dd>
                    <dt>Model</dt>
                    <dd className="truncate text-ink">{slot.modelId}</dd>
                    <dt>Generation</dt>
                    <dd className="truncate text-ink">{slot.generationId}</dd>
                    {slot.originAssetId ? (
                      <>
                        <dt>Origin</dt>
                        <dd className="truncate text-ink">{slot.originAssetId}</dd>
                      </>
                    ) : null}
                  </dl>
                ) : null}
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    aria-label={`Prompt for ${slot.label}`}
                    value={slotPrompts[slot.slotId] ?? slot.prompt}
                    onChange={(event) =>
                      setSlotPrompts((prev) => ({
                        ...prev,
                        [slot.slotId]: event.target.value,
                      }))
                    }
                    className="min-w-36 flex-1 rounded bg-muted/60 px-2.5 py-1 focus:outline-1 focus:outline-ring"
                  />
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={regeneratingSlotId === slot.slotId}
                      onClick={() => void triggerRegenerate(slot.slotId)}
                      className="shrink-0 whitespace-nowrap rounded bg-muted px-2.5 py-1 font-medium hover:bg-hover"
                    >
                      {regeneratingSlotId === slot.slotId ? 'Regenerating…' : 'Regenerate slot'}
                    </button>
                    {onEditSlot ? (
                      <button
                        type="button"
                        disabled={regeneratingSlotId === slot.slotId}
                        onClick={() => void triggerEdit(slot.slotId)}
                        className="shrink-0 whitespace-nowrap rounded bg-muted px-2.5 py-1 font-medium hover:bg-hover"
                      >
                        Edit slot
                      </button>
                    ) : null}
                  </div>
                </div>
              </article>
              )
            })}
          </div>
          {sources.length > 0 && <SourcesList sources={sources} />}
        </div>
      </div>

      {(artifact.feedback && artifact.feedback.length > 0) || onSubmitFeedback ? (
        <div
          className="space-y-3 border-t border-border pt-5"
          data-slot="artifact-feedback"
        >
          <div className="flex items-baseline justify-between gap-2">
            <h4 className="font-semibold">
              Feedback &amp; iteration ({artifact.feedback?.length ?? 0})
            </h4>
            {artifact.revision !== undefined ? (
              <span className="font-mono text-[10px] opacity-70">rev {artifact.revision}</span>
            ) : null}
          </div>

          {artifact.feedback && artifact.feedback.length > 0 ? (
            <ul className="divide-y divide-border">
              {artifact.feedback.map((item) => (
                <li
                  key={item.feedbackId}
                  data-feedback-id={item.feedbackId}
                  className="space-y-1 py-2 first:pt-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{item.summary}</span>
                    <span className="flex items-center gap-1.5 text-[10px] opacity-75">
                      <span>rev {item.artifactRevision}</span>
                      {item.slotId ? <span>slot:{item.slotId}</span> : null}
                      <span
                        className={`rounded px-1.5 py-0.5 ${
                          item.status === 'open' ? 'bg-amber-500/12' : 'bg-muted/70'
                        }`}
                      >
                        {item.status}
                        {item.addressedByRevision ? ` @ rev ${item.addressedByRevision}` : ''}
                      </span>
                    </span>
                  </div>
                  <p className="text-[10px] opacity-70">
                    {item.source} · {item.authorPrincipal}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}

          {onSubmitFeedback ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                const summary = feedbackDraft.trim()
                if (!summary) return
                void onSubmitFeedback({
                  summary,
                  slotId: feedbackSlot || undefined,
                })
                setFeedbackDraft('')
              }}
            >
              {artifact.mediaSlots.length > 0 ? (
                <select
                  aria-label="Feedback target slot"
                  value={feedbackSlot}
                  onChange={(event) => setFeedbackSlot(event.target.value)}
                  className="rounded bg-muted/70 px-2 py-1 text-xs"
                >
                  <option value="">Whole artifact</option>
                  {artifact.mediaSlots.map((slot) => (
                    <option key={slot.slotId} value={slot.slotId}>
                      Slot: {slot.slotId}
                    </option>
                  ))}
                </select>
              ) : null}
              <input
                type="text"
                aria-label="Artifact feedback note"
                value={feedbackDraft}
                onChange={(event) => setFeedbackDraft(event.target.value)}
                placeholder="Request a refinement for the next iteration..."
                className="min-w-48 flex-1 rounded bg-muted/60 px-2.5 py-1 focus:outline-1 focus:outline-ring"
              />
              <button
                type="submit"
                className="shrink-0 whitespace-nowrap rounded bg-muted px-2.5 py-1 font-medium hover:bg-hover"
              >
                Send feedback
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      <SpatialConditioningPanel
        artifactId={artifact.artifactId}
        mediaSlots={imageSlots}
        initialSceneId={
          typeof artifact.parameters.sceneId === 'string'
            ? artifact.parameters.sceneId
            : undefined
        }
        onArtifactUpdated={onRefreshArtifact}
      />

      {installations.length > 0 ? (
        <div
          className="space-y-3 border-t border-border pt-5"
          data-slot="isolated-app-installations"
        >
          <div>
            <h4 className="font-semibold">
              Isolated App Installations ({installations.length})
            </h4>
            <p className="text-[11px] opacity-75">
              Supports 0-program passive compositions and program-backed callable apps with isolated
              per-installation state &amp; grants.
            </p>
          </div>
          <div className="grid gap-3 @xl:grid-cols-2">
            {installations.map((inst) => (
              <div
                key={inst.installationId}
                data-installation-id={inst.installationId}
                className="space-y-2 rounded-lg border border-border bg-raised/40 p-3"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{inst.label}</span>
                  <span className="text-[10px] opacity-70">
                    {inst.boundProgramIds.length === 0
                      ? '0 programs (passive)'
                      : `${inst.boundProgramIds.length} program(s)`}
                  </span>
                </div>
                <p className="text-[10px] opacity-70">
                  Grants: {inst.grants.join(', ') || 'none'}
                </p>
                {Object.entries(inst.isolatedState).map(([key, val]) => (
                  <label key={key} className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] opacity-80">{key}</span>
                    <input
                      aria-label={`${inst.label} ${key}`}
                      type="text"
                      value={val}
                      onChange={(event) =>
                        onUpdateInstallationState?.(
                          inst.installationId,
                          key,
                          event.target.value,
                        )
                      }
                      className="w-36 rounded bg-muted/60 px-2 py-0.5 text-[11px] focus:outline-1 focus:outline-ring"
                    />
                  </label>
                ))}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  )
}
