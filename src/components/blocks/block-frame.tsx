// SOURCING: React (a frame's lifetime as a layout effect) over executor.ts's
// FrameConnection, which serves the bridge to the frame's window only;
// @tanstack/react-query reads the block listener's origin. A frame may do
// what any page can on an origin of its own (executor.ts, plan D9), unless the
// person limited it; a snapshot frame is a still copy and runs no scripts.
import { useQuery } from '@tanstack/react-query'
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Button } from '@/components/ui/button'
import type { BridgeHost } from '@/lib/blocks/bridge'
import type { CompiledCell } from '@/lib/blocks/compile'
import { FrameConnection, openFrame } from '@/lib/blocks/executor'
import { blockOrigin, cellUrl } from '@/lib/blocks/frames'
import {
  FramePresentation,
  followPresentation,
  frameVisible,
  hostExclusions,
  inlineFillHeight,
  presentationRoom,
} from '@/lib/blocks/presentation'
import { useBlocksQueryClient } from '@/lib/blocks/query-client'
import type { PresentationMode } from '@/lib/blocks/sandbox/protocol'
import type { BlockSession } from '@/lib/blocks/session'
import { saveSnapshot } from '@/lib/blocks/snapshots'
import { cn } from '@/lib/utils'
import { BlockMessage } from './block-status'

/**
 * Where a frame is shown, as the holder of a persistent runtime publishes it
 * (artifact-runtime-host, D1): the wire mode and the element whose rectangle
 * the frame fills. Given, it overrides what a frame would read from the page
 * around it.
 */
export type FrameRoom = {
  mode: PresentationMode
  /** The holder's slot; null while it has none, so the frame keeps its own height. */
  room: HTMLElement | null
}

/** The block listener's origin, or null while it is asked for. */
export function useBlockOrigin(): {
  origin: string | null
  error: string | null
} {
  const query = useQuery(
    {
      queryKey: ['blocks', 'origin'],
      queryFn: blockOrigin,
      staleTime: Infinity,
    },
    useBlocksQueryClient(),
  )
  return { origin: query.data ?? null, error: query.error?.message ?? null }
}

/**
 * A block's frame, on an origin of its own, and the page's end of its bridge. The frame is made with
 * its address already set and connected before it is added to the page, so
 * its first load is the block's document and nothing earlier can ask for the
 * port. `host` must keep its identity between renders.
 */
export function BlockFrame({
  src,
  host,
  title,
  onConnection,
  snapshotKey,
  className,
  hidden = false,
  limited = false,
  presentation,
}: {
  src: string
  host: BridgeHost
  title: string
  /** Called with each new connection; returns what undoes it. */
  onConnection?: (connection: FrameConnection) => () => void
  /** Where the frame's snapshots are kept (snapshots.ts), for a card far out. */
  snapshotKey?: string
  className?: string
  /** The person limited what this frame may reach (a sandboxed module): scripts only. */
  limited?: boolean
  /** Runs without showing: a code editor's Run, whose values show in its margin. */
  hidden?: boolean
  /** Where a holder shows this frame; absent, the page around it decides. */
  presentation?: FrameRoom
}) {
  const container = useRef<HTMLDivElement>(null)
  const [lost, setLost] = useState(false)
  const [generation, setGeneration] = useState(0)
  const connect = useRef(onConnection)
  useEffect(() => {
    connect.current = onConnection
  })
  const contextual = useContext(FramePresentation)
  const mode = presentation?.mode ?? contextual
  const held = presentation?.room ?? null
  const modeNow = useRef(mode)
  const heldNow = useRef(held)
  // Whether a holder decides this frame's rectangle, not the page around it.
  const byHolder = useRef(presentation !== undefined)
  const presenting = useRef<ReturnType<typeof followPresentation>>(undefined)
  // The holder decides how much height the frame gets, so a new mode or a new
  // slot is both a new measurement and a new rectangle.
  const resize = useRef<() => void>(() => {})
  useEffect(() => {
    modeNow.current = mode
    heldNow.current = held
    byHolder.current = presentation !== undefined
    presenting.current?.update()
    resize.current()
  }, [mode, held, presentation])

  useLayoutEffect(() => {
    const parent = container.current
    if (!parent) return
    const frame = document.createElement('iframe')
    frame.title = title
    openFrame(frame, limited)
    frame.className = 'block w-full border-0 bg-transparent'
    let undo: (() => void) | undefined
    // What the frame's own content asked for, while the room does not decide.
    let content = { height: 0, fills: false }
    /**
     * The element whose rectangle this frame follows (D1): the holder's slot
     * when a holder shows it, and otherwise the room it is drawn in. Read each
     * time, so a holder that publishes after the frame has loaded still decides
     * it, and a frame drawn in place keeps its own room.
     */
    const room = () =>
      byHolder.current
        ? presentationRoom(parent, () => heldNow.current)
        : presentationRoom(parent)
    /**
     * One sizing rule (D2): inline keeps the height the frame has always had,
     * and a frame a holder fills takes the holder's own rectangle, so a page
     * that says it outgrew the room scrolls inside its own frame instead.
     */
    const size = () => {
      const filled = modeNow.current !== 'inline' ? room() : null
      frame.style.height = filled
        ? `${filled.clientHeight}px`
        : content.fills
          ? `${inlineFillHeight()}px`
          : `${content.height}px`
    }
    // The element that decides the frame's height: the holder's room once it
    // has one, and the frame's own container until then.
    const observer = new ResizeObserver(() => size())
    const observe = () => {
      observer.disconnect()
      observer.observe(room() ?? parent)
    }
    const connection = new FrameConnection(
      frame,
      {
        ...host,
        onResize: (height, fills) => {
          content = { height, fills: Boolean(fills) }
          size()
        },
        ...(snapshotKey !== undefined && {
          onSnapshot: (html: string) => saveSnapshot(snapshotKey, html),
        }),
      },
      () => {
        undo?.()
        undo = undefined
        frame.remove()
        setLost(true)
      },
    )
    frame.src = src
    parent.append(frame)
    undo = connect.current?.(connection)
    const presented = followPresentation(
      connection,
      parent,
      () => modeNow.current,
      {
        room,
        // Where the host's own composer and menus stand over this frame, from
        // its top-left: what a Dock, a Stage or a note keeps clear of (D3).
        exclusions: () => hostExclusions(parent),
        visible: () => frameVisible(parent),
      },
    )
    presenting.current = presented
    resize.current = () => {
      observe()
      size()
    }
    resize.current()
    // The window's own height is what an inline filler's height is a share of.
    window.addEventListener('resize', size)
    return () => {
      resize.current = () => {}
      window.removeEventListener('resize', size)
      observer.disconnect()
      presented.stop()
      undo?.()
      connection.dispose()
      frame.remove()
    }
  }, [src, host, title, snapshotKey, generation, limited])

  return (
    <div
      ref={container}
      hidden={hidden}
      data-slot="block-frame"
      className={cn('w-full', className)}
    >
      {lost && (
        <BlockMessage>
          The block left its page, so Theorem disconnected it.{' '}
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              setLost(false)
              setGeneration((value) => value + 1)
            }}
          >
            Reload
          </Button>
        </BlockMessage>
      )}
    </div>
  )
}

/**
 * A frame's last snapshot, shown with no scripts and nothing loaded: what a
 * card shows far out instead of a live frame.
 */
export function SnapshotFrame({
  html,
  title,
}: {
  html: string
  title: string
}) {
  return (
    <iframe
      title={title}
      sandbox=""
      srcDoc={html}
      tabIndex={-1}
      className="pointer-events-none block size-full border-0 bg-transparent"
    />
  )
}

/** A compiled code block's frame, attached to its session while shown. */
export function CellFrame({
  session,
  blockKey,
  compiled,
  title,
  snapshotKey,
  hidden,
  className,
}: {
  session: BlockSession
  blockKey: string
  compiled: CompiledCell
  title: string
  snapshotKey?: string
  hidden?: boolean
  className?: string
}) {
  const { origin, error } = useBlockOrigin()
  const host = useMemo(
    () => session.hostFor(blockKey),
    [session, blockKey, compiled],
  )
  if (error) return <BlockMessage tone="error">{error}</BlockMessage>
  if (!origin) return null
  return (
    <BlockFrame
      src={cellUrl(origin, session.client.workspace.id, compiled.key)}
      host={host}
      title={title}
      snapshotKey={snapshotKey}
      hidden={hidden}
      className={className}
      onConnection={(connection) =>
        session.attach(blockKey, compiled.key, connection)
      }
    />
  )
}
