// SOURCING: zustand store + @assistant-ui/react conversation state. Single-owner
// fixed slot registry so each waiting App ask renders in exactly one place:
// above the conversation's composer when on screen, or in ArtifactRuntimeHost's
// fixed strip when no composer is visible.
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useAui, useAuiState } from '@assistant-ui/react'
import { create } from 'zustand'
import {
  AppAskConfirm,
  AskLiveNotice,
  announcementForAsk,
} from './app-ask-confirm'
import type { PendingAppAsk } from './app-ask-confirm'

const DEFAULT_UNSET_THREAD_ID = 'DEFAULT_THREAD_ID'
const runtimeBucketIds = new WeakMap<object, string>()

/**
 * Stable bucket id for a conversation runtime: the durable thread id when
 * available, else a per-root-client key shared between inline Apps and Composer.
 */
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

interface RegisteredAppAsk extends PendingAppAsk {
  readonly documentId: string
  readonly conversation: string
  readonly onSend: () => void
  readonly onCancel: () => void
}

interface AskHostSlot {
  readonly id: symbol
  /** Set for a visible Composer slot; undefined for the ArtifactRuntimeHost fallback. */
  readonly conversation?: string
}

interface AskSlotsState {
  readonly asks: ReadonlyArray<RegisteredAppAsk>
  readonly slots: ReadonlyArray<AskHostSlot>
}

const useAskSlots = create<AskSlotsState>(() => ({ asks: [], slots: [] }))

function ownerSlotId(
  state: AskSlotsState,
  conversation: string,
): symbol | undefined {
  return (
    state.slots.find((slot) => slot.conversation === conversation)?.id ??
    state.slots.find((slot) => slot.conversation === undefined)?.id
  )
}

/** Registers a waiting App ask so the active fixed host slot renders it in one place. */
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

function setHostSlot(id: symbol, active: boolean, conversation?: string) {
  const { slots } = useAskSlots.getState()
  const existing = slots.find((slot) => slot.id === id)
  if (!active ? !existing : existing && existing.conversation === conversation)
    return
  const rest = slots.filter((slot) => slot.id !== id)
  useAskSlots.setState({
    slots: active ? [...rest, { id, conversation }] : rest,
  })
}

/** Whether a fixed external host slot currently owns asks for `conversation`. */
export function useHasExternalAskHost(
  conversation: string | undefined,
): boolean {
  return useAskSlots((s) =>
    Boolean(conversation && ownerSlotId(s, conversation) !== undefined),
  )
}

function AskStack({ asks }: { asks: ReadonlyArray<RegisteredAppAsk> }) {
  return (
    <>
      {asks.map((ask) => (
        <AppAskConfirm
          key={ask.id}
          pending={ask}
          onSend={ask.onSend}
          onCancel={ask.onCancel}
          announce={false}
        />
      ))}
    </>
  )
}

function useOwnedAsks(slotId: symbol): ReadonlyArray<RegisteredAppAsk> {
  const state = useAskSlots()
  return state.asks.filter(
    (ask) => ownerSlotId(state, ask.conversation) === slotId,
  )
}

/** Primary fixed slot above the conversation composer, next to ComposerSavedSend. */
export function ComposerAppAsk() {
  const [slotId] = useState(() => Symbol('composer-app-ask'))
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const aui = useAui()
  const threadShown = useAuiState((s) => s.optional.thread !== undefined)
  const mainThreadId = useAuiState((s) => s.optional.threads?.mainThreadId)
  const conversation = threadShown
    ? mainThreadId && mainThreadId !== DEFAULT_UNSET_THREAD_ID
      ? mainThreadId
      : readAskConversation(aui)
    : undefined
  const hasAsks = useAskSlots((s) => s.asks.length > 0)
  const owned = useOwnedAsks(slotId)

  const syncSlot = useCallback(() => {
    const el = anchorRef.current
    const shown = Boolean(
      el && el.isConnected && !el.closest('[hidden], [inert]'),
    )
    setHostSlot(slotId, Boolean(conversation && shown), conversation)
  }, [slotId, conversation])

  useLayoutEffect(() => () => setHostSlot(slotId, false), [slotId])

  useLayoutEffect(() => {
    syncSlot()
    if (!hasAsks || typeof MutationObserver === 'undefined') return
    const observer = new MutationObserver(syncSlot)
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ['hidden', 'inert'],
      childList: true,
      subtree: true,
    })
    return () => observer.disconnect()
  }, [hasAsks, syncSlot])

  return (
    <div
      ref={anchorRef}
      data-slot="composer-app-ask"
      className={
        owned.length > 0 ? 'flex flex-col gap-2 px-2 pb-2' : 'contents'
      }
    >
      <AskLiveNotice text={announcementForAsk(owned.at(-1))} />
      <AskStack asks={owned} />
    </div>
  )
}

/** Fallback fixed strip in ArtifactRuntimeHost when no conversation composer is on screen. */
export function ArtifactRuntimeHostAppAsk() {
  const [hostId] = useState(() => Symbol('runtime-host-app-ask'))
  const owned = useOwnedAsks(hostId)

  useLayoutEffect(() => {
    setHostSlot(hostId, true)
    return () => setHostSlot(hostId, false)
  }, [hostId])

  return (
    <>
      <AskLiveNotice text={announcementForAsk(owned.at(-1))} />
      {owned.length > 0 && (
        <div
          data-slot="artifact-runtime-app-ask"
          className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex justify-center p-3"
        >
          <div
            data-runtime-exclusion=""
            className="pointer-events-auto flex w-full max-w-xl flex-col gap-2"
          >
            <AskStack asks={owned} />
          </div>
        </div>
      )}
    </>
  )
}
