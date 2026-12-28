// The terminal crate paints Activity and publishes the hit rectangles. The
// browser supplies semantic buttons and mounts the selected owner's surface.
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { CellProbe, loadWasm } from '@/components/terminal/terminal-screen'
import type { ArrangedItem } from '@/lib/workbench/activity/arrangement'
import type { ActivityEntry } from '@/lib/workbench/activity/projection'
import type { ActivityHandle } from '@/terminal-wasm/theorem_terminal'

type Bounds = { x: number; y: number; width: number; height: number }
type Control = {
  action: string
  label: string
  group: 'header' | 'finder' | 'index' | 'footer'
  rowKey?: string | null
  pressed?: boolean | null
  expanded?: boolean | null
  disabled?: boolean
  bounds?: Bounds
}
type Layout = {
  index: Bounds
  work: Bounds
  controls: Control[]
  compactHeight?: number | null
}

const sourceWord: Record<ActivityEntry['source'], string> = {
  thread: 'Thread',
  run: 'Theorem run',
  terminal: 'Terminal',
  sideChat: 'Side chat',
  delegation: 'Delegated run',
}

/**
 * The state as the drawer marks it: a glyph that differs by shape as well as color, so it reads
 * without color (UI-01). The words stay in each control's accessible name.
 */
function statusTone(item: ArrangedItem) {
  if (!item.listed) return 'quiet'
  switch (item.entry.execution) {
    case 'running':
    case 'starting':
    case 'queued':
      return 'active'
    case 'waiting':
      return 'waiting'
    case 'failed':
    case 'interrupted':
      return 'failed'
    case 'succeeded':
      return 'done'
    default:
      return 'quiet'
  }
}

type Props = {
  items: ArrangedItem[]
  selected: ArrangedItem | undefined
  selectedIndex: number
  labelFor: (entry: ActivityEntry) => string | undefined
  statusFor: (item: ArrangedItem) => string
  loading: boolean
  expanded: boolean
  sideAllowed: boolean
  right: boolean
  allWork: boolean
  gaps: string[]
  notice: string | undefined
  workMessage?: string
  compactSummary?: string
  identity?: { name: string; label: string }
  /** The work finder (scope, index, ordering, coverage) is shown. It always is with nothing selected. */
  finder?: boolean
  onAction: (action: string, rowKey?: string, doubled?: boolean) => void
  work: ReactNode
}

function positions(bounds: Bounds | undefined) {
  if (!bounds) return
  return {
    left: bounds.x,
    top: bounds.y,
    width: bounds.width,
    height: bounds.height,
  }
}

/** The same semantic commands are available while the WASM grid is loading. */
function loadingControls(p: Props, compactOpen: boolean): Control[] {
  if (p.compactSummary) {
    const rows: Control[] = [
      {
        action: 'visibility',
        label: p.compactSummary,
        group: 'header',
        expanded: compactOpen,
      },
      { action: 'show-all', label: 'Show all', group: 'header' },
    ]
    if (compactOpen) {
      for (const item of p.items) {
        const { key, label } = item.entry
        rows.push(
          {
            action: 'select',
            label: `${label} ${p.statusFor(item)}`,
            group: 'index',
            rowKey: key,
            pressed: key === p.selected?.entry.key,
          },
          {
            action: 'open',
            label: `Open work: ${label}`,
            group: 'index',
            rowKey: key,
          },
        )
      }
    }
    return rows
  }
  // Mirrors the Ratatui drawer (activity.rs): one header line, and the finder only when shown.
  const finder = Boolean(p.finder || !p.selected)
  const list: Control[] = []
  if (p.selected && !finder)
    list.push({ action: 'open-selected', label: 'Open work', group: 'header' })
  list.push({
    action: 'finder',
    label: finder ? 'Hide work finder' : 'Find work',
    group: 'header',
    pressed: finder,
    disabled: !p.selected,
  })
  if (!p.expanded)
    list.push({
      action: 'placement',
      label: p.right
        ? 'Show at the bottom'
        : p.sideAllowed
          ? 'Show on the right'
          : 'Too narrow to show on the right',
      group: 'header',
      disabled: !p.right && !p.sideAllowed,
    })
  list.push(
    {
      action: 'expand',
      label: p.expanded ? 'Restore drawer' : 'Expand to full workspace',
      group: 'header',
    },
    { action: 'close', label: 'Close agent activity', group: 'header' },
  )
  if (!finder) return list
  list.push(
    {
      action: 'project',
      label: 'This project',
      group: 'finder',
      pressed: !p.allWork,
    },
    { action: 'all', label: 'All work', group: 'finder', pressed: p.allWork },
  )
  if (p.identity)
    list.push({ action: 'profile', label: p.identity.label, group: 'finder' })
  if (p.selected)
    list.push(
      {
        action: 'up',
        label: 'Move up',
        group: 'finder',
        disabled: p.selectedIndex <= 0,
      },
      {
        action: 'down',
        label: 'Move down',
        group: 'finder',
        disabled: p.selectedIndex >= p.items.length - 1,
      },
      { action: 'remove', label: 'Remove from view', group: 'finder' },
      { action: 'done', label: 'Close work finder', group: 'finder' },
    )
  for (const item of p.items) {
    const { key, label } = item.entry
    list.push(
      {
        action: 'select',
        label: `${label} ${p.statusFor(item)}`,
        group: 'index',
        rowKey: key,
        pressed: key === p.selected?.entry.key,
      },
      {
        action: 'open',
        label: `Open work: ${label}`,
        group: 'index',
        rowKey: key,
      },
    )
  }
  if (p.gaps.length > 0)
    list.push({
      action: 'visibility',
      label: 'What this view cannot see',
      group: 'footer',
      expanded: false,
    })
  return list
}

export function NativeActivityDrawer(p: Props) {
  const id = `activity-drawer-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  const handle = useRef<ActivityHandle>(undefined)
  const [layout, setLayout] = useState<Layout>()
  const [failed, setFailed] = useState(false)
  const [loadingOpen, setLoadingOpen] = useState(false)
  const loadingVisibility = useRef(false)
  const selected = p.selected?.entry
  const location = (entry: ActivityEntry) => {
    const project = p.labelFor(entry)
    return project
      ? `${sourceWord[entry.source]} in ${project}`
      : sourceWord[entry.source]
  }
  const snapshot = JSON.stringify({
    rows: p.items.map((item) => ({
      key: item.entry.key,
      label: item.entry.label,
      state: p.statusFor(item),
      tone: statusTone(item),
      excerpt: location(item.entry),
      selected: item.entry.key === selected?.key,
    })),
    selected: selected && {
      label: selected.label,
      state: p.selected ? p.statusFor(p.selected) : '',
      tone: p.selected ? statusTone(p.selected) : 'quiet',
      source: location(selected),
      message: p.workMessage,
      canMoveUp: p.selectedIndex > 0,
      canMoveDown: p.selectedIndex >= 0 && p.selectedIndex < p.items.length - 1,
    },
    allWork: p.allWork,
    right: p.right,
    expanded: p.expanded,
    sideAllowed: p.sideAllowed,
    loading: p.loading,
    gaps: p.gaps,
    notice: p.notice,
    compactSummary: p.compactSummary,
    identity: p.identity && { name: p.identity.name, label: p.identity.label },
    finder: Boolean(p.finder),
  })
  const latest = useRef(snapshot)
  useLayoutEffect(() => {
    latest.current = snapshot
    handle.current?.set_drawer(snapshot)
  }, [snapshot])
  useEffect(() => {
    let stopped = false
    void loadWasm()
      .then((wasm) => {
        if (stopped) return
        const mounted = wasm.mount_activity(id)
        handle.current = mounted
        mounted.on_layout((value: string) => {
          if (!stopped) setLayout(JSON.parse(value) as Layout)
        })
        mounted.set_drawer(latest.current)
        if (loadingVisibility.current) mounted.toggle_visibility()
      })
      .catch((error: unknown) => {
        if (stopped) return
        setFailed(true)
        console.error('Could not mount the Activity terminal', error)
      })
    return () => {
      stopped = true
      handle.current?.free()
      handle.current = undefined
    }
  }, [id])
  const controls = layout?.controls ?? loadingControls(p, loadingOpen)
  const show = (part: Control) => (
    <button
      key={`${part.action}:${part.rowKey ?? ''}`}
      type="button"
      data-activity-chrome=""
      data-activity-row={
        part.action === 'select' ? (part.rowKey ?? undefined) : undefined
      }
      data-activity-return={part.action === 'show-all' ? '' : undefined}
      aria-label={part.label}
      aria-pressed={part.pressed ?? undefined}
      aria-expanded={part.expanded ?? undefined}
      disabled={part.disabled}
      style={
        // The collapsed grid has an empty terminal line above and below
        // its header. Use that space without displacing the native cells.
        p.compactSummary &&
        layout?.compactHeight === 3 &&
        part.bounds &&
        part.group === 'header'
          ? { ...positions(part.bounds), top: 0, height: '100%' }
          : positions(part.bounds)
      }
      className={
        part.bounds
          ? 'pointer-events-auto absolute z-10 overflow-hidden outline-none focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-term-sage disabled:cursor-default'
          : 'sr-only'
      }
      onClick={() => {
        if (part.action === 'visibility') {
          if (handle.current) handle.current.toggle_visibility()
          else if (p.compactSummary) {
            loadingVisibility.current = !loadingVisibility.current
            setLoadingOpen(loadingVisibility.current)
          }
        } else p.onAction(part.action, part.rowKey ?? undefined)
      }}
      onDoubleClick={
        part.action === 'select'
          ? () => p.onAction('select', part.rowKey ?? undefined, true)
          : undefined
      }
    >
      <span className="sr-only">{part.label}</span>
    </button>
  )
  const header = controls.filter((part) => part.group === 'header')
  const tools = controls.filter((part) => part.group === 'finder')
  const index = controls.filter((part) => part.group === 'index')
  const footer = controls.filter((part) => part.group === 'footer')
  const visibility = footer.some((part) => part.expanded)
  return (
    <div
      className="relative min-h-0 flex-1 overflow-hidden"
      data-terminal-type=""
      style={
        p.compactSummary
          ? { height: `${layout?.compactHeight ?? 3}lh` }
          : undefined
      }
    >
      <CellProbe />
      <div
        id={id}
        data-terminal-grid=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
      />
      <header>
        <h2 className="sr-only">Agent activity</h2>
        {selected && p.selected && (
          <p className="sr-only">
            {selected.label}, {p.statusFor(p.selected)}, {location(selected)}
          </p>
        )}
        {header.map(show)}
      </header>
      <nav
        aria-label="Work"
        onWheel={(event) =>
          handle.current?.scroll_index(event.deltaY > 0 ? 3 : -3)
        }
        onKeyDown={(event) => {
          if (event.key !== 'PageDown' && event.key !== 'PageUp') return
          event.preventDefault()
          event.currentTarget
            .querySelector<HTMLElement>('[data-activity-scroll]')
            ?.focus({ preventScroll: true })
          handle.current?.scroll_index(event.key === 'PageDown' ? 3 : -3)
        }}
      >
        {tools.length > 0 && (
          <div role="group" aria-label="Scope">
            {tools
              .filter((part) => part.action === 'project' || part.action === 'all')
              .map(show)}
          </div>
        )}
        {tools
          .filter((part) => part.action !== 'project' && part.action !== 'all')
          .map(show)}
        {layout && layout.index.height > 0 && (
          <div
            style={positions(layout.index)}
            data-activity-scroll=""
            data-activity-chrome=""
            role="region"
            aria-label="Scroll work"
            tabIndex={0}
            className="absolute outline-none focus-visible:outline-1 focus-visible:outline-term-sage"
          />
        )}
        {p.items.map(({ entry }) => (
          <div key={entry.key} data-activity-item={entry.key}>
            {index.filter((part) => part.rowKey === entry.key).map(show)}
          </div>
        ))}
      </nav>
      {selected?.detail && <span className="sr-only">{selected.detail}</span>}
      {p.workMessage && (
        <p role="status" className="sr-only">
          {p.workMessage}
        </p>
      )}
      <div
        style={positions(layout?.work)}
        className={
          layout ? 'absolute flex min-h-0 flex-col overflow-hidden' : 'sr-only'
        }
        aria-label="Selected work"
        inert={!layout || layout.work.height === 0}
      >
        {p.work}
      </div>
      <footer>
        {footer.map(show)}
        {p.notice && (
          <p role="status" className="sr-only">
            {p.notice}
          </p>
        )}
        {(visibility || !layout) && (
          <ul className="sr-only">
            {p.gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        )}
      </footer>
      {failed && (
        <p role="status" className="p-2">
          Activity terminal unavailable.
        </p>
      )}
    </div>
  )
}
