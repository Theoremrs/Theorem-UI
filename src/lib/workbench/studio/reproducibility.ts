// SOURCING: none: Simulation Studio spec section 8. Three claims stay distinct: recorded
// playback, deterministic recomputation and statistical repetition. They map onto the existing
// RunRef.reproducibility vocabulary (recorded, deterministic, nondeterministic); statistical
// repetition is an evaluation policy over runs, never a new RunRef value. SIM-010.
import { digestBytes, digestOf } from '../../blocks/artifact-runtime'
import type { Digest, Reproducibility } from '../../blocks/artifact-runtime'

export type ReproducibilityClaim =
  'recorded-playback' | 'deterministic-recompute' | 'statistical-repetition'

/** Everything deterministic recomputation depends on. A seed alone is not a profile. */
export interface NumericalProfile {
  /** Required when the run draws random numbers. */
  random?: { algorithm: string; seed: string; stream: string }
  engine: { kind: string; version: string; executable?: Digest; build?: Digest }
  /** How inputs are ordered when applied: `declared`, `sorted-by-id`, ... */
  inputOrdering: string
  /** `integer`, `ieee754-binary64`, ... */
  precision: string
  /** `single-thread`, `threads:4/ordered-reduction`, ... */
  parallelism: string
  /** What is compared: the canonical state digest or the artifact's bytes. */
  comparisonBoundary: 'state-digest' | 'artifact-bytes'
  /** Cross-platform equivalence is claimed only for a profile that names its platform. */
  platform?: string
}

const present = (text: unknown): boolean =>
  typeof text === 'string' && text !== ''

/* Profiles arrive from stored JSON, so every field is checked despite its type. */
/* eslint-disable @typescript-eslint/no-unnecessary-condition */
/** What a profile fails to pin; empty means it qualifies a deterministic claim. */
export function unpinned(
  profile: NumericalProfile | undefined,
  stochastic: boolean,
): Array<string> {
  if (!profile) return ['profile']
  const missing: Array<string> = []
  if (stochastic) {
    if (!present(profile.random?.algorithm)) missing.push('random.algorithm')
    if (!present(profile.random?.seed)) missing.push('random.seed')
    if (!present(profile.random?.stream)) missing.push('random.stream')
  }
  if (!present(profile.engine?.kind) || !present(profile.engine?.version))
    missing.push('engine.version')
  if (!profile.engine?.executable && !profile.engine?.build)
    missing.push('engine.executable-or-build')
  if (!present(profile.inputOrdering)) missing.push('inputOrdering')
  if (!present(profile.precision)) missing.push('precision')
  if (!present(profile.parallelism)) missing.push('parallelism')
  if (
    profile.comparisonBoundary !== 'state-digest' &&
    profile.comparisonBoundary !== 'artifact-bytes'
  )
    missing.push('comparisonBoundary')
  return missing
}

/* eslint-enable @typescript-eslint/no-unnecessary-condition */

/** The evaluation configuration statistical repetition keeps, referenced from the manifest. */
export interface RepetitionPolicy {
  /** Number of repeated runs, as integer text. */
  repetitions: string
  /** How the distribution is reported: `distribution`, `mean+interval`, ... */
  report: string
}

export interface ClaimOutcome {
  claim: ReproducibilityClaim
  /** The value the run record carries; deterministic only for a qualified recomputation. */
  runReproducibility: Reproducibility
  equivalence: 'claimed' | 'withdrawn' | 'not-applicable'
  /** Why a claim is withdrawn or what is missing. */
  reasons: Array<string>
}

export function classifyClaim(input: {
  claim: ReproducibilityClaim
  profile?: NumericalProfile
  stochastic?: boolean
  repetition?: RepetitionPolicy
}): ClaimOutcome {
  const { claim } = input
  switch (claim) {
    case 'recorded-playback':
      return {
        claim,
        runReproducibility: 'recorded',
        equivalence: 'not-applicable',
        reasons: [],
      }
    case 'deterministic-recompute': {
      const missing = unpinned(input.profile, input.stochastic ?? false)
      return missing.length === 0
        ? {
            claim,
            runReproducibility: 'deterministic',
            equivalence: 'claimed',
            reasons: [],
          }
        : {
            claim,
            runReproducibility: 'nondeterministic',
            equivalence: 'withdrawn',
            reasons: missing.map((name) => `${name} is not pinned`),
          }
    }
    case 'statistical-repetition': {
      const policy = input.repetition
      const sound =
        policy !== undefined &&
        /^[1-9]\d*$/.test(policy.repetitions) &&
        policy.repetitions !== '1' &&
        present(policy.report)
      return {
        claim,
        runReproducibility: 'nondeterministic',
        equivalence: 'not-applicable',
        reasons: sound
          ? []
          : ['repetition policy needs a count above one and a report form'],
      }
    }
  }
}

export type RecomputeVerdict =
  | { verdict: 'equivalent'; digest: Digest }
  | { verdict: 'different'; recorded: Digest; recomputed: Digest }
  | { verdict: 'withdrawn'; reasons: Array<string> }

/**
 * Recomputes and compares to what the run recorded under its declared
 * profile. The equivalence claim stands only when the declared profile is
 * qualified and is the profile now in force; otherwise it is withdrawn and
 * nothing is recomputed on its behalf. For `artifact-bytes` the recompute
 * returns the bytes; for `state-digest`, the canonical state value.
 */
export async function recomputeCheck(input: {
  declared: NumericalProfile | undefined
  current: NumericalProfile | undefined
  stochastic?: boolean
  /** The digest recorded for the declared comparison boundary. */
  recorded: Digest
  recompute: () => unknown
}): Promise<RecomputeVerdict> {
  const reasons: Array<string> = []
  const stochastic = input.stochastic ?? false
  for (const missing of unpinned(input.declared, stochastic))
    reasons.push(`declared profile: ${missing} is not pinned`)
  for (const missing of unpinned(input.current, stochastic))
    reasons.push(`current profile: ${missing} is not pinned`)
  if (
    reasons.length === 0 &&
    (await digestOf(input.declared)) !== (await digestOf(input.current))
  )
    reasons.push('the profile in force is not the one the run declared')
  if (reasons.length > 0) return { verdict: 'withdrawn', reasons }
  const output = await input.recompute()
  const recomputed =
    input.declared!.comparisonBoundary === 'artifact-bytes'
      ? await digestBytes(output as Uint8Array)
      : await digestOf(output)
  return recomputed === input.recorded
    ? { verdict: 'equivalent', digest: recomputed }
    : { verdict: 'different', recorded: input.recorded, recomputed }
}
