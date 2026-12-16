// SOURCING: assistant-ui form, dropzone, dictation and action primitives;
// the same Milkdown editor, runtime commands and composer parts in each layout;
// the / tools list and the @ list of records and documents to cite.
import {
  AuiIf,
  ComposerPrimitive,
  useAui,
  useAuiEvent,
  useAuiState,
} from '@assistant-ui/react'
import type { AssistantState } from '@assistant-ui/react'
import { useEffect, useRef, useState } from 'react'
import type {
  ComponentType,
  FC,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import { Maximize2, Minimize2 } from 'lucide-react'
import { SurfaceOpticalLayer } from '@/components/appearance/surface-optical-veil'
import { useArtifactComposerSlot } from '@/components/artifacts/artifact-composer-slot'
import {
  ComposerAddAttachment,
  ComposerAttachments,
} from '@/components/assistant-ui/elements/attachment.aui'
import { ComposerVoice } from '@/components/assistant-ui/elements/composer-voice'
import { ComposerQuotePreview } from '@/components/assistant-ui/elements/quote.aui'
import { ComposerContextUsage } from '@/components/chat/context-usage'
import { ComposerEditor } from '@/components/chat/composer-editor'
import { ComposerMentionTrigger } from '@/components/chat/composer-mentions'
import {
  ComposerReferences,
  useComposerReferences,
} from '@/components/chat/composer-references'
import { ComposerPlus } from '@/components/chat/composer-plus'
import { ComposerToolTrigger } from '@/components/chat/composer-tools'
import { ModelPicker } from '@/components/chat/model-picker'
import {
  RunInputStatus,
  useBusyComposerInput,
  useRunInputSendDisabled,
} from '@/components/chat/run-input'
import { ToastProvider, toastManager } from '@/components/coss/toast'
import { useLiquidGlass } from '@/components/glass/liquid-glass/use-liquid-glass'
import { Icon } from '@/components/icons'
import { Magnet } from '@/components/motion'
import {
  ComposerReviewTarget,
  useComposerReview,
} from '@/components/review/review-target'
import type { ComposerReview } from '@/components/review/review-target'
import { Button } from '@/components/ui/button'
import {
  CdfProfileScope,
  useScopedCdfIdentity,
} from '@/components/ui/cdf-profile-scope'
import { useOrganizationAgentsDialog } from '@/components/agent/agents-dialog-store'
import { useConversationRecipient } from '@/lib/theorem/conversation-recipient'
import { useScopedAppearance } from '@/lib/appearance'
import { appearancePair } from '@/lib/appearance-policy'
import { attendKit } from '@/lib/kit/store'
import { recordLaunch } from '@/lib/motion'
import { useComposerSurface } from '@/lib/surfaces'
import { useSavedSendStatus } from '@/lib/theorem/runtime'
import { ComposerSavedSend } from './composer-saved-send'
import type { ComposerSurface } from '@/lib/surfaces'
import { cn } from '@/lib/utils'

const shouldShowComposerResume = (s: AssistantState) =>
  !!s.thread.canResume && s.composer.type === 'thread' && s.composer.isEmpty

/** A file the composer refuses never reaches its tray, so the refusal is said here. */
const AttachmentRefusals: FC = () => {
  useAuiEvent('composer.attachmentAddError', (event) => {
    toastManager.add({
      type: 'error',
      title:
        event.reason === 'not-accepted'
          ? 'Theorem does not take this kind of file'
          : 'That file could not be added',
      description:
        event.reason === 'not-accepted' ? event.contentType : event.message,
    })
  })
  return <ToastProvider position="top-center" />
}

export type ComposerLayout = 'conversation' | 'sidecar'

export type ComposerSlots = {
  tools?: ComponentType
  settings?: ComponentType
  actions?: ComponentType<{ review: ComposerReview | undefined }>
  context?: ComponentType<{ review: ComposerReview | undefined }>
}

export const Composer: FC<{
  autoFocus: boolean
  layout?: ComposerLayout | undefined
  slots?: ComposerSlots | undefined
  instanceId?: string | undefined
}> = (props) => {
  const identity = useScopedCdfIdentity()
  const threadKey = useAuiState(
    (s) => s.threadListItem?.remoteId ?? s.threadListItem?.id ?? 'active',
  )
  const resolvedInstanceId =
    props.instanceId ??
    `composer:${identity.workspaceId}:${props.layout ?? 'conversation'}:${threadKey}`
  return (
    <CdfProfileScope
      asContents
      surfaceFamily="composer"
      surfaceFamilyLabel="All composers"
      instanceId={resolvedInstanceId}
    >
      <ComposerBody {...props} />
    </CdfProfileScope>
  )
}

const ComposerBody: FC<{
  autoFocus: boolean
  layout?: ComposerLayout | undefined
  slots?: ComposerSlots | undefined
}> = ({ autoFocus, layout, slots }) => {
  const aui = useAui()
  const recovery = useSavedSendStatus()
  // While the mic listens the editor stays mounted (its draft, undo history,
  // and the .theorem-composer target the Skills menu writes to all survive)
  // but is hidden; the waveform takes the editor track instead.
  const dictating = useAuiState((s) => s.composer.dictation != null)
  // While the composer answers a review, sending submits the review and the
  // chat's own send is left out.
  const review = useComposerReview()
  const boundRecipient = useConversationRecipient()
  const recipient = layout === 'sidecar' ? null : boundRecipient
  const openAgents = useOrganizationAgentsDialog((state) => state.setOpen)
  const shellRef = useRef<HTMLDivElement>(null)
  const editorTrackRef = useRef<HTMLDivElement>(null)
  const isComposingRef = useRef(false)
  const pendingAutoExpandRef = useRef(false)
  const userCollapsedLongDraftRef = useRef(false)

  const surface = useComposerSurface()
  const appearance = useScopedAppearance()
  const preferredLayout = appearance.layout
  const lineBudget = appearance.geometry.composerLineBudget
  const composerCornerRecipe = appearance.corners.composerCornerRecipe
  const borderPx = appearance.corners.resolvedRoles.composer.borderPx
  const baseTintAlpha = appearance.materialTuning.composer?.tintAlpha ?? 0.08

  const draftText = useAuiState((s) => s.composer.text)
  const [writingViewMode, setWritingViewMode] = useState<
    'compact' | 'full' | 'excerpt'
  >('compact')
  const [visualLines, setVisualLines] = useState(1)

  const artifactContextBar = useArtifactComposerSlot((s) => s.contextBar)
  const hasArtifactTools = useArtifactComposerSlot((s) => s.tools !== null)
  const {
    tools: Tools = ComposerTools,
    settings: Settings = ComposerSettings,
    actions: Actions = ComposerPrimaryActions,
    context: Context = ComposerContext,
  } = slots ?? {}
  // C13-06 & C13-08: Distinct painting paths — 'liquid' runs WebGL refraction, 'glass' runs frosted CSS + local veil.
  useLiquidGlass(shellRef, surface === 'liquid')
  const busyInput = useBusyComposerInput({
    hasReferences: () => useComposerReferences.getState().references.length > 0,
    onError: (description) =>
      toastManager.add({
        type: 'error',
        title: 'Message kept in composer',
        description,
      }),
  })

  // Measure visual line count of the live editor to auto-transition before internal overflow (C13-10, V11).
  useEffect(() => {
    const track = editorTrackRef.current
    if (!track || typeof window === 'undefined') return
    const measure = () => {
      const ed =
        track.querySelector<HTMLElement>('.ProseMirror, .ce-redactor') ?? track
      const lh =
        Number.parseFloat(window.getComputedStyle(ed).lineHeight) || 24
      const h = ed.scrollHeight
      const lines = Math.max(
        draftText ? draftText.split('\n').length : 1,
        Math.round(h / Math.max(16, lh)),
      )
      setVisualLines(lines)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(track)
    return () => ro.disconnect()
  }, [draftText])

  const usableHeightBudget =
    typeof window === 'undefined'
      ? lineBudget
      : Math.max(3, Math.min(lineBudget, Math.floor((window.innerHeight * 0.36) / 24)))
  const exceedsCompactBudget =
    draftText.trim().length > 0 && visualLines > usableHeightBudget

  useEffect(() => {
    if (!draftText.trim()) {
      userCollapsedLongDraftRef.current = false
      pendingAutoExpandRef.current = false
      if (writingViewMode === 'excerpt') {
        setWritingViewMode('compact')
      }
      return
    }
    if (
      exceedsCompactBudget &&
      writingViewMode === 'compact' &&
      !userCollapsedLongDraftRef.current
    ) {
      if (isComposingRef.current) {
        pendingAutoExpandRef.current = true
      } else {
        setWritingViewMode('full')
      }
    }
  }, [draftText, exceedsCompactBudget, writingViewMode])

  const focusLiveEditor = () => {
    requestAnimationFrame(() => {
      const target = editorTrackRef.current?.querySelector<HTMLElement>(
        '[contenteditable="true"], textarea, input',
      )
      target?.focus({ preventScroll: true })
    })
  }

  const expandToFullWriting = () => {
    if (isComposingRef.current) return
    userCollapsedLongDraftRef.current = false
    setWritingViewMode('full')
    focusLiveEditor()
  }

  const returnToCompactChat = () => {
    if (isComposingRef.current) return
    if (exceedsCompactBudget) {
      userCollapsedLongDraftRef.current = true
      setWritingViewMode('excerpt')
    } else {
      setWritingViewMode('compact')
      focusLiveEditor()
    }
  }

  // Record ONLY initial empty-chat footer docking position (no composer kick or cross-column message flight, C13-10).
  const recordLaunches = () => {
    const shell = shellRef.current
    if (!shell || !aui.composer.getState().canSend) return
    if (aui.thread.getState().messages.length === 0) {
      const footer = shell.closest('.aui-thread-viewport-footer')
      if (footer) recordLaunch(footer.getBoundingClientRect(), 'composer-dock')
    }
  }

  useAuiEvent('composer.send', () => {
    userCollapsedLongDraftRef.current = false
    pendingAutoExpandRef.current = false
    setWritingViewMode('compact')
  })

  return (
    <ComposerPrimitive.TriggerPopoverRoot>
      <ComposerPrimitive.Root
        onSubmit={(event) => {
          // A review's answer goes to the review, also while a response runs.
          if (review) {
            event.preventDefault()
            if (review.canSend) review.send()
            return
          }
          if (recipient && !recipient.available) {
            event.preventDefault()
            toastManager.add({ type: 'error', title: 'Choose a recipient before sending' })
            return
          }
          if (busyInput.onSubmit(event)) return
          if (recovery) {
            event.preventDefault()
            return
          }
          recordLaunches()
        }}
        onKeyDown={(event) => {
          // Cmd+Shift+E / Ctrl+Shift+E toggles full writing view outside active IME composition (C13-10).
          if (
            !event.nativeEvent.isComposing &&
            !isComposingRef.current &&
            (event.metaKey || event.ctrlKey) &&
            event.shiftKey &&
            event.key.toLowerCase() === 'e'
          ) {
            event.preventDefault()
            if (writingViewMode === 'full') returnToCompactChat()
            else expandToFullWriting()
            return
          }
          busyInput.onKeyDown(event)
        }}
        onCompositionStart={() => {
          isComposingRef.current = true
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false
          if (pendingAutoExpandRef.current) {
            pendingAutoExpandRef.current = false
            if (!userCollapsedLongDraftRef.current) {
              setWritingViewMode('full')
            }
          }
        }}
        className="aui-composer-root relative flex w-full min-w-0 flex-col"
        data-composer-layout={layout ?? preferredLayout}
        data-writing-view={writingViewMode}
        data-appearance-role="composer-form"
      >
        <ComposerToolTrigger />
        {/* A quote carried in from a reply sits above the draft until sent. */}
        <ComposerQuotePreview />
        {artifactContextBar}
        <ComposerMentionTrigger />
        {/* The composer lifts off the sheet as the sheet lifts off the rail.
            Glass casts its own shadow, and the glow would show through it. */}
        {surface === 'paper' && (
          <div
            aria-hidden="true"
            className="lift-glow [--glow-radius:var(--composer-radius)]"
          />
        )}
        <AttachmentRefusals />
        <ComposerSavedSend />
        <ComposerPrimitive.AttachmentDropzone
          render={
            <div
              ref={shellRef}
              data-slot="aui_composer-shell"
              // The composer stands over whatever a scene draws behind it, so a
              // frame is told to keep its own content clear of it (D3).
              data-runtime-exclusion=""
              data-appearance-part="composer"
              data-appearance-radius-role="composer"
              data-surface-role="composer"
              data-material={surface}
              data-appearance-spacing-role="composer-padding"
              data-kit-perch="composer"
              data-face-perch="composer"
              className={cn(
                composerSurface(surface),
                'appearance-surface appearance-composer-box relative data-[dragging=true]:border-focus w-full cursor-text rounded-(--composer-radius) border transition-[border-color] duration-100 data-[dragging=true]:border-dashed',
              )}
            />
          }
        >
          <SurfaceOpticalLayer
            hostRef={shellRef}
            material={surface}
            cornerRecipe={composerCornerRecipe}
            borderPx={borderPx}
            baseTintAlpha={baseTintAlpha}
          />
          {writingViewMode === 'full' ? (
            <div
              data-composer-writing-header=""
              className="relative z-10 flex items-center justify-between gap-2 border-b border-separator pb-2 text-xs"
            >
              <span className="font-medium text-ink">
                Full writing view · {visualLines}{' '}
                {visualLines === 1 ? 'line' : 'lines'}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={returnToCompactChat}
                aria-label="Return to compact chat"
                aria-keyshortcuts="Control+Shift+E Meta+Shift+E"
              >
                <Minimize2 className="mr-1.5 size-3.5" />
                Return to chat
              </Button>
            </div>
          ) : null}
          {recipient?.selected && !review && (
            <button
              type="button"
              onClick={() => openAgents(true)}
              className="self-start px-1 text-start text-xs text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              To {recipient.name ?? recipient.selected}
              {!recipient.available && ' (unavailable)'}
            </button>
          )}
          <div className="appearance-composer-context appearance-reading-plane">
            <Context review={review} />
          </div>
          <div
            ref={editorTrackRef}
            className="appearance-composer-editor appearance-reading-plane relative z-10"
            data-appearance-part="editor-track"
          >
            {writingViewMode === 'excerpt' ? (
              <div
                data-composer-long-draft-excerpt=""
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator bg-surface-raised/60 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-ink">
                    Long draft ({visualLines} lines)
                  </p>
                  <p className="mt-0.5 line-clamp-2 text-ink-muted">
                    {draftText.trim().slice(0, 200)}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={expandToFullWriting}
                  aria-label="Continue writing long draft in full writing view"
                >
                  Continue writing
                </Button>
              </div>
            ) : null}
            <ComposerEditor
              key={recipient?.draftKey}
              label="Message input"
              placeholder="Write a message…"
              className={cn(
                'aui-composer-input w-full',
                dictating && 'hidden',
                writingViewMode === 'excerpt' &&
                  'sr-only max-h-0 overflow-hidden',
              )}
              autoFocus={autoFocus}
              onFocus={() => attendKit(true)}
              onBlur={() => attendKit(false)}
            />
            {/* While the mic listens the editor track becomes the waveform;
                the transcript lands back in the editor when it commits. */}
            <ComposerVoice />
          </div>
          <div
            className="appearance-composer-toolbar aui-composer-action-wrapper relative z-10"
            data-appearance-part="composer-actions"
            data-appearance-spacing-role="related-controls"
            data-artifact-tools={hasArtifactTools ? 'true' : undefined}
          >
            <div className="appearance-composer-tools appearance-reading-plane">
              <Tools />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                data-composer-writing-toggle=""
                onClick={
                  writingViewMode === 'full'
                    ? returnToCompactChat
                    : expandToFullWriting
                }
                aria-label={
                  writingViewMode === 'full'
                    ? 'Return to compact chat'
                    : 'Expand to full writing view'
                }
                aria-keyshortcuts="Control+Shift+E Meta+Shift+E"
                title={
                  writingViewMode === 'full'
                    ? 'Return to compact chat (⌘⇧E)'
                    : 'Expand to full writing view (⌘⇧E)'
                }
                className="size-8 rounded-lg text-ink-muted hover:text-ink"
              >
                {writingViewMode === 'full' ? (
                  <Minimize2 className="size-4" />
                ) : (
                  <Maximize2 className="size-4" />
                )}
              </Button>
            </div>
            <div
              className={cn(
                'appearance-composer-settings appearance-reading-plane',
                hasArtifactTools && 'flex-auto!',
              )}
            >
              <Settings />
            </div>
            <div className="appearance-composer-actions appearance-reading-plane">
              <ComposerContextUsage />
              <Actions review={review} />
            </div>
          </div>
        </ComposerPrimitive.AttachmentDropzone>
      </ComposerPrimitive.Root>
    </ComposerPrimitive.TriggerPopoverRoot>
  )
}

/**
 * The composer's material (Settings, Appearance): paper with its grain,
 * or glass. Both persisted glass choices use the existing library renderer
 * (glass/liquid-glass). Each sets the shell's border colour at rest and while
 * focused; live glass draws its own
 * contour over the border instead (styles.css surface-liquid).
 */
export const composerSurface = (surface: ComposerSurface) =>
  surface === 'liquid'
    ? 'surface-liquid border-(color:--glass-edge) focus-within:border-(color:--glass-edge-focus)'
    : surface === 'glass'
      ? 'surface-glass border-(color:--glass-edge) focus-within:border-(color:--glass-edge-focus)'
      : surface === 'paper'
        ? 'surface-paper border-(color:--paper-edge) focus-within:border-control'
        : 'border-control focus-within:border-focus'

export const ComposerContext: FC<{ review: ComposerReview | undefined }> = ({
  review,
}) => (
  <>
    <RunInputStatus />
    {review && <ComposerReviewTarget target={review} />}
    <ComposerReferences />
    <ComposerAttachments />
  </>
)

const COMPOSER_DRAG_MARGIN = 12
const COMPOSER_DRAG_THRESHOLD = 4

function clampComposerOffset(
  el: HTMLElement,
  nextX: number,
  nextY: number,
  currentX: number,
  currentY: number,
) {
  const rect = el.getBoundingClientRect()
  const baseLeft = rect.left - currentX
  const baseTop = rect.top - currentY
  const minLeft = COMPOSER_DRAG_MARGIN
  const maxLeft = Math.max(minLeft, window.innerWidth - rect.width - COMPOSER_DRAG_MARGIN)
  const minTop = COMPOSER_DRAG_MARGIN
  const maxTop = Math.max(minTop, window.innerHeight - rect.height - COMPOSER_DRAG_MARGIN)
  const clampedLeft = Math.max(minLeft, Math.min(baseLeft + nextX, maxLeft))
  const clampedTop = Math.max(minTop, Math.min(baseTop + nextY, maxTop))
  return {
    x: Math.round(clampedLeft - baseLeft),
    y: Math.round(clampedTop - baseTop),
  }
}

function currentComposerOffset(): { x: number; y: number } {
  const state = useArtifactComposerSlot.getState()
  return {
    x: state.dragOffset ? state.dragOffset.x : 0,
    y: state.dragOffset
      ? state.dragOffset.y
      : state.bottomInsetPx > 0
        ? -state.bottomInsetPx
        : 0,
  }
}

const ComposerDragHandle: FC = () => {
  const draggable = useArtifactComposerSlot((s) => s.draggable)
  const dragMotion = useScopedAppearance().motionPolicy.dragMotion
  const dragOffset = useArtifactComposerSlot((s) => s.dragOffset)
  const dragging = useArtifactComposerSlot((s) => s.dragging)
  const setDragOffset = useArtifactComposerSlot((s) => s.setDragOffset)
  const setDragging = useArtifactComposerSlot((s) => s.setDragging)
  const announce = useArtifactComposerSlot((s) => s.announce)

  const originRef = useRef<{
    startX: number
    startY: number
    baseOffsetX: number
    baseOffsetY: number
    moved: boolean
  } | null>(null)

  if (!draggable || dragMotion === 'off') return null

  const getTrack = (node: HTMLElement) =>
    node.closest<HTMLElement>('[data-composer-float-track]') ??
    node.closest<HTMLElement>('[data-appearance-part="composer"]')

  const onPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    const cur = currentComposerOffset()
    originRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      baseOffsetX: cur.x,
      baseOffsetY: cur.y,
      moved: false,
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const origin = originRef.current
    if (!origin || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const dx = e.clientX - origin.startX
    const dy = e.clientY - origin.startY
    if (!origin.moved && Math.hypot(dx, dy) < COMPOSER_DRAG_THRESHOLD) return
    origin.moved = true
    setDragging(true)
    const track = getTrack(e.currentTarget)
    if (!track) return
    const cur = currentComposerOffset()
    setDragOffset(
      clampComposerOffset(
        track,
        origin.baseOffsetX + dx,
        origin.baseOffsetY + dy,
        cur.x,
        cur.y,
      ),
    )
  }

  const onLostPointerCapture = () => {
    if (originRef.current?.moved) {
      announce('Composer moved.')
    }
    originRef.current = null
    setDragging(false)
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Home') {
      e.preventDefault()
      setDragOffset(null)
      announce('Composer returned to default position.')
      return
    }
    const step = e.shiftKey ? 48 : 20
    const map: Record<string, readonly [number, number, string]> = {
      ArrowLeft: [-step, 0, 'moved left'],
      ArrowRight: [step, 0, 'moved right'],
      ArrowUp: [0, -step, 'moved up'],
      ArrowDown: [0, step, 'moved down'],
    }
    const delta = map[e.key]
    if (!delta) return
    e.preventDefault()
    const track = getTrack(e.currentTarget)
    if (!track) return
    const cur = currentComposerOffset()
    setDragOffset(
      clampComposerOffset(track, cur.x + delta[0], cur.y + delta[1], cur.x, cur.y),
    )
    announce(`Composer ${delta[2]}.`)
  }

  return (
    <>
      <button
        type="button"
        data-composer-drag-handle=""
        data-dragging={String(dragging)}
        aria-label="Move composer. Drag or use arrow keys to reposition, Home to reset."
        title="Drag or use arrow keys to move"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onLostPointerCapture={onLostPointerCapture}
        onKeyDown={onKeyDown}
        style={{
          touchAction: 'none',
          WebkitUserSelect: 'none',
          userSelect: 'none',
        }}
        className={cn(
          'flex h-8 w-7 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus',
          dragging ? 'cursor-grabbing' : 'cursor-grab',
        )}
      >
        <svg
          width="11"
          height="11"
          viewBox="0 0 12 12"
          fill="currentColor"
          aria-hidden="true"
        >
          <circle cx="3.5" cy="2.5" r="1" />
          <circle cx="8.5" cy="2.5" r="1" />
          <circle cx="3.5" cy="6" r="1" />
          <circle cx="8.5" cy="6" r="1" />
          <circle cx="3.5" cy="9.5" r="1" />
          <circle cx="8.5" cy="9.5" r="1" />
        </svg>
      </button>
      {dragOffset !== null && (
        <button
          type="button"
          data-composer-reset-position=""
          onClick={() => {
            setDragOffset(null)
            announce('Composer returned to default position.')
          }}
          className="h-7 shrink-0 rounded-md px-1.5 text-[11px] font-medium text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          title="Return composer to default position"
        >
          Reset
        </button>
      )}
    </>
  )
}

export const ComposerTools: FC = () => {
  const artifactTools = useArtifactComposerSlot((s) => s.tools)
  return (
    <>
      <ComposerDragHandle />
      <ComposerAddAttachment />
      <ComposerPlus />
      {artifactTools}
    </>
  )
}

export const ComposerSettings: FC = () => (
  <>
    <ModelPicker />
    <AuiIf condition={(s) => s.thread.capabilities.dictation}>
      <AuiIf condition={(s) => s.composer.dictation == null}>
        <ComposerPrimitive.Dictate
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="aui-composer-dictate text-ink-muted hover:text-ink size-9 rounded-lg"
              aria-label="Start voice input"
            />
          }
        >
          <Icon.Microphone className="aui-composer-dictate-icon size-4" />
        </ComposerPrimitive.Dictate>
      </AuiIf>
      <AuiIf condition={(s) => s.composer.dictation != null}>
        <ComposerPrimitive.StopDictation
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="aui-composer-stop-dictation text-error-ink size-9 rounded-lg"
              aria-label="Stop voice input"
            />
          }
        >
          <Icon.Stop className="aui-composer-stop-dictation-icon size-5 animate-pulse" />
        </ComposerPrimitive.StopDictation>
      </AuiIf>
    </AuiIf>
  </>
)

export const ComposerPrimaryActions: FC<{
  review: ComposerReview | undefined
}> = ({ review }) => {
  const chatDisabled = useRunInputSendDisabled()
  const recovery = useSavedSendStatus()
  const running = useAuiState((s) => s.thread.isRunning)
  // A choice can be sent with nothing written.
  const sendDisabled = review ? !review.canSend : chatDisabled || (!running && recovery !== undefined)
  // The stop control only cancels the send while no run it could stop is going.
  const isSending = useAuiState(
    (s) =>
      s.composer.submission !== undefined &&
      !(s.thread.isRunning && s.thread.capabilities.cancel),
  )

  return (
    <>
      <AuiIf
        condition={(s) =>
          (s.thread.isRunning ||
            !s.composer.canCancel ||
            (s.thread.voice !== undefined &&
              s.composer.submission === undefined)) &&
          !shouldShowComposerResume(s) &&
          // While a reply runs, Send only steers it, so it waits for a draft
          // instead of sitting disabled beside Stop.
          !(
            s.thread.isRunning &&
            s.composer.canCancel &&
            s.composer.isEmpty &&
            review === undefined
          )
        }
      >
        <Magnet>
            <Button
              type="submit"
              disabled={sendDisabled}
              variant="default"
              size="icon"
              data-press="off"
              // No tile: the plane itself carries the accent, under an ink outline.
              className="aui-composer-send text-ink hover:bg-hover active:bg-selected bg-transparent disabled:opacity-40"
            data-appearance-part="composer-primary-action"
            data-appearance-radius-role="control"
            {...appearancePair('primary', 'composer')}
            aria-label={
              review
                ? 'Send feedback'
                : running
                  ? 'Send to current response'
                  : 'Send message'
            }
            aria-keyshortcuts="Enter Control+Enter Meta+Enter"
          >
            <Icon.Send className="aui-composer-send-icon size-5" />
          </Button>
        </Magnet>
      </AuiIf>
      <AuiIf condition={(s) => !recovery && shouldShowComposerResume(s)}>
        <Magnet>
          <ComposerPrimitive.Resume
            render={
              <Button
                type="button"
                variant="default"
                size="icon"
                data-press="off"
                // No tile, as Send: the arrows carry the accent under an ink outline.
                className="aui-composer-resume text-ink hover:bg-hover active:bg-selected bg-transparent disabled:opacity-40"
                data-appearance-part="composer-primary-action"
                data-appearance-radius-role="control"
                {...appearancePair('primary', 'composer')}
                aria-label="Resume generating"
              />
            }
          >
            <Icon.Refresh className="aui-composer-resume-icon size-5 animate-in fade-in duration-150" />
          </ComposerPrimitive.Resume>
        </Magnet>
      </AuiIf>
      <AuiIf
        condition={(s) =>
          s.composer.canCancel &&
          (s.thread.voice === undefined || s.composer.submission !== undefined)
        }
      >
        <Magnet>
          <ComposerPrimitive.Cancel
            render={
              <Button
                type="button"
                variant="default"
                size="icon"
                data-press="off"
                className="aui-composer-cancel appearance-destructive-action size-9 rounded-lg disabled:opacity-40"
                data-appearance-part="composer-primary-action"
                data-appearance-radius-role="control"
                {...appearancePair('on-destructive', 'destructive-fill')}
                aria-label={isSending ? 'Cancel sending' : 'Stop generating'}
              />
            }
          >
            <Icon.Stop className="aui-composer-cancel-icon size-5" />
          </ComposerPrimitive.Cancel>
        </Magnet>
      </AuiIf>
    </>
  )
}
