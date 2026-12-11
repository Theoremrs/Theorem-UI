// SOURCING: Theorem native harness_generations_api.rs and SettingsPage.
import { useEffect, useRef, useState } from 'react'
import { SignIn } from '@/components/auth/sign-in'
import { SettingsPage } from '@/components/settings/settings-frame'
import { describeError, hasStatus, isSignedOut } from '@/lib/theorem/client'
import { openGenerationsClient } from '@/lib/theorem/harness-generations'
import type {
  CandidateComparisonSummary,
  ExperimentAuthorizationInput,
  GenesisCard,
  GenerationsClient,
  HarnessIdentity,
  HarnessPackage,
  PackageCatalogEntry,
} from '@/lib/theorem/harness-generations'
import { EvolutionWorkspace } from './evolution-workspace'
import { GenesisCardView } from './genesis-card'
import { HarnessCatalogView } from './harness-catalog'
import { PackageReview } from './package-review'
import { PortablePackage } from './portable-package'
import { downloadJson } from './share'

const views = ['Genesis Card', 'Evolution', 'Catalog'] as const
type View = (typeof views)[number]
type Member = ReturnType<GenerationsClient['forHarness']>
type Compositions = Awaited<
  ReturnType<Member['lineage']>
>['compositions_by_digest']

function componentChanges(
  candidate: CandidateComparisonSummary,
  snapshots: Compositions,
) {
  const after = snapshots[candidate.candidate_digest]
  if (!after) return []
  return candidate.parent_composition_digests.flatMap((parent) => {
    const before = snapshots[parent]
    if (!before) return []
    const ids = new Set([
      ...Object.keys(before.components),
      ...Object.keys(after.components),
    ])
    return [...ids].flatMap((id) => {
      const old = before.components[id]
      const next = after.components[id]
      if (old?.content_digest === next?.content_digest) return []
      return [
        `${id}: ${old?.content_digest ?? 'not present'} → ${next?.content_digest ?? 'removed'} (parent ${parent})`,
      ]
    })
  })
}

async function compareCandidate(
  member: Member,
  candidate: CandidateComparisonSummary,
  identity: HarnessIdentity,
  snapshots: Compositions,
): Promise<CandidateComparisonSummary> {
  const diff_summary = componentChanges(candidate, snapshots)
  if (!('evaluation_receipt_id' in candidate.qualification))
    return { ...candidate, diff_summary }
  try {
    const evidence = await member.evaluation(
      candidate.qualification.evaluation_receipt_id,
    )
    const { receipt } = evidence
    if (
      receipt.receipt_id !== candidate.qualification.evaluation_receipt_id ||
      receipt.candidate_digest !== candidate.candidate_digest
    ) {
      return { ...candidate, diff_summary, evidence_unavailable: true }
    }
    return {
      ...candidate,
      ...receipt,
      diff_summary,
      evidence,
      current_evidence:
        evidence.incumbent_ordinal === identity.current_generation_ordinal &&
        receipt.incumbent_digest ===
          identity.current_adopted_composition_digest,
    }
  } catch (error) {
    if (isSignedOut(error) || hasStatus(error, 403)) throw error
    return { ...candidate, diff_summary, evidence_unavailable: true }
  }
}

async function loadHarness(member: Member) {
  const [
    details,
    privateCard,
    publicCard,
    experiences,
    lineage,
    candidates,
    consents,
    experiments,
  ] = await Promise.all([
    member.details(),
    member.card('private'),
    member.card('public_redacted'),
    member.experiences(),
    member.lineage(),
    member.candidates(),
    member.consents(),
    member.experiments(),
  ])
  if (
    privateCard.front.audience !== 'private' ||
    privateCard.lineage.audience !== 'private' ||
    publicCard.front.audience !== 'public_redacted' ||
    publicCard.lineage.audience !== 'public_redacted' ||
    publicCard.front.private_harness_id != null ||
    publicCard.lineage.nodes.some((node) => node.private_label != null)
  ) {
    throw new Error('Theorem returned an unexpected card audience.')
  }
  return {
    details,
    privateCard,
    publicCard,
    experiences,
    generations: lineage.generations,
    adoptionReceipts: Object.values(lineage.adoption_receipts_by_id).sort(
      (left, right) => right.new_ordinal - left.new_ordinal,
    ),
    candidates: await Promise.all(
      candidates.candidates.map((candidate) =>
        compareCandidate(
          member,
          candidate,
          details.identity,
          lineage.compositions_by_digest,
        ),
      ),
    ),
    grants: consents.grants,
    experiments: experiments.experiments,
  }
}

function shareRedacted(card: GenesisCard) {
  downloadJson(card, 'theorem-genesis-card.json')
}

async function loadSettings() {
  const client = await openGenerationsClient()
  const [{ harnesses }, { packages }] = await Promise.all([
    client.list(),
    client.catalog(),
  ])
  return { client, harnesses, packages }
}

export function GenerationsSettings() {
  const [settings, setSettings] =
    useState<Awaited<ReturnType<typeof loadSettings>>>()
  const [error, setError] = useState<unknown>()
  const [attempt, retry] = useState(0)
  const [selected, select] = useState('')
  const [view, setView] = useState<View>('Genesis Card')

  useEffect(() => {
    let active = true
    void loadSettings().then(
      (data) => {
        if (active) setSettings(data)
      },
      (cause: unknown) => {
        if (active) setError(cause)
      },
    )
    return () => {
      active = false
    }
  }, [attempt])

  if (isSignedOut(error)) return <SignIn returnTo="/settings/generations" />
  const harness =
    settings?.harnesses.find((entry) => entry.harness_id === selected) ??
    settings?.harnesses[0]
  return (
    <SettingsPage
      title="Harness Generations"
      description="Inspect your harness lineage, choose how it evolves, and discover signed packages."
    >
      {error ? (
        <div role="alert">
          <p>{describeError(error)}</p>
          <button
            type="button"
            onClick={() => {
              setError(undefined)
              retry(attempt + 1)
            }}
          >
            Retry
          </button>
        </div>
      ) : !settings ? (
        <p role="status">Loading harnesses…</p>
      ) : (
        <>
          {settings.harnesses.length > 1 && harness ? (
            <label>
              Harness{' '}
              <select
                value={harness.harness_id}
                onChange={(event) => select(event.target.value)}
              >
                {settings.harnesses.map((entry) => (
                  <option key={entry.harness_id} value={entry.harness_id}>
                    {entry.deployment_id} · {entry.harness_id}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <nav
            aria-label="Harness Generations"
            className="flex flex-wrap gap-2"
          >
            {views.map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={view === name}
                onClick={() => setView(name)}
                className="rounded-md border px-3 py-2 text-sm aria-pressed:bg-selected"
              >
                {name}
              </button>
            ))}
          </nav>
          {harness ? (
            <HarnessWorkspace
              key={harness.harness_id}
              client={settings.client}
              harness={harness}
              packages={settings.packages}
              view={view}
            />
          ) : view === 'Catalog' ? (
            <Catalog entries={settings.packages} />
          ) : (
            <p>No harness is enrolled for this account.</p>
          )}
        </>
      )}
    </SettingsPage>
  )
}

function Catalog({
  entries,
  identity,
  install,
}: {
  entries: readonly PackageCatalogEntry[]
  identity?: HarnessIdentity
  install?: (entry: PackageCatalogEntry) => void
}) {
  return (
    <HarnessCatalogView
      packages={entries.map(({ package: pkg }) => pkg)}
      supersededBy={Object.fromEntries(
        entries.map((entry) => [
          entry.content_sha256,
          entry.superseded_by_version,
        ]),
      )}
      activeGenerationOrdinal={identity?.current_generation_ordinal}
      onInstallCandidate={
        install &&
        ((pkg) => {
          const entry = entries.find(
            ({ content_sha256 }) => content_sha256 === pkg.content_sha256,
          )
          if (entry) install(entry)
        })
      }
    />
  )
}

function HarnessWorkspace({
  client,
  harness,
  packages,
  view,
}: {
  client: GenerationsClient
  harness: HarnessIdentity
  packages: readonly PackageCatalogEntry[]
  view: View
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadHarness>>>()
  const [error, setError] = useState<unknown>()
  const [notice, setNotice] = useState('')
  const [catalog, setCatalog] = useState(packages)
  const [busy, setBusy] = useState(false)
  const [attempt, retry] = useState(0)
  const pending = useRef(false)
  const authorization = useRef(new Map<string, string>())

  useEffect(() => {
    let active = true
    void loadHarness(client.forHarness(harness.harness_id)).then(
      (loaded) => {
        if (active) setData(loaded)
      },
      (cause: unknown) => {
        if (active) setError(cause)
      },
    )
    return () => {
      active = false
    }
  }, [client, harness.harness_id, attempt])

  const command = async (
    run: (member: Member) => Promise<unknown>,
    message: string,
  ) => {
    if (pending.current) return false
    pending.current = true
    setBusy(true)
    setError(undefined)
    setNotice('')
    const member = client.forHarness(harness.harness_id)
    try {
      await run(member)
      setNotice(message)
      try {
        setData(await loadHarness(member))
      } catch (cause) {
        setData(undefined)
        setError(cause)
      }
      return true
    } catch (cause) {
      setError(cause)
      // A refused response can follow durable queuing or a competing adoption.
      // Refresh what the server knows without treating the action as successful.
      try {
        setData(await loadHarness(member))
      } catch {
        setData(undefined)
      }
      return false
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  if (!data)
    return error ? (
      <div role="alert">
        <p>{describeError(error)}</p>
        <button
          type="button"
          onClick={() => {
            setError(undefined)
            retry(attempt + 1)
          }}
        >
          Retry
        </button>
      </div>
    ) : (
      <p role="status">Loading harness workspace…</p>
    )

  const {
    identity,
    active_composition: active,
    activation_journal: journal,
  } = data.details
  const activation = journal?.lifecycle
  const expected = {
    expected_incumbent_ordinal: identity.current_generation_ordinal,
    expected_incumbent_digest: identity.current_adopted_composition_digest,
  }
  function authorizationId(target: string) {
    const intent = JSON.stringify([expected, target])
    const existing = authorization.current.get(intent)
    if (existing) return existing
    const id = crypto.randomUUID()
    authorization.current.set(intent, id)
    return id
  }

  const authorize = (input: ExperimentAuthorizationInput) =>
    command(async (member) => {
      if (input.selected_experience_ids.length > 0) {
        const { grants } = await member.consents()
        if (
          grants.some(
            (grant) =>
              grant.grant_id === input.consent_grant_id &&
              grant.revoked_at_unix_ms != null,
          )
        ) {
          throw new Error(
            'Consent for this draft was revoked. Cancel and start a new draft to grant new consent.',
          )
        }
        const grant = grants.find(
          (item) => item.grant_id === input.consent_grant_id,
        )
        if (!grant)
          await member.grantConsent({
            grant_id: input.consent_grant_id,
            experience_ids: input.selected_experience_ids,
            allowed_purposes: [input.requested_purpose],
            allowed_localities: [input.requested_locality],
          })
      }
      await member.authorize(input)
    }, 'Experiment authorization recorded.')

  const install = (pkg: HarnessPackage) =>
    command(async (member) => {
      const { import_receipt: receipt } = await member.install(pkg)
      if (
        receipt.activated !== false ||
        receipt.package_content_sha256 !== pkg.content_sha256
      ) {
        throw new Error(
          'Theorem returned an unexpected package installation receipt.',
        )
      }
    }, 'Installed as a candidate. The active generation was not changed.')

  const reject = (
    member: Member,
    candidate: CandidateComparisonSummary,
    reason: string,
  ) =>
    member.reject(
      candidate.candidate_digest,
      reason,
      'evaluation_receipt_id' in candidate.qualification
        ? [candidate.qualification.evaluation_receipt_id]
        : [],
    )

  return (
    <>
      {error ? <p role="alert">{describeError(error)}</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {activation?.state === 'ready' ? (
        <p className="text-sm text-ink-muted">
          Runtime ready at Generation {activation.generation_ordinal}.
        </p>
      ) : (
        <p role="status" className="text-sm">
          {activation?.state === 'degraded_mismatch'
            ? `Activation does not match the adopted generation. ${activation.reason}`
            : activation
              ? 'Activation is pending. The adopted generation is not yet confirmed ready.'
              : 'Runtime activation has not been confirmed.'}
        </p>
      )}
      <button
        type="button"
        disabled={busy}
        className="w-fit rounded border px-3 py-1.5 text-sm"
        onClick={() => {
          void command(
            async () => setCatalog((await client.catalog()).packages),
            'Workspace refreshed.',
          )
        }}
      >
        Refresh workspace
      </button>
      {view === 'Evolution' && data.adoptionReceipts.length ? (
        <details className="space-y-2 rounded-xl border p-4 text-sm">
          <summary>Adoption receipts</summary>
          <ol className="space-y-2">
            {data.adoptionReceipts.map((receipt) => (
              <li key={receipt.receipt_id} className="break-all">
                <p>
                  {receipt.prior_ordinal != null
                    ? `Gen ${receipt.prior_ordinal} → `
                    : ''}
                  Gen {receipt.new_ordinal} ·{' '}
                  {receipt.kind.kind.replaceAll('_', ' ')}
                </p>
                <p>
                  Receipt {receipt.receipt_id} · Composition{' '}
                  {receipt.adopted_composition_digest}
                </p>
                <p>Active ref commit {receipt.active_ref_commit_hash}</p>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <fieldset disabled={busy} className="min-w-0">
        {view === 'Genesis Card' ? (
          <GenesisCardView
            privateCard={data.privateCard}
            publicCard={data.publicCard}
            onSharePublic={shareRedacted}
          />
        ) : view === 'Catalog' ? (
          <div className="space-y-6">
            <Catalog
              entries={catalog}
              identity={identity}
              install={({ package: pkg }) => {
                void install(pkg)
              }}
            />
            <PortablePackage onInstall={install} />
            <PackageReview
              key={identity.current_adopted_composition_digest}
              componentIds={Object.keys(active.components)}
              configKeys={Object.keys(active.config_refs)}
              onExport={async (input) => {
                const member = client.forHarness(harness.harness_id)
                return member.exportPackage(input)
              }}
              onPublish={async (pkg) => {
                const listed = await client.publish(pkg)
                setCatalog((await client.catalog()).packages)
                return listed
              }}
            />
          </div>
        ) : (
          <EvolutionWorkspace
            identity={identity}
            experiences={data.experiences.history}
            summary={data.experiences.eligibility}
            candidates={data.candidates}
            experiments={data.experiments}
            grants={data.grants}
            onRevoke={(grantId) => {
              void command(
                (member) => member.revokeConsent(grantId),
                'Consent revoked. Review experiment status for any affected work.',
              )
            }}
            sourceLinks
            modelBindingKeys={[
              ...new Set(
                Object.values(active.provider_bindings).map(
                  (binding) => `${binding.provider}/${binding.model_id}`,
                ),
              ),
            ]}
            componentRoles={[
              ...new Set(
                Object.values(active.components).map(
                  (component) => component.role,
                ),
              ),
            ]}
            restoreOrdinals={data.generations
              .filter(
                (gen) => gen.ordinal < identity.current_generation_ordinal,
              )
              .map((gen) => gen.ordinal)}
            onToggleEvolution={(enabled) => {
              void command(
                (member) => member.toggle(enabled),
                enabled
                  ? 'Personal evolution enabled.'
                  : 'Personal evolution paused. Retained work is unchanged.',
              )
            }}
            onAuthorizeExperiment={authorize}
            onRejectCandidate={(digest, reason) => {
              const candidate = data.candidates.find(
                (item) => item.candidate_digest === digest,
              )
              if (candidate)
                void command(
                  (member) => reject(member, candidate, reason),
                  'Candidate rejected. The active generation was not changed.',
                )
            }}
            onAdoptCandidate={(digest) => {
              void command(
                (member) =>
                  member.adopt({
                    ...expected,
                    candidate_digest: digest,
                    authorization_id: authorizationId(digest),
                  }),
                'Adoption accepted by Theorem.',
              )
            }}
            onDeclineAll={() => {
              void command(async (member) => {
                for (const candidate of data.candidates) {
                  if (candidate.selection_state.status === 'selectable') {
                    await reject(
                      member,
                      candidate,
                      'Declined with all selectable alternatives',
                    )
                  }
                }
              }, 'Declined selectable candidates. The adopted generation was not changed.')
            }}
            onRestoreGeneration={(ordinal) => {
              const target = data.generations.find(
                (gen) => gen.ordinal === ordinal,
              )
              if (target)
                void command(
                  (member) =>
                    member.restore({
                      ...expected,
                      restored_from_ordinal: ordinal,
                      target_composition_digest:
                        target.adopted_composition_digest,
                      authorization_id: authorizationId(
                        `restore:${ordinal}:${target.adopted_composition_digest}`,
                      ),
                    }),
                  'Restoration accepted by Theorem.',
                )
            }}
          />
        )}
      </fieldset>
    </>
  )
}
