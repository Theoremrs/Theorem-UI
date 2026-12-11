// SOURCING: bun:test + test/blocks/render (happy-dom React mount) covering HG-A33, HG-A34, HG-A44, HG-A45, HG-A47, HG-P08
import { act } from 'react'
import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, click, render } from '../../../test/blocks/render'
import type {
  CandidateComparisonSummary,
  ExperienceEligibilitySummary,
  ExperienceRecord,
  ExperimentAuthorizationInput,
  GenesisCard,
  HarnessIdentity,
  HarnessPackageSummary,
} from '@/lib/theorem/harness-generations'
import { EvolutionWorkspace } from './evolution-workspace'
import { GenesisCardView } from './genesis-card'
import { HarnessCatalogView } from './harness-catalog'

afterEach(cleanup)

const SAMPLE_IDENTITY: HarnessIdentity = {
  harness_id: 'hrn_private_internal_999',
  tenant_id: 'tenant-alice',
  deployment_id: 'deploy-mac-secret',
  owner_principal: 'Travis-Gilbert',
  genesis_cohort: {
    cohort_id: 'genesis-1.0.0',
    founding_release: { kind: 'known', release: '1.0.0' },
    enrolled_at_unix_ms: 1760000000000,
    migrated_baseline: false,
  },
  genesis_composition_digest: 'sha256:base111',
  public_presentation_id: 'genpub-safe-777',
  current_generation_ordinal: 2,
  current_adopted_composition_digest: 'sha256:gen222',
  active_ref_name: 'harness/tenant-alice/hrn_private_internal_999/active',
  current_platform_release: '1.3.0',
  evolution_enabled: true,
}

const PRIVATE_CARD: GenesisCard = {
  front: {
    audience: 'private',
    presentation_id: 'genpub-safe-777',
    private_harness_id: 'hrn_private_internal_999',
    genesis_cohort_id: 'genesis-1.0.0',
    founding_release_label: '1.0.0',
    platform_release: '1.3.0',
    generation_ordinal: 2,
    adopted_fingerprint: 'a1b2c3d4e5f6',
    visual: {
      seed_hex: 'abcdef0123456789',
      palette: ['#1a1824', '#c06a50', '#708090', '#d8c4a0'],
      ring_count: 5,
      symmetry_order: 8,
      svg_markup:
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><text>genesis-1.0.0 · GEN 2</text></svg>',
    },
    accessible_summary:
      'Theorem Harness genpub-safe-777 | Cohort genesis-1.0.0 | Personal Generation 2 | Platform Release 1.3.0',
  },
  lineage: {
    audience: 'private',
    current_node_id: 'gen:2:a1b2c3d4e5f6',
    nodes: [
      {
        node_id: 'gen:1:000000000001',
        node_kind: {
          kind: 'adopted_generation',
          ordinal: 1,
          adoption_kind: { kind: 'genesis_enrollment' },
        },
        is_current: false,
        composition_fingerprint: '000000000001',
      },
      {
        node_id: 'gen:2:a1b2c3d4e5f6',
        node_kind: {
          kind: 'adopted_generation',
          ordinal: 2,
          adoption_kind: { kind: 'evolution_adoption' },
        },
        is_current: true,
        composition_fingerprint: 'a1b2c3d4e5f6',
      },
      {
        node_id: 'cand:rej999',
        node_kind: {
          kind: 'candidate_branch',
          collapsed: true,
          selection_status: 'rejected',
        },
        is_current: false,
        composition_fingerprint: 'deadbeef0000',
        private_label: '/Users/alice/secret-branch',
      },
    ],
    edges: [
      {
        from_node_id: 'gen:1:000000000001',
        to_node_id: 'gen:2:a1b2c3d4e5f6',
        edge_kind: 'adopted_supersession',
      },
      {
        from_node_id: 'gen:1:000000000001',
        to_node_id: 'cand:rej999',
        edge_kind: 'candidate_fork',
      },
    ],
  },
}

const PUBLIC_CARD: GenesisCard = {
  front: {
    ...PRIVATE_CARD.front,
    audience: 'public_redacted',
    private_harness_id: null,
  },
  lineage: {
    audience: 'public_redacted',
    current_node_id: 'g2-a1b2c3d4e5f6',
    nodes: PRIVATE_CARD.lineage.nodes.map((n, idx) => ({
      ...n,
      node_id: idx === 1 ? 'g2-a1b2c3d4e5f6' : `pub-n-${idx}`,
      private_label: null,
    })),
    edges: [
      {
        from_node_id: 'pub-n-0',
        to_node_id: 'g2-a1b2c3d4e5f6',
        edge_kind: 'adopted_supersession',
      },
    ],
  },
}

describe('Harness Generations 1.0 UI projections', () => {
  test('HG-A44 / HG-A45 / HG-P08: Genesis card separates release vs generation and redacts all private fields in public mode', async () => {
    const shared: GenesisCard[] = []
    const { container } = await render(
      <GenesisCardView
        privateCard={PRIVATE_CARD}
        publicCard={PUBLIC_CARD}
        onSharePublic={(c) => shared.push(c)}
      />,
    )

    // Front strictly separates Cohort, Personal Generation, and Theorem Release.
    expect(
      container.querySelector('[data-testid="cohort-label"]')?.textContent,
    ).toBe('genesis-1.0.0')
    expect(
      container.querySelector('[data-testid="generation-ordinal"]')
        ?.textContent,
    ).toBe('Gen 2')
    expect(
      container.querySelector('[data-testid="platform-release"]')?.textContent,
    ).toBe('1.3.0')
    expect(
      container.querySelector('[data-testid="private-harness-id"]')
        ?.textContent,
    ).toContain('hrn_private_internal_999')

    // Flip to reverse lineage graph: rejected branch starts collapsed.
    await click(container.querySelector('[data-testid="flip-card"]')!)
    expect(
      container.querySelector('[data-testid="genesis-lineage"]'),
    ).not.toBeNull()
    expect(container.textContent).not.toContain('/Users/alice/secret-branch')

    // Expand collapsed rejected branch in private view.
    await click(
      container.querySelector('[data-testid="toggle-rejected-branches"]')!,
    )
    expect(container.textContent).toContain('/Users/alice/secret-branch')

    // Switch to Public Redacted mode -> ZERO private labels, internal ids, or paths in DOM or shared payload!
    await click(container.querySelector('[data-testid="toggle-audience"]')!)
    expect(container.textContent).not.toContain('/Users/alice/secret-branch')
    expect(container.textContent).not.toContain('hrn_private_internal_999')

    await click(container.querySelector('[data-testid="share-public-card"]')!)
    expect(shared.length).toBe(1)
    const exportedJson = JSON.stringify(shared[0])
    expect(exportedJson).not.toContain('/Users/alice/secret-branch')
    expect(exportedJson).not.toContain('hrn_private_internal_999')
  })

  test('HG-A33 / HG-A34: Evolution workspace requires explicit authorization, preserves unknown outcomes, and blocks adopting inconclusive/regressive candidates', async () => {
    const authorizedJobs: ExperimentAuthorizationInput[] = []
    const adopted: string[] = []
    const rejected: string[] = []

    const experiences: ExperienceRecord[] = [
      {
        experience_id: 'exp-fail-1',
        run_id: 'r1',
        effective_generation_ordinal: 2,
        effective_composition_digest: 'sha256:gen222',
        model_binding_key: 'anthropic/claude-sonnet-4-6',
        causal_lineage_id: 'ep-1',
        source_revision: 1,
        source_digest: 'sha256:s1',
        outcome: { kind: 'failed', failure_summary: 'context overflow' },
        learning_opted_out: false,
        recorded_at_unix_ms: 1000,
      },
      {
        experience_id: 'exp-unknown-2',
        run_id: 'r2',
        effective_generation_ordinal: 2,
        effective_composition_digest: 'sha256:gen222',
        model_binding_key: 'anthropic/claude-sonnet-4-6',
        causal_lineage_id: 'ep-2',
        source_revision: 1,
        source_digest: 'sha256:s2',
        outcome: { kind: 'unresolved' },
        learning_opted_out: false,
        recorded_at_unix_ms: 1001,
      },
      {
        experience_id: 'exp-optout-3',
        run_id: 'r3',
        effective_generation_ordinal: 2,
        effective_composition_digest: 'sha256:gen222',
        model_binding_key: 'anthropic/claude-sonnet-4-6',
        causal_lineage_id: 'ep-3',
        source_revision: 1,
        source_digest: 'sha256:s3',
        outcome: { kind: 'success' },
        learning_opted_out: true,
        recorded_at_unix_ms: 1002,
      },
    ]

    const summary: ExperienceEligibilitySummary = {
      total_retained_records: 3,
      distinct_causal_lineages: 3,
      unknown_outcome_lineages: 1,
      opted_out_records: 1,
      eligible_experience_ids: ['exp-fail-1', 'exp-unknown-2'],
    }

    const candidates: CandidateComparisonSummary[] = [
      {
        candidate_digest: 'sha256:cand-qual',
        parent_composition_digests: ['sha256:gen222'],
        current_evidence: true,
        evidence: {
          incumbent_ordinal: 2,
          receipt: {
            receipt_id: 'eval-1',
            candidate_digest: 'sha256:cand-qual',
            incumbent_digest: 'sha256:gen222',
            plan_id: 'plan',
            plan_digest: 'digest',
            distinct_lineages_evaluated: 3,
            resolved_pairs: 3,
            task_family: 'coding',
            model_binding_key: 'anthropic/claude-sonnet-4-6',
            incumbent_ci95: [0.2, 0.4],
            candidate_ci95: [0.6, 0.8],
            paired_delta_mean: 0.4,
            posterior_superiority_prob: 0.98,
            missing_cost_observations: 0,
            hard_gate_failures: [],
            inconclusive_pairs: 0,
            verdict: { status: 'qualified' },
          },
        },
        qualification: { status: 'qualified', evaluation_receipt_id: 'rcpt-q' },
        selection_state: { status: 'selectable' },
        paired_delta_mean: 0.35,
        posterior_superiority_prob: 0.94,
        candidate_ci95: [0.68, 0.96],
        model_binding_key: 'anthropic/claude-sonnet-4-6',
      },
      {
        candidate_digest: 'sha256:cand-inc',
        parent_composition_digests: ['sha256:gen222'],
        qualification: {
          status: 'inconclusive',
          evaluation_receipt_id: 'rcpt-i',
          reason: 'noisy sample',
        },
        selection_state: { status: 'selectable' },
        inconclusive_pairs: 2,
      },
      {
        candidate_digest: 'sha256:cand-reg',
        parent_composition_digests: ['sha256:gen222'],
        qualification: {
          status: 'failed',
          evaluation_receipt_id: 'rcpt-r',
          reason: 'hard gate failed',
        },
        selection_state: { status: 'selectable' },
        hard_gate_failures: ['capability_authorization'],
      },
    ]

    const { container } = await render(
      <EvolutionWorkspace
        identity={SAMPLE_IDENTITY}
        experiences={experiences}
        summary={summary}
        candidates={candidates}
        modelBindingKeys={['anthropic/claude-sonnet-4-6']}
        componentRoles={['context']}
        onToggleEvolution={() => {}}
        onAuthorizeExperiment={async (job) => {
          authorizedJobs.push(job)
          return true
        }}
        onRejectCandidate={(d) => rejected.push(d)}
        onAdoptCandidate={(d) => adopted.push(d)}
        onDeclineAll={() => {}}
      />,
    )

    // Unknown outcome preserved honestly; zero XP/gamification copy.
    expect(container.textContent).toContain('Unknown (unresolved)')
    expect(container.textContent).not.toContain('XP')

    // Opening and cancelling draft creates ZERO jobs!
    await click(
      container.querySelector('[data-testid="open-experiment-draft"]')!,
    )
    await click(
      container.querySelector('[data-testid="cancel-experiment-draft"]')!,
    )
    expect(authorizedJobs.length).toBe(0)

    // Explicitly authorizing submits exact scoped experiment.
    await click(
      container.querySelector('[data-testid="open-experiment-draft"]')!,
    )
    const setField = async (label: string, value: string) => {
      const input = [...container.querySelectorAll('label')]
        .find((element) => element.textContent.trim() === label)
        ?.querySelector('input')
      if (!input) throw new Error(`Cannot find ${label}`)
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value',
        )!.set!.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    await setField(
      'Objective',
      'Reduce context without losing relevant evidence',
    )
    await setField('Budget Cap (units)', '2.5')
    await setField('Task family', 'coding')
    await setField('Evaluator pin', 'eval-v1')
    await setField('Optimizer pin', 'local-discovery/v1')
    await click(
      container.querySelector('[data-testid="authorize-experiment-submit"]')!,
    )
    expect(authorizedJobs.length).toBe(1)
    expect(authorizedJobs[0]?.requested_locality).toBe('local_only')

    // Inconclusive and regressive candidates have Adopt disabled!
    const adoptInc = container.querySelector(
      '[data-testid="adopt-sha256:cand-inc"]',
    ) as HTMLButtonElement
    const adoptReg = container.querySelector(
      '[data-testid="adopt-sha256:cand-reg"]',
    ) as HTMLButtonElement
    const adoptQual = container.querySelector(
      '[data-testid="adopt-sha256:cand-qual"]',
    ) as HTMLButtonElement
    expect(adoptInc.disabled).toBe(true)
    expect(adoptReg.disabled).toBe(true)
    expect(adoptQual.disabled).toBe(false)

    // Reject inconclusive and adopt qualified!
    await click(
      container.querySelector('[data-testid="reject-sha256:cand-inc"]')!,
    )
    await click(adoptQual)
    expect(rejected).toEqual(['sha256:cand-inc'])
    expect(adopted).toEqual(['sha256:cand-qual'])
  })

  test('HG-A47: Harness catalog installs as local non-active candidate and labels derivative ancestry', async () => {
    const installed: HarnessPackageSummary[] = []
    const pkg: HarnessPackageSummary = {
      package_id: 'theorem.context.pruner',
      version: '1.0.0',
      publisher_id: 'publisher-alice',
      parent_package_digest: 'sha256:parent',
      license: 'Apache-2.0',
      declared_capabilities: ['context.assemble'],
      documented_effects: ['context_projection_only'],
      evaluation_summary: {
        task_family: 'coding',
        evaluated_model_binding: 'anthropic/claude-sonnet-4-6',
        independent_pairs_evaluated: 24,
        verdict_summary: 'Qualified on matched coding holdout',
        known_limitations: ['Evaluated on Claude Sonnet 4.6 only'],
      },
      content_sha256: 'sha256:pkg123456',
    }

    const { container } = await render(
      <HarnessCatalogView
        packages={[pkg]}
        activeGenerationOrdinal={2}
        onInstallCandidate={(p) => installed.push(p)}
      />,
    )

    expect(container.textContent).toContain(
      'Evaluated on Claude Sonnet 4.6 only',
    )
    expect(container.textContent).toContain(
      'active Generation 2 stays unchanged',
    )

    await click(
      container.querySelector(
        '[data-testid="install-theorem.context.pruner-1.0.0"]',
      )!,
    )
    expect(container.textContent).toContain('Derivative of sha256:parent')
    expect(installed.length).toBe(1)
  })
})
