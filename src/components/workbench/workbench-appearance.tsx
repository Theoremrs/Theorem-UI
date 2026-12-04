// SOURCING: lib/workbench/terminal-appearance (records, resolution, the look's custom properties); components/terminal/live-terminal-theme (the page's terminal the levels are generated over, as terminal-screen paints it) and lib/appearance (the application's own record); layout-geometry (where the pane being restyled is, and which pane has focus); the shared TerminalAppearanceEditor. The workbench core keeps the workspace's and each pane's record in its layout document (saved with layouts and arrangements; a pane's travels with its tab) and asks for the editor on a right-click of a tab or the `panel.appearance`/`workbench.appearance` actions. This resolves the records and hands the core palettes; the Rust terminal stays the authority for drawing them.
import { X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  SegmentedControl,
  SegmentedControlItem,
} from '@/components/coss/segmented-control'
import { useTerminalTheme } from '@/components/terminal/live-terminal-theme'
import {
  ResetAll,
  TerminalAppearanceEditor,
} from '@/components/terminal/terminal-appearance-editor'
import { useAppearance } from '@/lib/appearance'
import {
  isEmptyOverride,
  lookProperties,
  resolveLook,
  resolveWorkbench,
} from '@/lib/workbench/terminal-appearance'
import type {
  TerminalOverride,
  TerminalPalette,
  WorkbenchRecords,
} from '@/lib/workbench/terminal-appearance'
import type { WorkbenchHandle } from '@/terminal-wasm/theorem_terminal'
import { toBox, useLayoutGeometry } from './layout-geometry'

export type AppearanceHost = Pick<
  WorkbenchHandle,
  | 'appearance_overrides'
  | 'take_appearance_request'
  | 'set_workspace_appearance'
  | 'set_pane_appearance'
  | 'set_workspace_palette'
  | 'set_pane_palette'
  | 'set_cursor'
  | 'layout_geometry'
  | 'cell_size'
>

const EMPTY: WorkbenchRecords = { workspace: null, panes: {} }

/** The editor's width, in CSS pixels. */
const WIDTH = 340

/**
 * Keeps a workbench's terminals in the look its layout records, and opens the
 * editor where the person asked for it. `root` is the workbench's own element:
 * the workspace's type is set on it, so the grid inside remeasures (CellProbe).
 */
export function WorkbenchAppearance({
  host,
  root,
  active = true,
  onWorkspacePalette,
}: {
  host: AppearanceHost
  root: HTMLElement | null
  active?: boolean
  /** The workspace's resolved palette, for the chrome drawn beside the grid (the seams). */
  onWorkspacePalette?: (palette: TerminalPalette | undefined) => void
}) {
  const roles = useTerminalTheme((state) => state.roles)
  const editor = useTerminalTheme((state) => state.editor)
  const page = useMemo(() => ({ roles, editor }), [roles, editor])
  const appOverride = useAppearance((state) => state.appearance.terminal)
  const { geometry, cell } = useLayoutGeometry(host, active)
  const [records, setRecords] = useState<WorkbenchRecords>(EMPTY)
  const [request, setRequest] = useState<{ panel: string | null } | null>(null)
  const [scope, setScope] = useState<'pane' | 'workspace'>('pane')

  // The records change with the layout (a restore, an arrangement, a tab
  // carried in), so they are read each frame while the workbench is visible.
  useEffect(() => {
    if (!active) return
    let frame = 0
    let seen = ''
    const tick = () => {
      const text = host.appearance_overrides()
      if (text !== seen) {
        seen = text
        try {
          setRecords(JSON.parse(text) as WorkbenchRecords)
        } catch {
          setRecords(EMPTY)
        }
      }
      const asked = host.take_appearance_request()
      if (asked) {
        const next = JSON.parse(asked) as { panel: string | null }
        setRequest(next)
        setScope(next.panel ? 'pane' : 'workspace')
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [host, active])

  const focused = geometry?.panes.find((pane) => pane.focused)?.panel?.id
  const resolved = useMemo(
    () => resolveWorkbench(page, appOverride, records, focused),
    [page, appOverride, records, focused],
  )

  // Palettes to the core: the workspace's, each restyled pane's, and none for
  // a pane that is no longer restyled.
  const sent = useRef(new Map<string, string>())
  const sentWorkspace = useRef<string | undefined>(undefined)
  useEffect(() => {
    const workspace = resolved.workspacePalette
      ? JSON.stringify(resolved.workspacePalette)
      : undefined
    if (workspace !== sentWorkspace.current) {
      host.set_workspace_palette(workspace)
      sentWorkspace.current = workspace
    }
    const now = new Map(
      Object.entries(resolved.panes).map(([id, { palette }]) => [
        id,
        JSON.stringify(palette),
      ]),
    )
    for (const [id, json] of now)
      if (sent.current.get(id) !== json) host.set_pane_palette(id, json)
    for (const id of sent.current.keys())
      if (!now.has(id)) host.set_pane_palette(id, undefined)
    sent.current = now
    onWorkspacePalette?.(resolved.workspacePalette)
  }, [host, resolved, onWorkspacePalette])

  useEffect(() => {
    host.set_cursor(
      resolved.look.cursorShape ?? 'panel',
      resolved.look.cursorBlink,
    )
  }, [host, resolved.look.cursorShape, resolved.look.cursorBlink])

  // The workspace's own type on its root; what it does not set inherits the
  // application's from the document root.
  const type = JSON.stringify(resolved.workspaceType)
  useEffect(() => {
    if (!root) return
    const properties = lookProperties(JSON.parse(type))
    for (const [name, value] of Object.entries(properties)) {
      if (value) root.style.setProperty(name, value)
      else root.style.removeProperty(name)
    }
  }, [root, type])

  if (!request) return null
  const pane = request.panel
    ? geometry?.panes.find((p) => p.panel?.id === request.panel)
    : undefined
  // A pane that has gone (closed while the editor was open) leaves the workspace's.
  const level = request.panel && pane && scope === 'pane' ? 'pane' : 'workspace'
  const workspaceOverride = resolved.workspace ?? {}
  const value: TerminalOverride =
    level === 'pane'
      ? (resolved.panes[request.panel!]?.override ?? {})
      : workspaceOverride
  const below =
    level === 'pane' ? [appOverride, resolved.workspace] : [appOverride]
  const inheritedLook =
    level === 'pane'
      ? resolveLook(appOverride, resolved.workspace)
      : resolveLook(appOverride)
  const write = (next: TerminalOverride) => {
    const json = isEmptyOverride(next) ? undefined : JSON.stringify(next)
    if (level === 'pane') host.set_pane_appearance(request.panel!, json)
    else host.set_workspace_appearance(json)
  }

  let anchor: { left: number; top: number } = { left: 8, top: 8 }
  const bounds = root?.getBoundingClientRect()
  if (pane && cell) {
    const box = toBox(pane.body, cell)
    anchor = { left: box.right - WIDTH - 8, top: box.top + 4 }
  } else if (bounds) {
    anchor = { left: bounds.width - WIDTH - 12, top: 12 }
  }
  if (bounds)
    anchor.left = Math.max(8, Math.min(anchor.left, bounds.width - WIDTH - 8))

  return (
    <AppearancePopover
      key={`${request.panel}:${level}`}
      anchor={anchor}
      maxHeight={bounds ? bounds.height - anchor.top - 8 : undefined}
      title={
        level === 'pane'
          ? `Restyle ${pane?.panel?.title ?? 'this pane'}`
          : 'Restyle the workspace'
      }
      scope={
        request.panel && pane ? (
          <SegmentedControl size="sm" aria-label="What to restyle">
            {(['pane', 'workspace'] as const).map((s) => (
              <SegmentedControlItem
                key={s}
                size="sm"
                aria-pressed={scope === s}
                data-pressed={scope === s ? '' : undefined}
                onClick={() => setScope(s)}
              >
                {s === 'pane' ? 'This pane' : 'Workspace'}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        ) : null
      }
      resetAll={
        <ResetAll disabled={isEmptyOverride(value)} onPress={() => write({})} />
      }
      onClose={() => setRequest(null)}
    >
      <TerminalAppearanceEditor
        value={value}
        page={page}
        below={below}
        inheritedLook={inheritedLook}
        fields={level === 'pane' ? 'pane' : 'all'}
        onChange={write}
      />
    </AppearancePopover>
  )
}

/** The editor's frame over the grid: a non-modal dialog that closes on Escape or a press outside it, and gives focus back. */
function AppearancePopover({
  anchor,
  maxHeight,
  title,
  scope,
  resetAll,
  onClose,
  children,
}: {
  anchor: { left: number; top: number }
  maxHeight?: number
  title: string
  scope: React.ReactNode
  resetAll: React.ReactNode
  onClose: () => void
  children: React.ReactNode
}) {
  const frame = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    frame.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        close.current()
      }
    }
    const onPress = (event: PointerEvent) => {
      if (!frame.current?.contains(event.target as Node)) close.current()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPress, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPress, true)
      before?.focus?.()
    }
  }, [])
  return (
    <div
      ref={frame}
      role="dialog"
      aria-label={title}
      tabIndex={-1}
      data-workbench-appearance=""
      className="absolute z-30 flex flex-col gap-3 overflow-y-auto rounded-lg border border-separator bg-popover p-3 font-sans leading-normal font-normal tracking-normal text-ink shadow-lg outline-none focus-visible:outline-2 focus-visible:outline-focus [font-feature-settings:normal] [font-variant-ligatures:normal]"
      style={{
        left: anchor.left,
        top: anchor.top,
        width: WIDTH,
        maxHeight: maxHeight && maxHeight > 200 ? maxHeight : undefined,
      }}
      // The grid keeps its own pointer handling; a press here is the editor's.
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h2>
        {resetAll}
        <button
          type="button"
          aria-label="Close"
          className="inline-flex size-6 items-center justify-center rounded-sm text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          onClick={onClose}
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      {scope}
      {children}
    </div>
  )
}
