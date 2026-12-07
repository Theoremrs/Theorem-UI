// SOURCING: Base UI Menu (account menu), @dnd-kit/core + @dnd-kit/sortable + @dnd-kit/modifiers (reordering the destinations), @dnd-kit/accessibility (saying a keyboard move aloud), Kit's home slot (the stage stands the fox in it), the agent terminal toggle, ThemeToggle (next-themes light/dark), the shell's mode routes and tenant hook, the opened folders (whether the Vault is offered), the sign-in helpers (sign out), glass/liquid-glass (the junction's tab is a pane of the navigation panel's glass)
import { Menu } from '@base-ui/react/menu'
import { LiveRegion, useAnnouncement } from '@dnd-kit/accessibility'
import { DndContext, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import type { Announcements, DragEndEvent } from '@dnd-kit/core'
import {
  restrictToParentElement,
  restrictToVerticalAxis,
} from '@dnd-kit/modifiers'
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useLayoutEffect, useRef, useState } from 'react'
import type {
  ComponentProps,
  CSSProperties,
  KeyboardEvent,
  ReactNode,
} from 'react'
import { Icon } from '@/components/icons'
import { useLiquidGlass } from '@/components/glass/liquid-glass/use-liquid-glass'
import type { LiquidEdges } from '@/components/glass/liquid-glass/use-liquid-glass'
import { Button } from '@/components/ui/button'
import { useTheme } from 'next-themes'
import { ThemeToggle } from '@/components/settings/theme-toggle'
import { KitPerch } from '@/components/kit/kit-stage'
import { useSurfaceMaterial } from '@/lib/appearance'
import { signOut, useSignInConfigured } from '@/lib/theorem/sign-in'
import { useWorkspaces } from '@/lib/workspace/workspaces'
import { useWorkbenchPlacement } from '@/components/workbench/use-workbench-placement'
import { RailMark } from './rail-marks'
import {
  MODES,
  modeLabel,
  navigatorMode,
  useOpenMode,
  useShellMode,
} from './modes'
import type { ShellMode } from './modes'
import { useTenant } from './projects'
import { useShell } from './shell-state'
import { ChromeMenuPopup, menuItem } from './chrome-menu'

import { Link } from '@tanstack/react-router'
import { useCommandPalette } from './command-palette'
import { WORKBENCH_LABEL } from '@/components/workbench/label'

/** The rail's square controls: destinations and the account. */
const railButton =
  'group/rail relative flex size-(--nav-rail-tile) items-center justify-center rounded-[10px] text-ink-faint transition-colors duration-100 outline-none hover:bg-ink/8 hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus'
/** A destination's height: its tile and the rhythm between destinations. */
const destinationHeight = 'h-[calc(var(--nav-rail-tile)+0.5rem)]'
/** An initial in the accent's outline: the tenant on its account, Theorem on its brand. */
const initialTile =
  'flex size-8 shrink-0 items-center justify-center rounded-[9px] border-[1.5px] border-redwood pt-px font-heading text-[18px] font-semibold leading-none text-redwood'
/** In the labelled rail a destination is a row across it: its mark, then its name. */
const labelledRow =
  'w-full justify-start gap-(--nav-gap) px-[calc((var(--nav-rail-tile)-1.25rem)/2)] [font:var(--recipe-nav-label)] aria-[current=page]:[font:var(--recipe-nav-selected)]'

/**
 * How the rail shows: the person's choice, unless the window cannot hold the
 * labelled rail beside the open panel and a usable sheet (35rem), when it
 * falls back to its icons. The fall-back never overwrites the choice, so the
 * labels come back when the window does.
 */
export function useRailPresentation() {
  const desired = useShell((s) => s.railPresentation)
  const mode = useShellMode()
  const panelOpen = useShell((s) => !s.panelCollapsed[navigatorMode(mode)])
  const panelWidth = useShell((s) => s.panelWidth)
  const [viewport, setViewport] = useState(() =>
    typeof window === 'undefined' ? 0 : window.innerWidth,
  )
  useLayoutEffect(() => {
    const measure = () => setViewport(window.innerWidth)
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  if (desired !== 'labels') return 'icons'
  const root =
    typeof document === 'undefined'
      ? 16
      : parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  const needed = 13.75 * root + (panelOpen ? panelWidth : 0) + 35 * root
  return viewport >= needed ? 'labels' : 'icons'
}

/** Shows and hides the destinations' names beside their marks. */
function LabelsToggle({ labels = false }: { labels?: boolean }) {
  const desired = useShell((s) => s.railPresentation)
  return (
    <button
      type="button"
      aria-label="Rail labels"
      aria-pressed={desired === 'labels'}
      onClick={() =>
        useShell
          .getState()
          .setRailPresentation(desired === 'labels' ? 'icons' : 'labels')
      }
      className={`${railButton} aria-pressed:text-ink ${labels ? labelledRow : 'mb-1'}`}
    >
      <Icon.Layout className="size-5 shrink-0" />
      {labels && <span className="min-w-0 truncate">Rail labels</span>}
    </button>
  )
}

/** The signed-in tenant as an initial outlined in the accent, with account actions behind it. */
function AccountMenu({ labels = false }: { labels?: boolean }) {
  const tenant = useTenant()
  const railLabels = useShell((s) => s.railPresentation === 'labels')
  const signIn = useSignInConfigured()

  return (
    <Menu.Root>
      {labels ? (
        <Menu.Trigger
          aria-label={tenant ? `Account, ${tenant}` : 'Account'}
          className={`${railButton} ${labelledRow} h-11 text-ink data-popup-open:bg-ink/8`}
        >
          <span aria-hidden className={initialTile}>
            {tenant?.charAt(0).toUpperCase()}
          </span>
          <span className="min-w-0 truncate">{tenant ?? 'Account'}</span>
        </Menu.Trigger>
      ) : (
        <Menu.Trigger
          aria-label={tenant ? `Account, ${tenant}` : 'Account'}
          className={`${initialTile} transition-colors duration-100 outline-none hover:bg-redwood/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus data-popup-open:bg-redwood/15`}
        >
          {tenant?.charAt(0).toUpperCase()}
        </Menu.Trigger>
      )}
      <Menu.Portal>
        <Menu.Positioner
          side="right"
          align="end"
          sideOffset={8}
          className="z-50"
        >
          <ChromeMenuPopup
            data-appearance-part="popover"
            data-appearance-recipe="ui.label"
            className="min-w-52"
          >
            {tenant && (
              <>
                <div className="truncate px-2 pt-1 pb-1.5 text-sm font-medium">
                  {tenant}
                </div>
                <Menu.Separator className="my-1 h-px bg-separator" />
              </>
            )}
            <Menu.Item className={menuItem} render={<Link to="/settings" />}>
              <Icon.Settings className="size-4 text-ink-muted" />
              <span className="min-w-0 flex-1">Settings</span>
            </Menu.Item>
            <Menu.Item
              className={menuItem}
              onClick={() => {
                const shell = useShell.getState()
                shell.setRailPresentation(
                  shell.railPresentation === 'labels' ? 'icons' : 'labels',
                )
              }}
            >
              <Icon.Layout className="size-4 text-ink-muted" />
              <span className="min-w-0 flex-1">
                {railLabels ? 'Hide rail labels' : 'Show rail labels'}
              </span>
            </Menu.Item>
            <Menu.Item
              className={menuItem}
              onClick={() => useCommandPalette.getState().setOpen(true)}
            >
              <Icon.Search className="size-4 text-ink-muted" />
              <span className="min-w-0 flex-1">Search</span>
              <span className="text-xs text-ink-faint">⌘K</span>
            </Menu.Item>
            {signIn && (
              <>
                <Menu.Separator className="my-1 h-px bg-separator" />
                <Menu.Item className={menuItem} onClick={() => void signOut()}>
                  Sign out
                </Menu.Item>
              </>
            )}
          </ChromeMenuPopup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

/** Opens the workbench beside the conversation (where it was last docked), and closes it. */
function TerminalToggle({ labels = false }: { labels?: boolean }) {
  const { requestedPlacement, toggle } = useWorkbenchPlacement()
  const open = requestedPlacement !== undefined
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={WORKBENCH_LABEL}
      aria-pressed={open}
      onClick={() => toggle()}
      className={`${railButton} aria-pressed:text-ink ${labels ? labelledRow : 'mb-2'}`}
    >
      <Icon.Terminal className="size-5 shrink-0" strokeWidth={1.75} />
      {labels && <span className="min-w-0 truncate">Terminal</span>}
    </Button>
  )
}

/** The labelled rail's theme row: the light or dark switch with its name. */
function ThemeRow() {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  return (
    <button
      type="button"
      aria-label={`Theme, switch to ${dark ? 'light' : 'dark'} mode`}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
      className={`${railButton} ${labelledRow}`}
    >
      {dark ? (
        <Icon.Sun className="size-5 shrink-0" />
      ) : (
        <Icon.Moon className="size-5 shrink-0" />
      )}
      <span className="min-w-0 truncate">Theme</span>
    </button>
  )
}

/** The labelled rail's head: Theorem, and whose workspace this is. */
function Brand() {
  const tenant = useTenant()
  return (
    <div
      data-rail-brand=""
      className="mb-2 flex min-h-12 items-center gap-(--nav-gap) self-stretch px-[calc(var(--nav-rail-inset)+(var(--nav-rail-tile)-2rem)/2)]"
    >
      <span aria-hidden className={initialTile}>
        T
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-ink [font:var(--recipe-nav-title)]">
          Theorem
        </span>
        {tenant && (
          <span data-nav-meta="" className="truncate">
            {tenant}
          </span>
        )}
      </span>
    </div>
  )
}

/**
 * The sheet reaching into the rail behind the active destination: a tab whose
 * right end flows into the sheet's edge through two concave corners. It paints
 * what it joins, so the join has no seam: the mode's panel while that is open,
 * otherwise the sheet's field at the tab's own height (appearance.css). It
 * slides when the mode changes.
 */
function Junction({ y, lead, h, t, flush, joins }: Junction) {
  const tab = useRef<HTMLSpanElement>(null)
  const material = useSurfaceMaterial('navigation')
  // Under glass the panel is a liquid pane (floating-card.tsx), so the tab
  // that opens onto it is drawn by the same renderer in the same glass.
  const liquid =
    joins === 'navigation' && (material === 'liquid' || material === 'glass')
  // It runs on into the panel through concave corners drawn in the same
  // glass, so the panel alone shows the selection; level with the top it runs
  // straight on into the panel's top edge, with no corner above.
  useLiquidGlass(tab, liquid, TAB_EDGES, {
    pane: '[data-appearance-part="navigation"]',
    top: !flush,
    bottom: true,
  })
  return (
    <div
      aria-hidden="true"
      className="rail-junction"
      data-joins={joins}
      data-flush={flush || undefined}
      style={
        {
          '--rail-y': `${y}px`,
          '--junction-lead': `${y - lead}px`,
          '--junction-item': `${h}px`,
          '--rail-t': t,
        } as CSSProperties
      }
    >
      <span ref={tab} className="rail-junction-tab" />
      <span className="rail-junction-corner" data-edge="top" />
      <span className="rail-junction-corner" data-edge="bottom" />
    </div>
  )
}

/** The tab runs on into the panel on its right, so that side does not curve. */
const TAB_EDGES: LiquidEdges = {
  top: true,
  right: false,
  bottom: true,
  left: true,
}

type Junction = {
  y: number
  /** Where the tab's top edge starts: y, or the sheet's top when it is flush. */
  lead: number
  h: number
  t: number
  /** The tab is the first, level with the sheet's top edge, and runs straight on into it. */
  flush: boolean
  /** The surface the tab opens onto: the mode's panel, or the sheet. */
  joins: 'navigation' | 'sheet'
}

/**
 * Reveals the files in the navigator beside the rail, over the mode's own
 * list, and hides them again. It changes what the panel shows, not where the
 * person is. On the desktop the IDE and the Vault cover the panel, so from them
 * it goes back to Chat; a phone's drawer shows the panel over every mode.
 */
function FilesControl({
  collapsible,
  labels,
}: {
  collapsible: boolean
  labels: boolean
}) {
  const mode = useShellMode()
  const openMode = useOpenMode()
  const panelMode = navigatorMode(mode)
  const panelOpen = useShell((s) => !s.panelCollapsed[panelMode])
  const filesShown = useShell((s) => s.filesShown)
  const covered = collapsible && panelMode !== mode
  const showing = filesShown && !covered && (panelOpen || !collapsible)
  const toggle = () => {
    const shell = useShell.getState()
    if (showing) return shell.setFilesShown(false)
    shell.setPanelOpen(panelMode, true)
    shell.setFilesShown(true)
    if (covered) void openMode('chat')
  }
  return (
    <button
      type="button"
      aria-label="Files"
      aria-pressed={showing}
      onClick={toggle}
      className={`${railButton} ${destinationHeight} aria-pressed:text-ink ${labels ? labelledRow : ''}`}
    >
      <RailMark.Files className="size-5 shrink-0" />
      {labels && <span className="min-w-0 truncate">Files</span>}
    </button>
  )
}

/**
 * The rail's destinations in the order the person dragged them into. Modes the
 * saved order does not name, such as one added since, follow in their default
 * order.
 */
export function orderModes(order: readonly ShellMode[]) {
  const rank = (mode: ShellMode) => {
    const saved = order.indexOf(mode)
    return saved < 0
      ? order.length + MODES.findIndex((entry) => entry.mode === mode)
      : saved
  }
  return [...MODES].sort((a, b) => rank(a.mode) - rank(b.mode))
}

/** What a screen reader hears while a destination is dragged. */
const announcements: Announcements = {
  onDragStart: ({ active }) =>
    `Picked up ${modeLabel(active.id as ShellMode)}.`,
  onDragOver: ({ active, over }) =>
    over && active.id !== over.id
      ? `${modeLabel(active.id as ShellMode)} is over ${modeLabel(over.id as ShellMode)}.`
      : undefined,
  onDragEnd: ({ active, over }) =>
    over && active.id !== over.id
      ? `${modeLabel(active.id as ShellMode)} moved to ${modeLabel(over.id as ShellMode)}'s place.`
      : `${modeLabel(active.id as ShellMode)} stayed in place.`,
  onDragCancel: ({ active }) =>
    `${modeLabel(active.id as ShellMode)} stayed in place.`,
}

/**
 * One destination, which drags to a new place on the rail. The press still
 * opens it: a drag starts only after the pointer travels, and the click that
 * ends a drag is dropped by the rail.
 */
function Destination({
  mode,
  register,
  onMove,
  className,
  children,
  ...button
}: Omit<ComponentProps<'button'>, 'onKeyDown'> & {
  mode: ShellMode
  register: (mode: ShellMode, node: HTMLButtonElement | null) => void
  onMove: (mode: ShellMode, by: -1 | 1) => void
  children: ReactNode
}) {
  const {
    setNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: mode })
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!event.altKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    onMove(mode, event.key === 'ArrowUp' ? -1 : 1)
  }
  return (
    <button
      {...button}
      {...attributes}
      {...listeners}
      ref={(node) => {
        setNodeRef(node)
        register(mode, node)
      }}
      type="button"
      onKeyDown={onKeyDown}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`${className} touch-none ${isDragging ? 'z-10 cursor-grabbing' : ''}`}
    >
      {children}
    </button>
  )
}

/**
 * The global rail: one destination per mode, and Kit, the terminal and the
 * account at the foot. Destinations drag into the order the person wants, and
 * keep their colours as they move.
 * It is the base the sheet sits on, and stacks above the sheet's shadow and
 * glow so the junction's tab stays level with the panel it joins. The first
 * destination is level with the sheet's top edge, so no rail shows above it;
 * while it is the active one its tab runs straight on into that edge. On the
 * desktop the active destination also shows and hides its mode's panel.
 */
export function Rail({
  collapsible = false,
  workspaceFull = false,
  labels = false,
}: {
  collapsible?: boolean
  workspaceFull?: boolean
  /** The labelled presentation; the shell decides it (useRailPresentation), and the drawer's rail never has it. */
  labels?: boolean
}) {
  const mode = useShellMode()
  const openMode = useOpenMode()
  const panelOpen = useShell((s) => !s.panelCollapsed[mode])
  const filesShown = useShell((s) => s.filesShown)
  const togglePanel = useShell((s) => s.togglePanel)
  const railOrder = useShell((s) => s.railOrder)
  const setRailOrder = useShell((s) => s.setRailOrder)
  // The Vault works on opened folders, so it is offered where they can be.
  const folders = useWorkspaces().available
  const ordered = orderModes(railOrder)
  const modes = ordered.filter(
    (entry) => folders || !('folders' in entry) || entry.mode === mode,
  )
  const order = modes.map((entry) => entry.mode).join()

  const railRef = useRef<HTMLDivElement>(null)
  const destinations = useRef(new Map<ShellMode, HTMLButtonElement>())
  const register = (value: ShellMode, node: HTMLButtonElement | null) => {
    if (node) destinations.current.set(value, node)
    else destinations.current.delete(value)
  }
  const [junction, setJunction] = useState<Omit<Junction, 'joins'>>()
  // On the desktop the Vault lays the sheet over the panel, so the tab joins the sheet there.
  const covered = collapsible && navigatorMode(mode) !== mode
  const joins =
    !workspaceFull && (!collapsible || (panelOpen && !covered))
      ? 'navigation'
      : 'sheet'
  // The labelled rail's brand stands above the first destination, so no tab meets the sheet's top.
  const flush = !labels && modes[0]?.mode === mode
  useLayoutEffect(() => {
    const rail = railRef.current
    const active = destinations.current.get(mode)
    if (!rail || !active) return
    const surface = rail
      .closest('.appearance-shell')
      ?.querySelector('[data-active-surface]')
    const measure = () => {
      const box = rail.getBoundingClientRect()
      const { top, height } = active.getBoundingClientRect()
      const y = top - box.top
      const lead =
        flush && surface ? surface.getBoundingClientRect().top - box.top : y
      setJunction({
        y,
        lead: Math.min(lead, y),
        h: height,
        t: box.height ? y / box.height : 0,
        flush,
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(rail)
    observer.observe(active)
    if (surface) observer.observe(surface)
    return () => observer.disconnect()
  }, [mode, order, workspaceFull, flush, labels])

  /** Puts `moved` where `target` is, among every mode, hidden ones included. */
  const place = (moved: ShellMode, target: ShellMode) => {
    const all = ordered.map((entry) => entry.mode)
    const from = all.indexOf(moved)
    const to = all.indexOf(target)
    if (from !== to) setRailOrder(arrayMove(all, from, to))
  }
  // A drag is announced by dnd-kit; a keyboard move is said here.
  const { announce, announcement } = useAnnouncement()
  const move = (moved: ShellMode, by: -1 | 1) => {
    const shown = modes.map((entry) => entry.mode)
    const at = shown.indexOf(moved) + by
    const target = shown[at]
    if (!target) {
      announce(`${modeLabel(moved)} is already ${by < 0 ? 'first' : 'last'}.`)
      return
    }
    place(moved, target)
    announce(
      `${modeLabel(moved)} moved to position ${at + 1} of ${shown.length}.`,
    )
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  )
  // The release that ends a drag also clicks the destination under it.
  const dragged = useRef(false)
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setTimeout(() => (dragged.current = false))
    if (over) place(active.id as ShellMode, over.id as ShellMode)
  }

  return (
    <div
      ref={railRef}
      data-appearance-part="rail"
      data-rail-presentation={labels ? 'labels' : 'icons'}
      className="relative z-10 flex h-full w-(--spacing-rail) shrink-0 flex-col items-center pt-(--sheet-inset) pb-3"
    >
      {junction && <Junction {...junction} joins={joins} />}
      {labels && <Brand />}
      <LiveRegion id="rail-modes-moved" announcement={announcement} />
      <DndContext
        id="rail-modes"
        sensors={sensors}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              'Drag to reorder, or press Alt with the up or down arrow to move this destination.',
          },
        }}
        onDragStart={() => (dragged.current = true)}
        onDragEnd={onDragEnd}
        onDragCancel={() => setTimeout(() => (dragged.current = false))}
      >
        <SortableContext
          items={modes.map((entry) => entry.mode)}
          strategy={verticalListSortingStrategy}
        >
          <nav
            aria-label="Modes"
            className={`flex flex-col gap-1 ${labels ? 'self-stretch px-(--nav-rail-inset)' : ''}`}
          >
            {modes.map(({ mode: value, label, Mark }) => {
              const active = value === mode
              const toggles = active && collapsible
              const modePanelOpen = panelOpen && !filesShown && !workspaceFull
              return (
                <Destination
                  key={value}
                  data-appearance-radius-role="control"
                  mode={value}
                  register={register}
                  onMove={move}
                  aria-label={label}
                  aria-current={active ? 'page' : undefined}
                  aria-expanded={toggles ? modePanelOpen : undefined}
                  onClick={() => {
                    if (dragged.current) return
                    const shell = useShell.getState()
                    const returning = shell.filesShown || workspaceFull
                    // A destination reveals its own list when Files or
                    // the full workspace covers it; a later press can
                    // collapse that list.
                    if (workspaceFull) shell.setWorkbench('closed')
                    if (returning) {
                      shell.setFilesShown(false)
                      shell.setPanelOpen(navigatorMode(value), true)
                    }
                    if (!active) void openMode(value)
                    else if (collapsible && !returning) togglePanel(value)
                  }}
                  className={`${railButton} ${destinationHeight} aria-[current=page]:text-ink aria-[current=page]:hover:bg-transparent ${labels ? labelledRow : ''}`}
                >
                  <Mark className="size-5 shrink-0" />
                  {labels && <span className="min-w-0 truncate">{label}</span>}
                </Destination>
              )
            })}
          </nav>
        </SortableContext>
      </DndContext>
      <div aria-hidden="true" className="my-2 h-px w-5 bg-separator" />
      <div className={labels ? 'self-stretch px-(--nav-rail-inset)' : 'contents'}>
        <FilesControl collapsible={collapsible} labels={labels} />
      </div>
      <div className="flex-1" />
      <KitPerch name="rail" className="mb-1" />
      {labels ? (
        <div className="flex flex-col gap-0.5 self-stretch px-(--nav-rail-inset)">
          {collapsible && <LabelsToggle labels />}
          <TerminalToggle labels />
          <ThemeRow />
          <Link to="/settings" className={`${railButton} ${labelledRow}`}>
            <Icon.Settings className="size-5 shrink-0" />
            <span className="min-w-0 truncate">Settings</span>
          </Link>
          <AccountMenu labels />
        </div>
      ) : (
        <>
          {collapsible && <LabelsToggle />}
          <TerminalToggle />
          <ThemeToggle />
          <AccountMenu />
        </>
      )}
    </div>
  )
}
