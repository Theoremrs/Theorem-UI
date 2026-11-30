// SOURCING: React state and effects over the resource facade (lib/resources): resolve, preview and references with an AbortController per request, the provider's change subscription, and the browser's online event. No query library for those: a request is keyed by the reference and replaced by the next. The owner-reported dependencies (ownerDependencies) alone go through @tanstack/react-query's shared cache, keyed by viewer (lib/views/viewer) and resource identity, so repeated previews read them once.
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
} from 'react'
import {
  QueryClient,
  QueryClientContext,
  useQuery,
} from '@tanstack/react-query'
import type { Dependency } from '@/lib/dependencies/dependency'
import {
  initialReferences,
  referencesReducer,
} from '@/lib/resources/references'
import type { ReferencesState } from '@/lib/resources/references'
import {
  ownerDependencies,
  preview,
  providerFor,
  references,
  resolve,
  supports,
} from '@/lib/resources/registry'
import type {
  PreviewData,
  ReferencesRequest,
  ResourceMeta,
} from '@/lib/resources/provider'
import type { NotReady, Tombstone } from '@/lib/resources/state'
import { identityKey, refKey } from '@/lib/resources/types'
import type { ResourceIdentity, ResourceRef } from '@/lib/resources/types'
import { isSignedOut } from '@/lib/theorem/client'
import { isNotServed } from '@/lib/theorem/passthrough'
import { useViewerKey } from '@/lib/views/viewer'

export type ResolvedView =
  /** Asked, not answered: the label shown is a hint, not verified. */
  | { status: 'loading' }
  | { status: 'ready'; meta: ResourceMeta }
  | { status: NotReady; tombstone?: Tombstone }

const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong.'

/**
 * The owner's current answer about a resource. A new reference starts at
 * `loading` again, so the previous resource's label never stands for it; an
 * answer that is not ready drops the hint, so a revoked resource is not
 * shown under its old name. The answer is re-read when the provider reports a
 * change and when the browser comes back online.
 */
export function useResolved(ref: ResourceRef | undefined): ResolvedView {
  const key = ref ? refKey(ref) : undefined
  const [answer, setAnswer] = useState<{ key?: string; view: ResolvedView }>({
    view: { status: 'loading' },
  })
  const [tick, setTick] = useState(0)
  const stable = useMemo(() => ref, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!stable) return
    const controller = new AbortController()
    resolve(stable, { signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return
        setAnswer({
          key,
          view:
            result.state === 'ready' && 'meta' in result
              ? { status: 'ready', meta: result.meta }
              : {
                  status: result.state,
                  tombstone:
                    'tombstone' in result ? result.tombstone : undefined,
                },
        })
      },
      () => {
        if (!controller.signal.aborted)
          setAnswer({ key, view: { status: 'unavailable' } })
      },
    )
    const provider = providerFor(stable.resource)
    const unsubscribe = supports(provider, 'changes')
      ? provider!.subscribe!(stable, () => setTick((n) => n + 1))
      : undefined
    const online = () => setTick((n) => n + 1)
    window.addEventListener('online', online)
    return () => {
      controller.abort()
      unsubscribe?.()
      window.removeEventListener('online', online)
    }
  }, [stable, key, tick])
  // An answer for another reference is not this one's.
  return answer.key === key ? answer.view : { status: 'loading' }
}

export type PreviewView =
  | { status: 'loading' }
  | { status: 'ready'; preview: PreviewData }
  | { status: NotReady; tombstone?: Tombstone; dependencies?: Dependency[] }

/** The compact preview for `ref`, read only while `enabled` (a closed popover reads nothing). */
export function usePreview(ref: ResourceRef, enabled: boolean): PreviewView {
  const key = refKey(ref)
  const [answer, setAnswer] = useState<{ key?: string; view: PreviewView }>({
    view: { status: 'loading' },
  })
  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    preview(ref, { signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return
        setAnswer({
          key,
          view:
            result.state === 'ready' && 'preview' in result
              ? { status: 'ready', preview: result.preview }
              : {
                  status: result.state,
                  tombstone:
                    'tombstone' in result ? result.tombstone : undefined,
                  dependencies:
                    'dependencies' in result ? result.dependencies : undefined,
                },
        })
      },
      () => {
        if (!controller.signal.aborted)
          setAnswer({ key, view: { status: 'unavailable' } })
      },
    )
    return () => controller.abort()
  }, [key, enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  return answer.key === key ? answer.view : { status: 'loading' }
}

/** Where the owner's dependency list could not be read: shown as not known, never as nothing. */
export const OWNER_DEPENDENCIES_NOT_KNOWN: Dependency = {
  id: 'owner-dependencies',
  label: 'What its owner says it needs',
  status: 'unknown',
  detail: 'This could not be read.',
}

/** The cache key of `resource`'s owner-reported dependencies, for one viewer. */
export const ownerDependenciesKey = (
  viewer: string,
  resource: ResourceIdentity,
) =>
  [
    'theorem',
    'resources',
    viewer,
    'owner-dependencies',
    identityKey(resource),
  ] as const

/** Outside a QueryClientProvider (a test, a root of its own) the reads still share one cache. */
const standalone = new QueryClient()

/**
 * What the owner reports `ref` needs, read only while `enabled` (a preview
 * on screen) and at most once per resource and viewer in five minutes,
 * through the shared query cache. Undefined while it is read and where the
 * owner serves no list; a failed read is the one not-known entry.
 */
export function useOwnerDependencies(
  ref: ResourceRef,
  enabled: boolean,
): Dependency[] | undefined {
  const client = useContext(QueryClientContext) ?? standalone
  const viewer = useViewerKey()
  const query = useQuery(
    {
      queryKey: ownerDependenciesKey(viewer, ref.resource),
      queryFn: ({ signal }) => ownerDependencies(ref, { signal }),
      enabled,
      staleTime: 5 * 60_000,
      retry: (failures, error) =>
        !isSignedOut(error) && !isNotServed(error) && failures < 1,
    },
    client,
  )
  if (query.data) return query.data
  if (query.isError) return [OWNER_DEPENDENCIES_NOT_KNOWN]
  return undefined
}

/**
 * One reference's incoming or outgoing occurrences, a page at a time. A failed
 * later page leaves the rows read so far and `retry` asks for it again; a
 * failed first page is a failure, not an empty list.
 */
export function useReferences(
  ref: ResourceRef,
  request: Omit<ReferencesRequest, 'cursor'>,
): ReferencesState & { more: () => void; retry: () => void } {
  const [state, dispatch] = useReducer(referencesReducer, initialReferences)
  const key = `${refKey(ref)}|${request.direction}|${(request.relationships ?? []).join(',')}|${request.limit ?? ''}`
  const [attempt, setAttempt] = useState(0)
  const [position, setPosition] = useState<{ key: string; cursor?: string }>({
    key,
  })
  // A cursor belongs to the request it came from, never to the next one.
  const cursor = position.key === key ? position.cursor : undefined

  useEffect(() => {
    dispatch({ type: 'reset' })
  }, [key])

  useEffect(() => {
    const controller = new AbortController()
    references(ref, { ...request, cursor }, { signal: controller.signal }).then(
      (page) => {
        if (controller.signal.aborted) return
        if ('occurrences' in page)
          dispatch({ type: 'page', page, append: cursor !== undefined })
        else dispatch({ type: 'unsupported' })
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          dispatch({ type: 'failed', error: message(error) })
      },
    )
    return () => controller.abort()
  }, [key, cursor, attempt]) // eslint-disable-line react-hooks/exhaustive-deps

  const more = useCallback(() => {
    if (!state.next) return
    dispatch({ type: 'more' })
    setPosition({ key, cursor: state.next })
  }, [state.next, key])
  const retry = useCallback(() => {
    if (state.status === 'failed') dispatch({ type: 'reset' })
    else if (state.status === 'failed-more') dispatch({ type: 'more' })
    setAttempt((n) => n + 1)
  }, [state.status])
  return { ...state, more, retry }
}
