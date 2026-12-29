import { useCallback, useEffect, useRef, useState } from 'react'
import {
  bootstrap,
  currentSessionBootstrap,
  subscribeSessionOwner,
} from '@/lib/theorem/client'
import { resolveAuthorityEpoch } from '@/lib/workbench/environment/readiness'
import {
  coversScope,
  inspectSearch,
  SearchUnavailable,
  searchCapabilities,
  searchIssue,
  searchPreview,
  searchRequest,
  searchRun,
} from '@/lib/theorem/rustyweb'
import type { SearchPlan, SearchRun, SearchScope } from '@/lib/theorem/rustyweb'

import { forgetSearch, rememberedSearch } from './search-bookmark'
import type { SearchBookmark } from './search-bookmark'

type SearchIntent = { query: string; scope: SearchScope; broad?: boolean }
type SearchState = {
  pending: 'preview' | 'run' | 'inspect' | null
  error?: { code: string; intent: SearchIntent }
  preview?: { plan: SearchPlan; intent: SearchIntent }
  result?: { run: SearchRun; intent: SearchIntent; resume?: SearchBookmark }
}

const initialState: SearchState = { pending: null }
const noOperations = new Set<string>()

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

  useEffect(() => {
    const cancel = new AbortController()
    setCatalog(undefined)
    setCatalogError(undefined)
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
        reconnect((version) => version + 1)
      }
      owner.current = next ?? undefined
    })
    const pageHide = () => {
      request.current?.abort()
      request.current = undefined
      setState((current) => ({ ...current, pending: null }))
    }
    window.addEventListener('pagehide', pageHide)
    return () => {
      unsubscribe()
      window.removeEventListener('pagehide', pageHide)
      request.current?.abort()
      request.current = undefined
    }
  }, [])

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
      request.current = work
      const { query, scope, broad } = intent
      const asked = searchRequest(query, scope, broad)
      setState((current) => ({
        ...current,
        pending: 'preview',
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
        const run = await searchRun(asked, plan, work.signal)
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
          result: [
            'authority_changed',
            'source_expired',
            'http_401',
            'http_403',
            'session_changed',
          ].includes(code)
            ? undefined
            : current.result,
          error: { code, intent },
        }))
      } finally {
        if (request.current === work) {
          request.current = undefined
          setState((current) => ({ ...current, pending: null }))
        }
      }
    },
    [catalog],
  )

  return {
    ...state,
    history,
    ownerVersion,
    execute,
    catalog: catalog ?? noOperations,
    catalogReady: catalog !== undefined,
    catalogError,
    retryCatalog: () => reconnect((version) => version + 1),
  }
}
