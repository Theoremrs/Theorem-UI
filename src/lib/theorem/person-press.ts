// SOURCING: the platform's navigator.userActivation, which says the person
// clicked or typed recently but not where; where is this module's part.

/** How long after a click or key what it set off still counts as that press. */
const RECENT_MS = 1_000

/** The person's own clicks and keys inside one element of this page. */
export function createPressGate(now: () => number = () => performance.now()) {
  let last = Number.NEGATIVE_INFINITY
  return {
    /** Takes a React event, or the DOM event it carries. */
    note: (event: { isTrusted?: boolean; nativeEvent?: { isTrusted: boolean } }) => {
      // Only the browser makes a trusted event; a script's click() is not one.
      if (event.nativeEvent?.isTrusted ?? event.isTrusted) last = now()
    },
    pressed: () =>
      navigator.userActivation?.isActive === true && now() - last < RECENT_MS,
  }
}
