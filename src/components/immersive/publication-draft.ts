// SOURCING: none: an EventTarget, so the host's surfaces in one publication can
// put words in the composer without sharing React state across their portals.
//
// Offering a draft fills the composer for the person to edit. It never sends:
// D8 of the landing spec, "never auto-submit a prompt". Whichever composer is
// mounted (the passive guest one before admission, the live one after) takes
// the offer; with none mounted, the newest offer waits for the next one.
import { useEffect, useRef } from 'react'

export type DraftOffer = {
  text: string
  /** What the offer came from, for the composer's own label: "Parametric CAD", "The flange". */
  from?: string
}

const offers = new EventTarget()
let waiting: DraftOffer | null = null

/** Puts text in the publication's composer, for the person to edit and send. */
export function offerDraft(offer: DraftOffer) {
  waiting = offer
  offers.dispatchEvent(new CustomEvent<DraftOffer>('offer', { detail: offer }))
}

/** Calls `take` with each offer while mounted, and with one made before it mounted. */
export function useDraftOffers(take: (offer: DraftOffer) => void) {
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
  })
  useEffect(() => {
    const listener = (event: Event) => {
      waiting = null
      latest.current((event as CustomEvent<DraftOffer>).detail)
    }
    offers.addEventListener('offer', listener)
    if (waiting) {
      const pending = waiting
      waiting = null
      latest.current(pending)
    }
    return () => offers.removeEventListener('offer', listener)
  }, [])
}
