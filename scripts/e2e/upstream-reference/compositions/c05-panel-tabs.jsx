// SOURCING: harness code, not upstream source. Ledger row C05's attributed file (RightPanelTabs.tsx, blob
// d1551133a5f1a6be31b2c8492a6993da305450c8) cannot load in isolation: it imports the app's thread, preview,
// terminal and settings stores, gt-react, @dnd-kit, menus, tooltips and the preview shell. The row therefore
// imports nothing from it (`loadSource: false`); its classes still reach Tailwind as the row's source. What it
// draws for the tab strip alone is re-stated here, and each re-statement is named:
//   - the tab bar: RightPanelTabs' own `data-right-panel-tabbar` row (h-[var(--workspace-topbar-height)], gap-1,
//     pl-2, pr-3 as with layout controls), its strip (flex h-full min-w-0 flex-1 items-center gap-1) and the
//     checkout's own ui/scroll-area.tsx (radius none, hideScrollbars, scrollFade) holding the tab row (flex h-full
//     w-max min-w-full items-center gap-1), by class;
//   - each tab: RightPanelTab by class (cursor-pointer group/tab relative isolate flex h-6 max-w-36 shrink-0
//     items-center gap-0.5 rounded-md pr-2 pl-1.5 text-xs; active bg-accent text-foreground, inactive
//     text-muted-foreground with its hover), `data-active-tab`, the root's click activating the tab; the
//     checkout's own ui/panel-tab-close-button.tsx holding the surface icon (label `Close <title>`); and the
//     title button (aria-pressed while active, the truncating title span), without SharedTooltipTrigger, the
//     audio toggle, renaming, middle-click and context menu, multi-selection and @dnd-kit sorting;
//   - SurfaceIcon by class for the kinds the fixture names (diff FileDiff, files Files, terminal
//     TerminalSquare, size-3 shrink-0); the `file` kind's PierreEntryIcon (@pierre/trees) is out, a size-3 slot
//     stands in its place;
//   - the add button: the Menu trigger's Button (the checkout's ui/button.tsx, icon-xs ghost-muted, Plus
//     size-3.5, `Add panel surface`) without its Menu;
//   - the overflow controls: the `Scroll panel tabs` group and its two Buttons (icon-xs ghost, ChevronLeft and
//     ChevronRight, disabled at either edge), shown while the tabs overflow, measured as RightPanelTabs measures
//     it (TAB_SCROLL_EDGE_TOLERANCE 1, the strip's clientWidth against the viewport's scrollWidth), with its
//     scroll-the-active-tab-into-view effect; the wheel handler is out.
// rightPanelStore is out: the active tab and the open tabs are this composition's own state (activate sets the
// active tab, close removes the tab; which tab becomes active when the active one closes is the store's and is
// not exercised).
import { useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  FileDiff,
  Files,
  Plus,
  TerminalSquare,
} from 'lucide-react'
import { Button } from '~upstream/ui/button'
import { PanelTabCloseButton } from '~upstream/ui/panel-tab-close-button'
import { ScrollArea } from '~upstream/ui/scroll-area'
import { cn } from '~/lib/utils'

const TAB_SCROLL_EDGE_TOLERANCE = 1

function SurfaceIcon({ kind }) {
  switch (kind) {
    case 'diff':
      return <FileDiff className="size-3 shrink-0" />
    case 'files':
      return <Files className="size-3 shrink-0" />
    case 'terminal':
      return <TerminalSquare className="size-3 shrink-0" />
    default:
      return <span className="size-3" aria-hidden />
  }
}

function RightPanelTab({ surface, active, onActivate, onClose }) {
  return (
    <div
      data-active-tab={active}
      onClick={(event) => {
        if (event.target === event.currentTarget) onActivate(surface)
      }}
      className={cn(
        'cursor-pointer group/tab relative isolate flex h-6 max-w-36 shrink-0 items-center gap-0.5 rounded-md pr-2 pl-1.5 text-xs',
        active
          ? 'bg-accent text-foreground'
          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
      )}
    >
      <PanelTabCloseButton
        label={`Close ${surface.label}`}
        onClick={() => onClose(surface)}
      >
        <SurfaceIcon kind={surface.kind} />
      </PanelTabCloseButton>
      <button
        type="button"
        className="cursor-pointer flex min-w-0 items-center before:absolute before:inset-0 before:-z-10 before:rounded-md"
        aria-pressed={active}
        onClick={() => onActivate(surface)}
      >
        <span className="truncate">{surface.label}</span>
      </button>
    </div>
  )
}

export default function compose() {
  return function PanelTabs({ width, height, active, tabs }) {
    const [surfaces, setSurfaces] = useState(tabs)
    const [activeId, setActiveId] = useState(active)
    const [scroll, setScroll] = useState({
      hasOverflow: false,
      canScrollLeft: false,
      canScrollRight: false,
    })
    const stripRef = useRef(null)

    useLayoutEffect(() => {
      const strip = stripRef.current
      const viewport = strip?.querySelector(
        '[data-right-panel-tab-list] [data-slot="scroll-area-viewport"]',
      )
      if (!strip || !viewport) return
      const update = () => {
        const hasOverflow =
          viewport.scrollWidth - strip.clientWidth > TAB_SCROLL_EDGE_TOLERANCE
        const canScrollLeft =
          hasOverflow && viewport.scrollLeft > TAB_SCROLL_EDGE_TOLERANCE
        const canScrollRight =
          hasOverflow &&
          viewport.scrollLeft + viewport.clientWidth <
            viewport.scrollWidth - TAB_SCROLL_EDGE_TOLERANCE
        setScroll((c) =>
          c.hasOverflow === hasOverflow &&
          c.canScrollLeft === canScrollLeft &&
          c.canScrollRight === canScrollRight
            ? c
            : { hasOverflow, canScrollLeft, canScrollRight },
        )
      }
      const observer = new ResizeObserver(update)
      for (const el of [strip, viewport, viewport.firstElementChild].filter(
        Boolean,
      ))
        observer.observe(el)
      viewport.addEventListener('scroll', update, { passive: true })
      update()
      return () => {
        observer.disconnect()
        viewport.removeEventListener('scroll', update)
      }
    }, [])

    useLayoutEffect(() => {
      if (!activeId || !scroll.hasOverflow) return
      stripRef.current
        ?.querySelector("[data-active-tab='true']")
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }, [activeId, scroll.hasOverflow])

    const scrollTabs = (direction) => {
      const viewport = stripRef.current?.querySelector(
        '[data-slot="scroll-area-viewport"]',
      )
      viewport?.scrollBy({
        left: direction * Math.max(120, viewport.clientWidth * 0.75),
        behavior: 'auto',
      })
    }

    return (
      <div
        data-panel-tabs-case=""
        style={{ width, height }}
        className="flex flex-col bg-background"
      >
        <div
          className="flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 pl-2 pr-3"
          data-right-panel-tabbar=""
        >
          <div
            ref={stripRef}
            className="flex h-full min-w-0 flex-1 items-center gap-1"
          >
            <ScrollArea
              radius="none"
              hideScrollbars
              scrollFade
              className="min-w-0 flex-1"
              data-right-panel-tab-list=""
            >
              <div className="flex h-full w-max min-w-full items-center gap-1">
                {surfaces.map((surface) => (
                  <RightPanelTab
                    key={surface.id}
                    surface={surface}
                    active={surface.id === activeId}
                    onActivate={(s) => setActiveId(s.id)}
                    onClose={(s) =>
                      setSurfaces((all) => all.filter((x) => x.id !== s.id))
                    }
                  />
                ))}
                <Button
                  aria-label="Add panel surface"
                  className="shrink-0"
                  size="icon-xs"
                  variant="ghost-muted"
                >
                  <Plus className="size-3.5" />
                </Button>
              </div>
            </ScrollArea>
            {scroll.hasOverflow ? (
              <div
                className="flex shrink-0 items-center gap-0.5"
                role="group"
                aria-label="Scroll panel tabs"
              >
                <span className="inline-flex">
                  <Button
                    aria-label="Scroll tabs left"
                    disabled={!scroll.canScrollLeft}
                    onClick={() => scrollTabs(-1)}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <ChevronLeft />
                  </Button>
                </span>
                <span className="inline-flex">
                  <Button
                    aria-label="Scroll tabs right"
                    disabled={!scroll.canScrollRight}
                    onClick={() => scrollTabs(1)}
                    size="icon-xs"
                    variant="ghost"
                  >
                    <ChevronRight />
                  </Button>
                </span>
              </div>
            ) : null}
          </div>
        </div>
        <div
          className="flex min-h-0 flex-1 flex-col"
          data-right-panel-surface-content=""
        />
      </div>
    )
  }
}
