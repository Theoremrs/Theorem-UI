// Mixed editable artifact surface (procedural/structured source + durable
// generated image slots) & progressive zero-program -> program-backed App
// composer with isolated installations (SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0
// W-06, W-07, W-08, I-08; CAN-030..032, AC-14, AC-18, AC-27).
import { useState } from 'react'
import { ImageActions } from '@/components/assistant-ui/elements/image'

export type DurableMediaSlot = {
  slotId: string
  label: string
  assetId: string
  contentUrl: string
  mediaType: string
  prompt: string
  modelId: string
  generationId: string
  originAssetId?: string
}

export type MixedEditableArtifactModel = {
  artifactId: string
  title: string
  /** Structured/procedural source (e.g. scene graph, layout spec, diagram code). */
  proceduralSource: string
  /** Editable parameters preserved independently of generated images. */
  parameters: Record<string, string | number>
  /** Durable generated image slots (regenerating updates only the slot ref). */
  mediaSlots: DurableMediaSlot[]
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
  onUpdateInstallationState,
}: MixedArtifactSurfaceProps) {
  const [slotPrompts, setSlotPrompts] = useState<Record<string, string>>(() =>
    Object.fromEntries(artifact.mediaSlots.map((slot) => [slot.slotId, slot.prompt])),
  )
  const [regeneratingSlotId, setRegeneratingSlotId] = useState<string | null>(null)

  async function triggerRegenerate(slotId: string) {
    setRegeneratingSlotId(slotId)
    try {
      await onRegenerateSlot(slotId, slotPrompts[slotId] ?? '')
    } finally {
      setRegeneratingSlotId(null)
    }
  }

  return (
    <section
      aria-label={`Mixed editable artifact: ${artifact.title}`}
      data-slot="mixed-artifact-surface"
      data-artifact-id={artifact.artifactId}
      className="space-y-6 text-xs"
    >
      <header className="flex items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <h3 className="text-sm font-semibold">{artifact.title}</h3>
          <p className="text-[11px] opacity-75">
            Procedural source &amp; parameters stay editable independently of generated image slots.
          </p>
        </div>
      </header>

      <div className="grid gap-6 md:grid-cols-2">
        <div className="space-y-4" data-slot="procedural-editor">
          <label className="block space-y-1.5">
            <span className="font-medium">Procedural / structured source</span>
            <textarea
              aria-label="Procedural source"
              rows={7}
              value={artifact.proceduralSource}
              onChange={(event) => onUpdateProceduralSource(event.target.value)}
              className="w-full rounded-md border border-border bg-raised/50 p-2.5 font-mono text-[11px]"
            />
          </label>

          <div className="space-y-2 border-t border-border pt-3">
            <span className="font-medium">Editable parameters</span>
            {Object.entries(artifact.parameters).map(([key, value]) => (
              <label key={key} className="flex items-center justify-between gap-2">
                <span className="font-mono text-[11px] opacity-80">{key}</span>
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
                  className="w-40 rounded bg-muted/60 px-2 py-1 focus:outline-1 focus:outline-ring"
                />
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-3" data-slot="media-slots">
          <span className="block font-medium">
            Durable media slots ({artifact.mediaSlots.length})
          </span>
          {artifact.mediaSlots.map((slot) => (
            <article
              key={slot.slotId}
              data-media-slot-id={slot.slotId}
              data-asset-id={slot.assetId}
              className="space-y-2.5 rounded-lg border border-border bg-raised/40 p-3"
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-medium">{slot.label}</span>
                <span className="font-mono text-[10px] opacity-70">
                  {slot.assetId} · {slot.modelId}
                </span>
              </div>
              <img
                src={slot.contentUrl}
                alt={slot.label}
                className="max-h-44 w-full rounded-md bg-artifact object-contain"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] opacity-70">
                  generation: {slot.generationId}
                  {slot.originAssetId ? ` · edited from ${slot.originAssetId}` : ''}
                </span>
                <ImageActions
                  part={{
                    type: 'image',
                    image: slot.contentUrl,
                    filename: `${slot.slotId}.png`,
                  }}
                />
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  aria-label={`Prompt for ${slot.label}`}
                  value={slotPrompts[slot.slotId] ?? ''}
                  onChange={(event) =>
                    setSlotPrompts((prev) => ({
                      ...prev,
                      [slot.slotId]: event.target.value,
                    }))
                  }
                  className="flex-1 rounded bg-muted/60 px-2.5 py-1 focus:outline-1 focus:outline-ring"
                />
                <button
                  type="button"
                  disabled={regeneratingSlotId === slot.slotId}
                  onClick={() => void triggerRegenerate(slot.slotId)}
                  className="shrink-0 whitespace-nowrap rounded bg-muted px-2.5 py-1 font-medium hover:bg-hover"
                >
                  {regeneratingSlotId === slot.slotId ? 'Regenerating…' : 'Regenerate slot'}
                </button>
              </div>
            </article>
          ))}
        </div>
      </div>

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
          <div className="grid gap-3 md:grid-cols-2">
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
