// SOURCING: zustand store + @assistant-ui/react conversation state. Single-owner
// fixed slot registry so each waiting App ask renders one at a time in one
// visible place: above the conversation's composer when shown, or in
// ArtifactRuntimeHost's fixed strip when no composer is visible.
import { useLayoutEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { useAui, useAuiState } from '@assistant-ui/react'
import { create } from 'zustand'
import { AppAskConfirm } from './app-ask-confirm'
import type { PendingAppAsk } from './app-ask-confirm'

const DEFAULT_UNSET_THREAD_ID = 'DEFAULT_THREAD_ID'
const runtimeBucketIds = new WeakMap<object, string>()

/** Stable bucket id for a conversation runtime (thread id or per-root-client key). */
export function readAskConversation(
  aui: ReturnType<typeof useAui>,
): string | undefined {
  if (!aui.thread.source) return undefined
  const mainThreadId = aui.threads.source
    ? aui.threads.getState().mainThreadId
    : undefined
  if (mainThreadId && mainThreadId !== DEFAULT_UNSET_THREAD_ID)
    return mainThreadId
  let root: object = aui
  for (
    let p = Object.getPrototypeOf(root) as {
      thread?: { source?: unknown }
    } | null;
    p && p !== Object.prototype && p.thread?.source;
    p = Object.getPrototypeOf(p) as { thread?: { source?: unknown } } | null
  ) {
    root = p
  }
  const existing = runtimeBucketIds.get(root)
  if (existing) return existing
  const id = `runtime:${crypto.randomUUID()}`
  runtimeBucketIds.set(root, id)
  return id
}

/** Reactive conversation bucket id for the active thread runtime. */
export function useAskConversation(): string | undefined {
  const aui = useAui()
  const threadShown = useAuiState((s) => s.optional.thread !== undefined)
  const mainThreadId = useAuiState((s) => s.optional.threads?.mainThreadId)
  return threadShown
    ? mainThreadId && mainThreadId !== DEFAULT_UNSET_THREAD_ID
      ? mainThreadId
      : readAskConversation(aui)
    : undefined
}

interface RegisteredAppAsk extends PendingAppAsk {
  readonly documentId: string
  readonly conversation: string
  readonly onSend: () => void
  readonly onCancel: () => void
}

interface AskHostSlot {
  readonly id: symbol
  /** Set for a Composer slot; undefined for the ArtifactRuntimeHost fallback. */
  readonly conversation?: string
  readonly visible: boolean
}

interface AskSlotsState {
  readonly asks: ReadonlyArray<RegisteredAppAsk>
  readonly slots: ReadonlyArray<AskHostSlot>
}

const useAskSlots = create<AskSlotsState>(() => ({ asks: [], slots: [] }))

function ownerSlotId(state: AskSlotsState, conversation: string) {
  return (
    state.slots.find((s) => s.visible && s.conversation === conversation)?.id ??
    state.slots.find((s) => s.visible && s.conversation === undefined)?.id
  )
}

/** Registers a waiting App ask so the active visible fixed host slot renders it. */
export function publishPendingAsk(ask: RegisteredAppAsk): () => void {
  useAskSlots.setState((s) => ({
    asks: [...s.asks.filter((a) => a.id !== ask.id), ask],
  }))
  return () => {
    useAskSlots.setState((s) =>
      s.asks.some((a) => a.id === ask.id)
        ? { asks: s.asks.filter((a) => a.id !== ask.id) }
        : s,
    )
  }
}

function setHostSlot(
  id: symbol,
  mounted: boolean,
  visible: boolean,
  conversation?: string,
) {
  const { slots } = useAskSlots.getState()
  const cur = slots.find((s) => s.id === id)
  if (
    !mounted
      ? !cur
      : cur?.visible === visible && cur.conversation === conversation
  )
    return
  const rest = slots.filter((s) => s.id !== id)
  useAskSlots.setState({
    slots: mounted ? [...rest, { id, conversation, visible }] : rest,
  })
}

/** Whether any external host slot is mounted for `conversation` (even if hidden). */
export function useHasExternalAskHost(
  conversation: string | undefined,
): boolean {
  return useAskSlots((s) =>
    Boolean(
      conversation &&
      s.slots.some(
        (slot) => !slot.conversation || slot.conversation === conversation,
      ),
    ),
  )
}

function useOwnedAsks(slotId: symbol): ReadonlyArray<RegisteredAppAsk> {
  const state = useAskSlots()
  return state.asks.filter(
    (ask) => ownerSlotId(state, ask.conversation) === slotId,
  )
}

const inertListeners = new Set<() => void>()
let inertObserver: MutationObserver | undefined

function subscribeInert(listener: () => void): () => void {
  inertListeners.add(listener)
  if (
    !inertObserver &&
    typeof MutationObserver !== 'undefined' &&
    typeof document !== 'undefined'
  ) {
    inertObserver = new MutationObserver(() =>
      inertListeners.forEach((fn) => fn()),
    )
    inertObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['inert'],
      subtree: true,
    })
  }
  return () => {
    inertListeners.delete(listener)
    if (!inertListeners.size) {
      inertObserver?.disconnect()
      inertObserver = undefined
    }
  }
}

/** Visible when connected, width > 0, no inert ancestor, and not visibility:hidden. */
function useRegisterVisibleSlot(
  anchorRef: RefObject<HTMLDivElement | null>,
  slotId: symbol,
  mounted: boolean,
  conversation?: string,
) {
  useLayoutEffect(() => {
    const el = anchorRef.current
    if (!mounted || !el) {
      setHostSlot(slotId, false, false, conversation)
      return
    }
    let width = el.getBoundingClientRect().width
    let cancelled = false
    const sync = () =>
      setHostSlot(
        slotId,
        true,
        el.isConnected &&
          width > 0 &&
          !el.closest('[inert]') &&
          (typeof getComputedStyle === 'undefined' ||
            getComputedStyle(el).visibility !== 'hidden'),
        conversation,
      )
    const styleObs =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(sync)
    const watchAncestors = () => {
      if (!styleObs) return
      styleObs.disconnect()
      for (let node = el.parentElement; node; node = node.parentElement) {
        styleObs.observe(node, {
          attributes: true,
          attributeFilter: ['style', 'class'],
        })
      }
    }
    const refresh = () => {
      watchAncestors()
      sync()
    }
    refresh()
    queueMicrotask(() => {
      if (cancelled) return
      if (!width) width = el.getBoundingClientRect().width
      refresh()
    })
    const resize =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver((entries) => {
            const entry = entries.at(-1)
            if (!entry) return
            width =
              entry.borderBoxSize[0]?.inlineSize ?? entry.contentRect.width
            refresh()
          })
    resize?.observe(el)
    const unsubInert = subscribeInert(refresh)
    return () => {
      cancelled = true
      resize?.disconnect()
      styleObs?.disconnect()
      unsubInert()
      setHostSlot(slotId, false, false, conversation)
    }
  }, [anchorRef, slotId, mounted, conversation])
}

/** Primary fixed slot above the conversation composer, next to ComposerSavedSend. */
export function ComposerAppAsk() {
  const [slotId] = useState(() => Symbol('composer-app-ask'))
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const conversation = useAskConversation()
  const owned = useOwnedAsks(slotId)
  const current = owned[0]
  useRegisterVisibleSlot(
    anchorRef,
    slotId,
    conversation !== undefined,
    conversation,
  )

  return (
    <div
      ref={anchorRef}
      data-slot="composer-app-ask"
      className={current ? 'block w-full px-2 pb-2' : 'block h-0 w-full'}
    >
      {current && (
        <AppAskConfirm
          key={current.id}
          pending={current}
          moreWaiting={owned.length - 1}
          onSend={current.onSend}
          onCancel={current.onCancel}
        />
      )}
    </div>
  )
}

/** Fallback fixed strip in ArtifactRuntimeHost when no conversation composer is on screen. */
export function ArtifactRuntimeHostAppAsk() {
  const [hostId] = useState(() => Symbol('runtime-host-app-ask'))
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const owned = useOwnedAsks(hostId)
  const current = owned[0]
  useRegisterVisibleSlot(anchorRef, hostId, true)

  return (
    <div
      ref={anchorRef}
      data-slot="artifact-runtime-app-ask"
      className={
        current
          ? 'pointer-events-none fixed inset-x-0 bottom-0 z-10 flex justify-center p-3'
          : 'pointer-events-none fixed inset-x-0 bottom-0 z-10 block h-0'
      }
    >
      {current && (
        <div
          data-runtime-exclusion=""
          className="pointer-events-auto w-full max-w-xl"
        >
          <AppAskConfirm
            key={current.id}
            pending={current}
            moreWaiting={owned.length - 1}
            onSend={current.onSend}
            onCancel={current.onCancel}
          />
        </div>
      )}
    </div>
  )
}
