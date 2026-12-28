// SOURCING: SPEC-THEOREM-MEMORY-AND-DISCOVERY-1.0 §1, §2, §3.5 and api-contract.md §2, §5 — pure domain logic for Sources setup, local-only transport guard, stage summaries, and lifecycle control outcomes
import type {
  ProcessingMode,
  SourceAdapterView,
  SourceControlCommand,
  SourceControlResponse,
  SourceGrants,
  SourceStageCounts,
  StartingPreset,
} from '@/lib/theorem/memory'

export interface StartingChoiceMeta {
  readonly preset: StartingPreset
  readonly title: string
  readonly permits: string
  readonly leavesOut: string
  readonly defaultPurposes: readonly string[]
}

export const STARTING_CHOICES: readonly StartingChoiceMeta[] = [
  {
    preset: 'coding_history',
    title: 'Bring my coding history',
    permits:
      'Coding tools, repositories, sessions, your instructions, edits and test results, to learn how you build.',
    leavesOut:
      'General chats and a profile of your life. Before connecting you can leave out any listed session; personal material is marked where it could be checked.',
    defaultPurposes: ['coding_context', 'engineering_practices'],
  },
  {
    preset: 'full_history',
    title: 'Bring my full history',
    permits:
      'Coding and chat archives, files and other sources you pick, each shown with its account, device, dates and where it goes.',
    leavesOut:
      'Anything you do not pick, and anything collected without asking.',
    defaultPurposes: ['personal_memory', 'crm_proposals', 'coding_context'],
  },
  {
    preset: 'start_fresh',
    title: 'Start fresh',
    permits:
      'Normal chat with your memory settings. Add history later from Sources.',
    leavesOut: 'Your past history.',
    defaultPurposes: ['normal_use'],
  },
] as const

/** The sources a starting choice may draw on, out of the ones this server offers. */
export function adaptersForPreset(
  preset: StartingPreset,
  adapters: readonly SourceAdapterView[],
): SourceAdapterView[] {
  if (preset === 'start_fresh') return []
  return preset === 'coding_history'
    ? adapters.filter((adapter) => adapter.kind === 'coding')
    : [...adapters]
}

/** Folders typed one after another, separated by commas or new lines. */
export function parseRoots(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((root) => root.trim())
    .filter(Boolean)
}

const LOCATION_WORDS: Readonly<Record<string, string>> = {
  local: 'This computer',
  paired_device: 'Paired device',
  hosted: 'Hosted workspace',
  local_embedded: 'On this computer',
  hosted_encrypted: 'Encrypted in your workspace',
}

export const describeLocation = (location: string): string =>
  LOCATION_WORDS[location] ?? location

/** The server's placeholder for an account nobody named: `default:{adapter}`. */
export const namedAccount = (accountRef?: string): string | undefined =>
  accountRef?.startsWith('default:') ? undefined : accountRef

export const describeAccount = (accountRef?: string): string =>
  namedAccount(accountRef) ?? 'Not named'

/** Said when the server sent no sentence for a source's error. */
export const SOURCE_TROUBLE = 'Something went wrong with this source.'

/** A source as it is called: its kind, and whose it is when that was said. */
export const describeSource = (label: string, accountRef?: string): string =>
  namedAccount(accountRef) ? `${label} (${accountRef})` : label

/** Sources that cannot be used, gathered under the reason they share. */
export function unavailableByReason(
  adapters: readonly SourceAdapterView[],
): Array<{ reason: string; labels: string }> {
  const gathered = new Map<string, string[]>()
  for (const adapter of adapters) {
    if (adapter.available || !adapter.unavailableReason) continue
    const labels = gathered.get(adapter.unavailableReason) ?? []
    gathered.set(adapter.unavailableReason, [...labels, adapter.label])
  }
  return [...gathered].map(([reason, labels]) => ({
    reason,
    labels: labels.join(', '),
  }))
}

export function parsePreset(value: unknown): StartingPreset | undefined {
  return STARTING_CHOICES.find((choice) => choice.preset === value)?.preset
}

export const DEFAULT_GRANTS: SourceGrants = {
  partitions: [],
  purposes: ['coding_context'],
  allowRawStorage: false,
  allowServerStorage: false,
  allowCrossDeviceSync: false,
  allowRemoteModel: false,
  allowTraining: false,
}

export type TransportRecoveryOption =
  'pair_device' | 'wait_for_local' | 'opt_in_hosted'

export interface TransportGuardInput {
  mode: ProcessingMode
  hasPairedDevice: boolean
  localProcessorAvailable: boolean
  grants: SourceGrants
}

export interface TransportGuardResult {
  readonly blocked: boolean
  readonly reason?:
    | 'local_processor_unavailable'
    | 'paired_device_required'
    | 'server_storage_permission_required'
  readonly allowSilentRemoteFallback: false
  readonly storageDisclosure: string
  readonly analysisDisclosure: string
  readonly recoveryOptions: readonly TransportRecoveryOption[]
}

const MODE_DISCLOSURE: Record<
  ProcessingMode,
  { storage: string; analysis: string }
> = {
  local_only: {
    storage:
      'On this computer. Nothing goes to a Theorem server unless you turn that on.',
    analysis: 'This computer. No outside model is used.',
  },
  paired_device: {
    storage: 'On your paired local device.',
    analysis: 'Your paired local device. It never falls back to the server.',
  },
  hosted_opt_in: {
    storage: 'In your workspace on the server.',
    analysis:
      'Your workspace. An outside model is used only if you allow it below.',
  },
}

/**
 * Evaluates whether a source transfer/preview can proceed under the chosen
 * transport mode. Never permits silent remote fallback on local paths.
 */
export function resolveTransportGuard(
  input: TransportGuardInput,
): TransportGuardResult {
  const disclosure = MODE_DISCLOSURE[input.mode]
  const base = {
    allowSilentRemoteFallback: false as const,
    storageDisclosure: disclosure.storage,
    analysisDisclosure: disclosure.analysis,
  }
  if (input.mode === 'paired_device' && !input.hasPairedDevice) {
    return {
      ...base,
      blocked: true,
      reason: 'paired_device_required',
      recoveryOptions: ['pair_device', 'wait_for_local', 'opt_in_hosted'],
    }
  }
  if (input.mode !== 'hosted_opt_in' && !input.localProcessorAvailable) {
    return {
      ...base,
      blocked: true,
      reason: 'local_processor_unavailable',
      recoveryOptions: ['pair_device', 'wait_for_local', 'opt_in_hosted'],
    }
  }
  if (input.mode === 'hosted_opt_in' && !input.grants.allowServerStorage) {
    return {
      ...base,
      blocked: true,
      reason: 'server_storage_permission_required',
      recoveryOptions: [],
    }
  }
  return { ...base, blocked: false, recoveryOptions: [] }
}

/** Remote model inference is strictly forbidden on local-only and paired-device paths (SPEC §2, M14). */
export function effectiveAllowRemoteModel(
  mode: ProcessingMode,
  grants: Pick<SourceGrants, 'allowRemoteModel'>,
): boolean {
  return mode === 'hosted_opt_in' && grants.allowRemoteModel === true
}

export interface ConnectGuardResult {
  readonly blocked: boolean
  readonly message?: string
}

/** Enforces transport and disclosure invariants before connecting a previewed source. */
export function validateConnectGuard(input: {
  mode: ProcessingMode
  guard: Pick<TransportGuardResult, 'blocked'>
  preview: {
    processingLocation: string
    remoteProcessingDisclosed: boolean
  }
}): ConnectGuardResult {
  if (input.guard.blocked) {
    return {
      blocked: true,
      message: 'Choose where to read it first.',
    }
  }
  const isHostedPreview = input.preview.processingLocation === 'hosted'
  if (input.mode !== 'hosted_opt_in' && isHostedPreview) {
    return {
      blocked: true,
      message:
        'This preview would be read on the server, which you did not choose.',
    }
  }
  if (isHostedPreview && !input.preview.remoteProcessingDisclosed) {
    return {
      blocked: true,
      message:
        'The preview did not say where it would be processed, so it was not connected.',
    }
  }
  return { blocked: false }
}

export interface StageCountDisplay {
  readonly key: keyof SourceStageCounts
  readonly label: string
  readonly value: number
}

const STAGE_LABELS: ReadonlyArray<readonly [keyof SourceStageCounts, string]> =
  [
    ['read', 'Read'],
    ['filed', 'Filed'],
    ['searchable', 'Searchable'],
    ['hypothesesPending', 'To review'],
    ['applied', 'Applied'],
    ['held', 'Held'],
    ['duplicate', 'Duplicate'],
    ['excluded', 'Excluded'],
    ['quarantined', 'Quarantined'],
    ['failed', 'Failed'],
  ]

export function formatStageCounts(
  counts: SourceStageCounts,
): StageCountDisplay[] {
  return STAGE_LABELS.map(([key, label]) => ({
    key,
    label,
    value: counts[key],
  }))
}

const COMMAND_SUMMARY: Partial<Record<SourceControlCommand, string>> = {
  pause: 'Paused. Nothing new is read.',
  resume: 'Reading again.',
  stop_using: 'Theorem has stopped using it and anything derived from it.',
  disconnect: 'Disconnected. Its sign-in details are removed.',
}

function summarizeControlAction(
  command: SourceControlCommand,
  response: SourceControlResponse,
): string {
  const fixed = COMMAND_SUMMARY[command]
  if (fixed) return fixed
  if (command === 'remove_imported_data') {
    return response.erasureScheduled
      ? 'The imported data and what came from it will be removed.'
      : 'The imported data was removed.'
  }
  return `Source updated (${response.connection.status}).`
}

function summarizeReplicaStatus(
  replica: NonNullable<SourceControlResponse['replicaStatus']>,
): string {
  const local = replica.localCleared
    ? 'Cleared here.'
    : 'Still being cleared here.'
  const derived = replica.derivativesCleared
    ? 'Derived items cleared.'
    : 'Derived items still being cleared.'
  return `${local} ${derived} ${describeBackups(replica.pendingBackups)}`
}

/** A count nobody has taken is said to be unknown, never zero. */
export function describeBackups(pending: number | undefined): string {
  if (pending === undefined)
    return 'How many backups still hold it is not known.'
  return pending === 1
    ? '1 backup expires later.'
    : `${pending} backups expire later.`
}

export function describeControlOutcome(
  command: SourceControlCommand,
  response: SourceControlResponse,
): string {
  const parts = [summarizeControlAction(command, response)]
  const surviving = response.survivingIndependentRecords?.length
  if (surviving) {
    parts.push(
      surviving === 1
        ? '1 record supported by another source remains.'
        : `${surviving} records supported by another source remain.`,
    )
  }
  // Whether anything is being erased decides what is said of clearing: flags
  // that say "not cleared" on a command that erases nothing mean nothing.
  const erases = command === 'remove_imported_data' || response.erasureScheduled
  if (command === 'disconnect' && !erases) parts.push('History retained.')
  if (erases && response.replicaStatus) {
    parts.push(summarizeReplicaStatus(response.replicaStatus))
  }
  return parts.join(' ')
}
