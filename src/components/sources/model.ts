// SOURCING: SPEC-THEOREM-MEMORY-AND-DISCOVERY-1.0 §1, §2, §3.5 and api-contract.md §2, §5 — pure domain logic for Sources setup, local-only transport guard, stage summaries, and lifecycle control outcomes
import type {
  ProcessingMode,
  SourceAdapterView,
  SourceControlCommand,
  SourceControlResponse,
  SourceGrants,
  SourceListFilter,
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
      'Selected coding tools, repositories, sessions, authored instructions, edits, and test results. Learn engineering practices and project context.',
    leavesOut:
      'General chat archives, personal connectors, and a general life profile. Mixed personal material is flagged for exclusion and unrelated personal inferences are withheld.',
    defaultPurposes: ['coding_context', 'engineering_practices'],
  },
  {
    preset: 'full_history',
    title: 'Bring my full history',
    permits:
      'Selected coding and general chat archives, files, and available personal sources, showing each proposed account, device, time window, purpose, and destination.',
    leavesOut:
      'Unselected sources, inaccessible data, future connections, and background collection without consent.',
    defaultPurposes: ['personal_memory', 'crm_proposals', 'coding_context'],
  },
  {
    preset: 'start_fresh',
    title: 'Start fresh',
    permits:
      'Normal use with your chosen memory settings. Sources remains available whenever you want to bring history in later.',
    leavesOut: 'Historical collection.',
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
}

export const describeLocation = (location: string): string =>
  LOCATION_WORDS[location] ?? location

export function parsePreset(value: unknown): StartingPreset | undefined {
  return STARTING_CHOICES.find((choice) => choice.preset === value)?.preset
}

export const DEFAULT_GRANTS: SourceGrants = {
  partitions: ['default'],
  purposes: ['coding_context'],
  allowRawStorage: false,
  allowServerStorage: false,
  allowCrossDeviceSync: false,
  allowRemoteModel: false,
  allowTraining: false,
}

export type TransportRecoveryOption =
  | 'pair_device'
  | 'wait_for_local'
  | 'opt_in_hosted'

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
      'Selected browser files remain local; bytes are not stored on Theorem servers unless explicitly enabled.',
    analysis:
      'Analysis runs on your local processor only. Remote models are never used silently.',
  },
  paired_device: {
    storage:
      'Source bytes stay on your paired local device embedded store.',
    analysis:
      'Extraction and indexing run on your paired local device. No remote fallback is permitted.',
  },
  hosted_opt_in: {
    storage:
      'Selected bytes are uploaded to your owner-scoped hosted Theorem workspace storage.',
    analysis:
      'Extraction runs in the hosted workspace; remote model inference runs only if separately checked below.',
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
      message: 'Transfer is blocked by the active transport boundary.',
    }
  }
  const isHostedPreview = input.preview.processingLocation === 'hosted'
  if (input.mode !== 'hosted_opt_in' && isHostedPreview) {
    return {
      blocked: true,
      message:
        'Refused: local-only and paired-device modes cannot connect a hosted processing preview.',
    }
  }
  if (isHostedPreview && !input.preview.remoteProcessingDisclosed) {
    return {
      blocked: true,
      message:
        'Refused: remote processing location was not disclosed in the preview.',
    }
  }
  return { blocked: false }
}

export function parseSourcesFilter(
  search: Record<string, unknown>,
): SourceListFilter {
  const pick = (key: string) => {
    const raw = search[key]
    return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined
  }
  const personId = pick('personId')
  const projectId = pick('projectId')
  const accountRef = pick('accountRef')
  return {
    ...(personId ? { personId } : {}),
    ...(projectId ? { projectId } : {}),
    ...(accountRef ? { accountRef } : {}),
  }
}

export interface StageCountDisplay {
  readonly key: keyof SourceStageCounts
  readonly label: string
  readonly value: number
}

const STAGE_LABELS: ReadonlyArray<readonly [keyof SourceStageCounts, string]> = [
  ['read', 'Read'],
  ['filed', 'Filed'],
  ['searchable', 'Searchable'],
  ['hypothesesPending', 'Hypotheses pending'],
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
  pause: 'Source paused. New reads and pending analysis stopped.',
  resume: 'Source resumed within its active grant.',
  stop_using: 'Access denied immediately for raw and derived context.',
  disconnect: 'Credentials cleared and source disconnected.',
}

function summarizeControlAction(
  command: SourceControlCommand,
  response: SourceControlResponse,
): string {
  const fixed = COMMAND_SUMMARY[command]
  if (fixed) return fixed
  if (command === 'remove_imported_data') {
    return response.erasureScheduled
      ? 'Erasure scheduled for imported data and derivatives.'
      : 'Imported contributions removed.'
  }
  return `Source updated (${response.connection.status}).`
}

function summarizeReplicaStatus(
  replica: NonNullable<SourceControlResponse['replicaStatus']>,
): string {
  const backupNote =
    replica.pendingBackups === 1
      ? '1 backup pending expiry'
      : `${replica.pendingBackups} backups pending expiry`
  const local = replica.localCleared ? 'cleared' : 'pending'
  const deriv = replica.derivativesCleared ? 'cleared' : 'pending'
  return `Replicas: local ${local}, derivatives ${deriv}, ${backupNote}.`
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
  if (response.replicaStatus) {
    parts.push(summarizeReplicaStatus(response.replicaStatus))
  }
  return parts.join(' ')
}
