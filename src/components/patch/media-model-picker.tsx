// SOURCING: coss ui Combobox, Badge, Alert, Tooltip, ui Button, components/chat/model-mark
// (Lobe Icons vendor marks), and lib/theorem/media-models (GET /api/media/v1/models).
// Informed media model selector shared by PatchSurface and ProgramSurface: groups models
// by capability, checks connected reference count against maxReferences so references are
// never silently dropped, shows configured status, estimated cost, and aspect ratios, and
// lets users type & commit a custom model ID directly.
import { QueryClientContext } from '@tanstack/react-query'
import {
  AlertTriangle,
  ChevronsUpDown,
  Info,
  KeyRound,
  Search,
} from 'lucide-react'
import { useContext, useMemo, useState } from 'react'
import { ModelMark } from '@/components/chat/model-mark'
import { Alert, AlertDescription, AlertTitle } from '@/components/coss/alert'
import { Badge } from '@/components/coss/badge'
import {
  Combobox,
  ComboboxCollection,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from '@/components/coss/combobox'
import {
  Tooltip,
  TooltipPopup,
  TooltipTrigger,
} from '@/components/coss/tooltip'
import { Button } from '@/components/ui/button'
import {
  DEFAULT_EDIT_MODEL_ID,
  DEFAULT_GENERATE_MODEL_ID,
  SHIPPED_MEDIA_MODELS,
  aspectRatioChangeNotice,
  formatEstimatedCost,
  groupMediaModels,
  modelExceedsReferences,
  recommendedAspectRatioForModel,
  useMediaModels,
} from '@/lib/theorem/media-models'
import type {
  MediaModelCapability,
  MediaModelCatalogEntry,
  MediaModelGroup,
} from '@/lib/theorem/media-models'
import { cn } from '@/lib/utils'

export type MediaModelPickerProps = {
  id?: string
  label?: string
  capability: MediaModelCapability
  value: string | undefined
  connectedImageCount?: number
  currentAspectRatio?: string
  /** Optional explicit catalog override (used by tests and offline stories). */
  modelsOverride?: ReadonlyArray<MediaModelCatalogEntry>
  /** Extra model IDs suggested by the operator schema. */
  suggestedIds?: ReadonlyArray<string>
  onChange: (
    nextModelId: string,
    adjustment?: { aspectRatio?: string },
  ) => void
}

function customModelEntry(
  modelId: string,
  capability: MediaModelCapability,
): MediaModelCatalogEntry {
  const vendor = modelId.includes('/') ? modelId.split('/')[0]! : ''
  const rawName = modelId.includes('/') ? modelId.split('/').slice(1).join('/') : modelId
  return {
    modelId,
    name: rawName || modelId,
    vendor,
    provider: vendor || 'custom',
    configured: true,
    supportsGeneration: true,
    supportsEditing: capability === 'image_edit',
    maxReferences: capability === 'image_edit' ? 10 : 0,
    supportedAspectRatios: [],
    supportsMatchOriginal: capability === 'image_edit',
    supportedResolutions: [],
    estimatedCostMicroUsd: null,
  }
}

function ModelOptionRow({
  model,
  connectedImageCount,
  disabled,
}: {
  model: MediaModelCatalogEntry
  connectedImageCount: number
  disabled?: boolean
}) {
  const cost = formatEstimatedCost(model.estimatedCostMicroUsd)
  const exceeds =
    connectedImageCount > 0 && modelExceedsReferences(model, connectedImageCount)
  const ratios = [
    ...(model.supportsMatchOriginal ? ['Match original'] : []),
    ...model.supportedAspectRatios.slice(0, 4),
  ]

  return (
    <ComboboxItem
      value={model}
      disabled={disabled}
      className="items-start py-2"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5">
            <ModelMark
              vendor={model.vendor}
              className="size-3.5 shrink-0 text-ink-muted"
            />
            <span className="truncate text-xs font-medium text-ink">
              {model.name}
            </span>
          </span>
          {cost && (
            <span className="shrink-0 text-[10.5px] text-ink-muted tabular-nums">
              {cost}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {model.maxReferences > 0 && (
            <Badge
              size="sm"
              variant={exceeds ? 'warning' : 'secondary'}
              className="text-[10px]"
            >
              {exceeds
                ? `Supports up to ${model.maxReferences} — ${connectedImageCount} connected`
                : `Up to ${model.maxReferences} images`}
            </Badge>
          )}
          {disabled && (
            <Badge size="sm" variant="outline" className="text-[10px]">
              Generate only
            </Badge>
          )}
          <Badge
            size="sm"
            variant={model.configured ? 'success' : 'warning'}
            className="text-[10px]"
          >
            {model.configured ? 'Configured' : 'Set API key in Settings'}
          </Badge>
        </div>

        {ratios.length > 0 && (
          <span className="truncate text-[10px] text-ink-faint">
            Ratios: {ratios.join(', ')}
            {model.supportedAspectRatios.length > 4 ? '…' : ''}
          </span>
        )}
      </div>
    </ComboboxItem>
  )
}

function MediaModelPickerContent({
  id,
  label = 'Model',
  capability,
  value,
  connectedImageCount = 0,
  currentAspectRatio,
  models,
  defaultModelId,
  suggestedIds,
  onChange,
}: Omit<MediaModelPickerProps, 'modelsOverride'> & {
  models: ReadonlyArray<MediaModelCatalogEntry>
  defaultModelId: string
}) {
  const [searchText, setSearchText] = useState('')
  const [switchNotice, setSwitchNotice] = useState<string | undefined>()

  const catalog = useMemo(() => {
    const byId = new Map(models.map((m) => [m.modelId, m]))
    for (const suggested of suggestedIds ?? []) {
      if (suggested && !byId.has(suggested)) {
        byId.set(suggested, customModelEntry(suggested, capability))
      }
    }
    return [...byId.values()]
  }, [models, suggestedIds, capability])

  const byId = useMemo(
    () => new Map(catalog.map((m) => [m.modelId, m])),
    [catalog],
  )

  const effectiveId = value?.trim() || defaultModelId
  const selected =
    byId.get(effectiveId) ?? customModelEntry(effectiveId, capability)

  const groups = useMemo<Array<MediaModelGroup>>(
    () => groupMediaModels(catalog, capability),
    [catalog, capability],
  )

  const trimmedQuery = searchText.trim()
  const exactMatch = trimmedQuery ? byId.has(trimmedQuery) : true
  const cost = formatEstimatedCost(selected.estimatedCostMicroUsd)
  const exceedsRefs =
    capability === 'image_edit' &&
    modelExceedsReferences(selected, connectedImageCount)

  const commitModel = (next: MediaModelCatalogEntry) => {
    const recommendedRatio = recommendedAspectRatioForModel(
      next,
      currentAspectRatio,
    )
    const notice = aspectRatioChangeNotice(next, currentAspectRatio)
    setSwitchNotice(notice)
    onChange(
      next.modelId,
      recommendedRatio ? { aspectRatio: recommendedRatio } : undefined,
    )
  }

  const commitCustom = () => {
    if (!trimmedQuery) return
    const existing = byId.get(trimmedQuery)
    commitModel(existing ?? customModelEntry(trimmedQuery, capability))
    setSearchText('')
  }

  return (
    <div
      data-slot="media-model-picker"
      className="nodrag nowheel flex min-w-0 flex-col gap-1.5"
    >
      <Combobox<MediaModelCatalogEntry>
        items={groups}
        value={selected}
        inputValue={searchText}
        onInputValueChange={setSearchText}
        onValueChange={(picked) => {
          if (!picked) return
          commitModel(picked)
        }}
        itemToStringLabel={(model) => model.name}
        itemToStringValue={(model) =>
          `${model.name} ${model.modelId} ${model.vendor}`
        }
        isItemEqualToValue={(a, b) => a.modelId === b.modelId}
      >
        <ComboboxTrigger
          id={id}
          data-slot="media-model-trigger"
          aria-label={`${label}: ${selected.name}`}
          className={cn(
            'flex min-h-8 w-full min-w-0 items-center justify-between gap-1.5 rounded-md border border-separator bg-sheet px-3.5 py-1.5 text-left text-xs text-ink outline-none hover:bg-hover focus-visible:border-focus focus-visible:outline-2 focus-visible:outline-focus',
            exceedsRefs && 'border-warning',
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            <ModelMark
              vendor={selected.vendor}
              className="size-3.5 shrink-0 text-ink-muted"
            />
            <span className="truncate font-medium">{selected.name}</span>
            {!value?.trim() && (
              <span className="shrink-0 text-[10px] text-ink-faint">
                (default)
              </span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1">
            {cost && (
              <span className="text-[10px] text-ink-muted tabular-nums">
                {cost}
              </span>
            )}
            {exceedsRefs && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      aria-label="Connected images exceed model limit"
                      className="inline-flex text-warning"
                    />
                  }
                >
                  <AlertTriangle aria-hidden="true" className="size-3.5" />
                </TooltipTrigger>
                <TooltipPopup>
                  Supports up to {selected.maxReferences} images —{' '}
                  {connectedImageCount} connected
                </TooltipPopup>
              </Tooltip>
            )}
            <ChevronsUpDown
              aria-hidden="true"
              className="size-3 text-ink-faint"
            />
          </span>
        </ComboboxTrigger>

        <ComboboxPopup
          side="bottom"
          align="start"
          className="nodrag nowheel w-80"
        >
          <div className="border-b border-separator p-1.5">
            <ComboboxInput
              size="sm"
              showTrigger={false}
              placeholder="Search models or type a custom ID…"
              aria-label="Search or enter model ID"
              startAddon={<Search aria-hidden="true" className="size-3.5" />}
              onKeyDown={(event) => {
                if (
                  event.key === 'Enter' &&
                  trimmedQuery &&
                  !exactMatch
                ) {
                  event.preventDefault()
                  commitCustom()
                }
              }}
            />
          </div>

          <ComboboxEmpty className="px-3 py-3 text-xs text-ink-muted not-empty:block hidden">
            No catalog model matches.
          </ComboboxEmpty>

          <ComboboxList className="max-h-72 overflow-y-auto p-1">
            {(group: MediaModelGroup) => (
              <ComboboxGroup key={group.label} items={group.items}>
                <ComboboxGroupLabel className="px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-ink-muted">
                  {group.label}
                </ComboboxGroupLabel>
                <ComboboxCollection>
                  {(model: MediaModelCatalogEntry) => (
                    <ModelOptionRow
                      key={model.modelId}
                      model={model}
                      connectedImageCount={connectedImageCount}
                      disabled={group.disabled}
                    />
                  )}
                </ComboboxCollection>
              </ComboboxGroup>
            )}
          </ComboboxList>

          {trimmedQuery && !exactMatch && (
            <div className="border-t border-separator p-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="min-h-7 w-full justify-start truncate text-xs"
                onClick={commitCustom}
              >
                Use custom model “{trimmedQuery}”
              </Button>
            </div>
          )}
        </ComboboxPopup>
      </Combobox>

      {exceedsRefs && (
        <Alert
          variant="warning"
          className="gap-y-1 rounded-md px-2.5 py-2 text-[11px]"
        >
          <AlertTriangle aria-hidden="true" className="size-3.5" />
          <AlertTitle className="text-[11px]">
            Supports up to {selected.maxReferences}{' '}
            {selected.maxReferences === 1 ? 'image' : 'images'} —{' '}
            {connectedImageCount} connected
          </AlertTitle>
          <AlertDescription className="text-[10.5px]">
            Switch models or remove{' '}
            {connectedImageCount - selected.maxReferences}{' '}
            {connectedImageCount - selected.maxReferences === 1
              ? 'image'
              : 'images'}
            .
          </AlertDescription>
        </Alert>
      )}

      {!selected.configured && (
        <div
          role="status"
          className="flex items-center gap-1.5 rounded-md border border-warning/40 bg-warning/8 px-2 py-1 text-[10.5px] text-ink-muted"
        >
          <KeyRound aria-hidden="true" className="size-3 shrink-0 text-warning" />
          <span>Set API key in Settings to run {selected.name}.</span>
        </div>
      )}

      {switchNotice && (
        <Alert
          variant="info"
          className="gap-y-0.5 rounded-md px-2.5 py-1.5 text-[11px]"
        >
          <Info aria-hidden="true" className="size-3.5" />
          <AlertDescription className="text-[10.5px]">
            {switchNotice}
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}

function MediaModelPickerWithQuery(
  props: Omit<MediaModelPickerProps, 'modelsOverride'>,
) {
  const { models, textModels, defaultGenerateModelId, defaultEditModelId } =
    useMediaModels()
  const activeModels =
    props.capability === 'text' && textModels.length > 0 ? textModels : models
  const defaultModelId =
    props.capability === 'image_edit'
      ? defaultEditModelId
      : props.capability === 'image_generate'
        ? defaultGenerateModelId
        : (activeModels[0]?.modelId ?? '')
  return (
    <MediaModelPickerContent
      {...props}
      models={activeModels}
      defaultModelId={defaultModelId}
    />
  )
}

export function MediaModelPicker(props: MediaModelPickerProps) {
  const queryClient = useContext(QueryClientContext)
  if (props.modelsOverride || !queryClient) {
    const models = props.modelsOverride ?? SHIPPED_MEDIA_MODELS
    const defaultModelId =
      props.capability === 'image_edit'
        ? DEFAULT_EDIT_MODEL_ID
        : DEFAULT_GENERATE_MODEL_ID
    return (
      <MediaModelPickerContent
        {...props}
        models={models}
        defaultModelId={defaultModelId}
      />
    )
  }
  return <MediaModelPickerWithQuery {...props} />
}
