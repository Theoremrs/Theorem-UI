import { createContext } from 'react'
import type { ReactNode } from 'react'
import { create } from 'zustand'

/**
 * False while the shell keeps the Code page mounted, hidden, under another
 * mode: still laid out, so components on it know when they are out of sight.
 */
export const CodePageShown = createContext(true)

export interface CodeCompactHeaderSlot {
  /** Renders the shell's compact header (sidebar trigger, new chat, title) inside the Conversation column. */
  render: () => ReactNode
}

/**
 * When `/code` runs with the left sidebar collapsed or overlaid, the shell
 * provides its compact header here so ConversationModule renders it only above
 * the conversation column—letting the right-hand Code panels sit flush at the top.
 */
export const CodeCompactHeaderContext =
  createContext<CodeCompactHeaderSlot | null>(null)

const useCodeHeaderClaimStore = create<{ claims: number }>(() => ({ claims: 0 }))

/** True while a mounted ConversationModule on `/code` owns the compact header slot. */
export const useCodeHeaderClaimed = () =>
  useCodeHeaderClaimStore((s) => s.claims > 0)

/** Claims the `/code` compact header slot for the lifetime of the returned release callback. */
export function claimCodeCompactHeader(): () => void {
  useCodeHeaderClaimStore.setState((s) => ({ claims: s.claims + 1 }))
  return () => {
    useCodeHeaderClaimStore.setState((s) => ({
      claims: Math.max(0, s.claims - 1),
    }))
  }
}
