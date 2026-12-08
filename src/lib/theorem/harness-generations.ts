// SOURCING: lib/theorem/passthrough (theoremJson over native /api/generations/v1/* routes; never /mcp)
import { theoremJson } from './passthrough'

export type ProjectionAudience = 'private' | 'public_redacted'

export type FoundingRelease =
  | { kind: 'known'; release: string }
  | { kind: 'unknown' }

export type GenesisCohort = {
  cohort_id: string
  founding_release: FoundingRelease
  enrolled_at_unix_ms: number
  migrated_baseline: boolean
}

export type HarnessIdentity = {
  harness_id: string
  tenant_id: string
  deployment_id: string
  owner_principal: string
  genesis_cohort: GenesisCohort
  genesis_composition_digest: string
  public_presentation_id: string
  current_generation_ordinal: number
  current_adopted_composition_digest: string
  active_ref_name: string
  current_platform_release: string
  evolution_enabled: boolean
}

export type AdoptionKind =
  | { kind: 'genesis_enrollment' }
  | { kind: 'baseline_migration' }
  | { kind: 'evolution_adoption' }
  | { kind: 'restoration'; restored_from_ordinal: number }

export type GenesisVisualSpec = {
  seed_hex: string
  palette: [string, string, string, string]
  ring_count: number
  symmetry_order: number
  svg_markup: string
}

export type GenesisCardFront = {
  audience: ProjectionAudience
  presentation_id: string
  private_harness_id?: string | null
  genesis_cohort_id: string
  founding_release_label: string
  platform_release: string
  generation_ordinal: number
  adopted_fingerprint: string
  visual: GenesisVisualSpec
  accessible_summary: string
}

export type LineageNodeKind =
  | {
      kind: 'adopted_generation'
      ordinal: number
      adoption_kind: AdoptionKind
    }
  | {
      kind: 'candidate_branch'
      collapsed: boolean
      selection_status: string
    }

export type LineageGraphNode = {
  node_id: string
  node_kind: LineageNodeKind
  is_current: boolean
  composition_fingerprint: string
  private_label?: string | null
}

export type LineageEdgeKind =
  | 'adopted_supersession'
  | 'candidate_fork'
  | 'semantic_merge'
  | 'restoration'

export type LineageGraphEdge = {
  from_node_id: string
  to_node_id: string
  edge_kind: LineageEdgeKind
}

export type LineageGraphProjection = {
  audience: ProjectionAudience
  current_node_id: string
  nodes: readonly LineageGraphNode[]
  edges: readonly LineageGraphEdge[]
}

export type GenesisCard = {
  front: GenesisCardFront
  lineage: LineageGraphProjection
}

export type ExperienceOutcome =
  | { kind: 'success' }
  | { kind: 'user_corrected'; correction_summary: string }
  | { kind: 'failed'; failure_summary: string }
  | { kind: 'unresolved' }
  | { kind: 'unevaluable' }

export type ExperienceRecord = {
  experience_id: string
  run_id: string
  effective_generation_ordinal: number
  effective_composition_digest: string
  model_binding_key: string
  causal_lineage_id: string
  source_revision: number
  source_digest: string
  outcome: ExperienceOutcome
  learning_opted_out: boolean
  observed_cost_units?: number | null
  observed_duration_ms?: number | null
  recorded_at_unix_ms: number
}

export type ExperienceEligibilitySummary = {
  total_retained_records: number
  distinct_causal_lineages: number
  unknown_outcome_lineages: number
  opted_out_records: number
  eligible_experience_ids: readonly string[]
}

export type EvolutionPurpose =
  | 'local_candidate_discovery'
  | 'hosted_structural_optimization'
  | 'semantic_prompt_optimization'
  | 'neural_adapter_training'

export type DataLocality =
  | 'local_only'
  | 'hosted_control_plane'
  | 'external_gpu_worker'

export type CandidateQualification =
  | { status: 'unevaluated' }
  | { status: 'qualified'; evaluation_receipt_id: string }
  | { status: 'inconclusive'; evaluation_receipt_id: string; reason: string }
  | { status: 'failed'; evaluation_receipt_id: string; reason: string }

export type CandidateSelectionState =
  | { status: 'selectable' }
  | { status: 'adopted'; generation_ordinal: number }
  | { status: 'rejected'; reason: string; receipt_refs: readonly string[] }
  | { status: 'archived'; reason: string }

export type CandidateComparisonSummary = {
  candidate_digest: string
  parent_composition_digests: readonly string[]
  qualification: CandidateQualification
  selection_state: CandidateSelectionState
  private_label?: string | null
  paired_delta_mean?: number | null
  posterior_superiority_prob?: number | null
  candidate_ci95?: readonly [number, number] | null
  hard_gate_failures?: readonly string[]
  inconclusive_pairs?: number
  missing_cost_observations?: number
  model_binding_key?: string
  diff_summary?: readonly string[]
}

export type ExperimentAuthorizationInput = {
  experiment_id: string
  objective_id: string
  goal_description: string
  constraints: readonly string[]
  permitted_component_roles: readonly string[]
  selected_experience_ids: readonly string[]
  consent_grant_id: string
  requested_purpose: EvolutionPurpose
  requested_locality: DataLocality
  max_budget_units: number
  target_model_binding_key: string
  task_family: string
  evaluator_pin: string
  optimizer_pin: string
}

export type PublicEvaluationSummary = {
  task_family: string
  evaluated_model_binding: string
  independent_pairs_evaluated: number
  verdict_summary: string
  known_limitations: readonly string[]
}

export type HarnessPackageSummary = {
  package_id: string
  version: string
  publisher_id: string
  parent_package_digest?: string | null
  supersedes_version?: string | null
  license: string
  declared_capabilities: readonly string[]
  documented_effects: readonly string[]
  evaluation_summary: PublicEvaluationSummary
  content_sha256: string
}

export const GENERATIONS_BASE = '/api/generations/v1'

const enc = (value: string) => encodeURIComponent(value)

export function fetchGenesisCard(
  harnessId: string,
  audience: ProjectionAudience,
): Promise<GenesisCard> {
  return theoremJson<GenesisCard>(
    `${GENERATIONS_BASE}/harnesses/${enc(harnessId)}/card?audience=${encodeURIComponent(audience)}`,
  )
}

export function fetchExperiences(harnessId: string): Promise<{
  history: readonly ExperienceRecord[]
  summary: ExperienceEligibilitySummary
}> {
  return theoremJson(
    `${GENERATIONS_BASE}/harnesses/${enc(harnessId)}/experiences`,
  )
}

export function toggleEvolution(
  harnessId: string,
  enabled: boolean,
  headers: Record<string, string>,
): Promise<{ identity: HarnessIdentity }> {
  return theoremJson(
    `${GENERATIONS_BASE}/harnesses/${enc(harnessId)}/evolution`,
    {
      method: 'POST',
      headers,
      body: { enabled },
    },
  )
}

export function authorizeExperiment(
  harnessId: string,
  input: ExperimentAuthorizationInput,
  headers: Record<string, string>,
): Promise<unknown> {
  return theoremJson(
    `${GENERATIONS_BASE}/harnesses/${enc(harnessId)}/experiments`,
    {
      method: 'POST',
      headers,
      body: input,
    },
  )
}

export function rejectCandidate(
  harnessId: string,
  candidateDigest: string,
  reason: string,
  receiptRefs: readonly string[],
  headers: Record<string, string>,
): Promise<unknown> {
  return theoremJson(
    `${GENERATIONS_BASE}/harnesses/${enc(harnessId)}/candidates/${enc(candidateDigest)}/reject`,
    {
      method: 'POST',
      headers,
      body: { reason, receipt_refs: receiptRefs },
    },
  )
}

export function adoptCandidate(
  harnessId: string,
  payload: {
    authorization_id: string
    expected_incumbent_ordinal: number
    expected_incumbent_digest: string
    candidate_digest: string
    authority_receipt_ref: string
    validation_context: Record<string, unknown>
  },
  headers: Record<string, string>,
): Promise<unknown> {
  return theoremJson(
    `${GENERATIONS_BASE}/harnesses/${enc(harnessId)}/adopt`,
    {
      method: 'POST',
      headers,
      body: payload,
    },
  )
}

export function restoreGeneration(
  harnessId: string,
  payload: {
    authorization_id: string
    expected_incumbent_ordinal: number
    expected_incumbent_digest: string
    restored_from_ordinal: number
    target_composition_digest: string
    authority_receipt_ref: string
    validation_context: Record<string, unknown>
  },
  headers: Record<string, string>,
): Promise<unknown> {
  return theoremJson(
    `${GENERATIONS_BASE}/harnesses/${enc(harnessId)}/restore`,
    {
      method: 'POST',
      headers,
      body: payload,
    },
  )
}

export function fetchPackageCatalog(): Promise<{
  entries: readonly { package: HarnessPackageSummary }[]
}> {
  return theoremJson(`${GENERATIONS_BASE}/packages/catalog`)
}

export function importHarnessPackage(
  harnessId: string,
  pkg: HarnessPackageSummary,
  validationContext: Record<string, unknown>,
  headers: Record<string, string>,
): Promise<unknown> {
  return theoremJson(
    `${GENERATIONS_BASE}/harnesses/${enc(harnessId)}/packages/import`,
    {
      method: 'POST',
      headers,
      body: { package: pkg, validation_context: validationContext },
    },
  )
}
