// SOURCING: lib/workbench/presence (where a representation goes: soft constraints over the layout), lib/workbench/presence-roster (who is present, from the organization's agents, the agent each conversation addresses and the resource each pane shows), layout-geometry (the frame the dock drew, the caret's cell), the core's cell occupancy (`set_presence`/`occupied` on the wasm handle), lib/theorem/organization-agents and lib/theorem/organization (the agents and their profiles; a conversation's run and what it waits on, as the organization read reports them) and components/face/driver, which finds `[data-face-perch="workspace"]` each frame and carries Theo's one face to it with its own Rapier motion. This decides where each representation is a few times a second and lays it over the grid: the face's perch, and a small mark for each other agent. It takes no input and moves no focus (SPEC-THEOREM-IMMERSIVE-AGENT-WORKSPACE-1.0 §6.2, §6.3, §7.3).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTerminalTheme } from '@/components/terminal/live-terminal-theme'
import { useFaceStage } from '@/lib/face/store'
import { useOrganization } from '@/lib/theorem/organization'
import {
  agentName,
  useChosenAgent,
  useOrganizationAgents,
} from '@/lib/theorem/organization-agents'
import type { Execution } from '@/lib/workbench/activity/projection'
import { presenceTarget } from '@/lib/workbench/presence'
import type {
  Point,
  PresenceInput,
  PresenceMode,
  Size,
} from '@/lib/workbench/presence'
import {
  presenceModeOf,
  usePresencePreference,
} from '@/lib/workbench/presence-preference'
import {
  THEO_PREFERENCE,
  characterSource,
  presenceRoster,
} from '@/lib/workbench/presence-roster'
import type {
  Representation,
  RosterAgent,
} from '@/lib/workbench/presence-roster'
import { watchReducedMotion } from '@/lib/workbench/reduced-motion'
import type { WorkbenchHandle } from '@/terminal-wasm/theorem_terminal'
import { toBox, useLayoutGeometry } from './layout-geometry'
import type { Box, CellSize, LayoutGeometry } from './layout-geometry'

/** Theo in the workspace: twice the resting face, which is what reads across a grid of text. */
export const PRESENCE_SIZE: Size = { width: 64, height: 41 }
/** The face's size there, in the driver's units of its resting size. */
const PRESENCE_CAP = 2
/** How often it reconsiders where to be. The face's own motion fills the time between. */
export const PRESENCE_INTERVAL_MS = 160
/** The key Theo's presence mode is kept under. */
export const THEO = THEO_PREFERENCE
/** Another agent's mark: small enough to sit in a gutter's width of text. */
export const MARK_SIZE: Size = { width: 24, height: 24 }

/** The columns kept clear around the caret: the characters typed next land to its right. */
const CARET_AHEAD = 8
const CARET_BEHIND = 2

type OccupiedHost = Pick<WorkbenchHandle, 'occupied'>

/**
 * What the placement is given, from the frame the dock drew: the panes and their strips, the pane
 * it works in (the surface it keeps near, else the Theo panel's, else the focused one), the caret,
 * the text in the cells and where the other representations are.
 */
export function presenceInput(
  geometry: LayoutGeometry,
  cell: CellSize,
  {
    pointer,
    previous,
    host,
    surface,
    size = PRESENCE_SIZE,
    others = [],
  }: {
    pointer?: Point
    previous?: Point
    host?: OccupiedHost
    /** The panel it keeps near, by id. */
    surface?: string
    size?: Size
    others?: Point[]
  } = {},
): PresenceInput {
  const panes = geometry.panes
    .filter((pane) => !pane.overlay)
    .map((pane) => ({
      box: toBox(pane.rect, cell),
      strip: toBox(pane.strip, cell),
      pane,
    }))
  const working =
    (surface
      ? panes.find(({ pane }) => pane.panel?.id === surface)
      : undefined) ??
    panes.find(({ pane }) => pane.panel?.kind === 'theo') ??
    panes.find(({ pane }) => pane.focused)
  const avoid: Box[] = []
  if (geometry.caret) {
    const caret = toBox(geometry.caret, cell)
    avoid.push({
      ...caret,
      left: caret.left - CARET_BEHIND * cell.width,
      right: caret.right + CARET_AHEAD * cell.width,
    })
  }
  const occupied = host
    ? (box: Box) => {
        const x = Math.max(0, Math.floor(box.left / cell.width))
        const y = Math.max(0, Math.floor(box.top / cell.height))
        const width = Math.max(1, Math.ceil(box.right / cell.width) - x)
        const height = Math.max(1, Math.ceil(box.bottom / cell.height) - y)
        return host.occupied(x, y, width, height) / (width * height)
      }
    : undefined
  return {
    bounds: toBox(geometry.area, cell),
    panes: panes.map(({ box, strip }) => ({ box, strip })),
    anchor: working?.box,
    size,
    pointer,
    avoid,
    others,
    occupied,
    previous,
  }
}

/** What the organization read reports a conversation doing, where it reports anything. */
function executionOfThreads(
  threads: ReadonlyArray<{
    threadId: string
    attention: { running: boolean; reasons: ReadonlyArray<{ kind: string }> }
  }>,
) {
  const states = new Map<string, Execution>()
  for (const { threadId, attention } of threads) {
    // A review or an approval waits on the person; a run is running.
    if (
      attention.reasons.some((r) => r.kind === 'review' || r.kind === 'approval')
    )
      states.set(threadId, 'waiting')
    else if (attention.running) states.set(threadId, 'running')
  }
  return (thread: string) => states.get(thread)
}

/**
 * The workspace's presence, fed from the organization's records: its agents
 * and what its conversations are doing. Each read is optional: a Theorem that
 * serves neither still has Theo.
 */
export function WorkspacePresence({ host }: { host: PresenceHost }) {
  const served = useOrganizationAgents().data
  const threads = useOrganization().data?.threads
  const agents = useMemo<RosterAgent[] | undefined>(
    () =>
      served?.served
        ? served.agents.map((agent) => ({
            agentId: agent.agent_id,
            name: agentName(agent),
            primary: agent.primary,
            representation: agent.profile?.representation ?? { kind: 'theo' },
          }))
        : undefined,
    [served],
  )
  const executionOf = useMemo(
    () => (threads ? executionOfThreads(threads) : undefined),
    [threads],
  )
  return (
    <WorkbenchPresence host={host} agents={agents} executionOf={executionOf} />
  )
}

type PresenceHost = Pick<
  WorkbenchHandle,
  'layout_geometry' | 'cell_size' | 'set_presence' | 'occupied'
>

/**
 * The representations over the immersive workspace. Theo's renders the perch the face driver rests
 * on: where the placement puts it (`free`), at its working surface (`still`, and whenever the
 * person asks for reduced motion), or a perch that hides the face from the workspace (`hidden`).
 * Each other agent is a mark placed the same way, apart from the rest. Each keeps its own mode.
 * Nothing while there is nothing to show or the workspace is not immersive.
 */
export function WorkbenchPresence({
  host,
  agents,
  executionOf,
}: {
  host: PresenceHost
  agents?: readonly RosterAgent[]
  executionOf?: (conversation: string) => Execution | undefined
}) {
  const mounted = useFaceStage((state) => state.mounted)
  const chrome = useTerminalTheme((state) => state.roles.chrome)
  const modes = usePresencePreference((state) => state.modes)
  const recipients = useChosenAgent((state) => state.recipients)
  const [reduced, setReduced] = useState(false)
  useEffect(() => watchReducedMotion(setReduced), [])
  const { geometry, cell } = useLayoutGeometry(host)
  const layer = useRef<HTMLDivElement>(null)
  const pointer = useRef<{ x: number; y: number } | undefined>(undefined)
  const [at, setAt] = useState<Readonly<Record<string, Point>>>({})
  const immersive = Boolean(geometry?.immersive && cell)

  const roster = useMemo(() => {
    if (!geometry) return []
    const everyone = presenceRoster({
      agents,
      recipientOf: (thread) => recipients[thread]?.agentId ?? null,
      executionOf,
      panes: geometry.panes.filter((pane) => !pane.overlay),
    })
    // The face is drawn only while the page shows it; a mark is this layer's own.
    return everyone
      .filter((r) => !r.face || mounted)
      .map((r) => {
        const chosen = presenceModeOf(modes, r.preference)
        const mode: PresenceMode = chosen === 'free' && reduced ? 'still' : chosen
        return { ...r, mode }
      })
  }, [geometry, agents, recipients, executionOf, mounted, modes, reduced])
  const shown = roster.filter((r) => r.face || r.mode !== 'hidden')
  const live = immersive && shown.length > 0
  const free = live && roster.some((r) => r.mode === 'free')
  // What placement reads, kept out of the interval's dependencies so a new
  // record does not restart it.
  const placing = useRef(roster)
  placing.current = roster

  // Occupancy is recorded only while someone reads it.
  useEffect(() => {
    if (!free) return
    host.set_presence(true)
    return () => host.set_presence(false)
  }, [host, free])

  // The pointer, read passively: nothing here takes it from the panes.
  useEffect(() => {
    if (!live) return
    const move = (event: PointerEvent) => {
      const grid = layer.current?.getBoundingClientRect()
      if (!grid) return
      pointer.current = {
        x: event.clientX - grid.left,
        y: event.clientY - grid.top,
      }
    }
    const leave = () => (pointer.current = undefined)
    window.addEventListener('pointermove', move, { passive: true })
    document.addEventListener('pointerleave', leave)
    return () => {
      window.removeEventListener('pointermove', move)
      document.removeEventListener('pointerleave', leave)
    }
  }, [live])

  // Where each is: now, then a few times a second. A new frame from the dock
  // starts it over. The face goes first; each after it keeps apart from those
  // already placed.
  const placed = shown.map((r) => `${r.id}:${r.mode}:${r.anchor ?? ''}`).join()
  useEffect(() => {
    if (!live || !geometry || !cell) return
    const place = () =>
      setAt((previous) => {
        const next: Record<string, Point> = {}
        const others: Point[] = []
        let moved = false
        const order = [...placing.current].sort(
          (a, b) => Number(b.face) - Number(a.face),
        )
        for (const r of order) {
          if (r.mode === 'hidden') continue
          const input = presenceInput(geometry, cell, {
            pointer: pointer.current,
            previous: previous[r.id],
            host: r.mode === 'free' ? host : undefined,
            surface: r.anchor,
            size: r.face ? PRESENCE_SIZE : MARK_SIZE,
            others: [...others],
          })
          const target = presenceTarget(input, r.mode)
          const before = previous[r.id]
          const kept =
            before &&
            Math.abs(before.x - target.x) < 0.5 &&
            Math.abs(before.y - target.y) < 0.5
          next[r.id] = kept ? before : target
          moved ||= !kept
          others.push(next[r.id]!)
        }
        moved ||= Object.keys(previous).length !== Object.keys(next).length
        return moved ? next : previous
      })
    place()
    // A workspace nobody is looking at is not reconsidered (§9).
    const timer = setInterval(() => {
      if (!document.hidden) place()
    }, PRESENCE_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [host, live, geometry, cell, placed])

  if (!live) return null
  const face = roster.find((r) => r.face)
  return (
    <div
      ref={layer}
      data-workbench-presence={face?.mode ?? 'marks'}
      className="pointer-events-none absolute inset-0"
    >
      {face ? (
        <FacePerch
          at={face.mode === 'hidden' ? undefined : at[face.id]}
          hidden={face.mode === 'hidden'}
          chrome={chrome}
        />
      ) : null}
      {shown
        .filter((r) => !r.face && at[r.id])
        .map((r) => (
          <PresenceMark key={r.id} representation={r} at={at[r.id]!} chrome={chrome} />
        ))}
    </div>
  )
}

type Chrome = { bg: string; text: string }

/** Where the face driver carries Theo's one face; it draws nothing itself. */
function FacePerch({
  at,
  hidden,
  chrome,
}: {
  at: Point | undefined
  hidden: boolean
  chrome: Chrome
}) {
  if (!hidden && !at) return null
  return (
    <span
      aria-hidden
      data-face-perch="workspace"
      data-face-surface={chrome.bg}
      data-face-ink={chrome.text}
      data-face-pass=""
      data-face-cap={PRESENCE_CAP}
      {...(hidden ? { 'data-face-hide': '' } : {})}
      className="pointer-events-none absolute"
      style={
        hidden || !at
          ? { left: 0, top: 0, width: 1, height: 1 }
          : {
              left: at.x - PRESENCE_SIZE.width / 2,
              top: at.y - PRESENCE_SIZE.height / 2,
              width: PRESENCE_SIZE.width,
              height: PRESENCE_SIZE.height,
            }
      }
    />
  )
}

/** The word for a state, so it is never told by colour alone. */
const STATE_WORD: Partial<Record<Execution, string>> = {
  running: 'working',
  waiting: 'waiting on you',
  starting: 'starting',
  queued: 'queued',
}
/** The glyph a state wears on the mark. */
const STATE_GLYPH: Partial<Record<Execution, string>> = {
  running: '•',
  waiting: '?',
  starting: '…',
  queued: '…',
}

/**
 * Another agent in the workspace, as its profile chose: a character's picture,
 * a terminal glyph, or a mark with its initial. Theo's face is the only
 * expressive one, so another agent that chose it is drawn as a mark.
 */
export function PresenceMark({
  representation: r,
  at,
  chrome,
}: {
  representation: Representation
  at: Point
  chrome: Chrome
}) {
  const picture = r.kind === 'character' ? characterSource(r.reference) : undefined
  const [failed, setFailed] = useState(false)
  const state = r.execution ? STATE_WORD[r.execution] : undefined
  const label = state ? `${r.name}, ${state}` : r.name
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-workbench-mark={r.kind}
      data-agent={r.agentId}
      {...(r.execution ? { 'data-execution': r.execution } : {})}
      className="pointer-events-none absolute flex items-center justify-center rounded-full border font-mono text-[11px] leading-none font-medium select-none"
      style={{
        left: at.x - MARK_SIZE.width / 2,
        top: at.y - MARK_SIZE.height / 2,
        width: MARK_SIZE.width,
        height: MARK_SIZE.height,
        background: chrome.bg,
        color: chrome.text,
        borderColor: chrome.text,
      }}
    >
      {picture && !failed ? (
        <img
          src={picture}
          alt=""
          referrerPolicy="no-referrer"
          className="size-full rounded-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : r.kind === 'terminal' ? (
        <span aria-hidden>&gt;_</span>
      ) : (
        <span aria-hidden>{[...r.name][0]?.toUpperCase() ?? '·'}</span>
      )}
      {r.execution && STATE_GLYPH[r.execution] ? (
        <span
          aria-hidden
          className="absolute -right-1 -bottom-1 flex size-3 items-center justify-center rounded-full border text-[9px] leading-none"
          style={{ background: chrome.bg, color: chrome.text, borderColor: chrome.text }}
        >
          {STATE_GLYPH[r.execution]}
        </span>
      ) : null}
    </span>
  )
}
