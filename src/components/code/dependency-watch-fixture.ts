// SOURCING: none — deterministic owner answers for the prepared-intelligence stories and tests: the JSON the dependency-watch owner's `dependencyWatch(topicId)` read returns (rustyred api `DependencyWatchView`, snake_case as serialized), and the GraphQL refusal it gives for a denied scope. Invented sources; the shapes are the owner's.
import type { PreparedIntelligence } from '@/components/code/prepared-evidence'
import { WORKSPACE } from '@/components/workbench/fixtures'
import {
  WATCH_NOT_IN_SCOPE,
  parseWatchView,
} from '@/lib/workbench/search/maintained'
import type { WatchRead } from '@/lib/workbench/search/maintained'

export const WATCH_TOPIC = 'deps-serde'
/** The workspace file the watch is bound to; the story's fixture host holds it. */
export const WATCH_PATH = 'Cargo.toml'

const BASIS_A =
  'b1a5e0c0ffee5eed0123456789abcdef0123456789abcdef0123456789abcdef'
const BASIS_B =
  'c2d6f1d1aaaa6fee1234567890abcdef1234567890abcdef1234567890abcdef'
const COMMITTED_AT = 1_796_500_000_000
const FETCHED_AT = 1_796_499_000_000

const rows = [
  {
    item_id: 'topic_state:serde-1-0-221',
    source_url: 'https://github.com/serde-rs/serde/releases/tag/v1.0.221',
    content_hash: 'sha256:5e1a0221',
    fetch_receipt: 'fetch:7f3a9c21d04e',
    fetched_at_ms: FETCHED_AT,
    kept: true,
    produced_by: 'watch-invocation:9a0c',
  },
  {
    item_id: 'topic_state:serde-json-1-0-140',
    source_url: 'https://github.com/serde-rs/json/releases/tag/v1.0.140',
    content_hash: 'sha256:6b2c0140',
    fetch_receipt: 'fetch:81bd0e5577aa',
    fetched_at_ms: FETCHED_AT,
    kept: true,
    produced_by: 'watch-invocation:9a0c',
  },
]

const receipt = (generation: number, explicit: boolean, basis: string) => ({
  receipt_id: `dependency_watch_receipt:${basis.slice(0, 10)}`,
  tenant_slug: 'story-account',
  topic_id: WATCH_TOPIC,
  object_ref: { kind: 'file', workspaceId: WORKSPACE, path: WATCH_PATH },
  generation,
  explicit,
  input_basis: {
    fingerprint: basis,
    spec_hash: 'spec:4c1d',
    engine: {
      backend: 'lotus',
      revision: 'aa81339c813e828bc2e4f51d4209a853c81ce7a2',
      adapter_sha256: 'adapter:0b9e',
    },
    rows: [],
  },
  sources: rows.map(({ kept: _k, produced_by: _p, ...source }) => source),
  rows: { evaluated: 3, current: 2, reused: 1, computed: 2 },
  worker: {
    dispatched: true,
    model: {
      provider: 'openrouter',
      model_id: 'deepseek/deepseek-v4-flash-0731',
      resolved: 'openrouter/deepseek/deepseek-v4-flash-0731',
    },
    usage: {
      calls: 2,
      unsettled_calls: 0,
      prompt_tokens: 1840,
      completion_tokens: 12,
      provider_calls_dispatched: 2,
      replayed_from_attempt_store: false,
    },
  },
  committed_at_ms: COMMITTED_AT,
})

const view = (status: 'current' | 'stale', liveBasis: string) => ({
  tenant: 'story-account',
  topic_id: WATCH_TOPIC,
  object_ref: { kind: 'file', workspaceId: WORKSPACE, path: WATCH_PATH },
  operator: 'semantic_filter',
  status,
  live_basis: liveBasis,
  live_error: null,
  state: {
    generation: 4,
    desired_basis: liveBasis,
    committed_basis: BASIS_A,
    phase: status === 'current' ? 'committed' : 'idle',
    pending_since_ms: null,
    committed_at_ms: COMMITTED_AT,
    last_failure: null,
  },
  result: { basis: BASIS_A, evaluated: 3, rows },
  receipt: receipt(4, false, BASIS_A),
  history: [
    {
      id: 'dependency_watch_history:04',
      outcome: 'committed',
      generation: 4,
      basis: BASIS_A,
      recorded_at_ms: COMMITTED_AT,
    },
  ],
})

/** The committed result answers the current inputs. */
export const FRESH_WATCH = view('current', BASIS_A)
/** A source changed after the result was committed: the live basis moved on. */
export const STALE_WATCH = view('stale', BASIS_B)

/** What the owner answers to an explicit run on the stale watch: a new commit, its receipt explicit. */
export const RUN_ANSWER = {
  stage: { outcome: 'run' },
  commit: {
    outcome: 'committed',
    receipt_id: `dependency_watch_receipt:${BASIS_B.slice(0, 10)}`,
    history_id: 'dependency_watch_history:05',
  },
  view: {
    ...view('current', BASIS_B),
    state: {
      ...view('current', BASIS_B).state,
      generation: 5,
      committed_basis: BASIS_B,
    },
    result: { basis: BASIS_B, evaluated: 3, rows },
    receipt: receipt(5, true, BASIS_B),
  },
}

/** The GraphQL error message a denied scope (or an unknown topic) reads as. */
export const REFUSAL_MESSAGE = 'dependency_watch_not_in_scope'

/** `none`: no watch is bound to the workspace, as for a story that is not about prepared evidence. */
export type FixtureWatch = 'fresh' | 'stale' | 'refused' | 'none'

const refusal = (topicId: string): Extract<WatchRead, { type: 'refused' }> => ({
  type: 'refused',
  topicId,
  code: WATCH_NOT_IN_SCOPE,
  reason:
    'Not in scope: this account may not read this watch, or there is no such watch. Nothing about it is shown.',
})

/**
 * The owner as the stories and tests see it: one watch, in the state named, and the owner's answer to an explicit
 * run (a stale watch runs and commits; a current one is a no-op, as `stage_dependency_watch` decides; a refused one
 * is refused again). `runs` counts the explicit runs asked for.
 */
export function fixtureIntelligence(
  watch: FixtureWatch,
): PreparedIntelligence & { runs: () => number } {
  let runs = 0
  return {
    runs: () => runs,
    explicit: () => (watch === 'refused' ? [WATCH_TOPIC] : []),
    readWatches: async () =>
      watch === 'none'
        ? []
        : watch === 'refused'
        ? [refusal(WATCH_TOPIC)]
        : [
            {
              type: 'view',
              view: parseWatchView(
                watch === 'fresh' ? FRESH_WATCH : STALE_WATCH,
              ),
            },
          ],
    runWatch: async (topicId) => {
      runs += 1
      if (watch === 'refused' || watch === 'none') return refusal(topicId)
      if (watch === 'fresh')
        return {
          type: 'ran',
          stage: 'no_op',
          view: parseWatchView(FRESH_WATCH),
        }
      return {
        type: 'ran',
        stage: RUN_ANSWER.stage.outcome,
        commit: RUN_ANSWER.commit.outcome,
        view: parseWatchView(RUN_ANSWER.view),
      }
    },
  }
}
