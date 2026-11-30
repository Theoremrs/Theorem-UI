// SOURCING: none: Simulation Studio spec sections 8 and 15, SIM-011. Recorded playback reads a
// stored run (reopenRun) and presents what it recorded. It takes no provider, sink or effect
// port, so an external action in the recording is an inert record: scrubbing never issues a
// historical call, and an observation whose state was not retained is reported as not held,
// never filled in from the latest state.
import type { ReopenedRun } from '../../theorem/artifact-store'
import type { RecordedExternalAction } from './provider'

export interface PlaybackFrame {
  index: string
  time: string
  domain: string
  stateDigest: string
  /** The recorded state's canonical text, when the recording kept it. */
  state?: string
  /** Parsed from `state`; counters stay integer text there. */
  value?: unknown
  /** An external action as recorded: never executed by playback. */
  externalAction?: RecordedExternalAction & { executedByPlayback: false }
}

export interface Playback {
  mode: 'recorded-playback'
  runId: string
  frames: Array<PlaybackFrame>
  /** Always zero: playback has no way to act. */
  liveEffects: 0
  /** False when any observation's state was not retained: exact replay is not claimed. */
  exact: boolean
  /** Indexes whose state was not retained. */
  notHeld: Array<string>
}

const isRecordedAction = (value: unknown): value is RecordedExternalAction => {
  if (typeof value !== 'object' || value === null) return false
  const found = value as Record<string, unknown>
  return (
    found.schema === 'theorem.studio.external-action/1' &&
    typeof found.name === 'string'
  )
}

export function playRecording(run: ReopenedRun): Playback {
  const frames: Array<PlaybackFrame> = []
  const notHeld: Array<string> = []
  for (const observation of run.observations) {
    const frame: PlaybackFrame = {
      index: observation.index,
      time: observation.time,
      domain: observation.domain,
      stateDigest: observation.stateDigest,
    }
    if (observation.state === undefined) notHeld.push(observation.index)
    else {
      frame.state = observation.state
      frame.value = JSON.parse(observation.state) as unknown
      const action = (frame.value as { externalAction?: unknown } | null)
        ?.externalAction
      if (isRecordedAction(action))
        frame.externalAction = {
          ...structuredClone(action),
          executedByPlayback: false,
        }
    }
    frames.push(frame)
  }
  return {
    mode: 'recorded-playback',
    runId: run.run.id,
    frames,
    liveEffects: 0,
    exact: notHeld.length === 0 && frames.length > 0,
    notHeld,
  }
}

export type Scrub =
  | { status: 'held'; frame: PlaybackFrame }
  | { status: 'not-held'; reason: 'no-such-moment' | 'state-not-retained' }

/** One historical moment, or the reason it is not held. Never the latest state instead. */
export function scrubTo(playback: Playback, index: string): Scrub {
  const frame = playback.frames.find((candidate) => candidate.index === index)
  if (!frame) return { status: 'not-held', reason: 'no-such-moment' }
  return frame.state === undefined
    ? { status: 'not-held', reason: 'state-not-retained' }
    : { status: 'held', frame }
}
