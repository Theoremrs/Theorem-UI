'use client'

import { SelectionToolbar } from '@/components/assistant-ui/elements/quote.aui'
import { TooltipIconButton } from '@/components/assistant-ui/elements/tooltip-icon-button'
import { Composer } from '@/components/chat/composer'
import type { ComposerLayout, ComposerSlots } from '@/components/chat/composer'
import { RecentArtifacts } from '@/components/chat/recent-artifacts'
import { Icon } from '@/components/icons'
import { ProjectContextChip } from '@/components/organize/thread-header'
import { ThreadReviewCards } from '@/components/review/review-card'
import {
  followComposerBox,
  placeComposer,
  useComposerFloat,
} from '@/components/shell/composer-float'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useComposedRefs } from '@/lib/composition'
import { flyFrom, takeLaunch } from '@/lib/motion'
import { useComposerSurface } from '@/lib/surfaces'
import { cn } from '@/lib/utils'
import { AuiIf, ThreadPrimitive, useAuiState } from '@assistant-ui/react'
import type { AssistantState } from '@assistant-ui/react'
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { FC } from 'react'
import { createPortal } from 'react-dom'
import {
  EMPTY_COMPONENTS,
  ThreadComponentsContext,
  type ThreadComponents,
  type ThreadGroupPart,
} from './thread-components-context'
import { UnseenFromProvider, useUnseenFrom } from './unseen-divider.aui'

export { Composer } from '@/components/chat/composer'
export type { ThreadComponents, ThreadGroupPart }

const loadThreadMessage = () => import('./thread-message.aui')

const LazyThreadMessage = lazy(() =>
  loadThreadMessage().then((m) => ({ default: m.ThreadMessage })),
)

const LazyConversationMapAui = lazy(() =>
  import('./conversation-map.aui').then((m) => ({
    default: m.ConversationMapAui,
  })),
)

export type ThreadProps = {
  components?: ThreadComponents | undefined
  autoFocus?: boolean | undefined
  composerSlots?: ComposerSlots
  /** The composer sits at the bottom before the first message too, as it does beside the IDE. */
  composerDocked?: boolean | undefined
  /** Another view lies over the thread while it stays laid out, as Theia and the Vault do on the desktop. */
  covered?: boolean | undefined
  /**
   * The transcript is behind something opaque, as a focused artifact's
   * workspace is: it stays mounted, and takes no focus and no reading, so a
   * person tabbing through the page never lands on text they cannot see. The
   * composer below it is not part of this: it keeps working.
   */
  concealed?: boolean | undefined
  /** Context tools move above the shared editor when space is dedicated to another view. */
  composerLayout?: ComposerLayout
}

/**
 * The composer in its place in the conversation, and — while a focused artifact
 * owns the workspace — the same element floating over the scene's foot.
 *
 * The composer renders into one element this slot makes once, through a portal.
 * The element's parent is the slot while the conversation shows and the float
 * host (composer-float.tsx, above the runtime stage) while a scene is open: the
 * element moves, the React tree does not, so the live editor is never remounted
 * and the draft survives. The placeholder keeps the footer's height while the
 * element is away, so the transcript keeps its scroll position.
 */
const ComposerSlot: FC<{
  autoFocus: boolean
  layout?: ComposerLayout | undefined
  slots?: ComposerSlots | undefined
  floating: boolean
}> = ({ autoFocus, layout, slots, floating }) => {
  const [layer] = useState(() => {
    const element = document.createElement('div')
    element.style.display = 'contents'
    return element
  })
  const slot = useRef<HTMLDivElement>(null)
  const placeholder = useRef<HTMLDivElement>(null)
  const float = useComposerFloat()

  // Open, the composer stands in the float host: the column's stacking context
  // ends below the stage, so the element has to leave it to paint over the
  // scene. It is measured where it stood, and the host reproduces the track's
  // box: the composer keeps its width, scale and inset, and its glass sees the
  // scene through its backdrop. It is measured again as the track, the
  // composer and the keyboard change shape, so it never keeps a box that was
  // right once.
  useLayoutEffect(() => {
    const element = slot.current
    const space = placeholder.current
    if (!element || !space) return
    const placement = { floating, layer, slot: element, space, float }
    placeComposer(placement)
    return followComposerBox(placement)
  }, [floating, float, layer])

  return (
    <>
      <div ref={placeholder} aria-hidden className="shrink-0" />
      <div ref={slot} className="contents" />
      {createPortal(
        <Composer autoFocus={autoFocus} layout={layout} slots={slots} />,
        layer,
      )}
    </>
  )
}

// Startup exposes a loading placeholder thread; treat it as a new chat so
// the composer mounts centered. Loads after startup keep the docked layout.
const isNewChatView = (s: AssistantState) =>
  s.thread.messages.length === 0 && (!s.thread.isLoading || s.threads.isLoading)

// A switched thread that is still fetching its history: skeleton, not welcome.
const isHistoryLoadingView = (s: AssistantState) =>
  s.thread.messages.length === 0 &&
  s.thread.isLoading &&
  !s.thread.isDisabled &&
  !s.threads.isLoading

const ThreadHistorySkeleton: FC = () => (
  <div
    data-slot="aui_thread-history-skeleton"
    role="status"
    className="animate-in fade-in fill-mode-both flex flex-col gap-y-6 [animation-delay:150ms] [animation-duration:200ms]"
  >
    <span className="sr-only">Loading conversation</span>
    <Skeleton className="h-9 w-2/5 rounded-xl motion-reduce:animate-none" />
    <div className="flex flex-col gap-y-2">
      <Skeleton className="h-4 w-11/12 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-4/5 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-3/5 motion-reduce:animate-none" />
    </div>
    <Skeleton className="h-9 w-1/3 rounded-xl motion-reduce:animate-none" />
    <div className="flex flex-col gap-y-2">
      <Skeleton className="h-4 w-10/12 motion-reduce:animate-none" />
      <Skeleton className="h-4 w-2/3 motion-reduce:animate-none" />
    </div>
  </div>
)

export const Thread: FC<ThreadProps> = ({
  components = EMPTY_COMPONENTS,
  autoFocus = true,
  composerDocked = false,
  composerSlots,
  covered = false,
  concealed = false,
  composerLayout = composerDocked ? 'sidecar' : undefined,
}) => {
  const isEmpty = useAuiState(isNewChatView)

  return (
    <ThreadComponentsContext.Provider value={components}>
      <ThreadRoot
        isEmpty={isEmpty && !composerDocked}
        autoFocus={autoFocus}
        covered={covered}
        concealed={concealed}
        composerLayout={composerLayout}
        composerSlots={composerSlots}
      />
    </ThreadComponentsContext.Provider>
  )
}

/** `isEmpty`: a new chat whose composer waits in the middle of the page. */
const ThreadRoot: FC<{
  isEmpty: boolean
  autoFocus: boolean
  covered: boolean
  concealed: boolean
  composerLayout?: ComposerLayout | undefined
  composerSlots?: ComposerSlots | undefined
}> = ({
  isEmpty,
  autoFocus,
  covered,
  concealed,
  composerLayout,
  composerSlots,
}) => {
  const footerRef = useRef<HTMLDivElement>(null)
  const unseen = useUnseenFrom(covered)
  const viewportRef = useRef<HTMLDivElement>(null)
  const viewport = useComposedRefs(viewportRef, unseen.ref)
  useAppearanceScrollAnchor(viewportRef)
  const surface = useComposerSurface()
  // Warm message-only renderers after initial startup settles.
  useEffect(() => {
    const timer = setTimeout(() => {
      void loadThreadMessage()
    }, 2500)
    return () => clearTimeout(timer)
  }, [])
  // The first send hands the composer from the middle of the page down to
  // the bottom, on a spring rather than a jump. It lands against the bottom
  // edge, so it glides rather than overshooting past it.
  useLayoutEffect(() => {
    const origin = takeLaunch('composer-dock')
    if (!isEmpty && origin && footerRef.current)
      flyFrom(footerRef.current, origin, { fade: false, ease: 'glide' })
  }, [isEmpty])

  return (
    <ThreadPrimitive.Root className="aui-root aui-thread-root @container flex h-full min-w-0 flex-col">
      <ThreadPrimitive.Viewport
        ref={viewport}
        turnAnchor="top"
        data-slot="aui_thread-viewport"
        data-kit-clip
        className="appearance-thread-viewport relative flex flex-1 flex-col overflow-x-hidden overflow-y-auto"
      >
        {/* A direct child of the viewport, so the rail sits in the gutter
            beside the centred track; hidden where there is no gutter or while
            an artifact stage conceals the conversation. */}
        {!isEmpty && !concealed && (
          <div className="contents">
            <Suspense fallback={null}>
              <LazyConversationMapAui className="@max-4xl:hidden" />
            </Suspense>
          </div>
        )}
        <div
          data-appearance-part="conversation-track"
          className={cn(
            'appearance-conversation-track mx-auto flex w-full flex-1 flex-col pt-4',
          )}
        >
          {/* On an empty chat, position the composer ~60% down the workspace height. */}
          {isEmpty && <div aria-hidden="true" className="min-h-8 flex-[3]" />}
          {/* What a view over the conversation covers: laid out, and not
              reachable by keyboard or a reader while it cannot be seen. */}
          <div className="contents" inert={concealed}>
            <AuiIf condition={isHistoryLoadingView}>
              <ThreadHistorySkeleton />
            </AuiIf>

            <ProjectContextChip />

            <ThreadLoadEarlier />

            <div
              data-slot="aui_message-group"
              className="mb-14 flex flex-col gap-y-6 empty:hidden"
            >
              <UnseenFromProvider value={unseen.anchor}>
                <ThreadPrimitive.Messages>
                  {() => (
                    <Suspense fallback={null}>
                      <LazyThreadMessage />
                    </Suspense>
                  )}
                </ThreadPrimitive.Messages>
              </UnseenFromProvider>
            </div>

            <ThreadReviewCards />
          </div>

          <ThreadPrimitive.ViewportFooter
            ref={footerRef}
            // Covers the messages scrolling under it, a hosted App's included.
            data-runtime-occluder=""
            className={cn(
              'appearance-composer-track aui-thread-viewport-footer flex flex-col overflow-visible pb-4 md:pb-6',
              !isEmpty && 'sticky bottom-0 mt-auto',
              // Pinned to the sheet's bottom edge, it covers the messages
              // scrolling under it with the stretch of gradient it sits on;
              // under a glass composer it is clear, so the glass frosts them.
              !isEmpty &&
                {
                  flat: 'appearance-flat-footer',
                  paper: 'bg-sheet rounded-t-(--composer-radius) bg-bottom',
                  glass: 'liquid-footer',
                  liquid: 'liquid-footer',
                }[surface],
            )}
          >
            <ThreadScrollToBottom />
            <ComposerSlot
              autoFocus={autoFocus}
              layout={composerLayout}
              slots={composerSlots}
              floating={concealed}
            />
          </ThreadPrimitive.ViewportFooter>
          {isEmpty && <RecentArtifacts />}
          {isEmpty && <div aria-hidden="true" className="min-h-6 flex-[2]" />}
        </div>
      </ThreadPrimitive.Viewport>
      {/* Selecting reply text offers to quote it into the composer. */}
      <SelectionToolbar />
    </ThreadPrimitive.Root>
  )
}

function useAppearanceScrollAnchor(ref: { current: HTMLDivElement | null }) {
  useEffect(() => {
    let frame = 0
    let revision = 0
    const preserve = () => {
      const viewport = ref.current
      if (!viewport || !viewport.clientHeight) return
      const edge = viewport.getBoundingClientRect().top
      const message = Array.from(
        viewport.querySelectorAll<HTMLElement>(
          '[data-role="assistant"], [data-role="user"]',
        ),
      ).find((item) => item.getBoundingClientRect().bottom > edge)
      if (!message) return
      const anchor =
        Array.from(
          message.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, h5, h6'),
        ).find(
          (block) =>
            block.getClientRects().length > 0 &&
            block.getBoundingClientRect().bottom > edge,
        ) ?? message
      const offset = anchor.getBoundingClientRect().top - edge
      const current = ++revision
      const correct = () => {
        if (current !== revision || !anchor.isConnected) return
        const delta =
          anchor.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top -
          offset
        if (Math.abs(delta) > 0.5)
          viewport.scrollBy({ top: delta, behavior: 'instant' })
      }
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          correct()
          // The first frame commits layout; correcting it also resolves any
          // new font faces before checking their load status.
          if (document.fonts?.status !== 'loading') return
          void document.fonts.ready.then(() => {
            if (current !== revision) return
            frame = requestAnimationFrame(() => {
              frame = requestAnimationFrame(correct)
            })
          })
        })
      })
    }
    document.addEventListener('theorem-appearance-reflow', preserve)
    return () => {
      document.removeEventListener('theorem-appearance-reflow', preserve)
      revision++
      cancelAnimationFrame(frame)
    }
  }, [ref])
}

const FOCUSABLE_SELECTOR =
  "a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [contenteditable='true'], [tabindex]:not([tabindex='-1']):not([disabled])"

const nextFocusable = (start: Element) => {
  for (
    let element = start.nextElementSibling;
    element;
    element = element.nextElementSibling
  ) {
    const target = element.matches(FOCUSABLE_SELECTOR)
      ? element
      : element.querySelector(FOCUSABLE_SELECTOR)
    if (target instanceof HTMLElement) return target
  }
  return null
}

const ThreadLoadEarlier: FC = () => {
  const visible = useAuiState(
    (s) => s.thread.hasEarlier || s.thread.isLoadingEarlier,
  )
  const loading = useAuiState((s) => s.thread.isLoadingEarlier)
  const slotRef = useRef<HTMLDivElement>(null)
  const focusedRef = useRef<Element | null>(null)

  // The last page removes the button; a keyboard user on it continues from the
  // next control in tab order rather than from the document body.
  useLayoutEffect(() => {
    const focused = focusedRef.current
    const slot = slotRef.current
    if (visible || !focused || focused.isConnected || !slot) return
    focusedRef.current = null
    const active = document.activeElement
    if (active && active !== document.body) return
    nextFocusable(slot)?.focus()
  }, [visible])

  return (
    <div
      ref={slotRef}
      className="contents"
      onFocus={(event) => {
        focusedRef.current = event.target
      }}
    >
      <span role="status" className="sr-only">
        {loading ? 'Loading earlier messages' : ''}
      </span>
      {visible && (
        <ThreadPrimitive.LoadEarlier
          render={
            <Button
              variant="ghost"
              size="sm"
              data-slot="aui_thread-load-earlier"
              className="aui-thread-load-earlier text-muted-foreground mb-6 self-center rounded-full"
            />
          }
        >
          <span className={cn(loading && 'shimmer motion-reduce:animate-none')}>
            {loading ? 'Loading earlier messages' : 'Load earlier messages'}
          </span>
        </ThreadPrimitive.LoadEarlier>
      )}
    </div>
  )
}

const ThreadScrollToBottom: FC = () => {
  return (
    <ThreadPrimitive.ScrollToBottom
      render={
        <TooltipIconButton
          tooltip="Scroll to bottom"
          variant="outline"
          className="aui-thread-scroll-to-bottom border-separator bg-raised absolute -top-12 z-10 size-9 self-center rounded-full p-2 shadow-composer disabled:invisible"
        />
      }
    >
      <Icon.Next className="size-4 rotate-90" />
    </ThreadPrimitive.ScrollToBottom>
  )
}
