// SOURCING: @tanstack/react-query over Theorem's native GET /api/media/v1/models route
// (via lib/theorem/route), with fallback synthesis from shipped defaults + useModelCatalog()
// when running against an in-memory story host (createLocalHost) or offline fixture.
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useModelCatalog } from './models'
import type { ModelOption } from './models'
import { getRoute } from './route'

export type MediaModelCapability = 'image_generate' | 'image_edit' | 'text'

export type MediaModelCatalogEntry = {
  modelId: string
  name: string
  vendor: string
  provider: string
  configured: boolean
  supportsGeneration: boolean
  supportsEditing: boolean
  maxReferences: number
  supportedAspectRatios: Array<string>
  supportsMatchOriginal: boolean
  supportedResolutions: Array<string>
  estimatedCostMicroUsd: number | null
}

export type MediaModelsResponse = {
  models: Array<MediaModelCatalogEntry>
  defaultGenerateModelId: string
  defaultEditModelId: string
}

export const DEFAULT_GENERATE_MODEL_ID = 'google/gemini-2.5-flash-image'
export const DEFAULT_EDIT_MODEL_ID = 'google/gemini-2.5-flash-image'

export const SHIPPED_MEDIA_MODELS: ReadonlyArray<MediaModelCatalogEntry> = [
  {
    modelId: 'google/gemini-2.5-flash-image',
    name: 'Gemini 2.5 Flash Image',
    vendor: 'google',
    provider: 'openrouter',
    configured: true,
    supportsGeneration: true,
    supportsEditing: true,
    maxReferences: 10,
    supportedAspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'],
    supportsMatchOriginal: true,
    supportedResolutions: ['1K', '2K'],
    estimatedCostMicroUsd: 40_000,
  },
  {
    modelId: 'qwen/qwen-image-3',
    name: 'Qwen Image 3',
    vendor: 'qwen',
    provider: 'openrouter',
    configured: true,
    supportsGeneration: true,
    supportsEditing: true,
    // The engine's limit counts the original too (source + 2 more).
    maxReferences: 3,
    supportedAspectRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'],
    supportsMatchOriginal: true,
    supportedResolutions: ['1K'],
    estimatedCostMicroUsd: 30_000,
  },
  {
    modelId: 'openai/gpt-image-1',
    name: 'GPT Image 1',
    vendor: 'openai',
    provider: 'openai',
    configured: false,
    supportsGeneration: true,
    supportsEditing: true,
    maxReferences: 16,
    supportedAspectRatios: ['1:1', '3:2', '2:3'],
    supportsMatchOriginal: true,
    supportedResolutions: [],
    estimatedCostMicroUsd: 70_000,
  },
]

export const mediaModelKeys = {
  all: ['media-models'] as const,
  list: () => ['media-models', 'list'] as const,
}

export async function fetchMediaModels(
  signal?: AbortSignal,
): Promise<MediaModelsResponse> {
  return getRoute<MediaModelsResponse>('/api/media/v1/models', signal)
}

/** Adapt text-capable models from `/api/chat/v1/models` into picker entries when capability is `text`. */
export function textModelsFromCatalog(
  catalog: ReadonlyArray<ModelOption>,
): Array<MediaModelCatalogEntry> {
  return catalog.map((option) => ({
    modelId: option.ref,
    name: option.name,
    vendor: option.vendor,
    provider: option.ref.split('/')[0] ?? option.vendor,
    configured: true,
    supportsGeneration: true,
    supportsEditing: false,
    maxReferences: option.inputs.includes('image') ? 10 : 0,
    supportedAspectRatios: [],
    supportsMatchOriginal: false,
    supportedResolutions: [],
    estimatedCostMicroUsd: null,
  }))
}

export function useMediaModels() {
  const query = useQuery({
    queryKey: mediaModelKeys.list(),
    queryFn: ({ signal }) => fetchMediaModels(signal),
    staleTime: 60_000,
    retry: false,
  })
  const chatCatalog = useModelCatalog()

  const models = useMemo<Array<MediaModelCatalogEntry>>(() => {
    if (query.data?.models.length) return query.data.models
    return [...SHIPPED_MEDIA_MODELS]
  }, [query.data])

  const textModels = useMemo(
    () => textModelsFromCatalog(chatCatalog.data ?? []),
    [chatCatalog.data],
  )

  return {
    models,
    textModels,
    defaultGenerateModelId:
      query.data?.defaultGenerateModelId ?? DEFAULT_GENERATE_MODEL_ID,
    defaultEditModelId:
      query.data?.defaultEditModelId ?? DEFAULT_EDIT_MODEL_ID,
    isPending: query.isPending,
    isFallback: !query.data,
    error: query.error,
  }
}

/** Format an estimated per-image micro-USD cost for display in model rows and badges. */
export function formatEstimatedCost(
  microUsd: number | null | undefined,
): string | undefined {
  if (microUsd === null || microUsd === undefined || !Number.isFinite(microUsd))
    return undefined
  if (microUsd === 0) return '$0.00 local'
  const dollars = microUsd / 1_000_000
  if (dollars >= 0.01) return `~$${dollars.toFixed(2)}/img`
  return `~$${dollars.toFixed(3)}/img`
}

/** Whether `connectedImageCount` exceeds what `model` can accept without dropping references. */
export function modelExceedsReferences(
  model: MediaModelCatalogEntry | undefined,
  connectedImageCount: number,
): boolean {
  if (!model || connectedImageCount <= 0) return false
  if (model.supportsEditing && model.maxReferences > 0) {
    return connectedImageCount > model.maxReferences
  }
  if (!model.supportsEditing && connectedImageCount > 0) {
    return true
  }
  return false
}

/** The aspect ratio to adjust to when switching to `nextModel`, or undefined if current stays valid. */
export function recommendedAspectRatioForModel(
  nextModel: MediaModelCatalogEntry,
  currentAspectRatio: string | undefined,
): string | undefined {
  if (!currentAspectRatio) return undefined
  if (currentAspectRatio === 'match_original') {
    if (nextModel.supportsMatchOriginal) return undefined
    return nextModel.supportedAspectRatios[0] ?? '1:1'
  }
  if (
    nextModel.supportedAspectRatios.length > 0 &&
    !nextModel.supportedAspectRatios.includes(currentAspectRatio)
  ) {
    return nextModel.supportsMatchOriginal
      ? 'match_original'
      : (nextModel.supportedAspectRatios[0] ?? '1:1')
  }
  return undefined
}

/** Plain-language notice when switching to `nextModel` will adjust the current aspect ratio. */
export function aspectRatioChangeNotice(
  nextModel: MediaModelCatalogEntry,
  currentAspectRatio: string | undefined,
): string | undefined {
  const recommended = recommendedAspectRatioForModel(
    nextModel,
    currentAspectRatio,
  )
  if (!recommended || !currentAspectRatio) return undefined
  const nextLabel =
    recommended === 'match_original' ? 'Match original' : recommended
  const currentLabel =
    currentAspectRatio === 'match_original'
      ? 'Match original'
      : currentAspectRatio
  return `${nextModel.name} does not support ${currentLabel}; aspect ratio adjusted to ${nextLabel}.`
}

export type MediaModelGroup = {
  label: string
  items: Array<MediaModelCatalogEntry>
  disabled?: boolean
}

export function groupMediaModels(
  models: ReadonlyArray<MediaModelCatalogEntry>,
  capability: MediaModelCapability,
): Array<MediaModelGroup> {
  if (capability === 'image_edit') {
    const editors = models.filter((m) => m.supportsEditing)
    const generateOnly = models.filter((m) => !m.supportsEditing)
    return [
      ...(editors.length
        ? [{ label: 'Supports image editing', items: editors }]
        : []),
      ...(generateOnly.length
        ? [{ label: 'Generate only', items: generateOnly, disabled: true }]
        : []),
    ]
  }
  if (capability === 'image_generate') {
    const generators = models.filter((m) => m.supportsGeneration)
    return generators.length
      ? [{ label: 'Image generation', items: generators }]
      : []
  }
  return models.length ? [{ label: 'Language models', items: [...models] }] : []
}
