// SOURCING: @puckeditor/core 0.24's Config (components with fields,
// defaultProps and slot fields, categories for the component list). One Puck
// component per module in the catalog, two layout components whose slots
// hold instances, and the placeholder for a module this app does not have.
// The root's settings say whether the page fills the window and whether its
// instances sit in cards or flush (./layout-parts). A tab group's + is the
// workbench's launcher menu (components/workbench/launcher-menu), listing the
// group's panels.
import type {
  ComponentConfig,
  Config,
  Field,
  Fields,
  PuckContext,
} from '@puckeditor/core'
import { Columns2, Maximize2, Minimize2, X } from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { InstanceProps, SettingSpec } from '@/lib/modules/contract'
import { MISSING_TYPE } from '@/lib/modules/layout'
import { useWorkAvailable } from '@/components/work/settings'
import { allModules, useModuleCatalog } from '@/lib/modules/registry'
import { useStudioPart } from '@/lib/studio/settings'
import { STUDIO_MODULE } from '@/components/studio/add-to-page'
import type { ModuleDefinition } from '@/lib/modules/registry'
import { cn } from '@/lib/utils'
import { BindingsField, RoutesField } from './connection-fields'
import {
  FillContext,
  PagePresentationContext,
  SideCloserContext,
  SideContext,
  Split,
  isArranging,
  rootClass,
  usePagePresentation,
} from './layout-parts'
import type { PageMetadata, SplitProps } from './layout-parts'
import { MissingModule, ModuleInstance } from './module-instance'
import { Icon } from '@/components/icons'
import { LauncherMenu } from '@/components/workbench/launcher-menu'
import type { LauncherEntry } from '@/components/workbench/launcher-menu'
import { PanelSlotContext } from './panel-chrome'
import type { PanelTabMeta } from './panel-chrome'
import { ResourceField } from './resource-field'

export { isArranging }
export type { PageMetadata }

export const SPLIT_TYPE = 'theorem.split'
export const TABS_TYPE = 'theorem.tabs'
export const LAYOUT_TYPES: ReadonlySet<string> = new Set([
  SPLIT_TYPE,
  TABS_TYPE,
])

function settingField(setting: SettingSpec): Field {
  const label = setting.label
  switch (setting.kind) {
    case 'text':
      return { type: 'text', label }
    case 'textarea':
      return { type: 'textarea', label }
    case 'number':
      return { type: 'number', label }
    case 'boolean':
      return {
        type: 'radio',
        label,
        options: [
          { label: 'Yes', value: true },
          { label: 'No', value: false },
        ],
      }
    case 'select':
      return {
        type: 'select',
        label,
        options: (setting.options ?? []).map((option) => ({
          label: option.label,
          value: option.value,
        })),
      }
    case 'resource':
      return {
        type: 'custom',
        label,
        render: ({ value, onChange }) => (
          <ResourceField
            kind={setting.resource ?? 'file'}
            label={label}
            value={typeof value === 'string' ? value : ''}
            onChange={onChange}
          />
        ),
      }
  }
}

/**
 * How a module of each type is drawn, one function for good. The config is built again
 * whenever the catalog changes or a check comes back, and a new function is a new component
 * to React: every module on the page would be drawn afresh, and what was typed in it lost.
 */
const moduleRenders = new Map<string, ComponentConfig['render']>()
function moduleRender(type: string): ComponentConfig['render'] {
  const known = moduleRenders.get(type)
  if (known) return known
  const drawn: ComponentConfig['render'] = ({ puck, editMode: _, ...props }) => (
    <ModuleInstance type={type} props={props} arranging={isArranging(puck)} />
  )
  moduleRenders.set(type, drawn)
  return drawn
}

/** A module as a Puck component: its settings as fields, its wiring too. */
function moduleComponent(definition: ModuleDefinition): ComponentConfig {
  const fields: Fields = { title: { type: 'text', label: 'Title' } }
  for (const setting of definition.settings)
    fields[setting.name] = settingField(setting)
  if (definition.inputs.length)
    fields.bind = {
      type: 'custom',
      label: 'Inputs',
      render: ({ value, onChange }) => (
        <BindingsField
          definition={definition}
          value={value as InstanceProps['bind']}
          onChange={onChange}
        />
      ),
    }
  if (definition.events.length)
    fields.on = {
      type: 'custom',
      label: 'When it sends',
      render: ({ value, onChange }) => (
        <RoutesField
          definition={definition}
          value={value as InstanceProps['on']}
          onChange={onChange}
        />
      ),
    }
  const defaultProps: Record<string, unknown> = { v: definition.version }
  for (const setting of definition.settings)
    if (setting.default !== undefined)
      defaultProps[setting.name] = setting.default
  return {
    label: definition.label,
    fields,
    defaultProps,
    render: moduleRender(definition.id),
  }
}

/** A slot's content; called, not mounted, as layout-parts explains. */
type SlotRender = (props?: { className?: string }) => ReactNode

/** Each child takes an equal share of the slot's height. */
const FILL_SLOT =
  'flex size-full min-h-0 min-w-0 flex-col gap-3 [&>*]:min-h-0 [&>*]:flex-1'

const TAB_KEYS = ['A', 'B', 'C', 'D'] as const

/** The launcher's icon for a panel the Code page names; others take Panels. */
const PANEL_ICONS: Record<string, LauncherEntry['icon']> = {
  Review: Icon.CodeReview,
  Editor: Icon.Edit,
  Files: Icon.Files,
  Terminal: Icon.Terminal,
}
type TabKey = (typeof TAB_KEYS)[number]

function TabSlotBridge({
  slotKey,
  visible,
  onPresence,
  onMeta,
  onActivate,
  children,
}: {
  slotKey: TabKey
  visible: boolean
  onPresence: (key: TabKey, count: number) => void
  onMeta: (key: TabKey, meta: PanelTabMeta) => void
  onActivate: (key: TabKey) => void
  children: ReactNode
}) {
  const outerSide = useContext(SideContext)
  const pathsRef = useRef<Set<string>>(new Set())

  const side = useMemo(
    () => ({
      present: (path: string, here: boolean) => {
        const set = pathsRef.current
        const before = set.size
        if (here) set.add(path)
        else set.delete(path)
        if (set.size !== before) onPresence(slotKey, set.size)
        outerSide?.present(path, here)
      },
      empty: (path: string, isEmpty: boolean) => {
        outerSide?.empty(path, isEmpty)
      },
    }),
    [outerSide, onPresence, slotKey],
  )

  const handle = useMemo(
    () => ({
      reportTab: (meta: PanelTabMeta) => onMeta(slotKey, meta),
      activateTab: () => onActivate(slotKey),
      visible,
    }),
    [onMeta, onActivate, slotKey, visible],
  )

  return (
    <SideContext.Provider value={side}>
      <PanelSlotContext.Provider value={handle}>
        {children}
      </PanelSlotContext.Provider>
    </SideContext.Provider>
  )
}

function Tabs(
  props: Record<string, unknown> & { height: number; puck: PuckContext },
) {
  const groupId = useId().replace(/[^A-Za-z0-9_-]/g, '')
  const [activeKey, setActiveKey] = useState<TabKey>('A')
  const [secondaryKey, setSecondaryKey] = useState<TabKey>('B')
  const [splitOpen, setSplitOpen] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [closedKeys, setClosedKeys] = useState<ReadonlySet<TabKey>>(
    () => new Set(),
  )
  const [presentCounts, setPresentCounts] = useState<
    Partial<Record<TabKey, number>>
  >({})
  const [tabMeta, setTabMeta] = useState<Partial<Record<TabKey, PanelTabMeta>>>(
    {},
  )
  const closeSide = useContext(SideCloserContext)
  const tabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({})

  const handlePresence = useCallback((key: TabKey, count: number) => {
    setPresentCounts((prev) =>
      prev[key] === count ? prev : { ...prev, [key]: count },
    )
  }, [])

  const handleMeta = useCallback((key: TabKey, meta: PanelTabMeta) => {
    setTabMeta((prev) => {
      const current = prev[key]
      if (
        current?.label === meta.label &&
        current?.modified === meta.modified &&
        current?.readOnly === meta.readOnly
      ) {
        return prev
      }
      return { ...prev, [key]: meta }
    })
  }, [])

  const activateTab = useCallback((key: TabKey) => {
    setClosedKeys((prev) => {
      if (!prev.has(key)) return prev
      const next = new Set(prev)
      next.delete(key)
      return next
    })
    setActiveKey((prev) => {
      if (prev !== key) setSecondaryKey(prev)
      return key
    })
  }, [])

  const allSlots = TAB_KEYS.map((key, index) => {
    const rawLabel = props[`label${key}`]
    const configuredLabel =
      typeof rawLabel === 'string' && rawLabel.trim()
        ? rawLabel.trim()
        : `Tab ${index + 1}`
    return {
      key,
      configuredLabel,
      Slot: props[`tab${key}`] as SlotRender | undefined,
    }
  })

  const outerPresentation = usePagePresentation()
  const innerPresentation = useMemo(() => ({ fill: true, flush: true }), [])
  const height = outerPresentation.fill
    ? '100%'
    : Math.max(160, Number(props.height) || 560)

  // While arranging every tab shows, so each can take instances.
  if (isArranging(props.puck)) {
    return (
      <FillContext.Provider value>
        <div className="flex flex-col gap-3">
          {allSlots.map(({ key, configuredLabel, Slot }) => (
            <section
              key={key}
              className="flex flex-col gap-1.5"
              style={{ height: outerPresentation.fill ? 400 : height }}
            >
              <h3 className="text-xs font-medium text-ink-muted">
                {configuredLabel}
              </h3>
              {Slot?.({ className: FILL_SLOT })}
            </section>
          ))}
        </div>
      </FillContext.Provider>
    )
  }

  const populatedKeys = TAB_KEYS.filter(
    (key) => (presentCounts[key] ?? 0) > 0 || closedKeys.has(key),
  )
  const candidateKeys: readonly TabKey[] =
    populatedKeys.length > 0 ? populatedKeys : TAB_KEYS.slice(0, 3)
  const openKeys = candidateKeys.filter((key) => !closedKeys.has(key))
  const effectiveActive: TabKey | undefined = openKeys.includes(activeKey)
    ? activeKey
    : openKeys[0]
  const effectiveSecondary: TabKey | undefined =
    splitOpen && openKeys.length >= 2
      ? openKeys.includes(secondaryKey) && secondaryKey !== effectiveActive
        ? secondaryKey
        : openKeys.find((key) => key !== effectiveActive)
      : undefined
  const isSplit = Boolean(splitOpen && effectiveActive && effectiveSecondary)

  const closeTab = (key: TabKey) => {
    // The last tab takes its group with it when the group sits in a split
    // side: the side closes, and the tab is there again when it opens.
    if (openKeys.length === 1 && openKeys[0] === key && closeSide) {
      setMaximized(false)
      closeSide()
      return
    }
    setClosedKeys((prev) => {
      const next = new Set(prev)
      next.add(key)
      return next
    })
    if (openKeys.length <= 2) setSplitOpen(false)
  }

  const onTabListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (openKeys.length === 0 || !effectiveActive) return
    const currentIndex = openKeys.indexOf(effectiveActive)
    if (currentIndex < 0) return
    let nextIndex = -1
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % openKeys.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + openKeys.length) % openKeys.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = openKeys.length - 1
    }
    if (nextIndex < 0) return
    event.preventDefault()
    const nextKey = openKeys[nextIndex]
    if (!nextKey) return
    activateTab(nextKey)
    tabRefs.current[nextKey]?.focus()
  }

  // The + menu names the kind of panel each slot opens (Editor), not the
  // document it last reported as its tab title.
  const kindOf = (key: TabKey) =>
    allSlots.find((entry) => entry.key === key)!.configuredLabel

  return (
    <FillContext.Provider value>
      <div
        data-panel-group="tabs"
        data-maximized={maximized ? 'true' : 'false'}
        onKeyDown={(event) => {
          if (maximized && event.key === 'Escape') setMaximized(false)
        }}
        className={cn(
          'flex min-h-0 min-w-0 flex-col overflow-hidden bg-sheet',
          maximized
            ? 'theorem-panel-maximized'
            : !outerPresentation.flush && 'rounded-xl border border-separator',
        )}
        style={maximized ? undefined : { height }}
      >
        <div
          data-slot="panel-tab-bar"
          className="flex h-8 shrink-0 items-center gap-1 border-b border-separator bg-sheet px-1.5 tracking-normal"
        >
          <div className="flex min-w-0 flex-1 items-center gap-0.5">
            <div
              role="tablist"
              aria-label="Panel views"
              onKeyDown={onTabListKeyDown}
              className="flex min-w-0 items-stretch gap-0.5 overflow-x-auto [scrollbar-width:none]"
            >
              {openKeys.map((key) => {
                const slot = allSlots.find((entry) => entry.key === key)!
                const meta = tabMeta[key]
                const displayLabel = meta?.label || slot.configuredLabel
                const selected = key === effectiveActive
                return (
                  <div
                    key={key}
                    className={cn(
                      'group relative flex h-8 shrink-0 items-center rounded-t-md transition-colors hover:bg-hover',
                      selected
                        ? 'text-ink after:pointer-events-none after:absolute after:inset-x-1 after:bottom-0 after:border-b-2 after:border-focus'
                        : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <button
                      ref={(node) => {
                        tabRefs.current[key] = node
                      }}
                      type="button"
                      role="tab"
                      id={`${groupId}-tab-${key}`}
                      aria-controls={`${groupId}-panel-${key}`}
                      aria-selected={selected}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => activateTab(key)}
                      className={cn(
                        'flex h-full min-w-0 max-w-44 items-center gap-1 ps-2 pe-1 text-xs tracking-normal outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
                        selected && 'font-medium',
                      )}
                    >
                      <span className="min-w-0 truncate">{displayLabel}</span>
                      {meta?.modified && (
                        <span
                          aria-label="Unsaved changes"
                          className="size-1.5 shrink-0 rounded-full bg-attention"
                        />
                      )}
                      {meta?.readOnly && (
                        <span className="shrink-0 rounded border border-separator px-1 text-[10px] text-ink-faint">
                          RO
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-label={`Close ${displayLabel}`}
                      title={`Close ${displayLabel}`}
                      onClick={() => closeTab(key)}
                      className={cn(
                        'me-1 flex size-4 shrink-0 items-center justify-center rounded text-ink-muted transition-opacity hover:bg-ink/10 hover:text-ink hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus',
                        selected
                          ? 'opacity-65'
                          : 'opacity-0 group-hover:opacity-75 group-focus-within:opacity-75',
                      )}
                    >
                      <X aria-hidden="true" className="size-3" />
                    </button>
                  </div>
                )
              })}
            </div>
            {/* The workbench's own + launcher, with this group's panels as
              its entries: one way to open any of them, open ones brought to
              the front. */}
            <LauncherMenu
              label="Open a panel"
              title="Open a panel"
              align="start"
              triggerClassName="flex size-6 shrink-0 items-center justify-center rounded-md text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-focus data-popup-open:bg-hover"
              groups={[
                candidateKeys.map((key) => ({
                  id: key,
                  label: kindOf(key),
                  icon: PANEL_ICONS[kindOf(key)] ?? Icon.Panels,
                  trailing: openKeys.includes(key) ? 'Open' : undefined,
                  onSelect: () => activateTab(key),
                })),
              ]}
            />
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {openKeys.length >= 2 && (
              <button
                type="button"
                aria-pressed={isSplit}
                aria-label={
                  isSplit
                    ? 'Switch to tabbed view'
                    : 'Split panels side by side'
                }
                title={
                  isSplit
                    ? 'Switch to tabbed view'
                    : 'Split panels side by side'
                }
                onClick={() => setSplitOpen((open) => !open)}
                className={cn(
                  'flex h-6 w-6 items-center justify-center gap-1 rounded-md text-xs text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-focus xl:w-auto xl:px-1.5',
                  isSplit && 'bg-selected text-ink',
                )}
              >
                <Columns2 aria-hidden="true" className="size-3.5" />
                <span className="hidden xl:inline">Split</span>
              </button>
            )}
            <button
              type="button"
              aria-pressed={maximized}
              aria-label={maximized ? 'Restore panel size' : 'Maximize panel'}
              title={maximized ? 'Restore panel size' : 'Maximize panel'}
              onClick={() => setMaximized((m) => !m)}
              className={cn(
                'flex h-6 w-6 items-center justify-center rounded-md text-ink-muted outline-none hover:bg-hover hover:text-ink focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-focus',
                maximized && 'bg-selected text-ink',
              )}
            >
              {maximized ? (
                <Minimize2 aria-hidden="true" className="size-3.5" />
              ) : (
                <Maximize2 aria-hidden="true" className="size-3.5" />
              )}
            </button>
          </div>
        </div>

        <PagePresentationContext.Provider value={innerPresentation}>
          <div
            className={cn(
              'relative min-h-0 flex-1 overflow-hidden',
              isSplit
                ? 'grid grid-cols-1 divide-y divide-separator lg:grid-cols-2 lg:divide-x lg:divide-y-0'
                : 'flex flex-col',
            )}
          >
            {allSlots.map(({ key, Slot }) => {
              if (!Slot || closedKeys.has(key)) return null
              const isShown =
                key === effectiveActive ||
                (isSplit && key === effectiveSecondary)
              return (
                <div
                  key={key}
                  role="tabpanel"
                  id={`${groupId}-panel-${key}`}
                  aria-labelledby={`${groupId}-tab-${key}`}
                  hidden={!isShown}
                  className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
                >
                  <TabSlotBridge
                    slotKey={key}
                    visible={isShown}
                    onPresence={handlePresence}
                    onMeta={handleMeta}
                    onActivate={activateTab}
                  >
                    {Slot({ className: FILL_SLOT })}
                  </TabSlotBridge>
                </div>
              )
            })}
            {openKeys.length === 0 && (
              <div className="flex h-full items-center justify-center p-4 text-xs text-ink-muted">
                No panel is open. Open one with +.
              </div>
            )}
          </div>
        </PagePresentationContext.Provider>
      </div>
    </FillContext.Provider>
  )
}

const layoutComponents: Record<string, ComponentConfig> = {
  [SPLIT_TYPE]: {
    label: 'Split',
    fields: {
      direction: {
        type: 'radio',
        label: 'Direction',
        options: [
          { label: 'Side by side', value: 'row' },
          { label: 'Stacked', value: 'column' },
        ],
      },
      ratio: { type: 'number', label: 'First share (%)', min: 10, max: 90 },
      fixed: {
        type: 'select',
        label: 'Keeps its size',
        options: [
          { label: 'Neither side', value: 'none' },
          { label: 'The first side', value: 'first' },
          { label: 'The second side', value: 'second' },
        ],
      },
      size: { type: 'number', label: 'Its size (px)', min: 120 },
      fold: {
        type: 'radio',
        label: 'Hide the second side while it has nothing to show',
        options: [
          { label: 'Yes', value: true },
          { label: 'No', value: false },
        ],
      },
      height: { type: 'number', label: 'Height (px)', min: 160 },
      first: { type: 'slot' },
      second: { type: 'slot' },
    },
    defaultProps: {
      direction: 'row',
      ratio: 50,
      fixed: 'none',
      size: 400,
      fold: false,
      height: 560,
      first: [],
      second: [],
    },
    render: (props) => <Split {...(props as unknown as SplitProps)} />,
  },
  [TABS_TYPE]: {
    label: 'Tabs',
    fields: {
      labelA: { type: 'text', label: 'First tab' },
      labelB: { type: 'text', label: 'Second tab' },
      labelC: { type: 'text', label: 'Third tab' },
      labelD: { type: 'text', label: 'Fourth tab' },
      height: { type: 'number', label: 'Height (px)', min: 160 },
      tabA: { type: 'slot' },
      tabB: { type: 'slot' },
      tabC: { type: 'slot' },
      tabD: { type: 'slot' },
    },
    defaultProps: {
      labelA: 'First',
      labelB: 'Second',
      labelC: 'Third',
      labelD: 'Fourth',
      height: 560,
      tabA: [],
      tabB: [],
      tabC: [],
      tabD: [],
    },
    render: (props) => (
      <Tabs {...(props as unknown as Parameters<typeof Tabs>[0])} />
    ),
  },
}

function PageRoot({
  fill,
  flush,
  children,
}: {
  fill: boolean
  flush: boolean
  children?: ReactNode
}) {
  const presentation = useMemo(() => ({ fill, flush }), [fill, flush])
  // On a page that fills the window, a module placed straight on the page
  // fills its share of it, as one in a split's side does.
  return (
    <PagePresentationContext.Provider value={presentation}>
      <FillContext.Provider value={fill}>
        <div className={rootClass(presentation)}>{children}</div>
      </FillContext.Provider>
    </PagePresentationContext.Provider>
  )
}

const missingComponent: ComponentConfig = {
  label: 'Missing module',
  fields: {},
  permissions: { duplicate: false },
  render: ({ missing }) => <MissingModule missing={missing} />,
}

/** The page's Puck config, for these modules. */
/** The page itself, one function for good, as a module's is (`moduleRender`). */
const drawRoot = ({
  children,
  fill,
  frames,
}: {
  children?: ReactNode
  fill?: unknown
  frames?: unknown
}) => (
  <PageRoot fill={fill === true} flush={frames === 'flush'}>
    {children}
  </PageRoot>
)

export function pageConfig(
  modules: ReadonlyArray<ModuleDefinition>,
  // The Work modules stay renderable for pages that hold them; with the
  // tracker off they are just not offered.
  offerWork = true,
  // Nor is an interface, with interfaces on pages off.
  offerStudio = true,
): Config {
  const components: Record<string, ComponentConfig> = { ...layoutComponents }
  for (const definition of modules)
    components[definition.id] = moduleComponent(definition)
  components[MISSING_TYPE] = missingComponent
  const of = (category: ModuleDefinition['category']) =>
    modules.filter((m) => m.category === category && (offerStudio || m.id !== STUDIO_MODULE)).map((m) => m.id)
  const installed = of('Installed')
  const composite = of('Composite')
  return {
    root: {
      fields: {
        fill: {
          type: 'radio',
          label: 'Fills the window',
          options: [
            { label: 'Yes', value: true },
            { label: 'No', value: false },
          ],
        },
        frames: {
          type: 'radio',
          label: 'Modules sit',
          options: [
            { label: 'In cards', value: 'cards' },
            { label: 'Flush, as one surface', value: 'flush' },
          ],
        },
      },
      render: drawRoot,
    },
    categories: {
      layout: { title: 'Layout', components: [...LAYOUT_TYPES] },
      theorem: { title: 'Theorem', components: of('Theorem') },
      work: { title: 'Work', components: of('Work'), visible: offerWork },
      // A heading over nothing says nothing, so these show once they hold one.
      installed: {
        title: 'Installed',
        components: installed,
        visible: installed.length > 0,
      },
      composite: {
        title: 'Made from modules',
        components: composite,
        visible: composite.length > 0,
      },
      other: { title: 'Other', visible: false, components: [MISSING_TYPE] },
    },
    components,
  }
}

/** The config for the catalog as it is now, rebuilt when the catalog changes. */
export function usePageConfig(): Config {
  const catalog = useModuleCatalog()
  const work = useWorkAvailable()
  const studio = useStudioPart('pages')
  return useMemo(() => pageConfig(allModules(catalog), work, studio), [catalog, work, studio])
}
