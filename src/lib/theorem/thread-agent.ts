// SOURCING: @theoremharness/sdk (`ChatRunMachine`, `ChatContextUse`, `ChatThreadAgent`) + names and catalog lookups for the run facts Theorem serves on a thread.
import type { Theorem } from './client'
import type { ModelOption } from './models'

/** The computer a run executed on. A hosted deployment may have no name. */
export type RunMachine = Theorem.ChatRunMachine

/** How much of the model's context window its last request filled. `window` is absent for unlisted/local models. */
export type ContextUse = Theorem.ChatContextUse

/**
 * What last worked in a thread: its working run, or else its last one. A fact
 * the run did not record is absent.
 */
export type ThreadAgent = Theorem.ChatThreadAgent

/** Optional user-chosen display labels for unnamed machines. */
export type MachineLabels = {
  readonly local?: string
  readonly hosted?: string
}

/** Known ACP / CLI agent runtimes with non-trivial casing or canonical vendor attribution. */
const RUNTIME_META: Readonly<
  Record<string, { readonly name: string; readonly vendor?: string }>
> = {
  claude: { name: 'Claude Code', vendor: 'anthropic' },
  'claude-code': { name: 'Claude Code', vendor: 'anthropic' },
  codex: { name: 'Codex', vendor: 'openai' },
  gemini: { name: 'Gemini CLI', vendor: 'google' },
  'gemini-cli': { name: 'Gemini CLI', vendor: 'google' },
  opencode: { name: 'OpenCode', vendor: 'opencode' },
  cursor: { name: 'Cursor' },
  aider: { name: 'Aider' },
  goose: { name: 'Goose' },
  theorem: { name: 'Theorem' },
}

/**
 * Canonical vendor display names aligned with ModelMark (`components/chat/model-mark.tsx`).
 * Any vendor not listed here is formatted generically from its identifier segments.
 */
export const VENDOR_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  ai21: 'AI21',
  alibaba: 'Alibaba',
  amazon: 'Amazon',
  anthropic: 'Anthropic',
  'arcee-ai': 'Arcee AI',
  aws: 'AWS',
  baidu: 'Baidu',
  bytedance: 'ByteDance',
  'bytedance-seed': 'ByteDance',
  cohere: 'Cohere',
  deepseek: 'DeepSeek',
  google: 'Google',
  inception: 'Inception',
  inflection: 'Inflection',
  liquid: 'Liquid',
  meta: 'Meta',
  'meta-llama': 'Meta',
  microsoft: 'Microsoft',
  minimax: 'MiniMax',
  mistral: 'Mistral',
  mistralai: 'Mistral',
  moonshot: 'Moonshot AI',
  moonshotai: 'Moonshot AI',
  nousresearch: 'Nous Research',
  nvidia: 'NVIDIA',
  openai: 'OpenAI',
  opencode: 'OpenCode',
  openrouter: 'OpenRouter',
  perplexity: 'Perplexity',
  qwen: 'Qwen',
  'stepfun-ai': 'StepFun',
  thudm: 'Z.ai',
  xai: 'xAI',
  'x-ai': 'xAI',
  zai: 'Z.ai',
  'z-ai': 'Z.ai',
}

/** Canonical brand/acronym casing for model name tokens that are not plain Title Case. */
export const MODEL_TOKEN_CASE: Readonly<Record<string, string>> = {
  ai: 'AI',
  deepseek: 'DeepSeek',
  glm: 'GLM',
  gpt: 'GPT',
  minimax: 'MiniMax',
  openai: 'OpenAI',
  qwen: 'Qwen',
  xai: 'xAI',
}

const capitalize = (word: string) =>
  word.slice(0, 1).toUpperCase() + word.slice(1)

export const vendorName = (vendor: string) => {
  const key = vendor.trim().toLowerCase()
  return (
    VENDOR_DISPLAY_NAMES[key] ??
    vendor.split(/[-_]/).filter(Boolean).map(capitalize).join(' ')
  )
}

/** The program's own name, for a run an agent program did. */
export const programName = (runtime: string) => {
  const key = runtime.trim().toLowerCase()
  return RUNTIME_META[key]?.name ?? vendorName(runtime)
}

/**
 * Whose model did the work. A route that carries other makers' models names
 * the maker in the model's id (`deepseek/deepseek-v4`), and that maker is who
 * the person knows the work by. Unknown runtimes without a provider/model are
 * NOT fabricated as a vendor mark.
 */
export function agentVendor(
  agent: ThreadAgent | undefined,
  catalogEntry?: ModelOption,
): string | undefined {
  if (!agent) return undefined
  const slash = agent.model?.indexOf('/') ?? -1
  if (slash > 0) return agent.model!.slice(0, slash).toLowerCase()
  if (catalogEntry?.vendor) return catalogEntry.vendor.toLowerCase()
  if (agent.provider) return agent.provider.toLowerCase()
  if (agent.runtime) {
    const key = agent.runtime.trim().toLowerCase()
    return Object.hasOwn(RUNTIME_META, key)
      ? RUNTIME_META[key]?.vendor
      : undefined
  }
  return undefined
}

/** `<vendor>/<model>`, as the model names elsewhere in the sidebar are read. */
export function agentModelRef(
  agent: ThreadAgent | undefined,
  catalogEntry?: ModelOption,
): string | undefined {
  if (!agent?.model) return undefined
  if (agent.model.includes('/')) return agent.model
  const vendor = agentVendor(agent, catalogEntry)
  return vendor ? `${vendor}/${agent.model}` : agent.model
}

/**
 * Looks up a thread's active/last model in Theorem's live model catalog
 * (`GET /api/chat/v1/models`) so display names, vendors, and context windows
 * come from Theorem's authoritative catalog before falling back to heuristics.
 */
export function catalogModelForAgent(
  agent: ThreadAgent | undefined,
  catalog: readonly ModelOption[] | undefined,
): ModelOption | undefined {
  if (!agent?.model || !catalog?.length) return undefined
  const model = agent.model.trim()
  if (!model) return undefined
  const provider = agent.provider?.trim().toLowerCase()
  const candidates = new Set<string>([model.toLowerCase()])
  if (provider) candidates.add(`${provider}/${model}`.toLowerCase())
  if (model.includes('/')) candidates.add(`openrouter/${model}`.toLowerCase())
  const direct = catalog.find((entry) => candidates.has(entry.ref.toLowerCase()))
  if (direct) return direct
  // Match by trailing model id (e.g. `openrouter/anthropic/claude-sonnet-4.5` vs `claude-sonnet-4.5`).
  const lower = model.toLowerCase()
  const suffix = `/${lower}`
  return catalog.find((entry) => entry.ref.toLowerCase().endsWith(suffix))
}

/** How full the context window is, in whole percent (using catalog fallback window when absent). */
export function contextPercent(
  agent: ThreadAgent | undefined,
  fallbackWindow?: number,
): number | undefined {
  const context = agent?.context
  if (!context) return undefined
  const window =
    context.window && context.window > 0
      ? context.window
      : fallbackWindow && fallbackWindow > 0
        ? fallbackWindow
        : undefined
  if (!window) return undefined
  return Math.min(100, Math.round((context.tokens / window) * 100))
}

function compactTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${m >= 10 ? Math.round(m) : Number(m.toFixed(1))}M`
  }
  if (tokens >= 1_000) {
    const k = tokens / 1_000
    return `${k >= 10 ? Math.round(k) : Number(k.toFixed(1))}K`
  }
  return `${Math.round(tokens)}`
}

/** Human-readable token usage, working even when `window` is unknown (e.g. local/unlisted models). */
export function formatContextTokens(
  context: ContextUse | undefined,
  fallbackWindow?: number,
): string | undefined {
  if (!context || !Number.isFinite(context.tokens) || context.tokens < 0)
    return undefined
  const window =
    context.window && context.window > 0
      ? context.window
      : fallbackWindow && fallbackWindow > 0
        ? fallbackWindow
        : undefined
  if (window) {
    return `${compactTokenCount(context.tokens)} / ${compactTokenCount(window)}`
  }
  return `${compactTokenCount(context.tokens)} tok`
}

export const machineName = (
  machine: RunMachine,
  labels?: MachineLabels,
) => {
  const named = machine.name?.trim()
  if (named) return named
  if (machine.kind === 'hosted')
    return labels?.hosted?.trim() || 'Theorem cloud'
  return labels?.local?.trim() || 'This computer'
}
