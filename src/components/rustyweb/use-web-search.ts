import { useCallback, useEffect, useRef, useState } from 'react'
import {
  bootstrap,
  currentSessionBootstrap,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import { resolveAuthorityEpoch } from '@/lib/workbench/environment/readiness'
import {
  cancelSearch,
  coversScope,
  inspectSearch,
  refreshSearch,
  SearchUnavailable,
  searchCapabilities,
  searchIssue,
  searchPreview,
  searchRequest,
  searchRun,
} from '@/lib/theorem/rustyweb'
import type {
  PreviewHit,
  SearchPlan,
  SearchRun,
  SearchScope,
} from '@/lib/theorem/rustyweb'

import { followSearchProgress } from '@/lib/theorem/rustyweb-progress'
import { forgetSearch, rememberedSearch } from './search-bookmark'
import type { SearchBookmark } from './search-bookmark'

type SearchIntent = { query: string; scope: SearchScope; broad?: boolean }
type SearchState = {
  progress?: { runId: string; intent: SearchIntent; hits: PreviewHit[] }
  stopping?: boolean
  stopFailed?: boolean
  pending: 'preview' | 'run' | 'inspect' | 'refresh' | null
  error?: { code: string; intent: SearchIntent }
  preview?: { plan: SearchPlan; intent: SearchIntent }
  result?: { run: SearchRun; intent: SearchIntent; resume?: SearchBookmark }
}

const initialState: SearchState = { pending: null }
const noOperations = new Set<string>()
const accessChanged = new Set([
  'authority_changed',
  'source_expired',
  'http_401',
  'http_403',
  'session_changed',
  'search_credential_expired',
])

export function useWebSearch() {
  const [catalog, setCatalog] = useState<Set<string>>()
  const [catalogError, setCatalogError] = useState<string>()
  const [connection, reconnect] = useState(0)
  const [state, setState] = useState(initialState)
  const [history, setHistory] = useState<string[]>([])
  const [ownerVersion, setOwnerVersion] = useState(0)
  const request = useRef<AbortController | undefined>(undefined)
  // This is a standalone search. Its server owner is the signed-in tenant and
  // principal, with no task. A future task-scoped opener must carry that grant.
  const owner = useRef<string | undefined>(undefined)

  const retryCatalog = useCallback(() => {
    setCatalog(undefined)
    setCatalogError(undefined)
    reconnect((version) => version + 1)
  }, [])

  useEffect(() => {
    const cancel = new AbortController()
    void searchCapabilities(cancel.signal).then(
      (available) => {
        if (!cancel.signal.aborted) setCatalog(available)
      },
      (error: unknown) => {
        if (!cancel.signal.aborted) setCatalogError(searchIssue(error))
      },
    )
    return () => cancel.abort()
  }, [connection])

  useEffect(() => {
    const unsubscribe = subscribeSessionOwner((current) => {
      const next =
        current &&
        JSON.stringify([
          current.tenantId,
          current.principalId,
          resolveAuthorityEpoch(currentSessionBootstrap()),
          null, // Standalone search has no task grant.
        ])
      if (owner.current && owner.current !== next) {
        request.current?.abort()
        request.current = undefined
        forgetSearch()
        setState(initialState)
        setHistory([])
        setOwnerVersion((version) => version + 1)
        retryCatalog()
      }
      owner.current = next ?? undefined
    })
    const pageHide = () => {
      request.current?.abort()
      request.current = undefined
      setState((current) => ({
        ...current,
        pending: null,
        progress: undefined,
      }))
    }
    window.addEventListener('pagehide', pageHide)
    return () => {
      unsubscribe()
      window.removeEventListener('pagehide', pageHide)
      request.current?.abort()
      request.current = undefined
    }
  }, [retryCatalog])

  useEffect(() => {
    if (!catalog) return
    let inspecting: AbortController | undefined
    const restore = async (
      resume: SearchBookmark | undefined,
      force: boolean,
    ) => {
      if (!resume) return
      request.current?.abort()
      const work = new AbortController()
      inspecting = work
      request.current = work
      const missingIntent = { query: '', scope: resume.scope }
      setState({ pending: 'inspect' })
      try {
        if (!catalog.has('inspect'))
          throw new SearchUnavailable('search_run_not_found')
        if (force) await bootstrap(true)
        const run = await inspectSearch(resume.runId, work.signal)
        work.signal.throwIfAborted()
        if (!coversScope(run.plan, resume.scope))
          throw new SearchUnavailable('plan_changed')
        setState({
          pending: null,
          result: {
            run,
            intent: {
              query: run.plan.semantic.question,
              scope: resume.scope,
              broad: resume.broad,
            },
            resume,
          },
        })
      } catch (error) {
        if (!work.signal.aborted) {
          forgetSearch()
          setState({
            pending: null,
            error: { code: searchIssue(error), intent: missingIntent },
          })
        }
      } finally {
        if (request.current === work) request.current = undefined
      }
    }
    const pageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      const resume = rememberedSearch()
      if (resume) void restore(resume, true)
      else void bootstrap(true).catch(() => undefined)
    }
    void restore(rememberedSearch(), false)
    window.addEventListener('pageshow', pageShow)
    return () => {
      inspecting?.abort()
      window.removeEventListener('pageshow', pageShow)
    }
  }, [catalog])

  const execute = useCallback(
    async (intent: SearchIntent, previewOnly = false) => {
      if (!catalog?.has('preview') || (!previewOnly && !catalog.has('run')))
        return
      request.current?.abort()
      if (!previewOnly) forgetSearch()
      const work = new AbortController()
      const subscriber = new AbortController()
      request.current = work
      const { query, scope, broad } = intent
      const asked = searchRequest(query, scope, broad)
      setState((current) => ({
        ...current,
        pending: 'preview',
        progress: undefined,
        stopping: false,
        stopFailed: false,
        preview: undefined,
        error: undefined,
      }))
      try {
        const plan = await searchPreview(asked, work.signal)
        work.signal.throwIfAborted()
        setState((current) => ({ ...current, preview: { plan, intent } }))
        if (!coversScope(plan, scope)) {
          setState((current) => ({
            ...current,
            error: { code: 'scope_unavailable', intent },
          }))
          return
        }
        if (previewOnly) return
        setState((current) => ({ ...current, pending: 'run' }))
        const key = crypto.randomUUID()
        const result = searchRun(asked, plan, work.signal, key)
        if (catalog.has('subscribe')) {
          const signal = AbortSignal.any([work.signal, subscriber.signal])
          void followSearchProgress(
            key,
            signal,
            (runId) =>
              setState((current) => ({
                ...current,
                progress: { runId, intent, hits: [] },
              })),
            (runId, hits) =>
              setState((current) =>
                current.stopping
                  ? current
                  : {
                      ...current,
                      progress: { runId, intent, hits },
                    },
              ),
          ).catch((error: unknown) => {
            if (signal.aborted) return
            const code = searchIssue(error)
            if (accessChanged.has(code)) {
              work.abort()
              request.current = undefined
              setState({ pending: null, error: { code, intent } })
            } else {
              setState((current) => ({ ...current, progress: undefined }))
            }
          })
        }
        const run = await result
        work.signal.throwIfAborted()
        setState((current) => ({ ...current, result: { run, intent } }))
        setHistory((recent) =>
          [query, ...recent.filter((entry) => entry !== query)].slice(0, 8),
        )
      } catch (error) {
        if (work.signal.aborted) return
        const code = searchIssue(error)
        setState((current) => ({
          ...current,
          result: accessChanged.has(code) ? undefined : current.result,
          error: { code, intent },
        }))
      } finally {
        subscriber.abort()
        if (request.current === work) {
          request.current = undefined
          setState((current) => ({
            ...current,
            pending: null,
            progress: undefined,
            stopping: false,
            stopFailed: false,
          }))
        }
      }
    },
    [catalog],
  )

  async function stop() {
    const work = request.current
    const progress = state.progress
    if (!work || !progress || state.stopping || !catalog?.has('cancel')) return
    setState((current) => ({ ...current, stopping: true, stopFailed: false }))
    try {
      const status = await cancelSearch(progress.runId, work.signal)
      if (work.signal.aborted || request.current !== work) return
      if (status === 'cancelled' || status === 'cancelling') {
        setState((current) => ({
          ...current,
          progress: { ...progress, hits: [] },
        }))
      }
    } catch (error) {
      if (work.signal.aborted || request.current !== work) return
      const code = searchIssue(error)
      if (accessChanged.has(code)) {
        work.abort()
        request.current = undefined
        setState({ pending: null, error: { code, intent: progress.intent } })
        return
      }
      setState((current) => ({ ...current, stopping: false, stopFailed: true }))
    }
  }

  async function refresh() {
    const prior = state.result
    if (!prior || request.current || !catalog?.has('refresh')) return
    const work = new AbortController()
    request.current = work
    setState((current) => ({
      ...current,
      pending: 'refresh',
      error: undefined,
    }))
    const { intent } = prior
    try {
      const run = await refreshSearch(prior.run.run_id, work.signal)
      work.signal.throwIfAborted()
      if (!coversScope(run.plan, intent.scope))
        throw new SearchUnavailable('scope_unavailable')
      forgetSearch()
      setState({ pending: null, result: { run, intent } })
    } catch (error) {
      if (work.signal.aborted) return
      const code = searchIssue(error)
      if (accessChanged.has(code)) forgetSearch()
      setState({
        pending: null,
        result: accessChanged.has(code) ? undefined : prior,
        error: { code, intent },
      })
    } finally {
      if (request.current === work) request.current = undefined
    }
  }

  function accessLost() {
    const intent = state.result?.intent ?? {
      query: '',
      scope: 'saved' as const,
    }
    request.current?.abort()
    request.current = undefined
    forgetSearch()
    setState({ pending: null, error: { code: 'authority_changed', intent } })
    setHistory([])
    setOwnerVersion((version) => version + 1)
  }

  return {
    ...state,
    accessLost,
    refresh,
    history,
    ownerVersion,
    execute,
    stop,
    catalog: catalog ?? noOperations,
    catalogReady: catalog !== undefined,
    catalogError,
    retryCatalog,
  }
}
