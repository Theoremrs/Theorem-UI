// SOURCING: dockview-react via DockShell (desktop layout), the Life field under the desktop sheet (LifeSheet) seen through the side panel's frosted glass (styles.css glass-panel; under liquid glass, glass/liquid-glass curved on all four edges, a card lifted off the sheet after the AG-UI Dojo's floating sidebar the owner's review named), Base UI Drawer (the panel's card over a sheet too narrow to dock it, with the rail on a phone), Base UI useMediaQuery, the shell's ModeView (assistant-ui Thread in chat mode), AgentComposer (Base UI Popover), the shared context menu (context-actions, coss Menu), NotePanel (the block editor), WorkspaceFilePanel, WorkspaceCommands (the folder dialogs and their shortcuts), the workbench docked full screen, beside or under the sheet (WorkbenchDock) and the SideTerminal's gallery, the Vault (React.lazy, so cosmos.gl loads only when it opens)
import { useThreadDisplayTitle } from '@/lib/theorem/thread-title'
import type { SplitviewApi, SplitviewReadyEvent } from 'dockview-react'
import { useParams, useRouterState } from '@tanstack/react-router'
import { AgentComposer } from '@/components/canvas/agent-composer'
import { CustomizeInspectorHost } from '@/components/appearance/customize-inspector'
import { ThemeFieldBackdrop } from '@/components/appearance/theme-field-backdrop'
import {
  contextMenuHandlers,
  keepsBrowserMenu,
} from '@/components/context-actions/context-actions'
import { ContextActionsMenu } from '@/components/context-actions/context-menu'
import { ContextPanel } from './sidebar'
import { DockShell } from './dock'
import { Drawer } from '@base-ui/react/drawer'
import { Icon } from '@/components/icons'
import { ThemeToggle } from '@/components/settings/theme-toggle'
import { LifeSheet } from '@/components/life/life-backdrop'
import { FloatingCard, FLOATING_CARD_VARS } from './floating-card'
import { ComposerFloatHost } from './composer-float'
import {
  SidebarFloatHost,
  followSidebarBox,
  placeSidebar,
  useSidebarFloat,
} from './sidebar-float'
import { useArtifactRuntimes } from '@/components/artifacts/artifact-runtime'
import { createPortal } from 'react-dom'
import './chat-shell.css'
import { LayoutPriority, Orientation, SplitviewReact } from 'dockview-react'
import { modeLabel, navigatorMode, useShellMode } from './modes'
import { useOnNetworkGround } from './network-ground'
import { setGroundHost } from '@/lib/patch/ground'
import { useProjectHomeTitle } from '@/components/projects/project-home'
import { PANEL_WIDTH, useShell } from './shell-state'
import { WorkspaceSurface } from './workspace-surface'
import { Rail } from './rail'
import {
  SideTerminal,
  useCabinetExpanded,
} from '@/components/terminal/side-terminal'
import {
  useWorkbenchPlacement,
  useWorkbenchShortcut,
} from '@/components/workbench/use-workbench-placement'
import { WorkbenchDock } from '@/components/workbench/workbench-dock'
import { ThreadListPrimitive } from '@assistant-ui/react'
import { TooltipIconButton } from '@/components/assistant-ui/elements/tooltip-icon-button'
import {
  CdfProfileScope,
  mergeCdfPortalStyle,
  useCdfPortalAttributes,
  useScopedCdfProfile,
} from '@/components/ui/cdf-profile-scope'
import { useRegisterCdfSurfaceCommand } from '@/lib/cdf/surface-commands'
import { WorkspaceCommands } from '@/components/workspace/workspace-commands'
import { useAppearance, useScopedAppearance } from '@/lib/appearance'
import { cn } from '@/lib/utils'
import { useWorkspaceRole } from '@/lib/workspace-role'
import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { CompactHeaderContext } from '@/components/crm/table-frame'
import { useIsMobile } from '@/hooks/use-media-query'
import type { CSSProperties, Ref } from 'react'

import { ActivityView } from '@/components/activity/activity-view'
import { useActivityView } from '@/lib/workbench/activity/arrangement'
import { WorkspaceOriginHeader } from '@/components/workbench/originating-work-bar'
import { useAgentIdentityControl } from '@/components/agent/agent-profile-dialog'
import { ModePage } from '@/components/pages/mode-page'
import {
  CodeCompactHeaderContext,
  CodePageShown,
  useCodeHeaderClaimed,
} from '@/components/code/code-page-context'
import type { CodeCompactHeaderSlot } from '@/components/code/code-page-context'
import { CodeSearchEverywhere } from '@/components/code/search-everywhere'

const Workbench = lazy(() =>
  import('@/components/workbench/workbench').then((module) => ({
    default: module.Workbench,
  })),
)

const VaultWorkspace = lazy(() =>
  import('@/components/vault/vault-workspace').then((module) => ({
    default: module.VaultWorkspace,
  })),
)

const iconButton = 'size-9 p-2'

function ChatHeader({
  onOpenSidebar,
  floating = false,
}: {
  onOpenSidebar: () => void
  /**
   * Over the node canvas: its controls stand on the ground at the sheet's top
   * corners, with no bar and no title, and the canvas takes the row between.
   */
  floating?: boolean
}) {
  const threadTitle = useThreadDisplayTitle()
  const title = useProjectHomeTitle() ?? threadTitle
  const mode = useShellMode()
  return (
    <header
      className={cn(
        'flex h-14 shrink-0 items-center gap-1 px-2',
        floating && 'pointer-events-none *:pointer-events-auto',
      )}
    >
      <TooltipIconButton
        tooltip="Open sidebar"
        aria-label="Open sidebar"
        className={iconButton}
        onClick={onOpenSidebar}
      >
        <Icon.Layout className="size-[18px]" />
      </TooltipIconButton>
      <ThreadListPrimitive.New
        render={<TooltipIconButton tooltip="New chat" className={iconButton} />}
      >
        <Icon.NewChat className="size-[18px]" />
      </ThreadListPrimitive.New>
      <h1
        className={cn(
          'min-w-0 truncate px-2 text-sm text-ink-muted',
          floating && 'sr-only',
        )}
      >
        {mode === 'chat' ? title || 'New chat' : modeLabel(mode)}
      </h1>
      <div className="appearance-compact-theme ms-auto">
        <ThemeToggle />
      </div>
    </header>
  )
}

/**
 * Navigation over the conversation, without replacing the mounted
 * conversation, where the sheet is too narrow to dock it. It is the same
 * floating card as the docked panel, beside the docked rail; on a phone,
 * where the docked rail is hidden, the drawer brings its own rail. Escape,
 * a press outside and a swipe close it.
 */
function NavigationDrawer({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const panelWidth = useShell((s) => s.panelWidth)
  const { dataAttributes, scopeStyle } = useCdfPortalAttributes()
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} swipeDirection="left">
      <Drawer.Portal>
        <Drawer.Backdrop className="appearance-navigation-backdrop fixed inset-0 z-40 bg-black/30" />
        <Drawer.Viewport className="fixed inset-0 z-50 flex items-stretch justify-start">
          <Drawer.Popup
            // Following a link is a choice made, even one to where the person already is.
            onClick={(event) => {
              if (choosesPlace(event.target as Element)) onOpenChange(false)
            }}
            data-appearance-part="drawer"
            data-surface-role="navigation"
            data-runtime-exclusion={open ? '' : undefined}
            {...dataAttributes}
            style={mergeCdfPortalStyle(scopeStyle, {
              '--drawer-panel': `${panelWidth}px`,
            } as CSSProperties)}
            className={`appearance-navigation-drawer flex h-full max-w-full overscroll-contain outline-none ${FLOATING_CARD_VARS} [--sheet-inset:3px]`}
          >
            <Drawer.Title className="sr-only">Navigation</Drawer.Title>
            <div className="appearance-drawer-rail h-full bg-rail">
              <Rail />
            </div>
            <div className="min-w-0 flex-1 py-(--sheet-inset)">
              <CdfProfileScope
                asContents
                surfaceFamily="navigation"
                surfaceFamilyLabel="All navigation panels"
                instanceId="navigation:drawer"
              >
                <DrawerGlassPanel />
              </CdfProfileScope>
            </div>
          </Drawer.Popup>
        </Drawer.Viewport>
      </Drawer.Portal>
    </Drawer.Root>
  )
}

/** What the dock beside the context panel shows. */
type DockRoute = {
  projectId: string
  threadId: string | undefined
  compactHeader?: CodeCompactHeaderSlot | null
}
const DockRouteContext = createContext<DockRoute | null>(null)

/**
 * A layer kept mounted while another shows. Dockview's views set visibility:
 * visible on themselves, which shows through a hidden parent, so the layer is
 * transparent as well as hidden.
 */
const HIDDEN_LAYER = 'invisible opacity-0'

/**
 * The column beside the panel: the dock, and in IDE mode the IDE's page over
 * it (by default the conversation with Theia beside it). The page loads on
 * its first visit and then stays, hidden, so Theia's editors and layout
 * survive a switch; the dock stays mounted under it for the same reason, and
 * hides while the page shows so the sheet's gradient shows through the page.
 */
function DockView() {
  const route = useContext(DockRouteContext)
  if (!route) throw new Error('DockView renders inside the desktop sheet')
  const code = useShellMode() === 'code'
  const [codeLoaded, setCodeLoaded] = useState(code)
  if (code && !codeLoaded) setCodeLoaded(true)
  return (
    // The bottom workspace overlays the full frame. Keep the conversation's
    // composer above it while the sidebar retains its full height.
    <div
      data-workbench-anchor=""
      className="relative h-full pb-(--workbench-reserve,0px)"
    >
      {/* Dockview layers its panels with z-index; isolate keeps them under the page. */}
      <div inert={code} className={cn('isolate h-full', code && HIDDEN_LAYER)}>
        <DockShell projectId={route.projectId} threadId={route.threadId} />
      </div>
      {codeLoaded && (
        <div
          inert={!code}
          className={cn(
            'absolute inset-x-0 top-0 bottom-(--workbench-reserve,0px) flex flex-col',
            !code && HIDDEN_LAYER,
          )}
        >
          <div className="min-h-0 flex-1">
            <CodePageShown value={code}>
              <CodeCompactHeaderContext.Provider
                value={route.compactHeader ?? null}
              >
                <ModePage mode="code" />
              </CodeCompactHeaderContext.Provider>
            </CodePageShown>
          </div>
          {code && <CodeSearchEverywhere />}
        </div>
      )}
    </div>
  )
}
const PANEL = 'panel'
export const SidebarVisible = createContext(true)

/**
 * Whether a control in the shell can currently be seen and focused. A
 * collapsed sidebar slot carries `hidden` and `inert`, so both are checked as
 * well as the browser's own visibility, for environments that do not follow
 * a hidden ancestor.
 */
/** A link, or the entry for where the person already is: both are a choice made. */
export function choosesPlace(target: Element): boolean {
  return Boolean(
    target.closest('a[href], [aria-current]:not([aria-current="false"])'),
  )
}

export function isShellControlVisible(element: HTMLElement): boolean {
  if (element.closest('[hidden], [inert]')) return false
  if (typeof element.checkVisibility === 'function')
    return element.checkVisibility({ visibilityProperty: true })
  return true
}

/**
 * Moves keyboard focus off a navigation control that just left the screen,
 * whether the sidebar collapsed beside the sheet or became the drawer on a
 * narrow window. A hidden navigation command hands focus to its visible
 * counterpart, otherwise to the drawer trigger (or the first visible command).
 * Returns the control focused, or null when focus stays where it is.
 */
export function transferCollapsedNavigationFocus(
  shell: Element | null | undefined,
  previous: { element: HTMLElement; inShell: boolean } | null,
  sidebarVisible: boolean,
): HTMLElement | null {
  if (!previous?.inShell) return null
  const navigationHidden =
    !sidebarVisible &&
    Boolean(previous.element.closest('[data-appearance-part="navigation"]'))
  if (!navigationHidden && isShellControlVisible(previous.element)) return null
  if (
    document.activeElement !== document.body &&
    document.activeElement !== previous.element
  )
    return null
  const controls = [
    ...(shell?.querySelectorAll<HTMLElement>('button,a,[role="button"]') ?? []),
  ].filter(isShellControlVisible)
  const label = previous.element.getAttribute('aria-label')
  const counterpart = controls.find(
    (control) => label && control.getAttribute('aria-label') === label,
  )
  const trigger = controls.find(
    (control) => control.getAttribute('aria-label') === 'Open sidebar',
  )
  const next = counterpart ?? trigger ?? controls[0] ?? null
  next?.focus()
  return next
}

/**
 * The split slot the sidebar is placed in. A zero-width split can still
 * expose its overflow to keyboard navigation, so while the sidebar is not
 * visible the slot is `hidden` and `inert`, without unmounting its state.
 */
export function SidebarSlot({ ref }: { ref?: Ref<HTMLDivElement> }) {
  const visible = useContext(SidebarVisible)
  return (
    <div
      ref={ref}
      hidden={!visible}
      inert={!visible}
      data-sidebar-slot=""
      className="h-full w-full"
    />
  )
}

function DrawerGlassPanel() {
  const writing = useWorkspaceRole((s) => s.role) === 'writing'
  const shellMode = useShellMode()
  const grounded = shellMode === 'notes' && writing
  const route = useContext(DockRouteContext)
  return (
    <CdfProfileScope
      asContents
      surfaceFamily="navigation"
      surfaceFamilyLabel="All navigation panels"
      instanceId={`navigation:${route?.projectId ?? 'default'}:${shellMode}`}
    >
      <FloatingCard grounded={grounded}>
        <ContextPanel />
      </FloatingCard>
    </CdfProfileScope>
  )
}

/**
 * The side panel as a card lifted off the sheet: inset from the sheet's edges,
 * rounded on every corner and casting a shadow, with the rail's tab for its
 * mode bridging the gap to it. While a focused artifact owns the full-bleed
 * workspace stage (N-01, N-07), the card DOM node moves into SidebarFloatHost
 * (z-[31], matching ComposerFloatHost) without remounting ContextPanel so the
 * full-bleed artifact extends underneath the floating glass sidebar.
 */
function GlassPanel() {
  // Writing in Notes sets the navigation on the ground beside the page.
  const writing = useWorkspaceRole((s) => s.role) === 'writing'
  const mode = useShellMode()
  const grounded = mode === 'notes' && writing
  const hasFocusedArtifact = useArtifactRuntimes(
    (s) => s.expanded !== undefined,
  )
  // A zero-width split can still expose its overflow to keyboard navigation.
  // Hide the mounted slot and bring a floated card back into it on collapse.
  const visible = useContext(SidebarVisible)
  const floating = visible && hasFocusedArtifact && mode === 'chat'
  const float = useSidebarFloat()
  const slot = useRef<HTMLDivElement>(null)
  const [layer] = useState(() => {
    const element = document.createElement('div')
    element.style.height = '100%'
    element.style.width = '100%'
    return element
  })

  useLayoutEffect(() => {
    const element = slot.current
    if (!element) return
    const placement = { floating, layer, slot: element, float }
    placeSidebar(placement)
    return followSidebarBox(placement)
  }, [floating, float, layer])

  return (
    <>
      <SidebarSlot ref={slot} />
      {createPortal(
        <FloatingCard grounded={grounded}>
          <ContextPanel />
        </FloatingCard>,
        layer,
      )}
    </>
  )
}

const splitComponents = {
  [PANEL]: GlassPanel,
  dock: DockView,
}

/**
 * Applies the custom Sidebar width (Customize) to the navigation panel, once per change.
 * The width is written over the saved panel width only when it differs from the custom
 * width applied last, so a width the person dragged to is not lost on the next mount; a
 * change made on the settings route, or a workspace with its own width, still applies.
 */
export function useCustomNavigationWidth(split: SplitviewApi | undefined) {
  const customNavWidth = useAppearance((s) => {
    const ws = s.activeWorkspaceId
    const wsNav = ws
      ? s.overrides.scopedOverrides?.workspaces?.[ws]?.geometry
          ?.navigationWidthPx
      : undefined
    return (
      wsNav ??
      s.overrides.scopedOverrides?.surfaceFamilies?.navigation?.geometry
        ?.navigationWidthPx ??
      s.overrides.geometry?.navigationWidthPx
    )
  })
  useEffect(() => {
    if (customNavWidth === undefined) return
    const clamped = Math.min(
      PANEL_WIDTH.max,
      Math.max(PANEL_WIDTH.min, Math.round(customNavWidth)),
    )
    if (!useShell.getState().applyCustomPanelWidth(clamped)) return
    const panel = split?.getPanel(PANEL)
    if (panel?.api.isVisible) {
      panel.api.setSize({ size: clamped })
    }
  }, [customNavWidth, split])
}

/**
 * The sheet's two columns: the active mode's panel and the dock. The panel
 * keeps its width as the window resizes, can be dragged within its range and
 * closes per mode from the rail.
 */
function SheetSplit({
  onOpenSidebar,
  ...route
}: DockRoute & { onOpenSidebar: () => void }) {
  // The Vault covers the split, and the rail's button drives its own side
  // panel, so the split underneath keeps Chat's panel.
  const shellMode = useShellMode()
  const code = shellMode === 'code'
  const panelMode = navigatorMode(shellMode)
  const panelOpen = useShell((s) => !s.panelCollapsed[panelMode])
  const codeHeaderClaimed = useCodeHeaderClaimed()
  const [split, setSplit] = useState<SplitviewApi>()
  const host = useRef<HTMLDivElement>(null)
  const lastFocus = useRef<{ element: HTMLElement; inShell: boolean } | null>(
    null,
  )
  const preferredWidth = useShell((s) => s.panelWidth)
  // Reserve the minimum working area for the dock, including its auxiliary
  // pane. Each dock can independently collapse that pane as its width changes.
  const { cdfProfile } = useScopedAppearance()
  const dockMinimum =
    cdfProfile.minMainCssPx +
    cdfProfile.minInspectorCssPx +
    cdfProfile.trackGapPx
  useCustomNavigationWidth(split)
  const [overlay, setOverlay] = useState(false)
  const onNetworkGround = useOnNetworkGround()
  useEffect(() => {
    const remember = (event: FocusEvent) => {
      if (
        !(event.target instanceof HTMLElement) ||
        event.target === document.body
      )
        return
      lastFocus.current = {
        element: event.target,
        inShell: Boolean(
          host.current?.closest('.appearance-shell')?.contains(event.target),
        ),
      }
    }
    document.addEventListener('focusin', remember)
    return () => document.removeEventListener('focusin', remember)
  }, [])
  useEffect(() => {
    const element = host.current
    if (!element) return
    let frame = 0
    const measure = () => {
      frame = 0
      const root = parseFloat(
        getComputedStyle(document.documentElement).fontSize,
      )
      setOverlay(element.clientWidth - preferredWidth < dockMinimum * (root / 16))
      const splitEl = element.querySelector<HTMLElement>('.sheet-split')
      if (splitEl && split) {
        split.layout(element.clientWidth, splitEl.clientHeight)
        const navPanel = split.getPanel(PANEL)
        const dockPanel = split.getPanel('dock')
        if (dockPanel) {
          const navW = navPanel?.api.isVisible ? navPanel.api.width : 0
          const targetDockW = Math.max(0, element.clientWidth - navW)
          if (Math.abs(dockPanel.api.width - targetDockW) > 1) {
            dockPanel.api.setSize({ size: targetDockW })
          }
        }
        document.dispatchEvent(new Event('theorem-appearance-reflow'))
      }
    }
    const observer = new ResizeObserver(() => {
      if (!frame) frame = requestAnimationFrame(measure)
    })
    observer.observe(element)
    observer.observe(document.documentElement)
    measure()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [preferredWidth, split, dockMinimum])

  const onReady = ({ api }: SplitviewReadyEvent) => {
    const panelWidth = useShell.getState().panelWidth
    api.addPanel({
      id: PANEL,
      component: PANEL,
      size: panelWidth,
      minimumSize: PANEL_WIDTH.min,
      maximumSize: PANEL_WIDTH.max,
      priority: LayoutPriority.Low,
    })
    // Without a size the dock is added by evenly redistributing every view,
    // which would widen the panel to its maximum.
    api.addPanel({
      id: 'dock',
      component: 'dock',
      size: api.width - panelWidth,
      minimumSize: 0,
      priority: LayoutPriority.High,
    })
    setSplit(api)
  }

  const sidebarVisible = panelOpen && !overlay
  useEffect(() => {
    split?.getPanel(PANEL)?.api.setVisible(sidebarVisible)
    const element = host.current?.querySelector<HTMLElement>('.sheet-split')
    const frame = requestAnimationFrame(() => {
      if (element) split?.layout(element.clientWidth, element.clientHeight)
      transferCollapsedNavigationFocus(
        host.current?.closest('.appearance-shell'),
        lastFocus.current,
        sidebarVisible,
      )
    })
    return () => cancelAnimationFrame(frame)
  }, [split, sidebarVisible, overlay])

  // The width a drag leaves the panel at is the width it reopens with, and an
  // external width update (such as the floated sash over a full-bleed stage)
  // resizes the split panel in lockstep.
  useEffect(() => {
    const panel = split?.getPanel(PANEL)
    if (!panel) return
    const listener = panel.api.onDidDimensionsChange(({ width }) => {
      if (panel.api.isVisible && width > 0)
        useShell.getState().setPanelWidth(width)
    })
    return () => listener.dispose()
  }, [split])

  useEffect(() => {
    const panel = split?.getPanel(PANEL)
    if (!panel || !panel.api.isVisible) return
    if (Math.abs(panel.width - preferredWidth) > 1) {
      panel.api.setSize({ size: preferredWidth })
    }
  }, [split, preferredWidth])

  const compactHeaderNeeded = !sidebarVisible
  const handleCompactOpenSidebar = useCallback(() => {
    if (overlay) onOpenSidebar()
    else useShell.getState().setPanelOpen(panelMode, true)
  }, [overlay, onOpenSidebar, panelMode])
  // On a phone an Index view's title row carries the sidebar button, so there
  // is one header row. Other views keep the shell's.
  const phone = useIsMobile()
  const [viewHeaders, setViewHeaders] = useState(0)
  const claimHeader = useCallback(() => {
    setViewHeaders((count) => count + 1)
    return () => setViewHeaders((count) => count - 1)
  }, [])
  const viewHeader = useMemo(
    () =>
      phone && compactHeaderNeeded && shellMode === 'index'
        ? { onOpenSidebar: handleCompactOpenSidebar, claim: claimHeader }
        : null,
    [
      phone,
      compactHeaderNeeded,
      shellMode,
      handleCompactOpenSidebar,
      claimHeader,
    ],
  )
  const codeCompactHeader = useMemo<CodeCompactHeaderSlot | null>(
    () =>
      code && compactHeaderNeeded
        ? {
            render: () => (
              <ChatHeader onOpenSidebar={handleCompactOpenSidebar} />
            ),
          }
        : null,
    [code, compactHeaderNeeded, handleCompactOpenSidebar],
  )
  const dockRoute = useMemo<DockRoute>(
    () => ({
      projectId: route.projectId,
      threadId: route.threadId,
      compactHeader: codeCompactHeader,
    }),
    [route.projectId, route.threadId, codeCompactHeader],
  )

  return (
    <DockRouteContext.Provider value={dockRoute}>
      <div
        ref={host}
        className={cn(
          'relative flex h-full min-w-0 flex-col',
          // The header's controls stand over the canvas, which keeps clear of them.
          onNetworkGround &&
            (overlay || !panelOpen) &&
            '[--canvas-inset-end:2.75rem] [--canvas-inset-start:5.25rem]',
        )}
        data-appearance-part="shell-allocation"
        data-navigation-hidden={compactHeaderNeeded || undefined}
      >
        {compactHeaderNeeded &&
          !(code && codeHeaderClaimed) &&
          !(viewHeader && viewHeaders > 0) && (
            <div
              className={cn(
                'appearance-compact-header',
                onNetworkGround &&
                  'pointer-events-none absolute inset-x-0 top-0 z-20',
              )}
            >
              {/* With room to dock it, the panel comes back docked; only a
                sheet too narrow for it takes the drawer. */}
              <ChatHeader
                floating={onNetworkGround}
                onOpenSidebar={handleCompactOpenSidebar}
              />
            </div>
          )}
        <div className="min-h-0 flex-1">
          <SidebarVisible.Provider value={sidebarVisible}>
            <CompactHeaderContext value={viewHeader}>
              <SplitviewReact
                className="sheet-split dockview-theme-theorem h-full w-full"
                orientation={Orientation.HORIZONTAL}
                proportionalLayout={false}
                components={splitComponents}
                onReady={onReady}
              />
            </CompactHeaderContext>
          </SidebarVisible.Provider>
        </div>
      </div>
    </DockRouteContext.Provider>
  )
}

/**
 * Desktop shell: the rail is the base, and one rounded sheet sits on it,
 * inset by --sheet-inset from the window, holding the panel and the dock.
 * The sheet lifts off the rail by a shadow in light and a glow in dark.
 * In IDE mode the IDE's page takes the dock's place beside the IDE's panel,
 * and Theia's status bar runs along the bottom of the whole sheet.
 * In Vault mode the Vault fills the sheet; it loads on its first visit and
 * then stays, hidden, so its editors and layout survive a switch, and the
 * panel and dock stay mounted under it for the same reason.
 */
function DesktopShell(route: DockRoute) {
  const agentIdentity = useAgentIdentityControl()
  const mode = useShellMode()
  const workspaceRole = useWorkspaceRole((s) => s.role)
  const {
    placement,
    requestedPlacement,
    toggle: toggleWorkbench,
  } = useWorkbenchPlacement()
  useWorkbenchShortcut(toggleWorkbench)
  const full = requestedPlacement === 'full'
  const activityOpen = useActivityView((s) => s.open)
  // Only the docked right placement takes space in the frame's row.
  const dockedSide = useShell(
    (s) =>
      placement === 'side' &&
      !activityOpen &&
      s.workbenchAttachment === 'docked',
  )
  // The row the workbench writes its sizes to (workbench-dock.tsx), kept as
  // the element so the workbench has it in its first layout effects.
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const [sheetFrame, setSheetFrame] = useState<HTMLDivElement | null>(null)
  const savedFocus = useRef<HTMLElement | null>(null)
  const previousPlacement = useRef(placement)
  useLayoutEffect(() => {
    if (!frame) return
    const sheet = frame.querySelector('[data-appearance-part="sheet-frame"]')
    const remember = (event: Event) => {
      const target = event.target
      if (target instanceof HTMLElement && sheet?.contains(target))
        savedFocus.current = target
    }
    frame.addEventListener('focusin', remember)
    return () => frame.removeEventListener('focusin', remember)
  }, [frame])
  useLayoutEffect(() => {
    const closedWithFocusLost =
      previousPlacement.current !== undefined &&
      placement === undefined &&
      document.activeElement === document.body
    if (
      (previousPlacement.current === 'full' && !full) ||
      closedWithFocusLost
    ) {
      const previous = savedFocus.current
      const fallback = previous?.closest('[data-appearance-part="navigation"]')
        ? frame?.querySelector<HTMLElement>(
            '[data-appearance-part="sheet-frame"] [aria-label="Open sidebar"]',
          )
        : frame?.querySelector<HTMLElement>(
            '[data-appearance-part="sheet-frame"] [aria-label="Message input"]',
          )
      const target = previous?.getClientRects().length ? previous : fallback
      target?.focus({ preventScroll: true })
    }
    previousPlacement.current = placement
  }, [frame, full, placement])
  // Mounted on its first showing, then kept, hidden while closed, so its runs
  // and terminals carry on (components/workbench/workbench-dock.tsx).
  const [workbenchMounted, setWorkbenchMounted] = useState(
    requestedPlacement !== undefined,
  )
  const [activitySlot, setActivitySlot] = useState<{
    host: HTMLDivElement
    shown: boolean
  } | null>(null)
  const setActivityHost = useCallback(
    (host: HTMLDivElement | null, shown: boolean) =>
      setActivitySlot(host ? { host, shown } : null),
    [],
  )
  if ((requestedPlacement !== undefined || activitySlot) && !workbenchMounted)
    setWorkbenchMounted(true)
  const { documentId } = useParams({ strict: false })
  // Going somewhere closes the drawer. Canvas graphs differ only in the search, so
  // the history entry is counted too.
  const entry = useRouterState({ select: (s) => s.location.state.__TSR_key })
  const view = `${mode}:${route.threadId}:${documentId}:${entry}`
  const [drawerView, setDrawerView] = useState<string | null>(null)
  const drawerOpen = drawerView === view
  const setDrawerOpen = (open: boolean) => setDrawerView(open ? view : null)
  if (drawerView !== null && drawerView !== view) setDrawerView(null)
  const vault = mode === 'vault'
  // An expanded artifact cabinet covers the workspace: what it dims is inert.
  const covered = useCabinetExpanded()
  const [vaultLoaded, setVaultLoaded] = useState(vault)
  if (vault && !vaultLoaded) setVaultLoaded(true)
  // The node canvas's ground is the sheet's, under the navigation and the dock.
  const onNetworkGround = useOnNetworkGround()
  const cdfProfile = useScopedCdfProfile()
  const filesShown = useShell((s) => s.filesShown)
  useRegisterCdfSurfaceCommand({
    surfaceKey: 'shell',
    commandId: 'shell.toggle-files',
    shortcut: 'Alt+Shift+F',
    bindShortcut: true,
    toggleValue: filesShown,
    getToggleValue: () => useShell.getState().filesShown,
    onSetToggle: (next) => useShell.getState().setFilesShown(next),
  })
  return (
    <div
      data-appearance-part="shell"
      data-surface-role="canvas"
      data-cdf-surface="shell-frame"
      data-cdf-role-surface="shell"
      data-cdf-role="surface"
      data-cdf-profile={cdfProfile.profileId}
      data-cdf-profile-revision={cdfProfile.profileRevision}
      data-appearance-width-role="usable"
      data-workspace-role={
        mode === 'notes' && !full ? workspaceRole : undefined
      }
      className={cn(
        `appearance-shell flex h-full min-w-0 flex-1 ${FLOATING_CARD_VARS} [--sheet-h:calc(100dvh-2*var(--sheet-inset))] [--sheet-inset:3px]`,
        onNetworkGround && 'on-network-ground',
      )}
    >
      <div
        className="appearance-docked-rail relative z-[31]"
        data-appearance-width-role="rail"
      >
        <Rail collapsible workspaceFull={full} />
      </div>
      {/* A docked cabinet reserves its width here (side-terminal sets
          --cabinet-dock); an overlay reserves none. The workbench sits in the
          same row whatever its placement, so moving it keeps the mounted
          workspace. A right drawer covers the conversation column and a
          bottom drawer spans this frame, including the sidebar. */}
      <div
        ref={setFrame}
        className="relative flex min-h-0 min-w-0 flex-1 flex-row me-(--cabinet-dock,0px) transition-[margin] duration-(--duration-glide) ease-glide"
      >
        <div
          className={cn(
            'relative my-(--sheet-inset) me-(--sheet-inset) min-h-0 min-w-0 flex-1 data-[covered]:opacity-40',
            dockedSide && 'me-0',
          )}
          ref={setSheetFrame}
          data-appearance-part="sheet-frame"
          data-covered={covered || undefined}
          hidden={full}
          inert={covered}
        >
          <div aria-hidden="true" className="lift-glow" />
          <div
            data-active-surface={full ? undefined : ''}
            className="sheet relative h-full overflow-hidden rounded-(--panel-radius) bg-sheet shadow-sheet"
          >
            <ThemeFieldBackdrop />
            {/* Where a node canvas rules its ground, under everything the sheet
                holds (lib/patch/ground). Offered only while Spaces shows one. */}
            <div
              ref={onNetworkGround ? setGroundHost : undefined}
              aria-hidden="true"
              data-slot="ground-host"
              className="pointer-events-none absolute inset-0"
            />
            {/* Dockview layers its panels with z-index; isolate keeps them under the Vault. */}
            <div inert={vault} className="isolate flex h-full flex-col">
              <div data-workspace-area="" className="relative min-h-0 flex-1">
                {/* The field runs under the panel as well as the conversation,
                  while the conversation is the sheet's view. */}
                <LifeSheet active={mode === 'chat' && !full}>
                  <SheetSplit
                    {...route}
                    onOpenSidebar={() => setDrawerOpen(true)}
                  />
                </LifeSheet>
                {/* Full-bleed workspace stage across the entire sheet so focused
                    artifacts extend underneath the floating glass sidebar and
                    composer (N-01, N-07). */}
                <div className="pointer-events-none absolute inset-x-0 top-0 bottom-(--workbench-reserve,0px) z-1">
                  <WorkspaceSurface />
                </div>
              </div>
            </div>
            {vaultLoaded && (
              <div
                inert={!vault}
                className={cn(
                  'absolute inset-0 isolate flex flex-col bg-sheet',
                  !vault && HIDDEN_LAYER,
                )}
              >
                <div className="appearance-vault-header shrink-0">
                  <ChatHeader onOpenSidebar={() => setDrawerOpen(true)} />
                </div>
                <div className="min-h-0 flex-1">
                  <Suspense>
                    <VaultWorkspace active={vault} />
                  </Suspense>
                </div>
              </div>
            )}
          </div>
          {/* Agent activity overlays the sheet without reflowing it, ending above the composer.
              It is not there in the Vault or with the workspace full, which cover the sheet. */}
          {!vault && !full && (
            <ActivityView
              projectId={route.projectId}
              frame={sheetFrame}
              identity={agentIdentity}
              workbenchHost={setActivityHost}
            />
          )}
        </div>
        {workbenchMounted && (
          <WorkbenchDock
            placement={activityOpen && !full ? undefined : requestedPlacement}
            frame={frame}
            activityHost={activitySlot?.host}
            activityShown={activitySlot?.shown}
          >
            {({ shown, companion, immersive }) => (
              <div className="flex h-full min-h-0 flex-col">
                {!activitySlot && <WorkspaceOriginHeader />}
                <div className="min-h-0 flex-1">
                  <Suspense
                    fallback={
                      <p role="status" className="p-3 text-sm">
                        Opening workspace…
                      </p>
                    }
                  >
                    <Workbench
                      key={route.projectId}
                      projectId={route.projectId}
                      shown={shown}
                      companion={companion}
                      immersive={immersive}
                      focusOnMount={!activitySlot}
                    />
                  </Suspense>
                </div>
              </div>
            )}
          </WorkbenchDock>
        )}
      </div>
      <NavigationDrawer open={drawerOpen} onOpenChange={setDrawerOpen} />
    </div>
  )
}
const shellSurfaceContextHandlers = contextMenuHandlers((element) => {
  if (element.closest('[data-customize-dock], [data-context-actions]')) {
    return undefined
  }
  // Drafts, fields, links, media, selections and text keep the browser's
  // menu; Customize this answers the chrome around them (and the palette).
  if (keepsBrowserMenu(element)) return undefined
  return {
    origin: 'surface',
    sources: [],
    records: [],
    domElement: element,
  }
})

/** Rail, panel, conversation and artifacts. Mounted inside TheoremRuntimeProvider. */
export function ChatShell({
  projectId,
  threadId,
}: {
  projectId: string
  threadId: string | undefined
}) {
  const workspaceScopeId = `project:${projectId}`
  useEffect(() => {
    useAppearance.getState().setActiveWorkspaceId(workspaceScopeId)
  }, [workspaceScopeId])

  return (
    <CdfProfileScope asContents workspaceId={workspaceScopeId}>
      <div
        className="flex h-dvh w-full overflow-hidden bg-rail text-ink"
        {...shellSurfaceContextHandlers}
      >
        <DesktopShell projectId={projectId} threadId={threadId} />
        <CustomizeInspectorHost />
        {/* The real composer's element moves here (composer-float.tsx) while a
            focused artifact owns the workspace: above the runtime stage, below
            menus and drawers, at the workspace's foot. Outside the conversation's
            isolated column, which is what traps the composer under the scene. */}
        <SidebarFloatHost />
        <ComposerFloatHost />
        <AgentComposer projectId={projectId} />
        <ContextActionsMenu />
        <WorkspaceCommands />
        <SideTerminal />
      </div>
    </CdfProfileScope>
  )
}
