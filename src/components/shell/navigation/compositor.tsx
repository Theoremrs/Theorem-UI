// SOURCING: the navigation catalog and its resolver (lib/navigation), the shell's persisted arrangements (useShell), coss sidebar (the scrolling list and its group rhythm), useGlideHighlight from components/motion (the one selection pill every module's rows share), lib/theorem/row-neighbour (the arrow-key walk), and the customize popover (./customize). It renders any application's composition the same way: it holds no branch on an application.
import {
  Children,
  Component,
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ErrorInfo, KeyboardEvent, ReactNode } from 'react'
import { SidebarContent } from '@/components/coss/sidebar'
import { Icon } from '@/components/icons'
import { useGlideHighlight } from '@/components/motion'
import { neighbour } from '@/lib/theorem/row-neighbour'
import { useNavigationCatalog } from '@/lib/navigation/registry'
import type {
  NavComposition,
  NavPlacement,
  NavProvider,
} from '@/lib/navigation/registry'
import {
  configOf,
  edit,
  placementOf,
  resolveComposition,
} from '@/lib/navigation/resolve'
import type { ResolvedInstance } from '@/lib/navigation/resolve'
import { cn } from '@/lib/utils'
import { useShell } from '../shell-state'
import { Customize } from './customize'
import { NavStatus } from './nav-status'
import {
  NAV_ICON_BUTTON,
  NavHostContext,
  PlacedContext,
  usePlaced,
} from './placed'
import type { Placed } from './placed'

export { NavHostContext, usePlaced } from './placed'

/** A placed module's view, or why it cannot show; its fault stays inside it. */
class ModuleBoundary extends Component<
  { label: string; children: ReactNode },
  { error?: Error }
> {
  state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`${this.props.label} failed`, error, info.componentStack)
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <NavStatus
        title={`${this.props.label} stopped working`}
        error={this.state.error}
        onRetry={() => this.setState({ error: undefined })}
      />
    )
  }
}

function ModuleFrame({
  instance,
  composition,
  placement,
}: {
  instance: ResolvedInstance
  composition: string
  placement: NavPlacement
}) {
  const { placed, change } = usePlaced()
  const definition = instance.definition
  const label = definition?.label ?? instance.label ?? 'A module'
  return (
    <div
      data-nav-module={instance.module}
      data-nav-instance={instance.id}
      className={cn(
        placement === 'header'
          ? 'flex shrink-0 items-center'
          : 'flex min-w-0 flex-col',
        placement === 'body' && definition?.grow && 'flex-1',
      )}
    >
      {definition ? (
        <ModuleBoundary label={label}>
          <definition.Component
            instance={instance}
            composition={composition}
            config={configOf(definition, instance)}
            placement={placement}
          />
        </ModuleBoundary>
      ) : (
        <NavStatus
          title={
            instance.unavailable === 'out-of-scope'
              ? `${label} is not offered here`
              : `${label} is not available`
          }
          actions={[
            {
              label: `Remove ${label}`,
              text: 'Remove',
              run: () => change(edit.remove(placed, instance.id)),
            },
          ]}
        />
      )}
    </div>
  )
}

/**
 * Lets an `ownHeader` composition detect when its view module stops rendering
 * `NavHeaderControls` (hidden, unavailable, or failed) and mount a fallback
 * header so Customize and Restore defaults stay reachable.
 */
const OwnHeaderContext = createContext<(() => () => void) | null>(null)

/** The header's own controls: customize the panel, and hide it. A view that draws its own header places these in it. */
export function NavHeaderControls() {
  const host = useContext(NavHostContext)
  // A view drawn outside a navigation panel (a story) has nothing to customize.
  const placed = useContext(PlacedContext)
  const registerOwnHeader = useContext(OwnHeaderContext)
  useLayoutEffect(() => {
    if (!placed || !registerOwnHeader) return
    return registerOwnHeader()
  }, [placed, registerOwnHeader])
  if (!placed) return null
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Customize />
      {host && (
        <button
          type="button"
          data-nav-action=""
          aria-label="Hide sidebar"
          onClick={host.hide}
          className={NAV_ICON_BUTTON}
        >
          <Icon.Panels className="size-[18px]" />
        </button>
      )}
    </div>
  )
}

function NavHeader({
  composition,
  label,
  query,
  onQueryChange,
  modules,
}: {
  composition: NavComposition | undefined
  label: string
  query: string
  onQueryChange: (query: string) => void
  /** Modules the person placed in the header, drawn beside the search. */
  modules: ReactNode
}) {
  const Title = composition?.Title
  const Actions = composition?.Actions
  const search = composition?.search
  const searching = query.trim() !== ''
  const chosen = useShell((s) =>
    composition ? s.navigationSearch[composition.id] : undefined,
  )
  const presentation = chosen ?? search?.presentation ?? 'field'
  const [opened, setOpened] = useState(false)
  const searchButton = useRef<HTMLButtonElement>(null)
  // Closing the field from inside it hands focus back to the button that opened it.
  const close = () => {
    setOpened(false)
    if (presentation === 'button') searchButton.current?.focus()
  }
  const fieldShown =
    search !== undefined && (presentation === 'field' || opened || searching)
  const hasModules = Children.count(modules) > 0
  return (
    <div
      data-nav-header=""
      className={cn(
        'flex shrink-0 flex-col gap-(--nav-gap-inside) px-1.5 pt-1.5 pb-(--nav-gap-related)',
        searching && 'min-h-0 flex-1',
      )}
    >
      <div className="flex min-h-12 items-center gap-0.5">
        <div className="min-w-0 flex-1">
          {Title ? (
            <Title />
          ) : (
            <h2 className="truncate px-2 [font:var(--recipe-nav-title)]">
              {label}
            </h2>
          )}
        </div>
        {Actions && <Actions />}
        {search && presentation === 'button' && (
          <button
            ref={searchButton}
            type="button"
            data-nav-action=""
            aria-label={search.label}
            aria-expanded={fieldShown}
            onClick={() => {
              if (fieldShown) onQueryChange('')
              setOpened(!fieldShown)
            }}
            className={NAV_ICON_BUTTON}
          >
            <Icon.Search className="size-[18px]" />
          </button>
        )}
        <NavHeaderControls />
      </div>
      {(fieldShown || hasModules) && (
        <div
          className={cn(
            'flex items-start gap-(--nav-gap-inside)',
            searching && 'min-h-0 flex-1',
          )}
        >
          {search && fieldShown && (
            <div
              className={cn('flex min-w-0 flex-1', searching && 'min-h-0 self-stretch')}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && presentation === 'button') close()
              }}
            >
              <search.Component
                query={query}
                onQueryChange={onQueryChange}
                onDone={() => {
                  onQueryChange('')
                  close()
                }}
              />
            </div>
          )}
          {modules}
        </div>
      )}
    </div>
  )
}

/** The arrow keys walk the rows modules mark as stops, in the order they are drawn. */
function walk(list: HTMLElement | null, event: KeyboardEvent) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  if ((event.target as HTMLElement).closest('input, textarea, [role="menu"]'))
    return
  const stops = [
    ...(list?.querySelectorAll<HTMLElement>('[data-nav-walk]') ?? []),
  ].filter((stop) => stop.checkVisibility())
  if (!stops.length) return
  const focused = (event.target as HTMLElement).closest<HTMLElement>(
    '[data-nav-walk]',
  )
  const at = focused
    ? stops.indexOf(focused)
    : stops.findIndex((stop) => stop.getAttribute('aria-current') === 'page')
  const next = neighbour(
    stops.map((_, index) => String(index)),
    at < 0 ? undefined : String(at),
    event.key === 'ArrowDown' ? 1 : -1,
  )
  if (next === undefined) return
  event.preventDefault()
  stops[Number(next)]?.focus()
}

function Scopes({
  providers,
  composition,
  children,
}: {
  providers: readonly NavProvider[]
  composition: string
  children: ReactNode
}) {
  return providers.reduceRight<ReactNode>(
    (inner, { id, Scope }) =>
      Scope ? (
        <Scope key={id} composition={composition}>
          {inner}
        </Scope>
      ) : (
        inner
      ),
    children,
  )
}

/**
 * One application's navigation, as the person arranged it or as the
 * application ships it: a stable header (title, scoped search, the
 * application's own actions, customize, hide), its modules in order inside
 * the scopes of the providers that contributed them, and footer modules
 * under the scrolling list.
 */
export function NavigationPanel({
  id,
  hidden = false,
}: {
  id: string
  hidden?: boolean
}) {
  const { providers, modules, compositions } = useNavigationCatalog()
  const override = useShell((s) => s.navigation[id])
  const setNavigation = useShell((s) => s.setNavigation)
  const restoreNavigation = useShell((s) => s.restoreNavigation)
  const searchChosen = useShell((s) => s.navigationSearch[id] !== undefined)
  const resolved = useMemo(
    () => resolveComposition(id, compositions, modules, override),
    [id, compositions, modules, override],
  )
  const composition = resolved.composition
  const label = composition?.label ?? id
  const placed = useMemo<Placed>(
    () => ({
      id,
      label,
      placed: override ?? composition?.modules ?? [],
      customized: resolved.customized || searchChosen,
      change: (next) => setNavigation(id, next),
      restore: () => restoreNavigation(id),
    }),
    [
      id,
      label,
      override,
      composition,
      resolved.customized,
      searchChosen,
      setNavigation,
      restoreNavigation,
    ],
  )

  const shown = resolved.instances.filter((instance) => !instance.hidden)
  const at = (placement: NavPlacement) =>
    shown.filter(
      (instance) => placementOf(instance.definition, instance) === placement,
    )
  const header = at('header')
  const footer = at('footer')
  const body = at('body')
  const scoped = new Set([
    ...(composition?.providers ?? []),
    ...shown.flatMap((instance) =>
      instance.definition ? [instance.definition.provider] : [],
    ),
  ])
  const scopes = providers.filter((provider) => scoped.has(provider.id))

  const [query, setQuery] = useState('')
  const searching = query.trim() !== ''
  const [ownHeaderCount, setOwnHeaderCount] = useState(0)
  const registerOwnHeader = useCallback(() => {
    setOwnHeaderCount((count) => count + 1)
    return () => setOwnHeaderCount((count) => Math.max(0, count - 1))
  }, [])
  const listRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  useGlideHighlight(listRef, pillRef, '[data-nav-row="primary"]', 'data-nav-row')

  const frames = (
    instances: readonly ResolvedInstance[],
    placement: NavPlacement,
  ) =>
    instances.map((instance) => (
      <ModuleFrame
        key={instance.id}
        instance={instance}
        composition={id}
        placement={placement}
      />
    ))

  return (
    <PlacedContext.Provider value={placed}>
      <div
        hidden={hidden}
        data-nav-panel=""
        data-nav-composition={id}
        className="flex min-h-0 flex-1 flex-col"
      >
        <Scopes providers={scopes} composition={id}>
          {composition?.ownHeader ? (
            <div className="flex min-h-0 flex-1 flex-col">
              {ownHeaderCount === 0 && (
                <NavHeader
                  composition={composition}
                  label={label}
                  query={query}
                  onQueryChange={setQuery}
                  modules={null}
                />
              )}
              <OwnHeaderContext.Provider value={registerOwnHeader}>
                {frames([...header, ...body], 'body')}
              </OwnHeaderContext.Provider>
            </div>
          ) : (
            <>
              <NavHeader
                composition={composition}
                label={label}
                query={query}
                onQueryChange={setQuery}
                modules={frames(header, 'header')}
              />
              <SidebarContent
                hidden={searching}
                role="navigation"
                aria-label={label}
                className="relative gap-0 px-2 pb-3"
              >
                <div
                  ref={pillRef}
                  aria-hidden
                  data-nav-pill=""
                  style={{ opacity: 0 }}
                  className="pointer-events-none absolute rounded-(--nav-radius) bg-selected"
                />
                <div
                  ref={listRef}
                  data-nav-list=""
                  onKeyDown={(event) => walk(listRef.current, event)}
                  className="flex flex-1 flex-col pt-1"
                >
                  {frames(body, 'body')}
                </div>
              </SidebarContent>
            </>
          )}
          {frames(footer, 'footer')}
        </Scopes>
      </div>
    </PlacedContext.Provider>
  )
}
