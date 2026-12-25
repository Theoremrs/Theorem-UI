// SOURCING: coss popover and switch over Base UI, the navigation catalog and its edits (lib/navigation), and the thread row's items (lib/theorem/thread-row-layout). The popover is the adaptive sidebar's customize menu (claude/adaptive-sidebar, components/shell/navigation/customize.tsx) for the chat sidebar alone, with what each thread shows, sorting, limits, density and typography added. Every change is a keyboard-operable button, so nothing needs a drag.
import { SlidersHorizontal } from 'lucide-react'
import { useState } from 'react'
import {
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from '@/components/coss/popover'
import { Switch } from '@/components/coss/switch'
import { Icon } from '@/components/icons'
import { useNavigationCatalog } from '@/lib/navigation/registry'
import type { ModuleInstance } from '@/lib/navigation/registry'
import { configOf, edit, resolveComposition } from '@/lib/navigation/resolve'
import type { ResolvedInstance } from '@/lib/navigation/resolve'
import {
  isDefaultSidebarAppearance,
  useSidebarPrefs,
} from '@/lib/theorem/sidebar-prefs'
import type {
  SidebarDensity,
  SidebarLetterSpacing,
  SidebarTitleWeight,
} from '@/lib/theorem/sidebar-prefs'
import {
  SIDEBAR_ROW_ITEMS,
  isDefaultSidebarRowLayout,
  setSidebarRowItemShown,
  sidebarRowShows,
} from '@/lib/theorem/thread-row-layout'
import type { SidebarRowFieldId } from '@/lib/theorem/thread-row-layout'
import { cn } from '@/lib/utils'

/** The chat sidebar's id in the navigation catalog. */
export const SIDEBAR = 'chat'

const SMALL =
  'flex size-6 shrink-0 items-center justify-center rounded-md text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-40 pointer-coarse:size-11'
const TEXT_BUTTON =
  'min-h-7 rounded-md px-2 text-start outline-none hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-50 pointer-coarse:min-h-11'
const PRESSABLE = cn(
  TEXT_BUTTON,
  'text-ink-muted aria-pressed:bg-selected aria-pressed:text-ink',
)
const HEADING = 'text-sm font-semibold'

/** The sidebar's sections as they stand: the person's arrangement, or its own. */
export function useSidebarSections() {
  const override = useSidebarPrefs((s) => s.sections)
  const known = useSidebarPrefs((s) => s.knownSectionModules)
  const { modules, compositions } = useNavigationCatalog()
  return resolveComposition(SIDEBAR, compositions, modules, override, known)
}

const ITEMS = (Object.keys(SIDEBAR_ROW_ITEMS) as SidebarRowFieldId[]).filter(
  // A row without its title is no row.
  (id) => id !== 'title',
)

const DENSITY_CHOICES: ReadonlyArray<{
  readonly value: SidebarDensity
  readonly label: string
}> = [
  { value: 'compact', label: 'Compact' },
  { value: 'comfortable', label: 'Comfortable' },
  { value: 'spacious', label: 'Spacious' },
]

const TITLE_WEIGHT_CHOICES: ReadonlyArray<{
  readonly value: SidebarTitleWeight
  readonly label: string
}> = [
  { value: 'semibold', label: 'Semibold' },
  { value: 'medium', label: 'Medium' },
  { value: 'normal', label: 'Regular' },
]

const TRACKING_CHOICES: ReadonlyArray<{
  readonly value: SidebarLetterSpacing
  readonly label: string
}> = [
  { value: 'tight', label: 'Tight' },
  { value: 'normal', label: 'Normal' },
]

function SectionRow({
  instance: { definition, unavailable: _, ...instance },
  index,
  sections,
  change,
}: {
  instance: ResolvedInstance
  index: number
  sections: readonly ModuleInstance[]
  change: (sections: readonly ModuleInstance[], said: string) => void
}) {
  const label = definition?.label ?? instance.label ?? 'A section'
  const config = configOf(definition, instance)
  const move = (by: -1 | 1) =>
    change(
      edit.move(sections, instance.id, by),
      `${label} moved to position ${index + by + 1} of ${sections.length}.`,
    )
  return (
    <li data-customize-row={instance.id} className="flex flex-col gap-1">
      <div className="flex min-h-7 items-center gap-2">
        <Switch
          aria-label={`Show ${label}`}
          checked={!instance.hidden}
          disabled={!definition}
          onCheckedChange={(shown) =>
            change(
              edit.setHidden(sections, instance.id, !shown),
              `${label} ${shown ? 'shown' : 'hidden'}.`,
            )
          }
        />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <button
          type="button"
          aria-label={`Move ${label} up`}
          disabled={index === 0}
          onClick={() => move(-1)}
          className={SMALL}
        >
          <Icon.ArrowUp className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={`Move ${label} down`}
          disabled={index === sections.length - 1}
          onClick={() => move(1)}
          className={SMALL}
        >
          <Icon.ArrowDown className="size-3.5" />
        </button>
      </div>
      {!instance.hidden &&
        definition?.options?.map((option) => (
          <div
            key={option.key}
            role="group"
            aria-label={`${label}: ${option.label}`}
            className="flex flex-wrap items-center gap-x-0.5 ps-9"
          >
            <span className="text-ink-muted basis-full ps-2 text-xs">
              {option.label}
            </span>
            {option.choices.map((choice) => (
              <button
                key={choice.value}
                type="button"
                aria-pressed={config[option.key] === choice.value}
                onClick={() =>
                  change(
                    edit.configure(
                      sections,
                      instance.id,
                      option.key,
                      choice.value,
                    ),
                    `${option.label}: ${choice.label}.`,
                  )
                }
                className={PRESSABLE}
              >
                {choice.label}
              </button>
            ))}
          </div>
        ))}
    </li>
  )
}

/**
 * Shared controls for customizing the sidebar's sections, grouping, sorting,
 * limits, row details, density and typography. Used both inside the sidebar's
 * popover and in Settings → Appearance.
 */
export function SidebarCustomizeControls({
  onArrangeRows,
  onBeforeArrange,
  disabled = false,
}: {
  onArrangeRows: () => void
  onBeforeArrange?: () => void
  disabled?: boolean
}) {
  const [said, say] = useState('')
  const { composition, instances, customized } = useSidebarSections()
  const rowLayout = useSidebarPrefs((s) => s.rowLayout)
  const density = useSidebarPrefs((s) => s.density)
  const titleWeight = useSidebarPrefs((s) => s.titleWeight)
  const letterSpacing = useSidebarPrefs((s) => s.letterSpacing)
  const contextThresholds = useSidebarPrefs((s) => s.contextThresholds)
  const machineLabels = useSidebarPrefs((s) => s.machineLabels)
  const setRowLayout = useSidebarPrefs((s) => s.setRowLayout)
  const setSections = useSidebarPrefs((s) => s.setSections)
  const setDensity = useSidebarPrefs((s) => s.setDensity)
  const setTitleWeight = useSidebarPrefs((s) => s.setTitleWeight)
  const setLetterSpacing = useSidebarPrefs((s) => s.setLetterSpacing)
  const resetAllCustomization = useSidebarPrefs((s) => s.resetAllCustomization)

  const sections = instances.map(
    ({ definition: _, unavailable: __, ...instance }): ModuleInstance =>
      instance,
  )
  const knownModuleIds = composition?.modules.map((m) => m.module)
  const isAllDefault =
    !customized &&
    isDefaultSidebarRowLayout(rowLayout) &&
    isDefaultSidebarAppearance({
      density,
      titleWeight,
      letterSpacing,
      contextThresholds,
      machineLabels,
    })

  return (
    <div className={cn('text-sm', disabled && 'pointer-events-none opacity-50')}>
      {instances.length > 0 && (
        <>
          <h2 className={HEADING}>Sections</h2>
          <ul className="mt-1 flex flex-col gap-1.5">
            {instances.map((instance, index) => (
              <SectionRow
                key={instance.id}
                instance={instance}
                index={index}
                sections={sections}
                change={(next, message) => {
                  setSections(next, knownModuleIds)
                  say(message)
                }}
              />
            ))}
          </ul>
        </>
      )}

      <div
        className={cn(
          instances.length > 0 && 'border-separator mt-3 border-t pt-3',
        )}
      >
        <h2 className={HEADING}>On each thread</h2>
        <div
          role="group"
          aria-label="On each thread"
          className="mt-1.5 flex flex-wrap gap-1"
        >
          {ITEMS.map((id) => {
            const { label } = SIDEBAR_ROW_ITEMS[id]
            const shown = sidebarRowShows(rowLayout, id)
            return (
              <button
                key={id}
                type="button"
                aria-pressed={shown}
                onClick={() => {
                  setRowLayout((layout) =>
                    setSidebarRowItemShown(layout, id, !shown),
                  )
                  say(`${label} ${shown ? 'hidden' : 'shown'}.`)
                }}
                className={cn(
                  PRESSABLE,
                  'border-separator border aria-pressed:border-transparent',
                )}
              >
                {label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="border-separator mt-3 flex flex-col gap-2 border-t pt-3">
        <h2 className={HEADING}>Style</h2>
        <div
          role="group"
          aria-label="Row density"
          className="flex flex-wrap items-center gap-x-0.5"
        >
          <span className="text-ink-muted basis-full ps-2 text-xs">
            Density
          </span>
          {DENSITY_CHOICES.map((choice) => (
            <button
              key={choice.value}
              type="button"
              aria-pressed={density === choice.value}
              onClick={() => {
                setDensity(choice.value)
                say(`Density: ${choice.label}.`)
              }}
              className={PRESSABLE}
            >
              {choice.label}
            </button>
          ))}
        </div>
        <div
          role="group"
          aria-label="Title weight"
          className="flex flex-wrap items-center gap-x-0.5"
        >
          <span className="text-ink-muted basis-full ps-2 text-xs">
            Title weight
          </span>
          {TITLE_WEIGHT_CHOICES.map((choice) => (
            <button
              key={choice.value}
              type="button"
              aria-pressed={titleWeight === choice.value}
              onClick={() => {
                setTitleWeight(choice.value)
                say(`Title weight: ${choice.label}.`)
              }}
              className={PRESSABLE}
            >
              {choice.label}
            </button>
          ))}
        </div>
        <div
          role="group"
          aria-label="Letter spacing"
          className="flex flex-wrap items-center gap-x-0.5"
        >
          <span className="text-ink-muted basis-full ps-2 text-xs">
            Letter spacing
          </span>
          {TRACKING_CHOICES.map((choice) => (
            <button
              key={choice.value}
              type="button"
              aria-pressed={letterSpacing === choice.value}
              onClick={() => {
                setLetterSpacing(choice.value)
                say(`Letter spacing: ${choice.label}.`)
              }}
              className={PRESSABLE}
            >
              {choice.label}
            </button>
          ))}
        </div>
      </div>

      <div className="border-separator mt-3 flex justify-between border-t pt-2">
        <button
          type="button"
          className={cn(TEXT_BUTTON, '-ms-2')}
          onClick={() => {
            onBeforeArrange?.()
            onArrangeRows()
          }}
        >
          Arrange thread rows…
        </button>
        <button
          type="button"
          className={cn(TEXT_BUTTON, '-me-2')}
          disabled={isAllDefault}
          onClick={() => {
            resetAllCustomization()
            say('Sidebar restored.')
          }}
        >
          Restore defaults
        </button>
      </div>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </div>
  )
}

/**
 * The sidebar's customize menu: its sections, how its threads are grouped and
 * sorted, what each thread shows, and its density/typography. It changes only
 * what this sidebar shows; nothing it lists is moved, stopped or deleted.
 */
export function CustomizeSidebar({
  onArrangeRows,
}: {
  /** Opens the arrangement of a row's items into lines. */
  onArrangeRows: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label="Customize sidebar"
        title="Customize sidebar"
        className="text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-focus data-popup-open:bg-hover flex size-7 shrink-0 items-center justify-center rounded-md outline-none focus-visible:outline-2 pointer-coarse:size-11"
      >
        <SlidersHorizontal aria-hidden="true" className="size-4" />
      </PopoverTrigger>
      <PopoverPopup
        align="start"
        aria-label="Customize sidebar"
        className="max-h-[min(80dvh,38rem)] w-80 overflow-y-auto text-sm"
      >
        <SidebarCustomizeControls
          onArrangeRows={onArrangeRows}
          onBeforeArrange={() => setOpen(false)}
        />
      </PopoverPopup>
    </Popover>
  )
}
