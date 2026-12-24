// SOURCING: none: names for the run facts Theorem serves on a thread (`agent` in lib/theorem/organization).

/** The computer a run executed on. A hosted deployment may have no name. */
export type RunMachine = { kind: 'local' | 'hosted'; name?: string }

/**
 * What last worked in a thread: its working run, or else its last one. A fact
 * the run did not record is absent.
 */
export type ThreadAgent = {
  /** The agent program that did the work. Absent when Theorem's own loop did. */
  runtime?: string
  provider?: string
  model?: string
  effort?: string
  /** How much of the model's context window its last request filled. */
  context?: { tokens: number; window: number }
  machine?: RunMachine
}

const PROGRAMS: Readonly<Record<string, { name: string; vendor: string }>> = {
  claude: { name: 'Claude Code', vendor: 'anthropic' },
  codex: { name: 'Codex', vendor: 'openai' },
  gemini: { name: 'Gemini CLI', vendor: 'google' },
  opencode: { name: 'OpenCode', vendor: 'opencode' },
}

const VENDORS: Readonly<Record<string, string>> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  deepseek: 'DeepSeek',
  qwen: 'Qwen',
  alibaba: 'Alibaba',
  mistral: 'Mistral',
  mistralai: 'Mistral',
  meta: 'Meta',
  'meta-llama': 'Meta',
  moonshot: 'Moonshot AI',
  moonshotai: 'Moonshot AI',
  minimax: 'MiniMax',
  nvidia: 'NVIDIA',
  openrouter: 'OpenRouter',
  opencode: 'OpenCode',
  xai: 'xAI',
  'x-ai': 'xAI',
  zai: 'Z.ai',
  'z-ai': 'Z.ai',
}

const capitalize = (word: string) => word.slice(0, 1).toUpperCase() + word.slice(1)

export const vendorName = (vendor: string) =>
  VENDORS[vendor] ??
  vendor.split(/[-_]/).filter(Boolean).map(capitalize).join(' ')

/** The program's own name, for a run an agent program did. */
export const programName = (runtime: string) =>
  PROGRAMS[runtime]?.name ?? vendorName(runtime)

/**
 * Whose model did the work. A route that carries other makers' models names
 * the maker in the model's id (`deepseek/deepseek-v4`), and that maker is who
 * the person knows the work by.
 */
export function agentVendor(agent: ThreadAgent | undefined): string | undefined {
  if (!agent) return undefined
  const slash = agent.model?.indexOf('/') ?? -1
  if (slash > 0) return agent.model!.slice(0, slash).toLowerCase()
  if (agent.provider) return agent.provider.toLowerCase()
  return agent.runtime ? (PROGRAMS[agent.runtime]?.vendor ?? agent.runtime) : undefined
}

/** `<vendor>/<model>`, as the model names elsewhere in the sidebar are read. */
export function agentModelRef(agent: ThreadAgent | undefined): string | undefined {
  if (!agent?.model) return undefined
  if (agent.model.includes('/')) return agent.model
  const vendor = agentVendor(agent)
  return vendor ? `${vendor}/${agent.model}` : agent.model
}

/** How full the context window is, in whole percent. */
export function contextPercent(agent: ThreadAgent | undefined): number | undefined {
  const context = agent?.context
  if (!context || context.window <= 0) return undefined
  return Math.min(100, Math.round((context.tokens / context.window) * 100))
}

export const machineName = (machine: RunMachine) =>
  machine.name ?? (machine.kind === 'hosted' ? 'Theorem cloud' : 'This computer')
