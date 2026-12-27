// Canonical live React Query hook & wire adapter for Mixed Editable Artifacts
// (`SPEC-THEOREM-PROGRAMMABLE-CANVAS-1.0` W-08, I-08; CAN-032).
//
// Every surface — Chat (`theorem-mixed_artifact`), `ArtifactPanel`, Canvas
// `EmbedBlock`, and Documents — reads and mutates the exact same server record
// under `mixedArtifactKeys.detail(artifactId)` with zero parallel UI-only stores.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { mixedKey } from '@/lib/program/media-api'
import { readSources } from '@/lib/program/media-contracts'
import type { ProgramRunPart } from '@/lib/program/media-contracts'
import type {
  ArtifactFeedbackItem,
  DurableMediaSlot,
  MixedEditableArtifactModel,
} from '@/components/artifacts/mixed-artifact-surface'
import type { MixedArtifactWire } from '@/lib/tracker/api'
import { createTrackerClient } from '@/lib/tracker/api'
import { embedFence } from '@/lib/theorem/embeds'
import { noteHolding } from '@/lib/theorem/note-kinds'
import { createNote, primeNote } from '@/lib/theorem/notes'
import { placeCardOp } from '@/lib/theorem/canvas-ops'
import {
  editSpace,
  loadSpace,
  projectSeed,
  userAuthorship,
} from '@/lib/theorem/spaces'

export const DEFAULT_IMAGE_MODEL_ID = 'google/gemini-2.5-flash-image'

export const mixedArtifactKeys = {
  all: ['mixed-artifact'] as const,
  detail: mixedKey,
}

function titleCaseSlot(slotId: string): string {
  return slotId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(' ')
}

/**
 * Project the canonical server `MixedEditableArtifact` wire payload into the
 * surface model without copying binary bytes or inventing separate identities.
 */
export function wireToMixedArtifactModel(
  wire: MixedArtifactWire,
): MixedEditableArtifactModel {
  const originByAsset = new Map<string, string>()
  for (const entry of wire.revisionHistory ?? []) {
    if (entry.assetId && entry.originAssetId) {
      originByAsset.set(entry.assetId, entry.originAssetId)
    }
  }

  const mediaSlots: DurableMediaSlot[] = Object.values(wire.mediaSlots).map(
    (slot) => ({
      slotId: slot.slotId,
      label: titleCaseSlot(slot.slotId),
      assetId: slot.assetId,
      contentUrl:
        slot.contentUrl ??
        `/api/media/v1/assets/${encodeURIComponent(slot.assetId)}`,
      mediaType: slot.mediaType ?? 'image/png',
      posterAssetId: slot.posterAssetId,
      prompt: slot.prompt,
      modelId: DEFAULT_IMAGE_MODEL_ID,
      generationId: slot.generationId,
      originAssetId: originByAsset.get(slot.assetId),
    }),
  )

  const parameters: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(wire.parameters)) {
    if (typeof value === 'string' || typeof value === 'number') {
      parameters[key] = value
    } else if (typeof value === 'boolean') {
      parameters[key] = String(value)
    }
  }

  const feedback: ArtifactFeedbackItem[] = (wire.feedback ?? []).map(
    (item) => ({
      feedbackId: item.feedbackId,
      artifactRevision: item.artifactRevision,
      slotId: item.slotId ?? undefined,
      source: item.source,
      status: item.status,
      summary: item.summary,
      issues: item.issues,
      authorPrincipal: item.authorPrincipal,
      addressedByRevision: item.addressedByRevision ?? undefined,
    }),
  )

  const sources = readSources(wire.sources)

  return {
    artifactId: wire.artifactId,
    title: wire.title,
    revision: wire.revision,
    proceduralSource: wire.proceduralSource,
    parameters,
    mediaSlots,
    ...(sources.length > 0 ? { sources } : {}),
    feedback,
  }
}

export type SlotRun = {
  part: ProgramRunPart
  artifactId: string
  slotId: string
  expectedRevision: number
  action: 'generate' | 'edit'
}

export function useMixedArtifact(
  artifactId: string,
  initialWire?: MixedArtifactWire,
) {
  const queryClient = useQueryClient()
  const client = useMemo(() => createTrackerClient(), [])
  const queryKey = mixedArtifactKeys.detail(artifactId)

  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const response = await client.getMixedArtifact(artifactId)
      return response.artifact
    },
    initialData: initialWire,
    // Keep server revisions authoritative whenever mounted across surfaces.
    staleTime: 0,
    retry: false,
  })

  // If a newer SSE/history revision arrives in props while mounted, advance the shared cache.
  const currentWire = useMemo(() => {
    if (query.data && initialWire) {
      return initialWire.revision > query.data.revision
        ? initialWire
        : query.data
    }
    return query.data ?? initialWire
  }, [initialWire, query.data])

  const commit = useCallback(
    (next: MixedArtifactWire) => {
      queryClient.setQueryData(queryKey, next)
    },
    [queryClient, queryKey],
  )

  const saveSourceMutation = useMutation({
    mutationFn: async (nextSource: string) => {
      const base =
        queryClient.getQueryData<MixedArtifactWire>(queryKey) ?? currentWire
      const response = await client.saveMixedArtifact({
        artifactId,
        title: base?.title,
        proceduralSource: nextSource,
        expectedRevision: base?.revision,
        summary: 'Updated procedural source',
      })
      return response.artifact
    },
    onSuccess: commit,
  })

  const saveParamMutation = useMutation({
    mutationFn: async ({
      key,
      value,
    }: {
      key: string
      value: string | number
    }) => {
      const base =
        queryClient.getQueryData<MixedArtifactWire>(queryKey) ?? currentWire
      const response = await client.saveMixedArtifact({
        artifactId,
        parameters: { [key]: value },
        mergeParameters: true,
        expectedRevision: base?.revision,
        summary: `Updated parameter ${key}`,
      })
      return response.artifact
    },
    onSuccess: commit,
  })

  const imageMutation = useMutation({
    mutationFn: async ({
      slotId,
      prompt,
      action,
    }: {
      slotId: string
      prompt: string
      action: SlotRun['action']
    }): Promise<SlotRun> => {
      // Capture the revision and source the person saw before the run started.
      if (!currentWire)
        throw new Error('Open the artifact before requesting an image.')
      const { revision, mediaSlots } = currentWire
      const request = { modelId: DEFAULT_IMAGE_MODEL_ID, prompt }
      const part =
        action === 'generate'
          ? await client.generateImage(request)
          : await client.editArtifactMediaSlot(artifactId, slotId, {
              ...request,
              sourceAssetId: mediaSlots[slotId]?.assetId,
            })
      return { part, artifactId, slotId, expectedRevision: revision, action }
    },
    retry: false,
  })

  const feedbackMutation = useMutation({
    mutationFn: async (payload: { summary: string; slotId?: string }) => {
      const response = await client.recordArtifactFeedback(artifactId, {
        summary: payload.summary,
        slotId: payload.slotId,
        source: 'human_review',
        status: 'open',
      })
      return response.artifact
    },
    onSuccess: commit,
  })

  const uploadSlotMutation = useMutation({
    mutationFn: async ({ slotId, file }: { slotId: string; file: File }) => {
      const response = await client.uploadMediaAsset(file, {
        artifactId,
        slotId,
        filename: file.name,
      })
      if (response.artifact) return response.artifact
      const reloaded = await client.getMixedArtifact(artifactId)
      return reloaded.artifact
    },
    onSuccess: commit,
  })

  const model = useMemo(
    () => (currentWire ? wireToMixedArtifactModel(currentWire) : undefined),
    [currentWire],
  )

  const mutationError =
    saveSourceMutation.error ??
    saveParamMutation.error ??
    imageMutation.error ??
    feedbackMutation.error ??
    uploadSlotMutation.error

  return {
    wire: currentWire,
    model,
    isLoading: query.isPending && !currentWire,
    error: query.error ?? mutationError,
    isSaving:
      saveSourceMutation.isPending ||
      saveParamMutation.isPending ||
      imageMutation.isPending ||
      feedbackMutation.isPending ||
      uploadSlotMutation.isPending,
    updateProceduralSource: (nextSource: string) =>
      saveSourceMutation.mutateAsync(nextSource),
    updateParameter: (key: string, value: string | number) =>
      saveParamMutation.mutateAsync({ key, value }),
    regenerateSlot: (slotId: string, prompt: string) =>
      imageMutation.mutateAsync({ slotId, prompt, action: 'generate' }),
    editSlot: (slotId: string, prompt: string) =>
      imageMutation.mutateAsync({ slotId, prompt, action: 'edit' }),
    uploadSlotImage: (slotId: string, file: File) =>
      uploadSlotMutation.mutateAsync({ slotId, file }),
    submitFeedback: (payload: { summary: string; slotId?: string }) =>
      feedbackMutation.mutateAsync(payload),
    refetch: query.refetch,
  }
}

/**
 * Place a canonical artifact reference (mixed artifact or saved App/OpenUI/Observable
 * artifact) onto the active project's Spaces canvas without copying its data.
 */
export async function placeArtifactOnCanvas({
  queryClient,
  projectId,
  projectTitle,
  embed,
}: {
  queryClient: ReturnType<typeof useQueryClient>
  projectId: string
  projectTitle: string
  embed: {
    kind: 'mixed_artifact' | 'artifact'
    id: string
    title: string
    documentId?: string
    threadId?: string
  }
}): Promise<{ spaceId: string; placementId: string; documentId: string }> {
  const markdown = noteHolding(embed.title, embedFence(embed))
  const created = await createNote(markdown)
  primeNote(queryClient, created)
  const seed = projectSeed(projectId, projectTitle)
  await loadSpace(queryClient, seed)
  const placementId = `p:${crypto.randomUUID()}`
  editSpace(
    queryClient,
    seed.spaceId,
    placeCardOp({
      id: placementId,
      target: 'object',
      authorship: userAuthorship,
      object: {
        kind: 'document' as const,
        id: created.documentId,
      },
      label: embed.title,
      rect: {
        x: 160 + Math.round(Math.random() * 60),
        y: 120 + Math.round(Math.random() * 60),
        w: 440,
        h: 360,
      },
    }),
  )
  return { spaceId: seed.spaceId, placementId, documentId: created.documentId }
}
