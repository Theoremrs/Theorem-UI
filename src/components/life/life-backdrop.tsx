// SOURCING: coss Toolbar with the app's TooltipIconButton for the visible pause/hide; textmode.js through mountLife; assistant-ui useAuiState for the working turn (as ide/follow reads it); ResizeObserver to keep the canvas at its box; MutationObserver on <html> to repaint when next-themes or the palette changes; Base UI context menu for the controls, styled as the thread list's
import { useCdfPortalAttributes } from '@/components/ui/cdf-profile-scope'
import { ContextMenu } from '@base-ui/react/context-menu'
import { useAuiState } from '@assistant-ui/react'
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { TooltipIconButton } from '@/components/assistant-ui/elements/tooltip-icon-button'
import { Toolbar, ToolbarButton } from '@/components/coss/toolbar'
import { Icon } from '@/components/icons'
import { SlidersHorizontal } from 'lucide-react'
import { useChromeMenuGlass } from '@/components/shell/chrome-menu'
import { useCustomizeUi } from '@/components/appearance/customize-store'
import { cn } from '@/lib/utils'
import { pulsesSince, signalOf } from '@/lib/life/energy'
import type { Reading } from '@/lib/life/energy'
import { PATTERNS, PATTERN_LABELS } from '@/lib/life/patterns'
import type { PatternName } from '@/lib/life/patterns'
import { useLifeControls, useLifeCounts, useLifeShown } from '@/lib/life/store'
import type { Brush } from '@/lib/life/store'
import { prefersReducedMotion } from '@/lib/motion'
import { mountLife } from './mount-life'
import { mountLife2d } from './mount-life-2d'
import type { LifeGame } from './mount-life'
import type { ClientBox } from '@/lib/life/occlusion'

const BRUSHES: ReadonlyArray<Brush> = ['cell', ...(Object.keys(PATTERNS) as PatternName[])]

const brushLabel = (brush: Brush) => (brush === 'cell' ? 'Cell' : PATTERN_LABELS[brush])

const isBrush = (value: unknown): value is Brush => BRUSHES.some((brush) => brush === value)

// Mobile Safari sometimes composites the transparent WebGL textmode layer as
// broad opaque bands. Canvas 2D preserves the same simulation over the CSS
// gradient on narrow viewports without going through that WebGL path.
const lifeRenderer = (): 'webgl' | 'canvas2d' | undefined => {
  if (typeof document === 'undefined') return undefined
  const canvas = document.createElement('canvas')
  const narrow = typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 767px)').matches
  if (narrow) return canvas.getContext('2d') ? 'canvas2d' : undefined
  if (canvas.getContext('webgl2')) return 'webgl'
  return canvas.getContext('2d') ? 'canvas2d' : undefined
}

/**
 * The empty space of the conversation: a press there draws on the field and a
 * right click opens its menu; anywhere else (a message, the composer, a
 * control) belongs to the chat.
 */
const CHAT_CONTENT =
  '[data-message-id], .aui-thread-viewport-footer, button, a, input, textarea, [contenteditable], [role="menu"]'

/**
 * Where a press draws: the conversation's box (marked `data-life-space`). The
 * field alone is that box; a field under the whole sheet shows beneath the
 * side panel too, but only the conversation draws on it.
 */
const LIFE_SPACE = '[data-life-space]'

// React portal events bubble through this component even when their DOM nodes
// belong to a popup outside the field. Never capture those menu interactions.
const isFieldSpace = (target: EventTarget, field: Element) =>
  target instanceof Element &&
  field.contains(target) &&
  target.closest(LIFE_SPACE) !== null &&
  target.closest(CHAT_CONTENT) === null

/**
 * The blocks of a conversation whose words the field keeps clear of, display
 * math and a diagram's labels and shapes among them. Code sits on its own
 * opaque block, which covers the field instead.
 */
const TEXT_BLOCKS =
  '[data-message-id] :is(p, li, h1, h2, h3, h4, h5, h6, blockquote, th, td, dt, dd, summary, .katex-display, [data-aui-mermaid-svg] svg):not(figure[data-code-block] *)'

/** How far the quiet reaches past the ends of a line: a cell and a half, so the field resumes a word's width away. */
const LINE_REACH = 14

/**
 * Each line of the conversation's text that lies over the field, from the
 * browser's own line boxes (Range.getClientRects). Those boxes are the
 * glyphs' height, not the line's, so each grows by half the leading above
 * and below: a paragraph's lines then meet and the field stays quiet between
 * them, while past a short line's end it keeps running. The ends reach a
 * little past the ink.
 */
function textLines(scope: Element, field: Element): ClientBox[] {
  const bounds = field.getBoundingClientRect()
  const range = document.createRange()
  const lines: ClientBox[] = []
  for (const block of scope.querySelectorAll(TEXT_BLOCKS)) {
    const box = block.getBoundingClientRect()
    if (box.bottom < bounds.top || box.top > bounds.bottom || box.width === 0) continue
    const style = getComputedStyle(block)
    const leading = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.2
    range.selectNodeContents(block)
    for (const line of range.getClientRects()) {
      if (line.width === 0 || line.bottom < bounds.top || line.top > bounds.bottom) continue
      const half = Math.max(1, (leading - line.height) / 2)
      lines.push({
        left: line.left - LINE_REACH,
        top: line.top - half,
        right: line.right + LINE_REACH,
        bottom: line.bottom + half,
      })
    }
  }
  return lines
}

/** A field above draws for the conversation, which then only marks its box. */
const FieldAbove = createContext(false)

const menuItem =
  'data-highlighted:bg-hover data-disabled:opacity-50 flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-sm outline-none select-none'


/**
 * A Game of Life behind the conversation, livelier the harder the model works.
 * Under a field that runs beneath the whole sheet (`LifeSheet`) it draws
 * nothing of its own and marks the conversation as the space that draws.
 */
export function LifeBackdrop({ children }: { children: ReactNode }) {
  if (useContext(FieldAbove))
    return (
      <div data-life-space="" className="@container relative h-full">
        {children}
        <LifeControls />
      </div>
    )
  return (
    <LifeField space active>
      {children}
      <LifeControls />
    </LifeField>
  )
}

/**
 * The field's pause and hide, in sight in the conversation's lower corner
 * rather than only behind a right click. Hidden in a narrow pane, where the
 * menu and Settings still reach them.
 */
function LifeControls() {
  const shown = useLifeShown()
  const playing = useLifeControls((state) => state.playing)
  const set = useLifeControls.setState
  if (!shown) return null
  return (
    <Toolbar
      aria-label="Background animation"
      className="life-controls absolute end-3 bottom-3 z-10 hidden gap-0.5 rounded-lg border-separator bg-(--surface-raised)/80 p-0.5 shadow-xs backdrop-blur-sm @3xl:flex"
    >
      <ToolbarButton
        render={
          <TooltipIconButton
            tooltip={playing ? 'Pause the background' : 'Play the background'}
            side="top"
            aria-pressed={!playing}
            className="text-ink-muted hover:text-ink size-7"
            onClick={() => set({ playing: !playing })}
          />
        }
      >
        {playing ? <Icon.Pause className="size-4" /> : <Icon.Play className="size-4" />}
      </ToolbarButton>
      <ToolbarButton
        render={
          <TooltipIconButton
            tooltip="Hide the background"
            side="top"
            className="text-ink-muted hover:text-ink size-7"
            onClick={() => set({ shown: false })}
          />
        }
      >
        <Icon.Hide className="size-4" />
      </ToolbarButton>
    </Toolbar>
  )
}

/**
 * The field under the desktop sheet, so the side panel's frosted glass shows
 * it running behind. The conversation's own LifeBackdrop always defers to it,
 * and it runs only while `active` (the conversation is the sheet's view); in
 * the other modes there is no field. Neither switch changes the tree, so the
 * dock and the conversation under it stay mounted through a change of mode.
 */
export function LifeSheet({
  active,
  children,
}: {
  active: boolean
  children: ReactNode
}) {
  return (
    <FieldAbove.Provider value>
      <LifeField space={false} active={active}>
        {children}
      </LifeField>
    </FieldAbove.Provider>
  )
}

/**
 * `space`: the field's own box is the space a press draws in.
 * `active`: whether the field runs at all.
 */
function LifeField({
  children,
  space,
  active,
}: {
  children: ReactNode
  space: boolean
  active: boolean
}) {
  const shown = useLifeShown()
  const [renderer] = useState(lifeRenderer)
  const [game, setGame] = useState<LifeGame>()
  const stroking = useRef(false)
  useTurnPulses(game)

  // A ref callback with a cleanup (React 19): mounts the field when its box
  // attaches and tears it down when it detaches.
  const attach = useCallback((host: HTMLDivElement | null) => {
    if (!host) return
    const reducedMotion = prefersReducedMotion()
    if (reducedMotion) useLifeControls.setState({ playing: false })
    const mounted = renderer === 'canvas2d'
      ? mountLife2d(host, { reducedMotion })
      : mountLife(host, { reducedMotion })
    setGame(mounted)
    // The text over the field, measured once a frame at most, whenever the
    // conversation scrolls, streams, or the field changes size.
    const scope = host.parentElement ?? host
    let measuring = 0
    const measure = () => {
      measuring = 0
      mounted.occlude(textLines(scope, host))
    }
    const remeasure = () => {
      if (!measuring) measuring = requestAnimationFrame(measure)
    }
    scope.addEventListener('scroll', remeasure, { capture: true, passive: true })
    const text = new MutationObserver(remeasure)
    text.observe(scope, { subtree: true, childList: true, characterData: true })
    remeasure()
    const resize = new ResizeObserver(() => {
      mounted.resize(host.clientWidth, host.clientHeight)
      remeasure()
    })
    resize.observe(host)
    // Styles land after the attribute changes, so read them on the next frame.
    const theme = new MutationObserver(() => requestAnimationFrame(() => mounted.repaint()))
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-palette'],
    })
    return () => {
      scope.removeEventListener('scroll', remeasure, { capture: true })
      text.disconnect()
      cancelAnimationFrame(measuring)
      resize.disconnect()
      theme.disconnect()
      mounted.destroy()
      setGame(undefined)
    }
  }, [renderer])

  if (!renderer) return children
  const draws = shown && active

  // Touch scrolls the conversation, so only a mouse or pen draws.
  const onPointerDown = (event: ReactPointerEvent) => {
    if (!game || event.pointerType === 'touch' || event.button !== 0) return
    if (!isFieldSpace(event.target, event.currentTarget)) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    stroking.current = true
    game.press(event.clientX, event.clientY)
  }
  const onPointerMove = (event: ReactPointerEvent) => {
    if (!game || event.pointerType === 'touch') return
    if (stroking.current) game.drag(event.clientX, event.clientY)
    else if (isFieldSpace(event.target, event.currentTarget)) game.hover(event.clientX, event.clientY)
    else game.leave()
  }
  const onPointerEnd = () => {
    stroking.current = false
    game?.release()
  }
  // Let child menus handle their own event before suppressing the field's
  // trigger, while still allowing chat surfaces to bubble to ChatShell's
  // unified context menu ("Customize this…", "Inspect appearance…").
  const onContextMenu: NonNullable<ContextMenu.Trigger.Props['onContextMenu']> = (event) => {
    if (isFieldSpace(event.target, event.currentTarget)) return
    event.preventBaseUIHandler()
  }

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        onContextMenu={onContextMenu}
        render={
          <div
            data-life-backdrop=""
            data-life-space={space ? '' : undefined}
            className="relative h-full"
            onPointerDown={draws ? onPointerDown : undefined}
            onPointerMove={draws ? onPointerMove : undefined}
            onPointerUp={draws ? onPointerEnd : undefined}
            onPointerCancel={draws ? onPointerEnd : undefined}
            onPointerLeave={draws ? () => game?.leave() : undefined}
          />
        }
      >
        {draws && (
          <div ref={attach} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden" />
        )}
        <div className="@container relative h-full">{children}</div>
      </ContextMenu.Trigger>
      <LifeMenu game={draws ? game : undefined} />
    </ContextMenu.Root>
  )
}

/**
 * Feeds the field what the working turn does: a running turn keeps it awake,
 * and each tool call, stretch of reasoning and stretch of text lifts it.
 */
function useTurnPulses(game: LifeGame | undefined) {
  const id = useAuiState((s) => s.thread.messages.at(-1)?.id)
  const running = useAuiState((s) => signalOf(s.thread.messages.at(-1)).running)
  const tools = useAuiState((s) => signalOf(s.thread.messages.at(-1)).tools)
  const thoughts = useAuiState((s) => signalOf(s.thread.messages.at(-1)).thoughts)
  const words = useAuiState((s) => signalOf(s.thread.messages.at(-1)).words)
  const seen = useRef<Reading>(undefined)
  useEffect(() => {
    if (!game) return
    const reading: Reading = { id, signal: { running, tools, thoughts, words } }
    const before = seen.current
    seen.current = reading
    game.sustain(running)
    if (before) for (const kind of pulsesSince(before, reading)) game.pulse(kind)
  }, [game, id, running, tools, thoughts, words])
}

function LifeMenu({ game }: { game: LifeGame | undefined }) {
  const { dataAttributes, scopeStyle } = useCdfPortalAttributes()
  const { playing, brush, companion } = useLifeControls()
  const shown = useLifeShown()
  const { population, pace } = useLifeCounts()
  const set = useLifeControls.setState
  const { attach: attachGlass, className: glassClass } = useChromeMenuGlass()
  const { attach: attachSubGlass, className: subGlassClass } = useChromeMenuGlass()
  return (
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="z-50">
        <ContextMenu.Popup {...dataAttributes} style={scopeStyle} data-surface-role="popover" ref={attachGlass} className={cn('min-w-48', glassClass)}>
          {game && (
            <>
              <ContextMenu.Group>
                <ContextMenu.GroupLabel className="px-2 py-1 text-xs tabular-nums text-ink-muted">
                  {pace} gen/s · {population.toLocaleString()} alive
                </ContextMenu.GroupLabel>
                <ContextMenu.Item className={menuItem} closeOnClick={false} onClick={() => set({ playing: !playing })}>
                  {playing ? <Icon.Pause className="size-4" /> : <Icon.Play className="size-4" />}
                  {playing ? 'Pause' : 'Play'}
                </ContextMenu.Item>
                <ContextMenu.Item
                  className={menuItem}
                  closeOnClick={false}
                  onClick={() => {
                    set({ playing: false })
                    game.step()
                  }}
                >
                  <Icon.StepForward className="size-4" />
                  Step one generation
                </ContextMenu.Item>
                <ContextMenu.Item className={menuItem} onClick={game.randomize}>
                  <Icon.Shuffle className="size-4" />
                  Shuffle
                </ContextMenu.Item>
                <ContextMenu.Item className={menuItem} onClick={game.clear}>
                  <Icon.Delete className="size-4" />
                  Clear
                </ContextMenu.Item>
              </ContextMenu.Group>
              <ContextMenu.Separator className="bg-separator my-1 h-px" />
              <ContextMenu.SubmenuRoot>
                <ContextMenu.SubmenuTrigger className={menuItem}>
                  <Icon.Edit className="size-4" />
                  Brush
                  <span className="ml-auto text-ink-muted">{brushLabel(brush)}</span>
                  <Icon.ChevronRight className="size-4 text-ink-muted" />
                </ContextMenu.SubmenuTrigger>
                <ContextMenu.Portal>
                  <ContextMenu.Positioner className="z-50" alignOffset={-4}>
                    <ContextMenu.Popup {...dataAttributes} style={scopeStyle} data-surface-role="popover" ref={attachSubGlass} className={cn('min-w-48', subGlassClass)}>
                      <ContextMenu.RadioGroup
                        value={brush}
                        onValueChange={(value) => isBrush(value) && set({ brush: value })}
                      >
                        {BRUSHES.map((value) => (
                          <ContextMenu.RadioItem key={value} value={value} className={menuItem}>
                            <span className="size-4">
                              <ContextMenu.RadioItemIndicator>
                                <Icon.Check className="size-4" />
                              </ContextMenu.RadioItemIndicator>
                            </span>
                            {brushLabel(value)}
                          </ContextMenu.RadioItem>
                        ))}
                      </ContextMenu.RadioGroup>
                    </ContextMenu.Popup>
                  </ContextMenu.Positioner>
                </ContextMenu.Portal>
              </ContextMenu.SubmenuRoot>
              <ContextMenu.CheckboxItem
                className={menuItem}
                checked={companion}
                onCheckedChange={(checked) => set({ companion: checked })}
              >
                <span className="size-4">
                  <ContextMenu.CheckboxItemIndicator>
                    <Icon.Check className="size-4" />
                  </ContextMenu.CheckboxItemIndicator>
                </span>
                The agent plays along
              </ContextMenu.CheckboxItem>
              <ContextMenu.Separator className="bg-separator my-1 h-px" />
            </>
          )}
          <ContextMenu.Item className={menuItem} onClick={() => set({ shown: !shown })}>
            {shown ? <Icon.Hide className="size-4" /> : <Icon.Eye className="size-4" />}
            {shown ? 'Hide the field' : 'Show the field'}
          </ContextMenu.Item>
          <ContextMenu.Separator className="bg-separator my-1 h-px" />
          <ContextMenu.Item
            className={menuItem}
            onClick={() =>
              useCustomizeUi
                .getState()
                .openCustomizeForTargetId('sheet-background', {
                  tab: 'controls',
                })
            }
          >
            <SlidersHorizontal className="size-4" />
            Customize this…
          </ContextMenu.Item>
          <ContextMenu.Item
            className={menuItem}
            onClick={() =>
              useCustomizeUi
                .getState()
                .openCustomizeForTargetId('sheet-background', {
                  tab: 'inspect',
                })
            }
          >
            <Icon.Eye className="size-4" />
            Inspect appearance…
          </ContextMenu.Item>
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  )
}
