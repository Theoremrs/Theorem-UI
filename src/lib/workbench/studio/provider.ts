// SOURCING: none: Simulation Studio spec sections 4.3 and 15 (live external calls make an
// experiment nondeterministic; recorded observations replay, re-invoking is a new run) and
// SIM-026. A provider says what it is, and a mock, recorded or fixture provider can never
// reach the live sink or be labelled as live.

/** `live` reaches a real service; the rest never do. `fixture` is test-only. */
export type ProviderKind = 'live' | 'mock' | 'recorded' | 'fixture'

export interface ProviderIdentity {
  kind: ProviderKind
  id: string
  /** What a person reads. Never says "live" unless the provider is. */
  label: string
}

const KINDS: ReadonlyArray<ProviderKind> = [
  'live',
  'mock',
  'recorded',
  'fixture',
]

const LABELS: Record<ProviderKind, string> = {
  live: 'Live',
  mock: 'MOCK (simulated, no side effects)',
  recorded: 'RECORDED (played back, no side effects)',
  fixture: 'FIXTURE (test data, not product evidence)',
}

export function providerIdentity(
  kind: ProviderKind,
  id: string,
): ProviderIdentity {
  return { kind, id, label: `${LABELS[kind]}: ${id}` }
}

/** What is wrong with a provider declaration; empty when it is sound. */
export function providerProblems(value: unknown): Array<string> {
  if (typeof value !== 'object' || value === null)
    return ['provider is missing']
  const { kind, id, label } = value as Record<string, unknown>
  const problems: Array<string> = []
  if (!KINDS.includes(kind as ProviderKind))
    problems.push(`provider kind ${String(kind)} is unknown`)
  if (typeof id !== 'string' || id === '')
    problems.push('provider id is missing')
  if (typeof label !== 'string' || label === '')
    problems.push('provider label is missing')
  if (problems.length > 0) return problems
  const text = label as string
  if (kind !== 'live') {
    if (/\blive\b/i.test(text))
      problems.push(`a ${kind as string} provider is labelled as live`)
    if (!text.toUpperCase().startsWith((kind as string).toUpperCase()))
      problems.push(`a ${kind as string} provider's label must say what it is`)
  }
  return problems
}

export interface ExternalAction {
  name: string
  request: unknown
}

/** The one place a provider may act on the outside world. */
export interface ExternalSink {
  send: (action: ExternalAction) => Promise<unknown>
}

/** What was done, and by whom, kept in the recording so playback never repeats it. */
export interface RecordedExternalAction extends ExternalAction {
  schema: 'theorem.studio.external-action/1'
  response: unknown
  provider: ProviderIdentity
  /** False only when a live sink really received it. */
  simulated: boolean
}

export interface ActionProvider {
  identity: ProviderIdentity
  perform: (action: ExternalAction) => Promise<RecordedExternalAction>
}

/**
 * A provider of external actions. Only `live` is given the sink, and only it
 * calls it; a mock, recorded or fixture provider answers from `respond` and
 * its record says so.
 */
export function actionProvider(options: {
  identity: ProviderIdentity
  respond: (action: ExternalAction) => unknown
  sink?: ExternalSink
}): ActionProvider {
  const { identity, respond, sink } = options
  const problems = providerProblems(identity)
  if (problems.length > 0) throw new Error(problems.join('; '))
  if (identity.kind === 'live' && !sink)
    throw new Error('A live provider needs the sink it acts through')
  return {
    identity,
    async perform(action) {
      const live = identity.kind === 'live'
      const response = live ? await sink!.send(action) : respond(action)
      return {
        schema: 'theorem.studio.external-action/1',
        name: action.name,
        request: structuredClone(action.request),
        response,
        provider: identity,
        simulated: !live,
      }
    },
  }
}
