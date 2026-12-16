// A single stage owns the channel. A draft is never a send intent and
// outstanding offers cannot outlive the mounted stage.
import { createContext, useContext, useEffect, useRef } from 'react'
import type { StateCollections } from '@/lib/blocks/bridge'

type DraftOffer = { text: string; from?: string }
export function draftChannel(
  state?: StateCollections,
  study?: import('./study-session').StudySession,
) {
  const offers = new EventTarget()
  let waiting: DraftOffer | undefined
  return {
    study,
    offer(offer: DraftOffer) {
      waiting = offer
      offers.dispatchEvent(new Event('draft'))
    },
    attach(take: (offer: DraftOffer) => void) {
      const receive = () => {
        const offer = waiting
        waiting = undefined
        if (offer) take(offer)
      }
      offers.addEventListener('draft', receive)
      receive()
      return () => offers.removeEventListener('draft', receive)
    },
    focus(part: string) {
      void state?.set('landing', 'focus', part)
    },
    watch() {
      if (!state) return
      let last = JSON.stringify(state.snapshot('landing').draftOffer)
      return state.subscribe('landing', (values) => {
        const next = JSON.stringify(values.draftOffer)
        if (next === last) return
        last = next
        const text = (values.draftOffer as { text?: unknown } | null)?.text
        if (typeof text === 'string' && text.trim() && text.length <= 800)
          this.offer({ text, from: 'Study' })
      })
    },
  }
}
export const DraftContext = createContext<ReturnType<
  typeof draftChannel
> | null>(null)
export const usePublicationDraft = () => useContext(DraftContext)
export function useDraftOffers(take: (offer: DraftOffer) => void) {
  const channel = usePublicationDraft()
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
  })
  useEffect(() => channel?.attach((offer) => latest.current(offer)), [channel])
}
