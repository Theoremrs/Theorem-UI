// Live server-backed MixedArtifactSurface mounted across Chat (`theorem-mixed_artifact`),
// `ArtifactPanel`, Canvas `EmbedBlock`, and Documents. Reads and mutates the exact same
// canonical `/api/artifacts/v1/mixed/:artifactId` record via `useMixedArtifact`.
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { useActiveProject } from '@/components/shell/projects'
import {
  mixedArtifactKeys,
  placeArtifactOnCanvas,
  useMixedArtifact,
} from '@/lib/artifacts/mixed-artifact'
import type { MixedArtifactWire } from '@/lib/tracker/api'
import { describeError } from '@/lib/theorem/client'
import type { SlotRun } from '@/lib/artifacts/mixed-artifact'
import { SlotRunCard } from './slot-run-card'
import { useArtifactView } from './artifact-view'
import { MixedArtifactSurface } from './mixed-artifact-surface'

export function LiveMixedArtifact({
  artifactId,
  initialWire,
  title,
  threadId,
  inPanel = false,
}: {
  artifactId: string
  initialWire?: MixedArtifactWire
  title?: string
  threadId?: string
  inPanel?: boolean
}) {
  const queryClient = useQueryClient()
  const { project } = useActiveProject()
  const openPanel = useArtifactView((s) => s.open)
  const [placedNotice, setPlacedNotice] = useState<string | null>(null)
  const [placeError, setPlaceError] = useState<string | null>(null)
  const [placing, setPlacing] = useState(false)
  const [runs, setRuns] = useState<SlotRun[]>([])
  const showRun = (run: SlotRun) =>
    setRuns((previous) => [
      ...previous.filter((item) => item.part.partId !== run.part.partId),
      run,
    ])

  const {
    model,
    isLoading,
    error,
    isSaving,
    updateProceduralSource,
    updateParameter,
    regenerateSlot,
    editSlot,
    uploadSlotImage,
    submitFeedback,
  } = useMixedArtifact(artifactId, initialWire)

  async function handlePlaceOnCanvas() {
    if (!project || !model) return
    setPlacing(true)
    setPlaceError(null)
    setPlacedNotice(null)
    try {
      await placeArtifactOnCanvas({
        queryClient,
        projectId: project.projectId,
        projectTitle: project.title,
        embed: {
          kind: 'mixed_artifact',
          id: model.artifactId,
          title: model.title,
          threadId,
        },
      })
      setPlacedNotice('Placed on canvas')
    } catch (err) {
      setPlaceError(describeError(err))
    } finally {
      setPlacing(false)
    }
  }

  if (isLoading) {
    return (
      <div
        data-mixed-artifact-id={artifactId}
        className="rounded-lg border border-separator bg-raised px-4 py-3 text-xs text-ink-muted"
      >
        Loading {title ?? artifactId}…
      </div>
    )
  }

  if (!model) {
    return (
      <div
        data-mixed-artifact-id={artifactId}
        role="alert"
        className="rounded-lg border border-separator bg-raised px-4 py-3 text-xs text-error-ink"
      >
        {error
          ? describeError(error)
          : `Mixed artifact "${title ?? artifactId}" is unavailable.`}
      </div>
    )
  }

  return (
    <div
      data-slot="live-mixed-artifact"
      data-mixed-artifact-id={model.artifactId}
      data-revision={model.revision ?? 1}
      className="flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
        <span className="flex items-center gap-1.5">
          <Icon.Artifact className="size-3.5 shrink-0" />
          <span className="font-medium text-ink">{model.title}</span>
          <span className="font-mono text-[11px] text-ink-faint">
            rev {model.revision ?? 1}
          </span>
          {isSaving ? <span className="text-ink-faint">· Saving…</span> : null}
        </span>
        <span className="flex items-center gap-1">
          {project ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={placing}
              onClick={() => void handlePlaceOnCanvas()}
            >
              <Icon.Canvas className="size-3" />
              {placing ? 'Placing…' : (placedNotice ?? 'Place on canvas')}
            </Button>
          ) : null}
          {!inPanel ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => openPanel(model.artifactId)}
            >
              Open panel
            </Button>
          ) : null}
        </span>
      </div>

      {(error || placeError) && (
        <p role="alert" className="text-xs text-error-ink">
          {placeError ?? describeError(error)}
        </p>
      )}

      {runs
        .filter((run) => run.artifactId === artifactId)
        .map((run) => (
          <SlotRunCard
            key={run.part.partId}
            run={run}
            onDismiss={() =>
              setRuns((items) => items.filter((item) => item !== run))
            }
          />
        ))}

      <MixedArtifactSurface
        artifact={model}
        onUpdateProceduralSource={(next) => void updateProceduralSource(next)}
        onUpdateParameter={(key, value) => void updateParameter(key, value)}
        onRegenerateSlot={async (slotId, prompt) => {
          showRun(await regenerateSlot(slotId, prompt))
        }}
        onEditSlot={async (slotId, prompt) => {
          showRun(await editSlot(slotId, prompt))
        }}
        onUploadSlotImage={async (slotId, file) => {
          await uploadSlotImage(slotId, file)
        }}
        onSubmitFeedback={async (payload) => {
          await submitFeedback(payload)
        }}
        onRefreshArtifact={() => {
          void queryClient.invalidateQueries({
            queryKey: mixedArtifactKeys.detail(model.artifactId),
          })
        }}
      />
    </div>
  )
}
