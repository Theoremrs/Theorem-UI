// SOURCING: none: what an App's `window.theorem.artifacts` reaches, written
// over artifact-store.ts. The host names the revision running as the source of
// a run that names none, the same way a question's binding does
// (app-dossier.ts dossierBinding), so a stored moment and a question about it
// name the same run.
import {
  hydrateResult,
  hydrateUnderScope,
  readResultRef,
  readSourceRef,
  readSubjectRef,
} from '../blocks/artifact-runtime'
import type {
  Digest,
  ResolvedUnder,
  RunRef,
  ScopeAuthority,
  ScopeInForce,
  ScopeRecheck,
  ScopedProtectedCache,
  SubjectRef,
} from '../blocks/artifact-runtime'
import { BridgeDenied } from '../blocks/bridge'
import type { AppArtifacts } from '../blocks/bridge'
import { appSourceRef } from './app-dossier'
import type { AppSnapshot } from './apps'
import {
  ArtifactRefused,
  RunWriter,
  artifactStore,
  reopenRun,
} from './artifact-store'
import type {
  ArtifactStore,
  OpenedResult,
  RecordedObservation,
} from './artifact-store'
import { ResourceApiError, reopenAndHydrateResult } from './resources'
import type { ResourceClient, ResolvedResource } from './resources'

/** The most runs one App keeps writing at once; the oldest is let go first. */
const MAX_WRITERS = 32

const refusal = (error: unknown) =>
  error instanceof ArtifactRefused || error instanceof ResourceApiError
    ? new BridgeDenied(`${error.message} (${error.code})`)
    : error

const scopeRefusal = (
  what: string,
  recheck: Exclude<ScopeRecheck, { status: 'unchanged' }>,
): BridgeDenied => {
  switch (recheck.status) {
    case 'unproven':
      return new BridgeDenied(
        `${what} refused (scope_unproven): fresh authorized resolution is required.`,
      )
    case 'changed':
      return new BridgeDenied(
        `${what} refused (scope_changed): the active scope or principal no longer matches.`,
      )
    case 'revoked':
      return new BridgeDenied(
        `${what} refused (scope_revoked): authority was revoked before hydration completed.`,
      )
  }
}

/**
 * Scope and authority bindings for an App's artifact bridge. When supplied,
 * reads (`open`, `run`, `resolve`) go through `hydrateResult` /
 * `hydrateUnderScope` with pre- and post-async scope + authority-generation
 * validation, fail closed on legacy unscoped handles, and immediately
 * invalidate bound caches on HTTP 403 / observed revocation.
 */
export interface AppArtifactsScopeOptions {
  authority: ScopeAuthority
  inForce?: () => ScopeInForce
  retainedForResult: (id: Digest) => ResolvedUnder | undefined
  expectedContentForResult?: (id: Digest) => Digest | undefined
  admittedGenerationForResult?: (id: Digest) => number | undefined
  /**
   * Optional typed `/api/resources/v1` client and handle lookup. When both are
   * supplied, `open(id)` reauthorizes via `POST /api/resources/v1/reopen`
   * before hydrating immutable bytes.
   */
  resources?: ResourceClient
  handleForResult?: (id: Digest) => ResolvedResource | undefined
  retainedForRun?: (id: string) => ResolvedUnder | undefined
  retainedForSubject?: (subject: SubjectRef) => ResolvedUnder | undefined
  cache?: ScopedProtectedCache<string, OpenedResult>
}

/** The durable store as one running App revision reaches it. */
export function appArtifacts(
  snapshot: AppSnapshot,
  store: ArtifactStore = artifactStore(),
  scope?: AppArtifactsScopeOptions,
): AppArtifacts {
  const source = appSourceRef(snapshot)
  const writers = new Map<string, { text: string; writer: RunWriter }>()
  const inForce = scope ? (scope.inForce ?? scope.authority.read) : undefined

  const observeStoreRevocation = (error: unknown) => {
    if (error instanceof ArtifactRefused && error.status === 403) {
      scope?.authority.observeRevocation(error.code)
    }
  }

  function writerFor(given: Record<string, unknown>) {
    if (typeof given.id !== 'string' || !given.id)
      throw new BridgeDenied('A run is recorded under its id.')
    const run = (readSourceRef(given.source)
      ? given
      : { ...given, source }) as unknown as RunRef
    const text = JSON.stringify(run)
    const open = writers.get(run.id)
    if (open) {
      if (open.text !== text)
        throw new BridgeDenied(
          `Run ${run.id} is already recorded as a different run.`,
        )
      return open.writer
    }
    const writer = new RunWriter(store, run)
    writers.set(run.id, { text, writer })
    for (const old of [...writers.keys()].slice(
      0,
      Math.max(0, writers.size - MAX_WRITERS),
    ))
      writers.delete(old)
    return writer
  }

  return {
    async record(run, domain, observations) {
      const writer = writerFor(run)
      try {
        // The bridge checked each digest's form.
        await writer.append(domain, observations as Array<RecordedObservation>)
        await writer.settled()
      } catch (error) {
        observeStoreRevocation(error)
        throw refusal(error)
      }
      return {
        through: writer.through === undefined ? null : String(writer.through),
        source: writer.run.source,
      }
    },
    async result(given, bytes) {
      const result = readResultRef(given)
      if (!result)
        throw new BridgeDenied('A result is a @theorem/runtime ResultRef.')
      try {
        return { id: (await store.putResult(result, bytes)).id }
      } catch (error) {
        observeStoreRevocation(error)
        throw refusal(error)
      }
    },
    source: () => source,
    async open(id) {
      const resultId = id as Digest
      try {
        if (!scope || !inForce) {
          return await store.openResult(resultId)
        }
        if (scope.resources && scope.handleForResult) {
          const handle = scope.handleForResult(resultId)
          if (!handle) {
            throw scopeRefusal('Result hydration', { status: 'unproven' })
          }
          const outcome = await reopenAndHydrateResult(
            scope.resources,
            store,
            handle,
            {
              authority: scope.authority,
              inForce,
              cache: scope.cache,
            },
          )
          switch (outcome.status) {
            case 'hydrated':
              return { result: outcome.result, bytes: outcome.bytes }
            case 'scope_changed':
              throw scopeRefusal('Result hydration', {
                status: 'changed',
                axes: outcome.axes,
                principalChanged: outcome.principalChanged,
              })
            case 'scope_unproven':
              throw scopeRefusal('Result hydration', { status: 'unproven' })
            case 'revoked':
              throw scopeRefusal('Result hydration', { status: 'revoked' })
            case 'stale_pin':
              throw new BridgeDenied(
                'Result hydration refused (pin_stale): the pinned generation is no longer held.',
              )
            case 'unavailable':
              throw new BridgeDenied(
                `Result hydration refused (${outcome.state}): the resource is not available.`,
              )
          }
        }
        const expectedContent = scope.expectedContentForResult?.(resultId)
        const hydrated = await hydrateResult(
          {
            id: resultId,
            ...(expectedContent !== undefined ? { content: expectedContent } : {}),
          },
          scope.retainedForResult(resultId),
          inForce,
          async (pointer) => {
            try {
              return await store.openResult(pointer.id, pointer.content)
            } catch (error) {
              observeStoreRevocation(error)
              throw error
            }
          },
          {
            admittedGeneration: scope.admittedGenerationForResult?.(resultId),
            authority: scope.authority,
            cache: scope.cache,
            cacheKey: resultId,
          },
        )
        if (hydrated.status === 'refused') {
          throw scopeRefusal('Result hydration', hydrated.recheck)
        }
        return hydrated.value
      } catch (error) {
        throw refusal(error)
      }
    },
    async run(id) {
      try {
        if (!scope || !inForce) {
          // reopenRun checks every chunk's bytes, its place and each state's digest.
          return await reopenRun(store, id)
        }
        const hydrated = await hydrateUnderScope(
          scope.retainedForRun?.(id),
          inForce,
          async () => {
            try {
              return await reopenRun(store, id)
            } catch (error) {
              observeStoreRevocation(error)
              throw error
            }
          },
          { authority: scope.authority },
        )
        if (hydrated.status === 'refused') {
          throw scopeRefusal('Run hydration', hydrated.recheck)
        }
        return hydrated.value
      } catch (error) {
        throw refusal(error)
      }
    },
    async resolve(given) {
      const subject = readSubjectRef(given)
      if (!subject)
        throw new BridgeDenied('A subject is a @theorem/runtime SubjectRef.')
      try {
        const load = async () => {
          try {
            return await store.resolve(subject)
          } catch (error) {
            observeStoreRevocation(error)
            throw error
          }
        }
        const found =
          scope && inForce
            ? await (async () => {
                const hydrated = await hydrateUnderScope(
                  scope.retainedForSubject?.(subject),
                  inForce,
                  load,
                  { authority: scope.authority },
                )
                if (hydrated.status === 'refused') {
                  throw scopeRefusal('Subject resolution', hydrated.recheck)
                }
                return hydrated.value
              })()
            : await load()
        return found.status === 'available'
          ? { status: 'available' }
          : { status: 'unavailable', reason: found.reason }
      } catch (error) {
        throw refusal(error)
      }
    },
  }
}
