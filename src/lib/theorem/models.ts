// SOURCING: zustand + zustand/middleware persist (the person's starred and picked models, as lib/palette keeps the palette; record table arrangements travel in the same preferences object as `recordLayouts` from components/records/view-state), @tanstack/react-query (the model list Theorem serves at /api/chat/v1/models, OpenRouter's fields passed through, over lib/theorem/passthrough because the SDK has no client for it), @theoremharness/sdk chat.preferences
import type { Theorem } from './client'
import { create } from 'zustand'
import { mergeLayouts, trimLayouts, useRecordLayouts } from '@/components/records/view-state'
import { PANEL_WIDTH, useShell } from '@/components/shell/shell-state'
import {
  bootstrap,
  cachedCsrfToken,
  describeError,
  hasStatus,
  mutate,
  theorem,
} from './client'
import { readGeneration, useGenerationDefaults } from './generation'
import { readAccessPolicy, useAccessDefaults } from './access'
import { isNotServed, theoremJson } from './passthrough'
import {
  buildSyncedSidebarPrefs,
  hasCustomSidebarState,
  markSidebarSyncDirty,
  readSidebarSyncMeta,
  readSyncedSidebarPrefs,
  readSyncedSidebarUpdatedAt,
  useSidebarPrefs,
  writeSidebarSyncMeta,
} from './sidebar-prefs'
import { persist } from 'zustand/middleware'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'

/**
 * One model the person can pick. `ref` is Theorem's catalog reference,
 * `<provider>/<model>`, e.g. `openrouter/anthropic/claude-sonnet-4.5`; the
 * provider is everything before the first slash.
 */
export type ModelOption = {
  ref: string
  name: string
  /** The model's maker, from the model id's first segment (`anthropic`). */
  vendor: string
  description?: string
  contextLength?: number
  /** US dollars per million tokens. */
  promptPrice?: number
  completionPrice?: number
  /** A row of Theorem's own catalog, or a model from OpenRouter's live list. */
  source: 'catalog' | 'openrouter'
  /** What a turn can send it: text, image, file, audio. */
  inputs: readonly string[]
  /** Provider-native tool calling; Theorem can also execute program-based tools. */
  tools: boolean
  /** It can think before answering. */
  reasoning: boolean
  /**
   * The reasoning effort levels a turn can ask this model for, as Theorem
   * lists them: only the levels its provider route sends. Empty when it takes
   * none.
   */
  effortLevels: readonly string[]
  /** The level Theorem's catalog names as the model's own default. */
  effortDefault?: string
  /** The most tokens one reply can hold. */
  maxOutput?: number
  /** When OpenRouter added it. */
  addedAtMs?: number
  /** The date OpenRouter retires it, when one is set. */
  expiresOn?: string
}

const PER_MILLION = 1_000_000

/** A price per token as OpenRouter writes it ("0.000003"), in dollars per million tokens. */
function perMillion(value: unknown): number | undefined {
  const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN
  return Number.isFinite(n) && n >= 0 ? Math.round(n * PER_MILLION * 1e6) / 1e6 : undefined
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : undefined

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []

/**
 * The maker a model's mark and label name. An OpenRouter ref carries it as the
 * model's first segment. A native ref ("anthropic/claude-opus-4-1") has only the
 * provider and a bare model name, so the provider is the maker. A ref with no
 * provider to read, an empty model, or OpenRouter's own models keeps the first
 * segment of the model.
 */
function modelVendor(ref: string, model: string): string {
  const slash = ref.indexOf('/')
  if (slash > 0 && model && !model.includes('/')) {
    const provider = ref.slice(0, slash)
    if (provider !== 'openrouter') return provider
  }
  return model.split('/')[0] ?? ''
}

/**
 * One catalog entry as Theorem serves it, which passes OpenRouter's model
 * fields through (`id`, `name`, `context_length`, `pricing`). An entry that
 * already carries Theorem's `ref` keeps it; a bare OpenRouter id is an
 * OpenRouter model. Anything without an id is dropped.
 */
export function parseModelEntry(raw: unknown): ModelOption | undefined {
  const entry = record(raw)
  const ref =
    typeof entry?.ref === 'string'
      ? entry.ref
      : typeof entry?.id === 'string'
        ? `openrouter/${entry.id}`
        : undefined
  if (!entry || !ref) return undefined
  const model = resolvedModel(ref).model
  const pricing = record(entry.pricing)
  const architecture = record(entry.architecture)
  const topProvider = record(entry.top_provider)
  const parameters = strings(entry.supported_parameters)
  // A catalog row's name is its model id, whose maker the vendor mark already says.
  const name =
    typeof entry.name === 'string' && entry.name !== model
      ? entry.name
      : (model.split('/').at(-1) ?? model)
  const option: ModelOption = {
    ref,
    // OpenRouter prefixes names with the maker ("Anthropic: Claude"); the vendor mark says that already.
    name: name.replace(/^[^:]+:\s*/, ''),
    vendor: modelVendor(ref, model),
    source: entry.source === 'catalog' ? 'catalog' : 'openrouter',
    inputs: strings(architecture?.input_modalities),
    tools: parameters.includes('tools'),
    reasoning: parameters.includes('reasoning'),
    effortLevels: strings(entry.effort_levels),
  }
  if (typeof entry.effort_default === 'string') option.effortDefault = entry.effort_default
  const maxOutput = topProvider?.max_completion_tokens
  if (typeof maxOutput === 'number') option.maxOutput = maxOutput
  if (typeof entry.created === 'number') option.addedAtMs = entry.created * 1000
  if (typeof entry.expiration_date === 'string') option.expiresOn = entry.expiration_date
  if (typeof entry.description === 'string') option.description = entry.description
  if (typeof entry.context_length === 'number') option.contextLength = entry.context_length
  const prompt = perMillion(pricing?.prompt)
  const completion = perMillion(pricing?.completion)
  if (prompt !== undefined) option.promptPrice = prompt
  if (completion !== undefined) option.completionPrice = completion
  return option
}

/** An option for a ref the list does not carry (yet): starred earlier, or Theorem's default. */
export function modelStub(ref: string, name?: string): ModelOption {
  const model = ref ? resolvedModel(ref).model : ''
  return {
    ref,
    name: name ?? (model.split('/').at(-1) || ref),
    vendor: modelVendor(ref, model),
    source: 'catalog',
    inputs: [],
    tools: false,
    reasoning: false,
    effortLevels: [],
  }
}

export type ModelList = {
  /** What a turn with no picked model runs on; absent when Theorem does not say. */
  defaultRef?: string
  defaultError?: { code: string; message: string }
  models: ModelOption[]
  /** Whether OpenRouter's list is fresh, served from Theorem's cache, or missing. */
  openrouter: 'live' | 'cached' | 'stale' | 'unavailable'
  /** Explicit discovery failure; absence is not evidence of an outage. */
  openrouterError?: string
  openrouterBootstrap?: true
}

function parseDefaultError(raw: unknown): ModelList['defaultError'] {
  const error = record(raw)
  if (typeof error?.code !== 'string' || typeof error.message !== 'string') return undefined
  return { code: error.code, message: error.message }
}

/** Shared feedback for the settings, picker and command palette. */
export function modelCatalogIssue(list: ModelList | undefined, error: unknown): string | undefined {
  if (error) return `Could not load models. ${describeError(error)} Check AI settings and retry the model list.`
  const failure = list?.defaultError
  if (failure) return `${failure.message} Choose an available model or correct the default in Theorem's configuration.`
  if (list?.openrouterError && list.openrouter === 'unavailable') {
    return list.openrouterBootstrap
      ? "OpenRouter's model list is unavailable. Showing the bundled snapshot, which may be out of date. Retry to refresh it."
      : "OpenRouter's model list is unavailable. Showing configured models only. Retry the model list to load more choices."
  }
  return undefined
}

export function defaultModelDescription(catalog: readonly ModelOption[], ref?: string): string {
  if (!ref) return 'Theorem has not reported its configured default model.'
  const name = catalog.find((model) => model.ref === ref)?.name
  return name ? `${name} (${ref})` : ref
}

function parseModelOptions(raw: unknown): ModelOption[] {
  return (Array.isArray(raw) ? raw : []).flatMap((entry) => {
    const option = parseModelEntry(entry)
    return option ? [option] : []
  })
}
/** The body of `GET /api/chat/v1/models`, parsed once where it enters. */
export function parseModelList(raw: unknown): ModelList {
  const body = record(raw) ?? {}
  const directory = record(body.openrouter)
  const status = directory?.status
  const list: ModelList = {
    models: parseModelOptions(body.models),
    openrouter: status === 'live' || status === 'cached' || status === 'stale' ? status : 'unavailable',
  }
  if (status === 'unavailable') {
    list.openrouterError = 'unavailable'
    if (directory?.bootstrap === true) list.openrouterBootstrap = true
  }
  if (typeof body.defaultRef === 'string') list.defaultRef = body.defaultRef
  const defaultError = parseDefaultError(body.defaultError)
  if (defaultError) list.defaultError = defaultError
  return list
}

export const modelListQuery = queryOptions({
  queryKey: ['theorem', 'models'],
  queryFn: async () => parseModelList(await theoremJson('/api/chat/v1/models')),
  // Theorem caches OpenRouter's list for an hour; a few minutes here is plenty.
  staleTime: 5 * 60_000,
  retry: (count, error) => !isNotServed(error) && count < 2,
})

/** Every model Theorem can run, with its default. */
export function useModelCatalog() {
  const query = useQuery(modelListQuery)
  return { ...query, data: query.data?.models, list: query.data }
}

/** A context window as the picker shows it: 200K, 1M. */
export function formatContext(tokens: number): string {
  return tokens >= PER_MILLION
    ? `${Math.round(tokens / PER_MILLION)}M`
    : `${Math.round(tokens / 1000)}K`
}

const dollars = (n: number) =>
  `$${n >= 1 ? (Number.isInteger(n) ? n : n.toFixed(2)) : n.toPrecision(2)}`

/** Input and output price per million tokens, or Free, or undefined when unknown. */
export function formatPrice({
  promptPrice,
  completionPrice,
}: Pick<ModelOption, 'promptPrice' | 'completionPrice'>): string | undefined {
  if (promptPrice === undefined || completionPrice === undefined) return undefined
  if (promptPrice === 0 && completionPrice === 0) return 'Free'
  return `${dollars(promptPrice)} / ${dollars(completionPrice)} per M`
}

/** Theorem's catalog reference split into the shape a send carries. */
export function resolvedModel(ref: string): Theorem.ResolvedModel {
  const slash = ref.indexOf('/')
  return { provider: ref.slice(0, slash), model: ref.slice(slash + 1) }
}

type PickedModelsState = {
  /** Models shown in the composer's picker, in the order they were starred. */
  starred: readonly string[]
  /** The model the next turn runs on; undefined leaves it to Theorem's default. */
  selected: string | undefined
  setStarred: (refs: readonly string[]) => void
  toggleStar: (ref: string) => void
  select: (ref: string | undefined) => void
}

export const usePickedModels = create<PickedModelsState>()(
  persist(
    (set) => ({
      starred: [],
      selected: undefined,
      setStarred: (starred) => set({ starred }),
      toggleStar: (ref) =>
        set(({ starred }) => ({
          starred: starred.includes(ref)
            ? starred.filter((r) => r !== ref)
            : [...starred, ref],
        })),
      select: (selected) => set({ selected }),
    }),
    {
      name: 'theorem-ui:models',
      partialize: ({ starred, selected }) => ({ starred, selected }),
    },
  ),
)

/** The picked model as a send carries it; undefined leaves it to Theorem's default. */
export function pickedModel(): Theorem.ResolvedModel | undefined {
  const ref = usePickedModels.getState().selected
  return ref ? resolvedModel(ref) : undefined
}

/**
 * Turn options that carry the picked model. The SDK's chat adapter spreads its
 * turn options into every send, retry and edit, so the getter reads the pick
 * at send time and a thread's adapter never needs rebuilding. The reasoning
 * effort and the response limits travel with `generationTurnOptions`.
 */
export const modelTurnOptions = {
  get model(): Theorem.ResolvedModel | undefined {
    return pickedModel()
  },
}
type Preferences = {
  starredModels: string[]
  defaultModel: string | null
  /** The response defaults; a Theorem that does not keep them sends none. */
  generation?: unknown
  /** The access policy defaults (`webMode`, `permissionMode`); optional on older servers. */
  access?: unknown
  /** The person's record table arrangements, by view key; sanitized by `mergeLayouts`. */
  recordLayouts?: unknown
  /** The person's sidebar customization, row layout, pins, types and collapse state. */
  sidebar?: unknown
  /** Any key another client keeps in the open preferences object. */
  [extra: string]: unknown
  revision: number
}

const preferencesKey = ['theorem', 'preferences'] as const
const DISCRETE_SYNC_MS = 15
const CONTINUOUS_SYNC_MS = 400
const KEEPALIVE_MAX_BYTES = 60_000

function currentSidebarShellSlice() {
  const { organizeOpen, projectOrder, panelWidth, panelCollapsed } =
    useShell.getState()
  return {
    organizeOpen,
    projectOrder,
    ...(panelWidth !== PANEL_WIDTH.default ? { panelWidth } : {}),
    panelCollapsed,
  }
}

/**
 * Keeps the starred and picked models, the response defaults, the record
 * table arrangements (`recordLayouts`, the 50 most recently changed) and the
 * sidebar customization (`sidebar`) in step with the person's Theorem
 * preferences, so they follow the person across sessions, browsers and devices.
 * A write replaces the whole preferences object, so every write starts from
 * the last copy Theorem returned and only overwrites the keys this browser
 * owns; keys it does not know (`decisionModel`) are sent back untouched. A
 * Theorem that refuses the defaults still takes the models, layouts and
 * sidebar, and the defaults stay on this browser. Theorem's copy wins when it
 * loads and when this browser comes back to the front; after that each local
 * change is written back with If-Match, one write at a time. Where Theorem
 * does not serve preferences, the local store stands alone.
 */
export function usePreferencesSync() {
  const { data, isError } = useQuery({
    queryKey: preferencesKey,
    queryFn: async () =>
      (await theorem().chat.preferences.get()) as unknown as Preferences,
    staleTime: Infinity,
    refetchOnWindowFocus: 'always',
    retry: false,
  })
  const queryClient = useQueryClient()
  const revision = useRef<number | undefined>(undefined)
  const applying = useRef(false)
  const backfilledRevision = useRef<number | undefined>(undefined)
  const localMutationSeq = useRef(0)

  const buildPayload = () => {
    const startedSeq = localMutationSeq.current
    const pendingMeta = readSidebarSyncMeta()
    const sentUpdatedAt = pendingMeta?.dirty
      ? pendingMeta.updatedAt
      : Date.now()
    const { starred, selected } = usePickedModels.getState()
    const models = { starredModels: starred, defaultModel: selected ?? null }
    const trimmed = trimLayouts(useRecordLayouts.getState().layouts)
    const sidebarPrefs = useSidebarPrefs.getState()
    const sidebarShell = currentSidebarShellSlice()
    // Start from what Theorem last returned: the write replaces the whole object.
    const { revision: _revision, ...kept } =
      queryClient.getQueryData<Preferences>(preferencesKey) ?? ({} as Partial<Preferences>)
    // A Theorem that never held layouts or sidebar prefs is not sent empty maps.
    const owned: Record<string, unknown> = { ...models }
    if (Object.keys(trimmed).length || 'recordLayouts' in kept) {
      owned.recordLayouts = trimmed
    }
    const includeSidebar =
      hasCustomSidebarState(sidebarPrefs, sidebarShell) ||
      Boolean(pendingMeta?.dirty) ||
      'sidebar' in kept
    if (includeSidebar) {
      owned.sidebar = buildSyncedSidebarPrefs(
        sidebarPrefs,
        sidebarShell,
        sentUpdatedAt,
      )
    }
    const base = { ...kept, ...owned }
    return { base, startedSeq, sentUpdatedAt, includeSidebar }
  }

  const commitSyncSuccess = (
    saved: Preferences,
    startedSeq: number,
    sentUpdatedAt: number,
    includeSidebar: boolean,
  ) => {
    revision.current = saved.revision
    queryClient.setQueryData(preferencesKey, saved)
    if (includeSidebar) {
      if (localMutationSeq.current === startedSeq) {
        writeSidebarSyncMeta({
          dirty: false,
          updatedAt: sentUpdatedAt,
          baseRevision: saved.revision,
        })
      } else {
        const current = readSidebarSyncMeta()
        if (current?.dirty) {
          writeSidebarSyncMeta({
            ...current,
            baseRevision: saved.revision,
          })
        }
      }
    }
  }

  const { mutate: save } = useMutation({
    scope: { id: 'theorem-preferences' },
    mutationFn: async () => {
      const { base, startedSeq, sentUpdatedAt, includeSidebar } = buildPayload()
      const put = (body: object) =>
        mutate(
          async (headers) =>
            (await theorem().chat.preferences.replace({
              ...(body as Theorem.chat.ChatPreferencesUpdate),
              ...headers,
              'If-Match': String(revision.current),
            })) as unknown as Preferences,
        )
      const { defaults, onServer } = useGenerationDefaults.getState()
      const { defaults: accessDefaults, onServer: accessOnServer } =
        useAccessDefaults.getState()
      const includeAccess =
        accessOnServer !== false &&
        (Object.keys(accessDefaults).length > 0 ||
          'access' in base ||
          accessOnServer === true)
      const withOptionalFields = {
        ...base,
        ...(onServer === false ? {} : { generation: defaults }),
        ...(includeAccess ? { access: accessDefaults } : {}),
      }
      let saved: Preferences
      // A Theorem that has not held the defaults this session is not asked again.
      if (onServer === false && !includeAccess) {
        saved = await put(base)
      } else {
        try {
          saved = await put(withOptionalFields)
          if (onServer !== false) {
            useGenerationDefaults.setState({
              onServer: saved.generation !== undefined,
              saved: saved.generation !== undefined ? defaults : undefined,
            })
          }
          if (includeAccess) {
            useAccessDefaults.setState({
              onServer: saved.access !== undefined,
              saved: saved.access !== undefined ? accessDefaults : undefined,
            })
          }
        } catch (error) {
          // A Theorem that does not know a newer field refuses the whole write.
          if (!hasStatus(error, 400, 422)) throw error
          saved = await put(base)
          if (onServer !== false) {
            useGenerationDefaults.setState({ onServer: false, saved: undefined })
          }
          if (includeAccess) {
            useAccessDefaults.setState({ onServer: false, saved: undefined })
          }
        }
      }
      return { saved, startedSeq, sentUpdatedAt, includeSidebar }
    },
    onSuccess: ({ saved, startedSeq, sentUpdatedAt, includeSidebar }) => {
      commitSyncSuccess(saved, startedSeq, sentUpdatedAt, includeSidebar)
    },
    // A stale revision means another browser wrote first: take its copy.
    onError: () => void queryClient.invalidateQueries({ queryKey: preferencesKey }),
  })

  // Keep a warm CSRF token on mount so unload `keepalive` flushes never need a round-trip.
  useEffect(() => {
    if (data && !cachedCsrfToken()) {
      void bootstrap().catch(() => {})
    }
  }, [data])

  const buildPayloadRef = useRef(buildPayload)
  const commitSyncSuccessRef = useRef(commitSyncSuccess)
  useEffect(() => {
    buildPayloadRef.current = buildPayload
    commitSyncSuccessRef.current = commitSyncSuccess
  })

  useEffect(() => {
    if (!data || data.revision === revision.current) return
    revision.current = data.revision
    const dirtyMeta = readSidebarSyncMeta()
    const remoteUpdatedAt = readSyncedSidebarUpdatedAt(data.sidebar)
    const keepLocalSidebar =
      Boolean(dirtyMeta?.dirty) &&
      (dirtyMeta!.baseRevision === data.revision ||
        data.sidebar === undefined ||
        dirtyMeta!.updatedAt >= (remoteUpdatedAt ?? 0))
    const shouldPushLocalSidebar =
      backfilledRevision.current !== data.revision &&
      (keepLocalSidebar ||
        (data.sidebar === undefined &&
          hasCustomSidebarState(
            useSidebarPrefs.getState(),
            currentSidebarShellSlice(),
          )))
    // Nothing saved yet: this browser's stars go up with its next change,
    // and any unsynced or pre-existing local sidebar customization pushes once.
    if (data.revision === 0) {
      if (shouldPushLocalSidebar) {
        backfilledRevision.current = data.revision
        save()
      }
      return
    }
    // Theorem's own copy isn't a change to write back: that would move the
    // revision and leave every other open browser's next write stale.
    applying.current = true
    usePickedModels.setState({
      starred: data.starredModels,
      selected: data.defaultModel ?? undefined,
    })
    const generation = readGeneration(data.generation)
    if (generation)
      useGenerationDefaults.setState({
        defaults: generation,
        onServer: true,
        saved: generation,
      })
    const access = readAccessPolicy(data.access)
    if (access)
      useAccessDefaults.setState({
        defaults: access,
        onServer: true,
        saved: access,
      })
    if (data.recordLayouts !== undefined) {
      const local = useRecordLayouts.getState().layouts
      const merged = mergeLayouts(local, data.recordLayouts)
      if (merged !== local) useRecordLayouts.setState({ layouts: merged })
    }
    if (data.sidebar !== undefined && !keepLocalSidebar) {
      const synced = readSyncedSidebarPrefs(data.sidebar)
      if (synced) {
        useSidebarPrefs.setState(synced.prefs)
        if (synced.shell) {
          const shellPatch: Partial<ReturnType<typeof useShell.getState>> = {
            panelWidth:
              synced.shell.panelWidth !== undefined
                ? Math.max(
                    PANEL_WIDTH.min,
                    Math.min(PANEL_WIDTH.max, synced.shell.panelWidth),
                  )
                : PANEL_WIDTH.default,
          }
          if (synced.shell.organizeOpen !== undefined)
            shellPatch.organizeOpen = synced.shell.organizeOpen
          if (synced.shell.projectOrder !== undefined)
            shellPatch.projectOrder = synced.shell.projectOrder
          if (synced.shell.panelCollapsed !== undefined)
            shellPatch.panelCollapsed = synced.shell.panelCollapsed
          useShell.setState(shellPatch)
        }
        writeSidebarSyncMeta({
          dirty: false,
          updatedAt: remoteUpdatedAt ?? Date.now(),
          baseRevision: data.revision,
        })
      }
    }
    applying.current = false
    // Push unsynced local edits (e.g. from a fast reload before debounce fired)
    // or existing local sidebar customizations once per server revision.
    if (shouldPushLocalSidebar) {
      backfilledRevision.current = data.revision
      save()
    }
  }, [data, save])

  // Without preferences from Theorem the defaults have nowhere else to live.
  useEffect(() => {
    if (isError) {
      useGenerationDefaults.setState({ onServer: false })
      useAccessDefaults.setState({ onServer: false })
    }
  }, [isError])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let scheduledDelay = Infinity
    const schedule = (delayMs: number) => {
      if (applying.current || revision.current === undefined) return
      // Never push a pending immediate/short save further out when a slower
      // continuous update arrives, and always reset within the same tier.
      const effectiveDelay =
        timer !== undefined && scheduledDelay < delayMs
          ? scheduledDelay
          : delayMs
      clearTimeout(timer)
      scheduledDelay = effectiveDelay
      timer = setTimeout(() => {
        timer = undefined
        scheduledDelay = Infinity
        save()
      }, effectiveDelay)
    }
    const flushUnload = () => {
      const hasPendingTimer = timer !== undefined
      const hasDirtySidebar = Boolean(readSidebarSyncMeta()?.dirty)
      if ((!hasPendingTimer && !hasDirtySidebar) || revision.current === undefined)
        return
      clearTimeout(timer)
      timer = undefined
      scheduledDelay = Infinity
      const csrf = cachedCsrfToken()
      if (csrf && typeof window !== 'undefined') {
        const { base, startedSeq, sentUpdatedAt, includeSidebar } =
          buildPayloadRef.current()
        const { defaults, onServer } = useGenerationDefaults.getState()
        const bodyObj =
          onServer === false ? base : { ...base, generation: defaults }
        const serialized = JSON.stringify(bodyObj)
        if (serialized.length < KEEPALIVE_MAX_BYTES) {
          const url = `${window.location.origin}/api/chat/v1/preferences`
          void fetch(url, {
            method: 'PUT',
            keepalive: true,
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-Token': csrf,
              'Idempotency-Key': crypto.randomUUID(),
              'If-Match': String(revision.current),
            },
            body: serialized,
          })
            .then(async (res) => {
              if (!res.ok) return
              const saved = (await res.json()) as Preferences
              commitSyncSuccessRef.current(
                saved,
                startedSeq,
                sentUpdatedAt,
                includeSidebar,
              )
            })
            .catch(() => {
              // Dirty flag stays in localStorage so the next session pushes it.
            })
          return
        }
      }
      save()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushUnload()
    }
    if (typeof window !== 'undefined') {
      // Capture phase runs BEFORE `forgetSessionOnLeave()` clears `cachedCsrfToken()`.
      window.addEventListener('pagehide', flushUnload, { capture: true })
      document.addEventListener('visibilitychange', onVisibility)
    }
    const stopModels = usePickedModels.subscribe((state, previous) => {
      if (state.starred !== previous.starred || state.selected !== previous.selected)
        schedule(DISCRETE_SYNC_MS)
    })
    const stopGeneration = useGenerationDefaults.subscribe((state, previous) => {
      if (state.defaults !== previous.defaults) schedule(DISCRETE_SYNC_MS)
    })
    const stopAccess = useAccessDefaults.subscribe((state, previous) => {
      if (state.defaults !== previous.defaults) schedule(DISCRETE_SYNC_MS)
    })
    const stopLayouts = useRecordLayouts.subscribe((state, previous) => {
      if (state.layouts !== previous.layouts) schedule(CONTINUOUS_SYNC_MS)
    })
    const stopSidebarPrefs = useSidebarPrefs.subscribe((state, previous) => {
      if (
        state.pins !== previous.pins ||
        state.sessionTypes !== previous.sessionTypes ||
        state.customTypes !== previous.customTypes ||
        state.rowLayout !== previous.rowLayout ||
        state.sections !== previous.sections ||
        state.knownSectionModules !== previous.knownSectionModules ||
        state.density !== previous.density ||
        state.titleWeight !== previous.titleWeight ||
        state.letterSpacing !== previous.letterSpacing ||
        state.contextThresholds !== previous.contextThresholds ||
        state.machineLabels !== previous.machineLabels ||
        state.expandedThreads !== previous.expandedThreads ||
        state.expandedLists !== previous.expandedLists ||
        state.codeTab !== previous.codeTab
      ) {
        if (!applying.current) {
          localMutationSeq.current += 1
          markSidebarSyncDirty({
            prefs: true,
            baseRevision: revision.current ?? null,
          })
        }
        schedule(DISCRETE_SYNC_MS)
      }
    })
    const stopSidebarShell = useShell.subscribe((state, previous) => {
      const discreteChanged =
        state.organizeOpen !== previous.organizeOpen ||
        state.projectOrder !== previous.projectOrder ||
        state.panelCollapsed !== previous.panelCollapsed
      const widthChanged = state.panelWidth !== previous.panelWidth
      if (discreteChanged || widthChanged) {
        if (!applying.current) {
          localMutationSeq.current += 1
          markSidebarSyncDirty({
            shell: true,
            baseRevision: revision.current ?? null,
          })
        }
        schedule(discreteChanged ? DISCRETE_SYNC_MS : CONTINUOUS_SYNC_MS)
      }
    })
    return () => {
      clearTimeout(timer)
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', flushUnload, { capture: true })
        document.removeEventListener('visibilitychange', onVisibility)
      }
      stopLayouts()
      stopModels()
      stopGeneration()
      stopAccess()
      stopSidebarPrefs()
      stopSidebarShell()
    }
  }, [save])
}

/** Mount once per layout to run the preferences sync. */
export function PreferencesSync() {
  usePreferencesSync()
  return null
}
