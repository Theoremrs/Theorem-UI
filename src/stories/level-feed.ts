// SOURCING: none. A fixture driver for level-driven components (a microphone waveform keeps a history of the
// levels it was given, so a still state is the sequence that produced it, not one prop). Shared by our story and
// the upstream reference harness (scripts/e2e/upstream-reference/), so both pages are fed identically.
import { useEffect, useState } from 'react'

/** `?live` on the page keeps the feed cycling, for the motion oracle; without it the feed stops on the last level. */
const LIVE =
  typeof location !== 'undefined' &&
  new URLSearchParams(location.search).has('live')

/**
 * Feeds `levels` to a component one sample per commit (a zero-delay timer apart), then holds the last one.
 * Each sample is its own commit, so a component that records history on every level change sees the whole
 * sequence. With `?live`, it then keeps cycling through the sequence every `intervalMs`. An empty sequence is
 * silence: level 0.
 */
export function useLevelFeed(levels: readonly number[], intervalMs = 120) {
  const [index, setIndex] = useState(0)
  useEffect(() => {
    const fed = index >= levels.length - 1
    if (levels.length === 0 || (fed && !LIVE)) return
    const timer = setTimeout(() => setIndex(index + 1), fed ? intervalMs : 0)
    return () => clearTimeout(timer)
  }, [index, levels.length, intervalMs])
  return levels.length === 0 ? 0 : (levels[index % levels.length] ?? 0)
}
