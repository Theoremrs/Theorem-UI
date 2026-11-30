// SOURCING: none: Simulation Studio spec sections 2, 5 and 14. The experiment manifest is a
// versioned extension that rides beside an existing theorem.artifact-runtime/1 RunRef (it
// names the run by id); it is not a second run store. It records the resolved inputs, the
// reproducibility claim and profile, the provider kind, the storage profile with its dataset
// snapshot, external references and a fork's parent. SIM-026, SIM-028, SIM-034.
import {
  digestOf,
  isDigest,
  isIntegerText,
} from '../../blocks/artifact-runtime'
import type { Digest, IntegerText, RunRef } from '../../blocks/artifact-runtime'
import { providerProblems } from './provider'
import type { ProviderIdentity } from './provider'
import { classifyClaim, unpinned } from './reproducibility'
import type {
  NumericalProfile,
  ReproducibilityClaim,
  RepetitionPolicy,
} from './reproducibility'

export const EXPERIMENT_MANIFEST_SCHEMA = 'theorem.studio.experiment-manifest'
export const EXPERIMENT_MANIFEST_VERSION = '1'

/** Where the experiment's data lives while it runs, and which snapshot of it. */
export interface StorageSelection {
  profile: { name: string; provider: string; schemaVersion: string }
  /** The digest of the dataset snapshot the run read; recorded at prepare. */
  datasetSnapshot: Digest
}

/** Something outside the manifest the run needs: a dataset, a model, a service. */
export interface ExternalRef {
  id: string
  kind: string
  /** Absent means unpinned, which the manifest records as a limitation. */
  digest?: Digest
}

/** A fork's parent, kept so the child is never read as an independent run. */
export interface ForkRecord {
  parentRunId: string
  /** The parent's observation index the checkpoint was taken at. */
  at: IntegerText
  /** The parent checkpoint's blob digest. */
  checkpoint: Digest
  change: string
}

export interface ExperimentManifest {
  schema: typeof EXPERIMENT_MANIFEST_SCHEMA
  version: typeof EXPERIMENT_MANIFEST_VERSION
  /** The RunRef this extends. */
  runId: string
  claim: ReproducibilityClaim
  profile?: NumericalProfile
  stochastic?: boolean
  repetition?: RepetitionPolicy
  provider: ProviderIdentity
  storage: StorageSelection
  /** The resolved inputs by name, never a mutable "latest". */
  inputs: Record<string, Digest>
  externalRefs: Array<ExternalRef>
  /** Explicit reproducibility limitations, such as unpinned dependencies. */
  limitations: Array<string>
  fork?: ForkRecord
}

const CLAIMS: ReadonlyArray<ReproducibilityClaim> = [
  'recorded-playback',
  'deterministic-recompute',
  'statistical-repetition',
]

/** Keys a portable manifest never carries (spec section 5: no credential material). */
const SECRET_KEY = /token|secret|password|credential|api[-_]?key|authorization/i

function secretPaths(value: unknown, path = ''): Array<string> {
  if (typeof value !== 'object' || value === null) return []
  return Object.entries(value).flatMap(([key, item]) => [
    ...(SECRET_KEY.test(key) ? [`${path}${key}`] : []),
    ...secretPaths(item, `${path}${key}.`),
  ])
}

export type ManifestReading =
  | { ok: true; manifest: ExperimentManifest }
  | { ok: false; problems: Array<string> }

/**
 * Reads a manifest from JSON and, when its run is given, checks it against
 * that run: the run's reproducibility value must be the one the claim maps to,
 * and a fork's parent must be the run's parent.
 */
/* Stored JSON is checked field by field despite the types it is read as. */
/* eslint-disable @typescript-eslint/no-unnecessary-condition */
export function validateManifest(
  value: unknown,
  run?: RunRef,
): ManifestReading {
  const problems: Array<string> = []
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { ok: false, problems: ['the manifest is not an object'] }
  const m = value as Record<string, unknown>
  if (m.schema !== EXPERIMENT_MANIFEST_SCHEMA)
    problems.push('schema is not an experiment manifest')
  if (m.version !== EXPERIMENT_MANIFEST_VERSION)
    problems.push(`version ${String(m.version)} is not read`)
  if (typeof m.runId !== 'string' || m.runId === '')
    problems.push('runId is missing')
  if (!CLAIMS.includes(m.claim as ReproducibilityClaim))
    problems.push('claim is not one of the three')
  problems.push(...providerProblems(m.provider))
  const storage = m.storage as Partial<StorageSelection> | undefined
  if (
    !storage?.profile ||
    typeof storage.profile.name !== 'string' ||
    storage.profile.name === '' ||
    typeof storage.profile.provider !== 'string' ||
    typeof storage.profile.schemaVersion !== 'string'
  )
    problems.push('storage profile is missing')
  if (!isDigest(storage?.datasetSnapshot))
    problems.push('storage datasetSnapshot is not a digest')
  const inputs = m.inputs as Record<string, unknown> | undefined
  if (typeof inputs !== 'object' || inputs === null)
    problems.push('inputs are missing')
  else
    for (const [name, digest] of Object.entries(inputs))
      if (!isDigest(digest))
        problems.push(`input ${name} is not a resolved digest`)
  if (!Array.isArray(m.externalRefs)) problems.push('externalRefs is missing')
  else
    for (const ref of m.externalRefs as Array<Partial<ExternalRef>>) {
      if (
        typeof ref?.id !== 'string' ||
        ref.id === '' ||
        typeof ref.kind !== 'string'
      )
        problems.push('an external reference has no id or kind')
      else if (ref.digest !== undefined && !isDigest(ref.digest))
        problems.push(`external reference ${ref.id} has a malformed digest`)
    }
  if (!Array.isArray(m.limitations)) problems.push('limitations is missing')
  const fork = m.fork as Partial<ForkRecord> | undefined
  if (fork !== undefined) {
    if (
      typeof fork.parentRunId !== 'string' ||
      !isIntegerText(fork.at) ||
      !isDigest(fork.checkpoint)
    )
      problems.push('fork does not name its parent run, moment and checkpoint')
    if (typeof fork.change !== 'string' || fork.change === '')
      problems.push('fork does not say what changed')
  }
  for (const path of secretPaths(m))
    problems.push(`${path} looks like credential material`)

  if (problems.length === 0) {
    const manifest = value as ExperimentManifest
    const outcome = classifyClaim({
      claim: manifest.claim,
      profile: manifest.profile,
      stochastic: manifest.stochastic,
      repetition: manifest.repetition,
    })
    if (manifest.claim === 'statistical-repetition')
      problems.push(...outcome.reasons)
    if (run) {
      if (run.id !== manifest.runId)
        problems.push(
          `the manifest is for run ${manifest.runId}, not ${run.id}`,
        )
      if (run.reproducibility !== outcome.runReproducibility)
        problems.push(
          `the run says ${run.reproducibility} but the ${manifest.claim} claim gives ${outcome.runReproducibility}` +
            (outcome.reasons.length > 0
              ? ` (${outcome.reasons.join(', ')})`
              : ''),
        )
      if (manifest.fork && run.parent?.runId !== manifest.fork.parentRunId)
        problems.push(
          'the manifest forks from a run the run record does not name',
        )
      if (!manifest.fork && run.parent)
        problems.push('the run has a parent the manifest does not record')
    }
  }
  return problems.length === 0
    ? { ok: true, manifest: value as ExperimentManifest }
    : { ok: false, problems }
}

/* eslint-enable @typescript-eslint/no-unnecessary-condition */

export interface ManifestInputs {
  run: RunRef
  claim: ReproducibilityClaim
  profile?: NumericalProfile
  stochastic?: boolean
  repetition?: RepetitionPolicy
  provider: ProviderIdentity
  storage: StorageSelection
  externalRefs?: Array<ExternalRef>
  fork?: ForkRecord
}

/**
 * Builds the manifest for a run. Inputs are the run's own resolved digests;
 * an unpinned external reference or an unqualified deterministic claim is
 * recorded as a limitation, not hidden.
 */
export function buildManifest(input: ManifestInputs): ExperimentManifest {
  const externalRefs = structuredClone(input.externalRefs ?? [])
  const limitations = [
    ...externalRefs
      .filter((ref) => ref.digest === undefined)
      .map((ref) => `unpinned dependency: ${ref.id}`),
    ...(input.claim === 'deterministic-recompute'
      ? unpinned(input.profile, input.stochastic ?? false).map(
          (name) => `profile does not pin ${name}`,
        )
      : []),
  ]
  return structuredClone({
    schema: EXPERIMENT_MANIFEST_SCHEMA,
    version: EXPERIMENT_MANIFEST_VERSION,
    runId: input.run.id,
    claim: input.claim,
    ...(input.profile && { profile: input.profile }),
    ...(input.stochastic !== undefined && { stochastic: input.stochastic }),
    ...(input.repetition && { repetition: input.repetition }),
    provider: input.provider,
    storage: input.storage,
    inputs: { ...input.run.inputs },
    externalRefs,
    limitations,
    ...(input.fork && { fork: input.fork }),
  })
}

export const manifestDigest = (manifest: ExperimentManifest): Promise<Digest> =>
  digestOf(manifest)

/** What the host can say about an external reference right now. */
export type Resolution =
  { status: 'found'; digest?: Digest } | { status: 'missing' }

export interface Preflight {
  /** True only when every reference resolved to what the manifest pins. */
  runnable: boolean
  missing: Array<string>
  /** Found, but not the content the manifest pinned. */
  changed: Array<string>
  limitations: Array<string>
}

/**
 * Checks a reopened manifest's external references. A missing or changed one
 * is listed by id and makes the manifest not runnable; there is no way to
 * hand in a replacement, so execution never substitutes one.
 */
export async function preflightManifest(
  manifest: ExperimentManifest,
  resolve: (ref: ExternalRef) => Promise<Resolution> | Resolution,
): Promise<Preflight> {
  const missing: Array<string> = []
  const changed: Array<string> = []
  for (const ref of manifest.externalRefs) {
    const found = await resolve(structuredClone(ref))
    if (found.status === 'missing') missing.push(ref.id)
    else if (ref.digest !== undefined && found.digest !== ref.digest)
      changed.push(ref.id)
  }
  return {
    runnable: missing.length === 0 && changed.length === 0,
    missing,
    changed,
    limitations: [...manifest.limitations],
  }
}

export type StorageSwitch =
  | { status: 'new-run'; manifest: ExperimentManifest }
  | { status: 'refused'; reason: 'migrates-the-run' | 'same-storage' }

/**
 * A different storage profile is a different experiment configuration: it
 * yields a manifest for a new run and leaves the original untouched. Reusing
 * the run's id would move an active run's state, which is refused.
 */
export function switchStorageProfile(
  manifest: ExperimentManifest,
  storage: StorageSelection,
  newRunId: string,
): StorageSwitch {
  if (newRunId === manifest.runId)
    return { status: 'refused', reason: 'migrates-the-run' }
  const held = manifest.storage
  if (
    held.profile.name === storage.profile.name &&
    held.profile.provider === storage.profile.provider &&
    held.profile.schemaVersion === storage.profile.schemaVersion &&
    held.datasetSnapshot === storage.datasetSnapshot
  )
    return { status: 'refused', reason: 'same-storage' }
  const next = structuredClone(manifest)
  next.runId = newRunId
  next.storage = structuredClone(storage)
  delete next.fork
  return { status: 'new-run', manifest: next }
}
