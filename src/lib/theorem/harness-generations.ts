// SOURCING: lib/theorem/passthrough (theoremJson over native /api/generations/v1/* routes; never /mcp)
import { mutate, theorem } from './client'
import { theoremJson } from './passthrough'

export type ProjectionAudience = 'private' | 'public_redacted'

export type FoundingRelease =
  { kind: 'known'; release: string } | { kind: 'unknown' }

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
  'adopted_supersession' | 'candidate_fork' | 'semantic_merge' | 'restoration'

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
  'local_only' | 'hosted_control_plane' | 'external_gpu_worker'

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
  evidence?: CandidateEvidence
  current_evidence?: boolean
  evidence_unavailable?: boolean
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

export type ExperienceConsentGrant = {
  grant_id: string
  experience_ids: readonly string[]
  allowed_purposes: readonly EvolutionPurpose[]
  allowed_localities: readonly DataLocality[]
  revoked_at_unix_ms?: number
}

export type ExperimentRecord = {
  experiment_id: string
  incumbent_ordinal: number
  incumbent_composition_digest: string
  budget_ceiling_units: number
  state: { status: string; reason?: string }
}

export type CandidateEvidence = {
  incumbent_ordinal: number
  receipt: {
    receipt_id: string
    candidate_digest: string
    incumbent_digest: string
    plan_id: string
    plan_digest: string
    observations_digest?: string
    distinct_lineages_evaluated: number
    resolved_pairs: number
    task_family: string
    model_binding_key: string
    incumbent_ci95: readonly [number, number]
    candidate_ci95: readonly [number, number]
    paired_delta_mean: number
    posterior_superiority_prob: number
    cost_change_ratio?: number | null
    missing_cost_observations: number
    hard_gate_failures: readonly string[]
    verdict: { status: string; reason?: string }
    inconclusive_pairs: number
  }
}

type CompositionSnapshot = {
  provider_bindings: Record<string, { provider: string; model_id: string }>
  components: Record<string, { role: string; content_digest: string }>
  config_refs: Record<string, string>
}

type HarnessDetails = {
  identity: HarnessIdentity
  active_composition: CompositionSnapshot
  activation_journal?: {
    lifecycle:
      | {
          state: 'ready'
          generation_ordinal: number
          composition_digest: string
        }
      | {
          state: 'staging' | 'committed_pending_ready'
          desired_ordinal: number
        }
      | {
          state: 'degraded_mismatch'
          effective_ordinal: number | null
          reason: string
        }
  } | null
}

export type HarnessPackage = HarnessPackageSummary & {
  format: string
  format_version: number
  compatibility: { min_release: string; max_release_exclusive?: string | null }
  components: Record<string, unknown>
  config_refs: Record<string, string>
  dependency_lock: Record<string, string>
  public_ancestry: readonly string[]
  neural_privacy_assessment?: unknown
  signature_hex: string
  public_key_hex: string
}

export type PackageExportInput = {
  package_id: string
  version: string
  license: string
  documented_effects: readonly string[]
  supersedes_version?: string
  allowlist: {
    exportable_component_ids: readonly string[]
    exportable_config_keys: readonly string[]
    share_review_approved: boolean
  }
}

export type ReviewedPackage = {
  package: HarnessPackage
  excluded: readonly { key: string; reason: string }[]
}

export type PackageCatalogEntry = {
  package_id: string
  version: string
  content_sha256: string
  publisher_id: string
  superseded_by_version?: string
  package: HarnessPackage
}

export const GENERATIONS_BASE = '/api/generations/v1'

const enc = encodeURIComponent
const harnessPath = (id: string) => `/harnesses/${enc(id)}`

/** Bind each request to the account that opened this workspace. The server
 * still authenticates and owns all read, consent, and compatibility decisions. */
export async function openGenerationsClient() {
  const account = await theorem().session.bootstrap({}, { maxRetries: 0 })
  const headers = {
    'X-Theorem-Expected-Tenant': account.tenantId,
    'X-Theorem-Expected-Principal': account.principalId,
  }
  const read = <T>(path: string) =>
    theoremJson<T>(GENERATIONS_BASE + path, { headers })
  const write = <T>(path: string, body: unknown, intent?: string) =>
    mutate((proof) =>
      theoremJson<T>(GENERATIONS_BASE + path, {
        method: 'POST',
        headers: {
          ...headers,
          ...proof,
          ...(intent ? { 'Idempotency-Key': intent } : {}),
        },
        body,
      }),
    )

  return {
    list: () => read<{ harnesses: HarnessIdentity[] }>('/harnesses'),
    catalog: () =>
      read<{ packages: PackageCatalogEntry[] }>('/packages/catalog'),
    publish: (pkg: HarnessPackage) =>
      write<PackageCatalogEntry>('/packages/catalog', pkg, pkg.content_sha256),
    forHarness(id: string) {
      const path = harnessPath(id)
      return {
        details: () => read<HarnessDetails>(path),
        lineage: () =>
          read<{
            generations: {
              ordinal: number
              adopted_composition_digest: string
            }[]
            compositions_by_digest: Record<string, CompositionSnapshot>
            adoption_receipts_by_id: Record<
              string,
              {
                receipt_id: string
                prior_ordinal: number | null
                new_ordinal: number
                kind: AdoptionKind
                adopted_composition_digest: string
                active_ref_commit_hash: string
              }
            >
          }>(path + '/lineage'),
        evaluation: (receiptId: string) =>
          read<CandidateEvidence>(path + `/evaluations/${enc(receiptId)}`),
        card: (audience: ProjectionAudience) =>
          read<GenesisCard>(`${path}/card?audience=${audience}`),
        experiences: () =>
          read<{
            history: ExperienceRecord[]
            eligibility: ExperienceEligibilitySummary
          }>(path + '/experiences'),
        candidates: () =>
          read<{ candidates: CandidateComparisonSummary[] }>(
            path + '/candidates',
          ),
        consents: () =>
          read<{ grants: ExperienceConsentGrant[] }>(path + '/consents'),
        experiments: () =>
          read<{ experiments: ExperimentRecord[] }>(path + '/experiments'),
        grantConsent: (input: {
          grant_id: string
          experience_ids: readonly string[]
          allowed_purposes: readonly EvolutionPurpose[]
          allowed_localities: readonly DataLocality[]
        }) =>
          write<ExperienceConsentGrant>(
            path + '/consents',
            input,
            input.grant_id,
          ),
        revokeConsent: (grantId: string) =>
          write(path + `/consents/${enc(grantId)}/revoke`, undefined),
        exportPackage: (input: PackageExportInput) =>
          write<ReviewedPackage>('/packages/export', {
            ...input,
            harness_id: id,
          }),
        toggle: (enabled: boolean) =>
          write<HarnessIdentity>(path + '/evolution', { enabled }),
        authorize: (input: ExperimentAuthorizationInput) =>
          write<{ experiment: ExperimentRecord }>(
            path + '/experiments',
            input,
            input.experiment_id,
          ),
        reject: (
          digest: string,
          reason: string,
          receiptRefs: readonly string[],
        ) =>
          write(path + `/candidates/${enc(digest)}/reject`, {
            reason,
            receipt_refs: receiptRefs,
          }),
        adopt: (input: {
          authorization_id: string
          expected_incumbent_ordinal: number
          expected_incumbent_digest: string
          candidate_digest: string
        }) => write(path + '/adopt', input, input.authorization_id),
        restore: (input: {
          authorization_id: string
          expected_incumbent_ordinal: number
          expected_incumbent_digest: string
          restored_from_ordinal: number
          target_composition_digest: string
        }) => write(path + '/restore', input, input.authorization_id),
        install: (pkg: HarnessPackage) =>
          write<{
            import_receipt: {
              activated: boolean
              package_content_sha256: string
              created_candidate_digest: string
            }
          }>(path + '/packages/import', { package: pkg }),
      }
    },
  }
}

export type GenerationsClient = Awaited<
  ReturnType<typeof openGenerationsClient>
>
