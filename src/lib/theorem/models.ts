// SOURCING: zustand + zustand/middleware persist (the person's starred and picked models, as lib/palette keeps the palette; record table arrangements travel in the same preferences object as `recordLayouts` from components/records/view-state), @tanstack/react-query (the model list Theorem serves at /api/chat/v1/models, OpenRouter's fields passed through)
import type { Theorem } from './client'
import { create } from 'zustand'
import { mergeLayouts, trimLayouts, useRecordLayouts } from '@/components/records/view-state'
import {
  bootstrap,
  currentSessionIdentity,
  describeError,
  hasStatus,
  mutate,
  subscribeSessionIdentity,
} from './client'
import { readGeneration, useGenerationDefaults } from './generation'
import { isNotServed, theoremJson } from './passthrough'
import {
  PRIMARY_SURFACES_PREFERENCE_FIELD,
  primarySurfaceOwnerKey,
  samePrimarySurfaceOwner,
  trimPrimarySurfacePreferences,
  usePrimarySurfacePreferences,
} from './primary-surface-preferences'
import type { PrimarySurfaceOwner } from '@/lib/blocks/primary-surface-host'
import { persist } from 'zustand/middleware'
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useSyncExternalStore } from 'react'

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
    vendor: model.split('/')[0] ?? '',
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
    vendor: model.split('/')[0] ?? '',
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
  openrouter: 'live' | 'cached' | 'unavailable'
  /** Explicit discovery failure; absence is not evidence of an outage. */
  openrouterError?: string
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
    return "OpenRouter's model list is unavailable. Showing configured models only. Retry the model list to load more choices."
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
  const status = record(body.openrouter)?.status
  const list: ModelList = {
    models: parseModelOptions(body.models),
    openrouter: status === 'live' || status === 'cached' ? status : 'unavailable',
  }
  if (status === 'unavailable') {
    list.openrouterError = 'unavailable'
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
  /** The person's record table arrangements, by view key; sanitized by `mergeLayouts`. */
  recordLayouts?: unknown
  /** Scoped primary-surface defaults keyed by `(tenantId, principalId, projectId, role)`. */
  primarySurfaces?: unknown
  /** Any key another client keeps in the open preferences object. */
  [extra: string]: unknown
  revision: number
}

const preferencesKey = ['theorem', 'preferences'] as const

const scopedPreferencesKey = (ownerKey: string | undefined) =>
  ownerKey ? ([...preferencesKey, ownerKey] as const) : preferencesKey

/**
 * Keeps the starred and picked models, the response defaults, the record
 * table arrangements (`recordLayouts`, the 50 most recently changed) and
 * scoped primary-surface selections (`primarySurfaces`) in step with the
 * person's Theorem preferences, so they follow the person across browsers. A
 * write replaces the whole preferences object, so every write starts from the
 * last copy Theorem returned and only overwrites the keys this browser owns;
 * keys it does not know (`decisionModel`) are sent back untouched. A Theorem
 * that refuses the defaults still takes the models and layouts, and the
 * defaults stay on this browser. Theorem's copy wins when it loads and when
 * this browser comes back to the front; after that each local change is
 * written back with If-Match, one write at a time. Where Theorem does not
 * serve preferences, the local store stands alone.
 */
export function usePreferencesSync() {
  const bootstrapQuery = useQuery({
    queryKey: ['theorem', 'bootstrap'],
    queryFn: () => bootstrap(),
    staleTime: Infinity,
    retry: false,
  })
  const identity = useSyncExternalStore(
    subscribeSessionIdentity,
    currentSessionIdentity,
    () => undefined,
  )
  const ownerKey = identity ? primarySurfaceOwnerKey(identity) : undefined
  const activeQueryKey = scopedPreferencesKey(ownerKey)

  const { data, isError, error } = useQuery({
    queryKey: activeQueryKey,
    queryFn: () => theoremJson<Preferences>('/api/chat/v1/preferences'),
    enabled: !bootstrapQuery.isPending,
    staleTime: Infinity,
    refetchOnWindowFocus: 'always',
    retry: false,
  })
  const queryClient = useQueryClient()
  const revision = useRef<number | undefined>(undefined)
  const hydratedOwnerKey = useRef<string | undefined>(undefined)
  const currentOwnerKeyRef = useRef<string | undefined>(ownerKey)
  const ownerGeneration = useRef(0)
  const applying = useRef(false)
  const retryAttempts = useRef(0)

  // Reset owner-bound revision & surface preferences whenever the authenticated account switches.
  useEffect(() => {
    currentOwnerKeyRef.current = ownerKey
    revision.current = undefined
    hydratedOwnerKey.current = undefined
    retryAttempts.current = 0
    ownerGeneration.current =
      usePrimarySurfacePreferences.getState().activateOwner(identity)
  }, [ownerKey, identity])

  // BFCache restore: re-verify session identity and reload preferences so a
  // restored page never applies or writes under a stale principal.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      void bootstrap(true)
        .catch(() => {})
        .finally(() => {
          void queryClient.invalidateQueries({ queryKey: preferencesKey })
        })
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [queryClient])

  type SaveResult = {
    saved: Preferences
    queryKey: readonly string[]
    ownerKey: string | undefined
    identity: PrimarySurfaceOwner | undefined
    generation: number
    dirtyVersion: number
  }

  const { mutate: save } = useMutation({
    scope: { id: 'theorem-preferences' },
    mutationFn: async (): Promise<SaveResult | undefined> => {
      const capturedRevision = revision.current
      if (capturedRevision === undefined) return undefined
      const capturedIdentity = currentSessionIdentity()
      const capturedOwnerKey = capturedIdentity
        ? primarySurfaceOwnerKey(capturedIdentity)
        : undefined
      const capturedQueryKey = scopedPreferencesKey(capturedOwnerKey)
      const surfaceStore = usePrimarySurfacePreferences.getState()
      const capturedGeneration = surfaceStore.generation
      const capturedDirtyVersion = surfaceStore.dirtyVersion
      const ownsSurfaceState =
        capturedIdentity !== undefined &&
        samePrimarySurfaceOwner(surfaceStore.activeOwner, capturedIdentity)
      if (ownsSurfaceState && Object.keys(surfaceStore.dirty).length > 0) {
        surfaceStore.markSaving(capturedIdentity, capturedGeneration)
      }

      const { starred, selected } = usePickedModels.getState()
      const models = { starredModels: starred, defaultModel: selected ?? null }
      const trimmed = trimLayouts(useRecordLayouts.getState().layouts)
      // Start from what Theorem last returned: the write replaces the whole object.
      const { revision: _revision, ...kept } =
        queryClient.getQueryData<Preferences>(capturedQueryKey) ??
        ({} as Partial<Preferences>)
      // A Theorem that never held layouts is not sent an empty map.
      const withLayouts =
        Object.keys(trimmed).length || 'recordLayouts' in kept
          ? { ...models, recordLayouts: trimmed }
          : models
      // Only serialize primarySurfaces for the verified active owner, and omit
      // the field entirely when none are stored locally or on the server.
      const trimmedSurfaces = ownsSurfaceState
        ? trimPrimarySurfacePreferences(surfaceStore.entries, capturedIdentity)
        : undefined
      const owned =
        trimmedSurfaces !== undefined &&
        (Object.keys(trimmedSurfaces).length > 0 ||
          PRIMARY_SURFACES_PREFERENCE_FIELD in kept)
          ? {
              ...withLayouts,
              [PRIMARY_SURFACES_PREFERENCE_FIELD]: trimmedSurfaces,
            }
          : withLayouts
      const base = { ...kept, ...owned }
      const put = (body: object) =>
        mutate(async (headers) => {
          if (
            capturedIdentity &&
            !samePrimarySurfaceOwner(currentSessionIdentity(), capturedIdentity)
          ) {
            throw new Error(
              'The signed-in account changed before preferences could be saved.',
            )
          }
          return theoremJson<Preferences>('/api/chat/v1/preferences', {
            method: 'PUT',
            headers: { ...headers, 'If-Match': String(capturedRevision) },
            body,
          })
        })
      const { defaults, onServer } = useGenerationDefaults.getState()
      // A Theorem that has not held the defaults this session is not asked again.
      if (onServer === false) {
        try {
          const saved = await put(base)
          return {
            saved,
            queryKey: capturedQueryKey,
            ownerKey: capturedOwnerKey,
            identity: capturedIdentity,
            generation: capturedGeneration,
            dirtyVersion: capturedDirtyVersion,
          }
        } catch (err) {
          if (capturedIdentity) {
            usePrimarySurfacePreferences
              .getState()
              .markError(
                capturedIdentity,
                capturedGeneration,
                describeError(err),
              )
          }
          throw err
        }
      }
      try {
        const saved = await put({ ...base, generation: defaults })
        // Theorem holds exactly what was sent: turns stop carrying the
        // defaults until a later change makes the two differ again. A change
        // made while this write was on its way is not what got saved, so it
        // keeps riding with the turns until its own save confirms it.
        useGenerationDefaults.setState({
          onServer: saved.generation !== undefined,
          saved: saved.generation !== undefined ? defaults : undefined,
        })
        return {
          saved,
          queryKey: capturedQueryKey,
          ownerKey: capturedOwnerKey,
          identity: capturedIdentity,
          generation: capturedGeneration,
          dirtyVersion: capturedDirtyVersion,
        }
      } catch (err) {
        // A Theorem that does not know the field refuses the whole write.
        if (!hasStatus(err, 400, 422)) {
          if (capturedIdentity) {
            usePrimarySurfacePreferences
              .getState()
              .markError(
                capturedIdentity,
                capturedGeneration,
                describeError(err),
              )
          }
          throw err
        }
        try {
          const saved = await put(base)
          useGenerationDefaults.setState({ onServer: false, saved: undefined })
          return {
            saved,
            queryKey: capturedQueryKey,
            ownerKey: capturedOwnerKey,
            identity: capturedIdentity,
            generation: capturedGeneration,
            dirtyVersion: capturedDirtyVersion,
          }
        } catch (fallbackErr) {
          if (capturedIdentity) {
            usePrimarySurfacePreferences
              .getState()
              .markError(
                capturedIdentity,
                capturedGeneration,
                describeError(fallbackErr),
              )
          }
          throw fallbackErr
        }
      }
    },
    onSuccess: (result) => {
      if (!result) return
      if (result.ownerKey !== currentOwnerKeyRef.current) return
      retryAttempts.current = 0
      revision.current = result.saved.revision
      hydratedOwnerKey.current = result.ownerKey
      queryClient.setQueryData(result.queryKey, result.saved)
      if (result.identity) {
        usePrimarySurfacePreferences
          .getState()
          .markSaved(
            result.identity,
            result.generation,
            result.dirtyVersion,
            result.saved[PRIMARY_SURFACES_PREFERENCE_FIELD],
          )
        const after = usePrimarySurfacePreferences.getState()
        if (
          samePrimarySurfaceOwner(after.activeOwner, result.identity) &&
          after.generation === result.generation &&
          Object.keys(after.dirty).length > 0
        ) {
          save()
        }
      }
    },
    // A stale revision means another browser wrote first: take its copy.
    onError: () => {
      const currentKey = currentOwnerKeyRef.current
      void queryClient.invalidateQueries({
        queryKey: scopedPreferencesKey(currentKey),
      })
    },
  })

  useEffect(() => {
    if (!data) return
    if (
      data.revision === revision.current &&
      hydratedOwnerKey.current === ownerKey
    ) {
      return
    }
    revision.current = data.revision
    hydratedOwnerKey.current = ownerKey
    if (identity) {
      const store = usePrimarySurfacePreferences.getState()
      const generation = store.activateOwner(identity)
      ownerGeneration.current = generation
      store.hydrateFromServer(
        identity,
        generation,
        data[PRIMARY_SURFACES_PREFERENCE_FIELD],
      )
      // If a user-initiated primary surface change was made while waiting for
      // initial load or a 412 conflict refresh, flush it now against the fresh revision.
      const after = usePrimarySurfacePreferences.getState()
      if (
        Object.keys(after.dirty).length > 0 &&
        retryAttempts.current < 2
      ) {
        retryAttempts.current += 1
        save()
      }
    }
    // Nothing saved yet: this browser's stars go up with its next change.
    if (data.revision === 0) return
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
    if (data.recordLayouts !== undefined) {
      const local = useRecordLayouts.getState().layouts
      const merged = mergeLayouts(local, data.recordLayouts)
      if (merged !== local) useRecordLayouts.setState({ layouts: merged })
    }
    applying.current = false
  }, [data, ownerKey, identity, save])

  // Without preferences from Theorem the defaults have nowhere else to live.
  useEffect(() => {
    if (!isError) return
    useGenerationDefaults.setState({ onServer: false })
    if (identity) {
      const store = usePrimarySurfacePreferences.getState()
      if (samePrimarySurfaceOwner(store.activeOwner, identity)) {
        store.markError(identity, store.generation, describeError(error))
      }
    }
  }, [isError, error, identity])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = () => {
      if (applying.current || revision.current === undefined) return
      clearTimeout(timer)
      timer = setTimeout(() => save(), 400)
    }
    const stopModels = usePickedModels.subscribe((state, previous) => {
      if (state.starred !== previous.starred || state.selected !== previous.selected) later()
    })
    const stopGeneration = useGenerationDefaults.subscribe((state, previous) => {
      if (state.defaults !== previous.defaults) later()
    })
    const stopLayouts = useRecordLayouts.subscribe((state, previous) => {
      if (state.layouts !== previous.layouts) later()
    })
    // Primary surface selection/recovery commits immediately so reloads capture it.
    const stopSurfaces = usePrimarySurfacePreferences.subscribe(
      (state, previous) => {
        if (
          state.dirtyVersion !== previous.dirtyVersion &&
          Object.keys(state.dirty).length > 0 &&
          revision.current !== undefined &&
          !applying.current
        ) {
          clearTimeout(timer)
          save()
        }
      },
    )
    return () => {
      clearTimeout(timer)
      stopSurfaces()
      stopLayouts()
      stopModels()
      stopGeneration()
    }
  }, [save])
}

/** Mount once per layout to run the preferences sync. */
export function PreferencesSync() {
  usePreferencesSync()
  return null
}
