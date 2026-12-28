// SOURCING: dockview-react (the panes: splits, tabs, drag to rearrange, serialization; the shell's dock uses it too), @tanstack/react-router (the focused pane is the route's documentId), OpenNote (each pane's note, set as a page), NoteMenu (a pane's chevron menu), NoteStatus, the workspace's store (notes-workspace-state.ts), the tools registry (notes-tools: Insert, Format, Style, Info, Graph, Explore as a second Dockview group of tabs that follows the focused document, Paper reference 2026-11-28 artboards 02 to 04), useNewNote for a tab row's add button, lib/workspace-role (design amendment 1.2 §1: writing or library, from the focused pane)
import { useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams } from '@tanstack/react-router'
import { DockviewReact } from 'dockview-react'
import { Pin } from 'lucide-react'
import type {
  DockviewApi,
  DockviewReadyEvent,
  DockviewTheme,
  IDockviewHeaderActionsProps,
  IDockviewPanelHeaderProps,
  IDockviewPanelProps,
} from 'dockview-react'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import type { ReactNode } from 'react'
import { usePaneAllocation } from '@/components/ui/cdf-two-pane'
import { CdfProfileScope } from '@/components/ui/cdf-profile-scope'
import { useInspector } from '@/components/objects/object-inspector'
import { useScopedCdfProfile } from '@/components/ui/cdf-profile-scope'
import { useRegisterCdfSurfaceCommand } from '@/lib/cdf/surface-commands'
import { useNewNote } from '@/lib/theorem/note-library'
import { ObjectLibrary } from '@/components/objects/object-library'
import {
  ToolsToggle,
  objectPanes,
  objectTabs,
  TabClose,
} from '@/components/objects/object-panes'
import { useNotesEvents } from '@/lib/theorem/notes-events'
import { APP_KIND, useNote } from '@/lib/theorem/notes'
import { setWorkspaceRole } from '@/lib/workspace-role'
import { useAnchors, useAnchorScroll } from './commands/anchors'
import { installDefaultNotesCommands } from './commands/defaults'
import { useFoldMemory } from './commands/pane-view-state'
import { restoreScroll } from './commands/pane-scroll'
import { FindBar } from './editor-plugins/find-bar'
import { installOutlineTool } from './outline/outline-tool'
import { NoteLinks } from './peek/note-links'
import { PeekLayer } from './peek/peek-layer'
import { NoteMenu } from './note-actions'
import { NoteStatus } from './note-panel'
import { installDefaultNotesTools } from './notes-tool-defaults'
import {
  isToolPane,
  MIN_TOOL_WIDTH,
  reconcileTools,
  TOOL,
  toolsFor,
  useClosedTools,
  useNotesTools,
} from './notes-tools'
import type { ToolSubject } from './notes-tools'
import { OpenNote } from './open-note'
import { ShownOnce } from './shown-once'
import {
  documentOfPane,
  LAYOUT_KEY,
  openInFocus,
  openWithin,
  saveLayout,
  specOfPane,
  useNotesWorkspace,
} from './notes-workspace-state'

installDefaultNotesTools()
installOutlineTool()
installDefaultNotesCommands()

/** The panes stand apart as cards, a gap of the sheet between them. */
const theme: DockviewTheme = {
  name: 'theorem-notes',
  className: 'dockview-theme-theorem notes-dock',
  gap: 0,
}

const readLayout = () => {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY)
    return saved
      ? (JSON.parse(saved) as Parameters<DockviewApi['fromJSON']>[0])
      : undefined
  } catch {
    return undefined
  }
}

/** Subscribes React to a dockview event; dockview events return a disposable. */
const subscribe =
  (event: (listener: () => void) => { dispose: () => void }) =>
  (onChange: () => void) => {
    const disposable = event(onChange)
    return () => disposable.dispose()
  }

/** The shell's panel controls, shown in the top-right pane's pill. */
const CompactTools = createContext<
  | {
      open: boolean
      toggle: (trigger: HTMLButtonElement) => void
    }
  | undefined
>(undefined)
const ShellActions = createContext<ReactNode>(null)
/** What the tools act on: the document or record last focused. */
const ToolSubjectContext = createContext<ToolSubject | undefined>(undefined)

/** A tool's pane: its registered component, acting on the subject. */
function ToolPane({ api, params }: IDockviewPanelProps<{ key: string }>) {
  const tool = useNotesTools((s) => s.tools.get(params.key))
  const subject = useContext(ToolSubjectContext)
  if (!tool || !subject) return null
  const Tool = tool.component
  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <ShownOnce api={api}>
        <Tool subject={subject} />
      </ShownOnce>
    </div>
  )
}

/** A tool's tab: its name, and a close that keeps it closed on this device. */
function ToolTab({
  api,
  params,
  containerApi,
}: IDockviewPanelHeaderProps<{ key: string }>) {
  const label =
    useNotesTools((s) => s.tools.get(params.key)?.label) ?? api.title
  useSyncExternalStore(subscribe(containerApi.onDidLayoutChange), () =>
    api.group.panels.map((p) => p.id).join('|'),
  )
  return (
    <div
      data-tab=""
      data-tool-tab=""
      className="flex h-full min-w-0 items-center gap-2.5 px-3"
    >
      <select
        aria-label="Choose tool"
        className="min-w-0 max-w-24 truncate bg-transparent"
        value={api.id}
        onPointerDown={(event) => event.stopPropagation()}
        onChange={(event) =>
          containerApi.getPanel(event.target.value)?.api.setActive()
        }
      >
        {api.group.panels.map((panel) => (
          <option key={panel.id} value={panel.id}>
            {panel.title}
          </option>
        ))}
      </select>
      <TabClose
        label={`Close ${label}`}
        onClose={() => {
          useClosedTools.getState().close(params.key)
          api.close()
        }}
      />
    </div>
  )
}

function NotePane({
  api,
  params,
}: IDockviewPanelProps<{ documentId: string }>) {
  const title = useNote(params.documentId).data?.title
  useEffect(() => {
    if (title) api.setTitle(title)
  }, [api, title])
  // Back and Forward bring a pane back to where it was scrolled to.
  useEffect(() => {
    restoreScroll(api.id)
  }, [api.id])
  useFoldMemory(api.id)
  useAnchorScroll(params.documentId, api.id)
  return (
    <NoteLinks paneId={api.id}>
      <OpenNote
        documentId={params.documentId}
        chrome="page"
        toolsKey={api.id}
      />
      <FindBar paneId={api.id} />
    </NoteLinks>
  )
}

/**
 * A pane's tab, drawn as the pill at its top left: the note's mark, its
 * title and the chevron of its menu. Dragging it moves the note to another
 * pane or splits one; several notes in one pane are several pills.
 */
function NoteTab({
  api,
  params,
  containerApi,
}: IDockviewPanelHeaderProps<{ documentId: string; pinned?: boolean }>) {
  const note = useNote(params.documentId).data
  const title = note?.title || 'Note'
  const pinned = params.pinned === true
  return (
    <div
      data-tab=""
      data-pinned={pinned || undefined}
      className="group flex h-full min-w-0 items-center gap-0.5 ps-[16px] pe-[12px]"
    >
      <span
        data-cdf-role="body"
        title={title}
        className="max-w-64 min-w-0 truncate"
      >
        {title}
      </span>
      {note && (
        <NoteMenu
          note={note}
          onClose={() => api.close()}
          onTrashed={() => api.close()}
        />
      )}
      <button
        type="button"
        aria-label={pinned ? `Unpin ${title}` : `Pin ${title}`}
        aria-pressed={pinned}
        onClick={() => {
          api.updateParameters({ pinned: !pinned })
          saveLayout(containerApi)
        }}
        className={`size-6 shrink-0 items-center justify-center rounded-sm text-(--notes-muted) outline-hidden hover:text-(--notes-ink) focus-visible:flex focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-focus ${pinned ? 'flex' : 'hidden group-hover:flex group-focus-within:flex'}`}
      >
        <Pin className="size-3" />
      </button>
      {!pinned && (
        <TabClose label={`Close ${title}`} onClose={() => api.close()} />
      )}
    </div>
  )
}

/** Whether `group` is the pane at the workspace's top right, which holds the shell's controls. */
function useTopRight(
  group: IDockviewHeaderActionsProps['group'],
  api: DockviewApi,
) {
  return useSyncExternalStore(subscribe(api.onDidLayoutChange), () => {
    const corner = api.groups.reduce<typeof group | undefined>(
      (best, candidate) => {
        if (!best) return candidate
        const a = best.element.getBoundingClientRect()
        const b = candidate.element.getBoundingClientRect()
        if (Math.round(b.top) !== Math.round(a.top))
          return b.top < a.top ? candidate : best
        return b.right > a.right ? candidate : best
      },
      undefined,
    )
    return corner === group
  })
}

/** The note showing in `group`, when it has one. */
function useShownNote(group: IDockviewHeaderActionsProps['group']) {
  const active = useSyncExternalStore(
    subscribe(group.api.onDidActivePanelChange),
    () => group.activePanel,
  )
  return { active, documentId: active && documentOfPane(active.id) }
}

/**
 * The add button after a group's tabs: a new page in a document's group; in
 * the tools' group, the tools closed by their tabs back again.
 */
function AddTab({ group, containerApi }: IDockviewHeaderActionsProps) {
  const create = useNewNote()
  const closed = useClosedTools((s) => s.closed.length > 0)
  const { active } = useShownNote(group)
  const tools = !!active && isToolPane(active.id)
  if (tools && !closed) return null
  return (
    <button
      type="button"
      data-cdf-role={tools ? undefined : 'primary-action'}
      aria-label={tools ? 'Show every tool' : 'New page'}
      disabled={create.isPending}
      onClick={() =>
        tools
          ? useClosedTools.getState().reset()
          : create.mutate(undefined, {
              onSuccess: (note) =>
                openWithin(containerApi, group, note.documentId),
            })
      }
      className="ms-1 flex size-6 shrink-0 items-center justify-center self-center rounded-md text-[18px] leading-none text-(--notes-muted) outline-hidden hover:text-(--notes-ink) focus-visible:outline-2 focus-visible:outline-focus"
    >
      +
    </button>
  )
}

/** The pill at a pane's top right: the note's save state and Close, and in the corner pane the shell's controls. */
function PaneActions({ group, containerApi }: IDockviewHeaderActionsProps) {
  const shell = useContext(ShellActions)
  const compactTools = useContext(CompactTools)
  const corner = useTopRight(group, containerApi)
  const { active, documentId } = useShownNote(group)
  const kind = active && specOfPane(active.id)?.kind
  const toolsOpen = useInspector((s) => s.open)
  // A page being written and the tools beside it are paper; anything else in a pane is a card.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- dockview owns the group's element; a data attribute is how a pane's CSS role reaches it.
    group.element.dataset.paneRole =
      kind === 'note' || kind === TOOL ? 'paper' : 'card'
  }, [group, kind])
  return (
    <div className="flex h-full items-center gap-1 pe-1">
      {active && documentId && <NoteStatus documentId={documentId} />}
      {compactTools && (kind === 'note' || kind === 'record') ? (
        <button
          type="button"
          className="min-h-8 px-2 text-sm"
          aria-expanded={compactTools.open}
          onClick={(e) => compactTools.toggle(e.currentTarget)}
        >
          Tools
        </button>
      ) : (
        active &&
        (kind === TOOL ||
          (!toolsOpen && (kind === 'note' || kind === 'record'))) && (
          <span data-cdf-role="focus-indicator" className="flex">
            <ToolsToggle />
          </span>
        )
      )}
      {corner && shell && (
        <div className="flex h-8 items-center px-0.5">{shell}</div>
      )}
    </div>
  )
}

/**
 * Names the workspace's role while note `documentId` has focus: writing for
 * a page of prose, library for a saved artifact, which fills its pane.
 */
function WritingRole({ documentId }: { documentId: string }) {
  const prose = useNote(documentId).data?.documentKind !== APP_KIND
  useEffect(() => setWorkspaceRole(prose ? 'writing' : 'library'), [prose])
  return null
}

const components = { note: NotePane, [TOOL]: ToolPane, ...objectPanes }
const tabComponents = { note: NoteTab, [TOOL]: ToolTab, ...objectTabs }

/** The document or record the tools follow, with the note's kind once it is read. */
function useToolSubject(active: string | undefined): ToolSubject | undefined {
  const spec = active ? specOfPane(active) : undefined
  const note = spec?.kind === 'note'
  const read = useNote(note ? spec.key : '', note).data
  if (!active || (spec?.kind !== 'note' && spec?.kind !== 'record'))
    return undefined
  return {
    kind: spec.kind,
    key: spec.key,
    paneId: active,
    documentKind: note ? read?.documentKind : undefined,
  }
}

/**
 * Notes mode on the desktop: open notes as panes, side by side or stacked,
 * each a card with its pills floating over its top edge. The list opens a
 * note in the focused pane; Open to the side (its menu, or a Ctrl or Cmd
 * click) opens it in a new pane. Drag a pill to move a note into another
 * pane or to split one. The focused pane's note is the route's, and the
 * arrangement is kept on this device.
 */
export function NotesWorkspace({ actions }: { actions?: ReactNode }) {
  const { documentId } = useParams({ strict: false })
  return (
    <CdfProfileScope
      asContents
      surfaceFamily="notes-editor"
      surfaceFamilyLabel="All notes & pages"
      instanceId={`notes:${documentId ?? 'library'}`}
    >
      <WorkspaceDock actions={actions} documentId={documentId} />
    </CdfProfileScope>
  )
}

function WorkspaceDock({
  actions,
  documentId,
}: {
  actions?: ReactNode
  documentId?: string
}) {
  const cdfProfile = useScopedCdfProfile()
  const navigate = useNavigate()
  const { containerRef, allocation } = usePaneAllocation({
    minimumToolWidth: MIN_TOOL_WIDTH,
  })
  const compact = allocation.mode === 'overlay'
  const [overlay, setOverlay] = useState<string>()
  const trigger = useRef<HTMLButtonElement | null>(null)
  const dismiss = () => {
    setOverlay(undefined)
    trigger.current?.focus()
  }
  // Dockview allocates its sash in the centre of the gap and subtracts
  // half the gap from the painted width of each outer group.
  const width = Math.round(
    allocation.inspectorWidth + allocation.consumedInlineGap / 2,
  )
  const dockTheme = useMemo(
    () => ({ ...theme, gap: allocation.consumedInlineGap }),
    [allocation.consumedInlineGap],
  )
  // Lists, links and open notes follow the vault's changes from anywhere.
  useNotesEvents(useQueryClient())
  const [api, setApi] = useState<DockviewApi>()
  const [empty, setEmpty] = useState(true)
  const [groups, setGroups] = useState(1)
  const active = useNotesWorkspace((s) => s.active)
  const focused = active ? specOfPane(active) : undefined
  const toolsOpen = useInspector((s) => s.open)
  const surface = useRef<HTMLDivElement>(null)
  useRegisterCdfSurfaceCommand({
    surfaceKey: 'notebook',
    commandId: 'notes.toggle-inspector',
    shortcut: 'Alt+Shift+I',
    bindShortcut: true,
    toggleValue: toolsOpen,
    getToggleValue: () => useInspector.getState().open,
    onSetToggle: (next) => useInspector.setState({ open: next }),
    scopeRef: surface,
  })
  const subject = useToolSubject(active)
  const installed = useNotesTools((s) => s.tools)
  const closed = useClosedTools((s) => s.closed)
  const reveal = useClosedTools((s) => s.reveal)
  const hash = useLocation({ select: (location) => location.hash })
  const routed = useRef(documentId)
  useEffect(() => {
    routed.current = documentId
  }, [documentId])

  const onReady = ({ api: ready }: DockviewReadyEvent) => {
    const saved = readLayout()
    if (saved) {
      try {
        ready.fromJSON(saved)
      } catch {
        ready.clear()
      }
    }
    setApi(ready)
  }

  // The workspace is the one the list and the other modes open notes into.
  useEffect(() => {
    if (!api) return
    useNotesWorkspace.setState({ api })
    return () => useNotesWorkspace.setState({ api: undefined })
  }, [api])

  // Anything but a note in focus is browsing; leaving Notes leaves no role.
  useEffect(() => {
    if (focused?.kind !== 'note') setWorkspaceRole('library')
  }, [focused?.kind])
  useEffect(() => () => setWorkspaceRole(undefined), [])

  // The route names the note to show: it opens in the focused pane.
  useEffect(() => {
    if (api && documentId) openInFocus(api, documentId)
  }, [api, documentId])

  // `#heading` and `#^block` on the route: scroll to and focus the target once the note shows.
  useEffect(() => {
    if (documentId && hash) useAnchors.getState().request(documentId, hash)
  }, [documentId, hash])

  // What was opened while the workspace was still loading (or on a phone,
  // before the window widened) opens once it is here, after the route's note.
  useEffect(() => {
    if (!api) return
    const { phone } = useNotesWorkspace.getState()
    if (!phone) return
    useNotesWorkspace.setState({ phone: undefined })
    openInFocus(api, phone)
  }, [api])

  const available = toolsFor(installed, subject)
  const selected = available.find((t) => t.id === overlay) ?? available[0]
  const OverlayTool = selected?.component
  useEffect(() => {
    if (!compact || !subject?.paneId) setOverlay(undefined)
  }, [compact, subject?.paneId])

  // The tools' group shows what applies to the subject, less what was closed;
  // closing the last tab closes the group, and opening it brings all back.
  const subjectKey =
    subject && `${subject.paneId}|${subject.documentKind ?? ''}`
  useEffect(() => {
    if (!api) return
    const offered = toolsFor(installed, subject)
    const wanted = offered.filter((tool) => !closed.includes(tool.id))
    if (toolsOpen && offered.length && !wanted.length) {
      useInspector.setState({ open: false })
      useClosedTools.getState().reset()
      return
    }
    reconcileTools(
      api,
      !compact && toolsOpen && !empty ? wanted : [],
      subject?.paneId,
      width,
    )
    if (compact && reveal) {
      setOverlay(reveal)
      useClosedTools.setState({ reveal: undefined })
      return
    }
    if (reveal) {
      api.getPanel(`${TOOL}:${reveal}`)?.api.setActive()
      useClosedTools.setState({ reveal: undefined })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `subjectKey` names the subject
  }, [
    api,
    installed,
    subjectKey,
    closed,
    toolsOpen,
    empty,
    reveal,
    compact,
    width,
  ])

  // Rebalance restored layouts and resizes. A sash drag alone never runs this effect.
  useEffect(() => {
    if (!api || compact || !toolsOpen) return
    const group = api.panels.find((p) => isToolPane(p.id))?.group
    if (!group || !group.panels.every((p) => isToolPane(p.id))) return
    const frame = requestAnimationFrame(() => {
      if (api.groups.includes(group)) group.api.setSize({ width })
    })
    return () => cancelAnimationFrame(frame)
  }, [api, compact, toolsOpen, width, allocation.contentWidth, groups])

  // Focus names the route, and every change to the arrangement is kept. A
  // tool's tab taking focus changes neither: the tools act on the subject.
  useEffect(() => {
    if (!api) return
    const documents = () => api.panels.filter((p) => !isToolPane(p.id))
    const sync = () => {
      setEmpty(documents().length === 0)
      setGroups(api.groups.length)
      if (api.activePanel && isToolPane(api.activePanel.id)) return
      useNotesWorkspace.setState({ active: api.activePanel?.id })
      const shown = api.activePanel && documentOfPane(api.activePanel.id)
      // The route asked for is the one compared next, before it lands: focus
      // that passes through another pane and comes back routes back too.
      const route = (note: string | undefined) => {
        routed.current = note
        void navigate(
          note
            ? {
                to: '/notes/$documentId',
                params: { documentId: note },
                replace: true,
              }
            : { to: '/notes', replace: true },
        )
      }
      if (shown && shown !== routed.current) route(shown)
      // A focused pane that is not a note leaves the route without one, so opening that note again opens it.
      else if (!shown && api.activePanel && routed.current) route(undefined)
      else if (!documents().length && routed.current) route(undefined)
    }
    const listeners = [
      api.onDidActivePanelChange(sync),
      api.onDidRemovePanel(sync),
      api.onDidLayoutChange(() => {
        setEmpty(documents().length === 0)
        setGroups(api.groups.length)
        saveLayout(api)
      }),
    ]
    sync()
    return () => {
      for (const listener of listeners) listener.dispose()
    }
  }, [api, navigate])

  return (
    <ShellActions.Provider value={actions}>
      <ToolSubjectContext.Provider value={subject}>
        <PeekLayer />
        <CompactTools.Provider
          value={
            compact && selected
              ? {
                  open: !!overlay,
                  toggle: (button) => {
                    trigger.current = button
                    setOverlay(overlay ? undefined : selected.id)
                  },
                }
              : undefined
          }
        >
          <div
            ref={surface}
            data-notes-workspace=""
            data-cdf-role-surface="notebook"
            data-cdf-role="surface"
            data-cdf-profile={cdfProfile.profileId}
            data-groups={groups > 1 ? 'many' : 'one'}
            className="flex h-full bg-(--notes-ground) ps-1 pe-4 pb-4"
          >
            {focused?.kind === 'note' && (
              <WritingRole documentId={focused.key} />
            )}
            <div
              ref={containerRef}
              data-cdf-mode={allocation.mode}
              className="relative min-w-0 flex-1 [container-type:inline-size]"
            >
              {compact && overlay && selected && OverlayTool && subject && (
                <aside
                  aria-label="Note tools"
                  className="absolute end-0 top-12 bottom-0 z-10 flex w-full max-w-sm flex-col rounded-lg border border-separator bg-(--notes-paper)"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') dismiss()
                  }}
                >
                  <div className="flex items-center gap-2 p-2">
                    <select
                      autoFocus
                      aria-label="Choose tool"
                      className="min-h-8 flex-1 text-sm"
                      value={selected.id}
                      onChange={(e) => setOverlay(e.target.value)}
                    >
                      {available.map((tool) => (
                        <option key={tool.id} value={tool.id}>
                          {tool.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="min-h-8 px-2 text-sm"
                      onClick={dismiss}
                    >
                      Close
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto">
                    <OverlayTool subject={subject} />
                  </div>
                </aside>
              )}
              <DockviewReact
                className="h-full w-full"
                theme={dockTheme}
                components={components}
                tabComponents={tabComponents}
                defaultTabComponent={NoteTab}
                leftHeaderActionsComponent={AddTab}
                rightHeaderActionsComponent={PaneActions}
                defaultRenderer="always"
                onReady={onReady}
                getTabContextMenuItems={({ panel, api: dock }) =>
                  panel.group.panels.length > 1
                    ? [
                        {
                          label: 'Move to a pane on the right',
                          action: () =>
                            panel.api.moveTo({
                              group: dock.addGroup({
                                referenceGroup: panel.group,
                                direction: 'right',
                              }),
                            }),
                        },
                        'separator',
                        'close',
                      ]
                    : ['close']
                }
              />
              {empty && (
                // Above Dockview's empty watermark (z-index 1), which otherwise takes every click.
                <div className="absolute inset-x-0 top-12 bottom-0 z-2 rounded-(--notes-pane-radius) bg-(--notes-pane) shadow-(--notes-shadow-one)">
                  {actions && (
                    <div
                      data-floating=""
                      className="notes-pill absolute end-2.5 top-2 z-1 flex h-8 items-center px-0.5"
                    >
                      {actions}
                    </div>
                  )}
                  <ObjectLibrary scope="all" />
                </div>
              )}
            </div>
          </div>
        </CompactTools.Provider>
      </ToolSubjectContext.Provider>
    </ShellActions.Provider>
  )
}
