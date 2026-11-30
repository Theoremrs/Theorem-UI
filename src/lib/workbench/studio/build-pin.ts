// SOURCING: none upstream — build pinning and hot-replacement refusal of SPEC-THEOREM-SIMULATION-STUDIO-0.1 §12 ("A run references an acknowledged source/build revision"; "Failed builds leave the last successful run and its provenance intact"; hot replacement is provider-qualified). Pure bookkeeping over what the document owner (source revision) and the build owner (build identity) report. It builds nothing and keeps no durable record. REAL OWNER REQUIRED: the immutable build/revision registration is the Apps/IDE build owner's; the durable run record is the run owner's (`theorem.artifact-runtime/1`). The pins here are the view's copy of what those owners acknowledged.

import type { Revision } from '../wire/Revision'

const revKey = (r: Revision) => `${r.scheme}:${r.value}`

/** The exact identity a run executes: the acknowledged source revision and the build made from it. */
export interface BuildIdentity {
  /** The document that holds the source (or the graph definition). */
  source: string
  sourceRevision: Revision
  /** The build owner's immutable id for the successful build. */
  buildId: string
  /** What the provider pins besides code (engine, schema), so restore compatibility can be checked. */
  enginePin: string
}

export type BuildOutcome =
  | { status: 'succeeded'; build: BuildIdentity }
  | {
      status: 'failed'
      source: string
      sourceRevision: Revision
      reason: string
    }

export interface RunBinding {
  readonly runId: string
  readonly build: Readonly<BuildIdentity>
}

export type StartRun =
  { ok: true; binding: RunBinding } | { ok: false; reason: string }

export interface BuildPinState {
  /** The newest successful build, if any. */
  latest?: BuildIdentity
  /** The newest source revision seen acknowledged; ahead of `latest` means a rebuild is due. */
  sourceRevision?: Revision
  stale: boolean
  lastFailure?: { sourceRevision: Revision; reason: string }
}

export interface ProviderHotReplacement {
  /** Engine pins the provider declares it can preserve state across, as `from -> to`. */
  transitions?: readonly { from: string; to: string }[]
}

export interface ProviderBuildCapabilities {
  hotReplacement?: ProviderHotReplacement
  /** The provider implements checkpoints; restore still requires the same engine pin. */
  checkpoints?: boolean
}

export type ReplacementPath =
  | { kind: 'new_run'; from: 'initial_inputs' }
  | { kind: 'checkpoint'; engineMatches: true }

export type Replacement =
  | { ok: true; mode: 'provider_hot_replacement'; requiresNewProvenance: true }
  | {
      ok: false
      reason: string
      /** What the provider does support instead. State is never claimed migrated. */
      offered: readonly ReplacementPath[]
    }

export interface BuildPins {
  state: () => BuildPinState
  /** Source acknowledged by the document owner at this revision. Never alters a bound run. */
  sourceAcknowledged: (source: string, revision: Revision) => void
  buildFinished: (outcome: BuildOutcome) => void
  /** Pins the newest successful build to a run. Refused when none, or the pinned build is not of the newest source (unless allowed). */
  startRun: (runId: string, opts?: { allowStale?: boolean }) => StartRun
  binding: (runId: string) => RunBinding | undefined
  /** Applying a new build to a run that exists. */
  requestReplacement: (
    runId: string,
    to: BuildIdentity,
    provider: ProviderBuildCapabilities,
  ) => Replacement
}

export function createBuildPins(): BuildPins {
  let latest: BuildIdentity | undefined
  let sourceRevision: Revision | undefined
  let lastFailure: BuildPinState['lastFailure']
  const bindings = new Map<string, RunBinding>()

  const stale = () =>
    !!latest &&
    !!sourceRevision &&
    revKey(latest.sourceRevision) !== revKey(sourceRevision)

  return {
    state: () => ({ latest, sourceRevision, stale: stale(), lastFailure }),
    sourceAcknowledged(_source, revision) {
      sourceRevision = revision
    },
    buildFinished(outcome) {
      if (outcome.status === 'succeeded') {
        latest = outcome.build
        lastFailure = undefined
      } else {
        // A failed build leaves `latest` and every bound run as they were (§12).
        lastFailure = {
          sourceRevision: outcome.sourceRevision,
          reason: outcome.reason,
        }
      }
    },
    startRun(runId, opts) {
      if (bindings.has(runId))
        return { ok: false, reason: `run ${runId} is already bound` }
      if (!latest) return { ok: false, reason: 'no successful build to run' }
      if (stale() && !opts?.allowStale)
        return {
          ok: false,
          reason: `the newest source revision has no successful build; the last build is of an older revision${lastFailure ? ` (the later build failed: ${lastFailure.reason})` : ''}`,
        }
      const binding: RunBinding = Object.freeze({
        runId,
        build: Object.freeze({ ...latest }),
      })
      bindings.set(runId, binding)
      return { ok: true, binding }
    },
    binding: (runId) => bindings.get(runId),
    requestReplacement(runId, to, provider) {
      const bound = bindings.get(runId)
      const transitions = provider.hotReplacement?.transitions
      if (
        bound &&
        transitions?.some(
          (t) => t.from === bound.build.enginePin && t.to === to.enginePin,
        )
      )
        return {
          ok: true,
          mode: 'provider_hot_replacement',
          requiresNewProvenance: true,
        }
      const offered: ReplacementPath[] = [
        { kind: 'new_run', from: 'initial_inputs' },
      ]
      if (
        provider.checkpoints &&
        bound &&
        bound.build.enginePin === to.enginePin
      )
        offered.push({ kind: 'checkpoint', engineMatches: true })
      return {
        ok: false,
        reason: bound
          ? `the provider does not declare that it preserves state from engine ${bound.build.enginePin} to ${to.enginePin}; start a new run${offered.length > 1 ? ' or restore a compatible checkpoint' : ''}`
          : `run ${runId} has no binding`,
        offered,
      }
    },
  }
}
