// SOURCING: the owner's pick of 2026-11-24, study C of
// docs/plans/chromeless-artifacts.md ("the picture alone; Pause, Reset and
// Parameters float over it, and Parameters opens the rest"), on Theorem's
// tokens. Astryx's ToggleButton opens the panel.
//
// A Stage is a picture: inline its height comes from its own aspect, and where
// the page allocates the rectangle (panel, expanded) the picture is that
// rectangle — no aspect, no padding, no cap — so the same scene fills a wide,
// square or narrow stage without being reloaded (plan D2, D6). A Dock floats an
// App's few controls in a corner of what the page leaves free, which it measures
// rather than assuming (dock.ts).
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'
import { ToggleButton } from './controls'
import { DOCK_GAP, placeDock } from './dock'
import type { DockCorner, DockPlacement } from './dock'
import { keepClear, keepClearRegions, onKeepClearChange } from './obstacles'
import { usePresentation } from './presentation'
import type { Box } from './presentation'
import './stage.css'

export interface StageProps extends HTMLAttributes<HTMLDivElement> {
  /** Width over height, as CSS `aspect-ratio` takes it: inline, where the picture is a reference. */
  aspect?: string
  /** The aspect at 520 CSS pixels wide and under, where a wide picture would be a strip. */
  narrowAspect?: string
}

/** What a picture inside a Stage is drawn with. */
export interface StageSize {
  /** The stage's box, in CSS pixels. */
  width: number
  height: number
  /** Device pixels per CSS pixel, for a backing buffer. */
  dpr: number
  /** Whether anyone can see it: a hidden stage need not draw. */
  visible: boolean
}

/** What the Stage measured and was told, for the things floating inside it. */
interface StageEnvironment {
  /** The stage's top left, from the frame's top left. */
  origin: { x: number; y: number }
  /** The stage's box, from its own top left. */
  room: Box
  /** The page's overlays, from the stage's top left. */
  exclusions: ReadonlyArray<Box>
  size: StageSize
}

const StageContext = createContext<StageEnvironment | null>(null)

/** What a canvas or a draw call inside a Stage has to draw into, now. */
export function useStageSize(): StageSize {
  return (
    useContext(StageContext)?.size ?? {
      width: 0,
      height: 0,
      dpr: 1,
      visible: true,
    }
  )
}

const same = (was: StageEnvironment | null, next: StageEnvironment) =>
  was !== null &&
  was.origin.x === next.origin.x &&
  was.origin.y === next.origin.y &&
  was.size.width === next.size.width &&
  was.size.height === next.size.height &&
  was.size.dpr === next.size.dpr &&
  was.size.visible === next.size.visible &&
  JSON.stringify(was.exclusions) === JSON.stringify(next.exclusions)

/** The picture an App is about. */
export function Stage({
  aspect = '16 / 9',
  narrowAspect = '1',
  className,
  style,
  ...rest
}: StageProps) {
  const presentation = usePresentation()
  const root = useRef<HTMLDivElement>(null)
  const [environment, setEnvironment] = useState<StageEnvironment | null>(null)
  const mode = presentation?.mode
  const exclusions = presentation?.exclusions
  const dpr = presentation?.dpr
  const visible = presentation?.visible !== false
  const fill =
    mode !== undefined &&
    mode !== 'inline' &&
    (presentation?.width ?? 0) > 0 &&
    (presentation?.height ?? 0) > 0

  // The stage's box, and the page's overlays moved into it: what everything
  // floating inside it is placed against.
  const measure = () => {
    const element = root.current
    if (!element) return
    const rect = element.getBoundingClientRect()
    const next: StageEnvironment = {
      origin: { x: rect.left, y: rect.top },
      room: { x: 0, y: 0, width: rect.width, height: rect.height },
      exclusions: (exclusions ?? []).map((each) => ({
        x: each.x - rect.left,
        y: each.y - rect.top,
        width: each.width,
        height: each.height,
      })),
      size: {
        width: rect.width,
        height: rect.height,
        dpr: dpr ?? window.devicePixelRatio,
        visible,
      },
    }
    setEnvironment((was) => (same(was, next) ? was : next))
  }

  // Every commit (a control changed the stage's size or the page's overlays),
  // and after anything else that moves what is measured.
  const latest = useRef(measure)
  useLayoutEffect(() => {
    latest.current = measure
    measure()
  })
  useEffect(() => {
    const again = () => latest.current()
    const observer = new ResizeObserver(again)
    if (root.current) observer.observe(root.current)
    window.addEventListener('scroll', again, true)
    window.addEventListener('resize', again)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', again, true)
      window.removeEventListener('resize', again)
    }
  }, [])

  return (
    <StageContext.Provider value={environment}>
      <div
        ref={root}
        data-slot="stage"
        data-presentation={mode}
        data-paused={visible ? undefined : ''}
        className={['tu-stage', className].filter(Boolean).join(' ')}
        style={
          {
            '--tu-aspect': aspect,
            '--tu-narrow-aspect': narrowAspect,
            ...(fill && {
              width: 'var(--theorem-available-width, 100%)',
              height: 'var(--theorem-available-height, 100%)',
            }),
            ...style,
          } as CSSProperties
        }
        {...rest}
      />
    </StageContext.Provider>
  )
}

export interface DockProps {
  /** The few controls that are always there: a primary action first. */
  children: ReactNode
  /** What Parameters opens. Without it the Dock is its bar alone. */
  panel?: ReactNode
  /** The toggle's name, and the panel's. */
  panelLabel?: string
  /** Whether the panel starts open. */
  defaultOpen?: boolean
  /** The corner it takes while nothing is in the way. */
  corner?: DockCorner
}

/** Controls floating over a Stage: a bar of a few, and a panel the bar opens. */
export function Dock({
  children,
  panel,
  panelLabel = 'Parameters',
  defaultOpen = false,
  corner = 'bottom-start',
}: DockProps) {
  const stage = useContext(StageContext)
  const [open, setOpen] = useState(defaultOpen)
  const [placement, setPlacement] = useState<DockPlacement>({
    corner,
    sheet: false,
  })
  const root = useRef<HTMLDivElement>(null)
  /** What this Dock registers as an overlay: its own bar and panel. */
  const mine = useRef(new Set<Element>())
  const id = useId()

  // A Dock floats over the picture as an App's own legend would, so it is in
  // the frame's one list of overlays: a note keeps off the bar and the panel as
  // it keeps off anything else marked `KeepClear` (AP-08). Its own placement
  // leaves these out — a dock cannot be in its own way — and takes in the notes
  // the layer registered, so the two keep clear of each other.
  useEffect(() => {
    const element = root.current
    if (!element) return
    const parts = [
      element.querySelector('[data-slot="dock-bar"]'),
      element.querySelector('[data-slot="dock-panel"]'),
    ].filter((each): each is Element => each !== null)
    mine.current = new Set(parts)
    const cleanups = parts.map((each) => keepClear(each))
    return () => {
      for (const cleanup of cleanups) cleanup()
      mine.current = new Set()
    }
  }, [panel, open])

  // Measuring reads the page's overlays, the App's own, and the bar's own size;
  // placing keeps the corner the dock is in while that corner is clear.
  const measure = () => {
    const element = root.current
    if (!element || !stage) return
    const bar = element.querySelector<HTMLElement>('[data-slot="dock-bar"]')
    if (!bar) return
    const barBox = bar.getBoundingClientRect()
    const board = element.querySelector<HTMLElement>('[data-slot="dock-panel"]')
    const boardBox = board?.getBoundingClientRect()
    const next = placeDock({
      room: stage.room,
      bar: { width: barBox.width, height: barBox.height },
      ...(boardBox && {
        panel: { width: boardBox.width, height: boardBox.height },
      }),
      obstacles: [
        ...stage.exclusions,
        ...keepClearRegions()
          .filter((each) => !mine.current.has(each))
          .map((each) => {
            const box = each.getBoundingClientRect()
            return {
              x: box.left - stage.origin.x,
              y: box.top - stage.origin.y,
              width: box.width,
              height: box.height,
            }
          }),
      ],
      preferred: corner,
      previous: placement.corner,
    })
    setPlacement((was) =>
      was.corner === next.corner &&
      was.sheet === next.sheet &&
      was.inset?.left === next.inset?.left &&
      was.inset?.right === next.inset?.right
        ? was
        : next,
    )
  }

  // Every commit, and whenever something that is not this component's to
  // re-render changes: the stage's box, the page's overlays, an overlay the App
  // registered, the bar's own width.
  const latest = useRef(measure)
  useLayoutEffect(() => {
    latest.current = measure
    measure()
  })
  useEffect(() => {
    const element = root.current
    if (!element) return
    const again = () => latest.current()
    const observer = new ResizeObserver(again)
    observer.observe(element)
    window.addEventListener('scroll', again, true)
    window.addEventListener('resize', again)
    const registered = onKeepClearChange(again)
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', again, true)
      window.removeEventListener('resize', again)
      registered()
    }
  }, [])

  return (
    <div
      ref={root}
      data-slot="dock"
      data-corner={placement.corner}
      data-sheet={placement.sheet ? '' : undefined}
      data-open={open || undefined}
      className="tu-dock"
      style={
        {
          '--tu-dock-gap': `${DOCK_GAP}px`,
          ...(placement.inset && {
            insetInlineStart: `${placement.inset.left}px`,
            insetInlineEnd: `${placement.inset.right}px`,
          }),
        } as CSSProperties
      }
    >
      {panel !== undefined && open && (
        <div
          id={id}
          role="group"
          aria-label={panelLabel}
          className="tu-dock-panel"
          data-slot="dock-panel"
        >
          {panel}
        </div>
      )}
      <div className="tu-dock-bar" data-slot="dock-bar">
        {children}
        {panel !== undefined && (
          <ToggleButton
            label={panelLabel}
            size="sm"
            isPressed={open}
            onPressedChange={setOpen}
            aria-expanded={open}
            aria-controls={id}
          />
        )}
      </div>
    </div>
  )
}

/** A row across a Dock's panel, for its secondary actions or presets. */
export function DockRow(props: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={['tu-dock-row', props.className].filter(Boolean).join(' ')}
    />
  )
}
