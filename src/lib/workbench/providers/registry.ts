// SOURCING: none — native multi-provider registry for search, language, Git, and debug providers beyond the workspace host (replaces Theia extension/provider points, IDE-034, IDE-059).

export type ProviderDomain = 'search' | 'language' | 'scm' | 'debug'

export interface ExternalProvider<TQuery = unknown, TResult = unknown> {
  readonly id: string
  readonly domain: ProviderDomain
  readonly label: string
  readonly priority?: number
  readonly query: (
    input: TQuery,
    signal: AbortSignal,
  ) => Promise<readonly TResult[]>
}

export interface ProviderQueryOutcome<TResult> {
  readonly results: readonly (TResult & { providerId: string })[]
  readonly degraded: readonly { providerId: string; reason: string }[]
}

export interface ProviderRegistry {
  register: <TQuery, TResult>(
    provider: ExternalProvider<TQuery, TResult>,
  ) => () => void
  list: (domain?: ProviderDomain) => readonly ExternalProvider[]
  queryDomain: <TQuery, TResult extends Record<string, unknown>>(
    domain: ProviderDomain,
    input: TQuery,
    signal?: AbortSignal,
  ) => Promise<ProviderQueryOutcome<TResult>>
}

export function createProviderRegistry(): ProviderRegistry {
  const providers = new Map<string, ExternalProvider>()

  return {
    register(provider) {
      const key = `${provider.domain}:${provider.id}`
      providers.set(key, provider as ExternalProvider)
      return () => {
        providers.delete(key)
      }
    },
    list(domain) {
      return [...providers.values()]
        .filter((p) => (domain ? p.domain === domain : true))
        .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0))
    },
    async queryDomain<TQuery, TResult extends Record<string, unknown>>(
      domain: ProviderDomain,
      input: TQuery,
      signal: AbortSignal = new AbortController().signal,
    ): Promise<ProviderQueryOutcome<TResult>> {
      const matching = this.list(domain)
      const results: (TResult & { providerId: string })[] = []
      const degraded: { providerId: string; reason: string }[] = []

      await Promise.all(
        matching.map(async (provider) => {
          try {
            const items = (await provider.query(input, signal)) as readonly TResult[]
            for (const item of items) {
              results.push({ ...item, providerId: provider.id })
            }
          } catch (error) {
            degraded.push({
              providerId: provider.id,
              reason: error instanceof Error ? error.message : String(error),
            })
          }
        }),
      )

      return { results, degraded }
    },
  }
}
