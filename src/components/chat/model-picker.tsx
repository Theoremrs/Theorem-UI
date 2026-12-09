// SOURCING: T3 Code ProviderModelPicker, ModelPickerContent and ModelPickerSidebar
// at 5b581ee233492dc084833795b7ef4d48dc0670d6 (MIT): one popover with a
// provider rail, inline Base UI combobox, and docked effort column. Theorem's
// catalog, starred models, model selection and generation state remain the owners.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { appearancePair } from '@/lib/appearance-policy'
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxPrimitive,
} from '@/components/coss/combobox'
import {
  Popover,
  PopoverPrimitive,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/coss/popover'
import { menuSearch } from '@/components/assistant-ui/elements/surfaces'
import { useMenuGlass } from '@/components/glass/menu-glass'
import { EffortColumn, useModelEffort } from '@/components/chat/effort-picker'
import { ModelMark } from '@/components/chat/model-mark'
import { Icon } from '@/components/icons'
import {
  formatContext,
  modelStub,
  modelCatalogIssue,
  useModelCatalog,
  usePickedModels,
} from '@/lib/theorem/models'
import type { ModelOption } from '@/lib/theorem/models'
import { cn } from '@/lib/utils'

const DEFAULT_ITEM: ModelOption = modelStub('', 'Default model')
const EMPTY_CATALOG: ModelOption[] = []
type Scope = 'all' | 'starred' | `vendor:${string}`

/** Keep the full model identity in accessible text and hover, not visible chrome. */
function pickerLabel(selected: ModelOption, defaultName: string | undefined) {
  if (selected.ref) return selected.name
  return defaultName ? `${defaultName} (default)` : selected.name
}

function PickerOption({
  model,
  defaultModel,
}: {
  model: ModelOption
  defaultModel: ModelOption | undefined
}) {
  return (
    <ComboboxPrimitive.Item
      value={model}
      data-slot="combobox-item"
      data-model-picker-option=""
      className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-hover data-highlighted:bg-accent data-highlighted:text-accent-foreground [@media(pointer:coarse)]:min-h-11"
    >
      <ModelMark
        vendor={model.ref ? model.vendor : (defaultModel?.vendor ?? '')}
        className="text-ink-muted"
      />
      <span className="min-w-0 flex-1 break-words">
        {model.name}
        {!model.ref && defaultModel && (
          <span className="block text-xs text-ink-muted">
            {defaultModel.name}
          </span>
        )}
      </span>
      {model.contextLength !== undefined && (
        <span className="shrink-0 text-xs text-ink-muted tabular-nums">
          {formatContext(model.contextLength)}
        </span>
      )}
      <span
        className="flex size-4 shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        <ComboboxPrimitive.ItemIndicator>
          <Icon.Check className="size-3.5" />
        </ComboboxPrimitive.ItemIndicator>
      </span>
    </ComboboxPrimitive.Item>
  )
}

export function ModelPicker() {
  const { data: catalog = EMPTY_CATALOG, list, error } = useModelCatalog()
  const issue = modelCatalogIssue(list, error)
  const starred = usePickedModels((s) => s.starred)
  const selectedRef = usePickedModels((s) => s.selected)
  const select = usePickedModels((s) => s.select)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const { attach: attachGlass, className: glassClassName } = useMenuGlass(
    'composer',
    triggerRef,
  )
  const [open, setOpen] = useState(false)
  const [scope, setScope] = useState<Scope>('all')
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const highlighted = useRef<ModelOption | undefined>(undefined)
  const byRef = useMemo(
    () => new Map(catalog.map((model) => [model.ref, model])),
    [catalog],
  )
  const favorites = useMemo(
    () => starred.flatMap((ref) => byRef.get(ref) ?? []),
    [starred, byRef],
  )
  const vendors = useMemo(
    () =>
      [...new Set(catalog.map((model) => model.vendor).filter(Boolean))].sort(),
    [catalog],
  )
  const selected = selectedRef
    ? (byRef.get(selectedRef) ?? modelStub(selectedRef))
    : DEFAULT_ITEM
  const defaultModel = list?.defaultRef ? byRef.get(list.defaultRef) : undefined
  const effective = selected.ref ? byRef.get(selected.ref) : defaultModel
  const label = pickerLabel(selected, defaultModel?.name)
  const effort = useModelEffort(effective)
  const pickIsGone = Boolean(list && selectedRef && !byRef.has(selectedRef))
  useEffect(() => {
    if (pickIsGone) select(undefined)
  }, [pickIsGone, select])

  const allItems = useMemo(() => [DEFAULT_ITEM, ...catalog], [catalog])
  const visible = useMemo(() => {
    // Search spans the catalog even if a family or favorites is selected.
    const term = query.trim().toLowerCase()
    if (term)
      return allItems.filter((model) =>
        `${model.name} ${model.ref} ${model.vendor} ${model.ref ? '' : (defaultModel?.name ?? '')}`
          .toLowerCase()
          .includes(term),
      )
    const rows =
      scope === 'starred'
        ? favorites
        : scope === 'all'
          ? catalog
          : catalog.filter((model) => `vendor:${model.vendor}` === scope)
    // Keep the unpinned choice reachable in every view.
    return [DEFAULT_ITEM, ...rows]
  }, [allItems, catalog, favorites, scope, query, defaultModel?.name])

  const choose = (model: ModelOption) => {
    select(model.ref || undefined)
  }
  const changeScope = (next: Scope) => {
    setScope(next)
    setQuery('')
    highlighted.current = undefined
    searchRef.current?.focus()
  }

  const fullLabel = `Model: ${label}${effort.label ? `, reasoning effort: ${effort.label}${effort.unsupported ? ' requested' : ''}` : ''}`

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        setQuery('')
        highlighted.current = undefined
        if (next) {
          setScope(
            favorites.length && (!selectedRef || starred.includes(selectedRef))
              ? 'starred'
              : effective?.vendor && vendors.includes(effective.vendor)
                ? `vendor:${effective.vendor}`
                : 'all',
          )
        }
      }}
    >
      <PopoverTrigger
        ref={triggerRef}
        type="button"
        aria-label={fullLabel}
        title={fullLabel}
        data-model-picker-trigger=""
        {...appearancePair('secondary', 'composer')}
        className="flex min-h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2 font-normal text-ink-muted transition-colors duration-100 outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus data-popup-open:bg-hover [@media(pointer:coarse)]:min-h-11"
      >
        <ModelMark vendor={effective?.vendor ?? selected.vendor} />
        <span className="sr-only">{label}</span>
        {effort.label && (
          <span
            data-slot="model-picker-effort-label"
            className="text-ink-muted"
          >
            {effort.label}
          </span>
        )}
      </PopoverTrigger>
      {/* A docked panel has an explicit intrinsic width. Use the same Base UI
          popover without its animated content-size viewport, which measures
          the width of size-contained children as zero during transitions. */}
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Positioner
          side="top"
          align="end"
          sideOffset={8}
          data-slot="popover-positioner"
          className="z-50"
        >
          <PopoverPrimitive.Popup
            initialFocus={searchRef}
            ref={attachGlass}
            data-slot="popover-popup"
            data-appearance-part="popover"
            data-appearance-radius-role="field"
            data-appearance-recipe="ui.label"
            data-surface-role="popover"
            {...appearancePair('primary', 'popover')}
            className={cn(
              'appearance-model-popup relative overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg/5 outline-none',
              glassClassName,
            )}
          >
            <PopoverTitle className="sr-only">
              Model and reasoning effort
            </PopoverTitle>
            <div className="theorem-model-picker-frame">
              <div
                className="theorem-model-picker-layout"
                data-slot="model-picker-layout"
              >
                <div
                  data-model-picker-sidebar=""
                  role="group"
                  aria-label="Model families"
                  className="theorem-model-picker-rail flex min-h-0 flex-col items-center gap-1 overflow-y-auto overscroll-contain p-1.5"
                >
                  {(
                    [
                      {
                        key: 'starred',
                        label: 'Favorites',
                        icon: <Icon.Star className="size-4" />,
                      },
                      {
                        key: 'all',
                        label: 'All models',
                        icon: <Icon.Model className="size-4" />,
                      },
                      ...vendors.map((vendor) => ({
                        key: `vendor:${vendor}`,
                        label: vendor,
                        icon: <ModelMark vendor={vendor} />,
                      })),
                    ] as { key: Scope; label: string; icon: ReactNode }[]
                  ).map(({ key, label: family, icon }) => (
                    <button
                      key={key}
                      type="button"
                      aria-label={family}
                      title={family}
                      aria-pressed={!query.trim() && scope === key}
                      onClick={() => changeScope(key)}
                      className="relative flex min-h-9 w-full shrink-0 items-center justify-center rounded-md text-ink-muted outline-none hover:bg-hover hover:text-ink aria-pressed:bg-hover aria-pressed:text-ink aria-pressed:after:absolute aria-pressed:after:inset-y-2 aria-pressed:after:end-0 aria-pressed:after:w-0.5 aria-pressed:after:rounded-full aria-pressed:after:bg-current focus-visible:outline-2 focus-visible:outline-focus [@media(pointer:coarse)]:min-h-11"
                    >
                      {icon}
                    </button>
                  ))}
                </div>
                <div className="theorem-model-picker-list flex min-h-0 min-w-0 flex-col">
                  <Combobox<ModelOption>
                    inline
                    open
                    items={allItems}
                    filteredItems={visible}
                    filter={null}
                    autoHighlight
                    value={selected}
                    inputValue={query}
                    onInputValueChange={(value, details) => {
                      if (
                        details.reason === 'input-change' ||
                        details.reason === 'input-clear' ||
                        details.reason === 'clear-press'
                      )
                        setQuery(value)
                    }}
                    onItemHighlighted={(model) => {
                      highlighted.current = model
                    }}
                    onValueChange={(model) => {
                      if (model) choose(model)
                    }}
                    itemToStringLabel={(model) => model.name}
                    itemToStringValue={(model) => model.ref}
                    isItemEqualToValue={(a, b) => a.ref === b.ref}
                  >
                    <div className="shrink-0 border-b border-separator px-2 py-2">
                      <ComboboxInput
                        ref={searchRef}
                        size="sm"
                        showTrigger={false}
                        placeholder="Search models…"
                        aria-label="Search models"
                        className={menuSearch}
                        data-appearance-recipe="ui.label"
                        {...appearancePair('secondary', 'popover')}
                        startAddon={<Icon.Search className="size-3.5" />}
                        onKeyDown={(event) => {
                          // T3's inline picker deliberately keeps IME confirmation
                          // and search keyboard events out of the composer form.
                          if (
                            event.nativeEvent.isComposing ||
                            event.keyCode === 229
                          ) {
                            event.preventBaseUIHandler()
                            event.stopPropagation()
                            return
                          }
                          if (event.key === 'Escape' || event.key === 'Enter') {
                            event.preventBaseUIHandler()
                            event.preventDefault()
                            event.stopPropagation()
                            if (event.key === 'Escape') setOpen(false)
                            else {
                              const item = highlighted.current
                              if (
                                item &&
                                visible.some((model) => model.ref === item.ref)
                              )
                                choose(item)
                            }
                          }
                        }}
                      />
                    </div>
                    {issue && (
                      <p
                        role="alert"
                        className="shrink-0 px-3 py-2 text-xs text-ink-muted"
                      >
                        {issue}
                      </p>
                    )}
                    {scope === 'starred' &&
                      !query.trim() &&
                      !favorites.length && (
                        <p className="px-3 py-2 text-xs text-ink-muted">
                          Star models in Settings to keep them here.
                        </p>
                      )}
                    <ComboboxEmpty className="px-3 py-3 text-sm text-ink-muted empty:hidden">
                      No model matches.
                    </ComboboxEmpty>
                    <ComboboxPrimitive.List
                      data-slot="combobox-list"
                      className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
                    >
                      {(model: ModelOption) => (
                        <PickerOption
                          key={model.ref}
                          model={model}
                          defaultModel={defaultModel}
                        />
                      )}
                    </ComboboxPrimitive.List>
                  </Combobox>
                </div>
                <EffortColumn model={effective} effort={effort} />
              </div>
            </div>
          </PopoverPrimitive.Popup>
        </PopoverPrimitive.Positioner>
      </PopoverPrimitive.Portal>
    </Popover>
  )
}
