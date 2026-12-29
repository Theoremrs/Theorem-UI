import { useQueries, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { TextMessagePartProvider } from '@assistant-ui/react'
import { useArtifactView } from '@/components/artifacts/artifact-view'
import { MarkdownText } from '@/components/assistant-ui/elements/markdown-text'
import { askAbout } from '@/components/chat/composer-references'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { theorem } from '@/lib/theorem/client'
import {
  listThreadExperiments,
  listThreadHypotheses,
  listThreadObservations,
  listThreadPlacements,
  toMarginPlacement,
  xanaduKeys,
} from '@/lib/theorem/xanadu'
import type {
  ChatBlockPlacementRecord,
  EnvironmentObservationRecord,
  ExecutableHypothesisRecord,
  ExperimentRunRecord,
  ResourceLocationRecord,
} from '@/lib/theorem/xanadu'
import { AdjacentDiscussion } from './adjacent-discussion'
import type { ResponseBlock, ResponseBlockKind } from './response-blocks'
import { appReportLabel, formatEpistemicWarrant } from './xanadu-surface'
import type { MarginPlacement } from './xanadu-surface'

const EMPTY_PLACEMENTS: readonly ChatBlockPlacementRecord[] = []
const EMPTY_OBSERVATIONS: readonly EnvironmentObservationRecord[] = []
const EMPTY_HYPOTHESES: readonly ExecutableHypothesisRecord[] = []
const EMPTY_EXPERIMENTS: readonly ExperimentRunRecord[] = []

function formatCompactRecord(
  values: Record<string, unknown>,
  units?: Record<string, string>,
): string {
  return Object.entries(values)
    .slice(0, 4)
    .map(([k, v]) => {
      const unit = units?.[k] ? ` ${units[k]}` : ''
      const formatted =
        typeof v === 'number'
          ? Number.isInteger(v)
            ? String(v)
            : v.toFixed(2)
          : String(v)
      return `${k}=${formatted}${unit}`
    })
    .join(', ')
}

function instrumentObjectId(
  location?: ResourceLocationRecord,
): string | undefined {
  if (!location || location.resource.kind !== 'graph-object') return undefined
  const objectId = location.resource.objectId
  return typeof objectId === 'string' && objectId.length > 0
    ? objectId
    : undefined
}

export function XanaduDiscussionPanel({
  discussionThreadId,
  parentThreadId,
  projectId,
  title = 'Side discussion',
  seedBlockId,
  inTabBar = false,
  tabToolbarHost = null,
  onClose,
}: {
  discussionThreadId: string
  parentThreadId?: string
  projectId: string
  title?: string
  seedBlockId?: string
  inTabBar?: boolean
  tabToolbarHost?: HTMLElement | null
  onClose?: () => void
}) {
  const navigate = useNavigate()

  const placementsQuery = useQuery({
    queryKey: xanaduKeys.placements(discussionThreadId),
    queryFn: () => listThreadPlacements(discussionThreadId),
    enabled: Boolean(discussionThreadId),
    retry: false,
    staleTime: 5_000,
  })

  const observationsQuery = useQuery({
    queryKey: xanaduKeys.observations(discussionThreadId),
    queryFn: () => listThreadObservations(discussionThreadId),
    enabled: Boolean(discussionThreadId),
    retry: false,
    staleTime: 5_000,
  })

  const hypothesesQuery = useQuery({
    queryKey: xanaduKeys.hypotheses(discussionThreadId),
    queryFn: () => listThreadHypotheses(discussionThreadId),
    enabled: Boolean(discussionThreadId),
    retry: false,
    staleTime: 5_000,
  })

  const experimentsQuery = useQuery({
    queryKey: xanaduKeys.experiments(discussionThreadId),
    queryFn: () => listThreadExperiments(discussionThreadId),
    enabled: Boolean(discussionThreadId),
    retry: false,
    staleTime: 5_000,
  })

  const activeRecords = useMemo(
    () =>
      (placementsQuery.data ?? EMPTY_PLACEMENTS)
        .filter((p) => p.state.status === 'active')
        .sort((a, b) => a.ordinal - b.ordinal),
    [placementsQuery.data],
  )

  const sourceThreadIds = useMemo(() => {
    const ids = new Set<string>()
    for (const p of activeRecords) {
      if (p.sourceThreadId) ids.add(p.sourceThreadId)
    }
    return Array.from(ids).sort()
  }, [activeRecords])

  const sourceQueries = useQueries({
    queries: sourceThreadIds.map((srcThreadId) => ({
      queryKey: ['xanadu', 'source-blocks', srcThreadId] as const,
      queryFn: async () => {
        const snap = await theorem().chat.threads.get({ threadId: srcThreadId })
        const blocks: ResponseBlock[] = []
        for (const msg of snap.messages) {
          for (const part of msg.parts) {
            if (part.type !== 'response_blocks') continue
            const payload = part.payload as { blocks?: unknown } | undefined
            if (!Array.isArray(payload?.blocks)) continue
            for (const raw of payload.blocks) {
              if (typeof raw !== 'object' || raw === null) continue
              const b = raw as Record<string, unknown>
              if (
                typeof b.blockId === 'string' &&
                typeof b.revisionId === 'string' &&
                typeof b.partId === 'string' &&
                typeof b.messageId === 'string' &&
                typeof b.markdown === 'string' &&
                typeof b.position === 'number'
              ) {
                blocks.push({
                  blockId: b.blockId,
                  revisionId: b.revisionId,
                  contentDigest:
                    typeof b.contentDigest === 'string' ? b.contentDigest : '',
                  kind: (typeof b.kind === 'string'
                    ? b.kind
                    : 'other') as ResponseBlockKind,
                  markdown: b.markdown,
                  messageId: b.messageId,
                  partId: b.partId,
                  position: b.position,
                })
              }
            }
          }
        }
        return blocks
      },
      retry: false,
      staleTime: 30_000,
    })),
  })

  const blocksById = useMemo(() => {
    const map = new Map<string, ResponseBlock>()
    for (const q of sourceQueries) {
      for (const block of q.data ?? []) {
        if (!map.has(block.blockId)) map.set(block.blockId, block)
      }
    }
    return map
  }, [sourceQueries])

  const placements = useMemo<MarginPlacement[]>(
    () =>
      activeRecords.map((record) =>
        toMarginPlacement(record, blocksById, title),
      ),
    [activeRecords, blocksById, title],
  )

  const observations = observationsQuery.data ?? EMPTY_OBSERVATIONS
  const hypotheses = hypothesesQuery.data ?? EMPTY_HYPOTHESES
  const experiments = experimentsQuery.data ?? EMPTY_EXPERIMENTS
  const primarySeedBlockId = seedBlockId ?? placements[0]?.blockId

  const handleTraceSource = (placement: MarginPlacement) => {
    if (placement.sourceThreadId) {
      void navigate({
        to: '/c/$threadId',
        params: { threadId: placement.sourceThreadId },
      })
    } else if (parentThreadId) {
      void navigate({
        to: '/c/$threadId',
        params: { threadId: parentThreadId },
      })
    }
  }

  const openThreadAction = (
    <Button
      size="xs"
      variant="ghost"
      onClick={() =>
        void navigate({
          to: '/c/$threadId',
          params: { threadId: discussionThreadId },
        })
      }
    >
      Open thread ↗
    </Button>
  )

  return (
    <section
      data-slot="xanadu-discussion-panel"
      data-discussion-thread-id={discussionThreadId}
      data-xanadu-discussion-seed-block={primarySeedBlockId}
      aria-label={`Side discussion: ${title}`}
      className="flex h-full min-h-0 flex-col bg-artifact text-ink"
    >
      {inTabBar ? (
        tabToolbarHost && createPortal(openThreadAction, tabToolbarHost)
      ) : (
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-separator px-4 py-2.5">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-medium text-ink">{title}</h2>
            {parentThreadId && (
              <p className="truncate text-xs text-ink-muted">
                Split investigation
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {openThreadAction}
            {onClose && (
              <Button
                size="icon"
                variant="ghost"
                aria-label="Close side discussion"
                className="size-7"
                onClick={onClose}
              >
                <Icon.X className="size-3.5" />
              </Button>
            )}
          </div>
        </header>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
        {placements.length > 0 && (
          <div className="mb-4 flex flex-col gap-3 border-b border-separator pb-4">
            <div
              data-appearance-recipe="ui.section"
              className="text-xs font-medium text-ink-muted"
            >
              Seeded passages
            </div>
            <ul className="flex flex-col gap-3">
              {placements.map((placement) => {
                const linkedDocId = instrumentObjectId(
                  placement.linkedInstrument,
                )
                return (
                  <li
                    key={placement.placementId}
                    data-slot="xanadu-discussion-seed"
                    data-placement-id={placement.placementId}
                    data-xanadu-discussion-seed-block={placement.blockId}
                    className="rounded-lg bg-surface-raised/60 px-3.5 py-2.5 text-sm leading-relaxed text-ink"
                  >
                    <TextMessagePartProvider text={placement.markdown}>
                      <MarkdownText />
                    </TextMessagePartProvider>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      <button
                        type="button"
                        data-action="trace-source"
                        onClick={() => handleTraceSource(placement)}
                        className="inline-flex min-h-6 items-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                      >
                        Trace source
                      </button>
                      {linkedDocId && (
                        <button
                          type="button"
                          data-action="open-linked-instrument"
                          onClick={() =>
                            useArtifactView.getState().open(linkedDocId)
                          }
                          className="inline-flex min-h-6 items-center rounded px-1.5 py-0.5 text-ochre-ink transition-colors hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                        >
                          Open instrument
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {hypotheses.length > 0 && (
          <section
            data-slot="xanadu-hypotheses"
            aria-label="Executable hypotheses"
            className="mb-4 flex flex-col gap-2 border-b border-separator pb-3 text-xs"
          >
            <div
              data-appearance-recipe="ui.section"
              className="font-medium text-ink-muted"
            >
              Hypotheses ({hypotheses.length})
            </div>
            <ul className="flex flex-col gap-2">
              {hypotheses.map((hyp) => {
                const instrumentsCount = hyp.instrumentLocations?.length ?? 0
                const supportingCount = hyp.supportingFindingIds?.length ?? 0
                const challengingCount = hyp.challengingFindingIds?.length ?? 0
                return (
                  <li
                    key={hyp.hypothesisId}
                    data-hypothesis-id={hyp.hypothesisId}
                    data-hypothesis-status={hyp.status}
                    className="rounded-md bg-surface-raised/50 px-3 py-2 text-ink"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-ink-muted">
                      <span className="rounded bg-surface-raised px-1.5 py-0.5 font-medium text-ink">
                        {hyp.status}
                      </span>
                      {instrumentsCount > 0 && (
                        <span>
                          {instrumentsCount}{' '}
                          {instrumentsCount === 1
                            ? 'instrument'
                            : 'instruments'}
                        </span>
                      )}
                      {supportingCount > 0 && (
                        <span>{supportingCount} supporting</span>
                      )}
                      {challengingCount > 0 && (
                        <span className="text-ochre-ink">
                          {challengingCount} challenging
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink">
                      {hyp.claim}
                    </p>
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        {experiments.length > 0 && (
          <details
            data-slot="xanadu-experiments"
            className="mb-4 border-b border-separator pb-3 text-xs"
          >
            <summary className="cursor-pointer font-medium text-ink-muted hover:text-ink">
              Experiments ({experiments.length})
            </summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full border-collapse text-left text-[0.6875rem]">
                <thead>
                  <tr className="border-b border-separator text-ink-muted">
                    <th className="py-1 pe-2 font-medium">Run</th>
                    <th className="py-1 pe-2 font-medium">Inputs</th>
                    <th className="py-1 font-medium">Outputs</th>
                  </tr>
                </thead>
                <tbody>
                  {experiments.map((exp) => (
                    <tr
                      key={exp.experimentId}
                      data-experiment-id={exp.experimentId}
                      className="border-b border-separator/50 align-top text-ink/90"
                    >
                      <td className="py-1 pe-2 font-medium">
                        <div>{exp.label || exp.executorKind || 'Trial'}</div>
                        {exp.constraintViolated && (
                          <div className="text-ochre-ink">
                            Violation: {exp.constraintViolated}
                          </div>
                        )}
                      </td>
                      <td className="py-1 pe-2 font-mono text-ink-muted">
                        {formatCompactRecord(exp.inputs, exp.units)}
                      </td>
                      <td className="py-1 font-mono text-ink">
                        {formatCompactRecord(exp.outputs, exp.units)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}

        {observations.length > 0 && (
          <details
            open={observations.some((o) => o.kind === 'finding_preserved')}
            data-slot="xanadu-discussion-observations"
            className="mb-4 border-b border-separator pb-3 text-xs"
          >
            <summary className="cursor-pointer font-medium text-ink-muted hover:text-ink">
              Findings & observations ({observations.length})
            </summary>
            <ul className="mt-2 flex flex-col gap-2">
              {observations.map((obs) => {
                const appId = instrumentObjectId(obs.source)
                const warrantLabel = formatEpistemicWarrant(obs.warrant)
                return (
                  <li
                    key={obs.observationId}
                    data-observation-id={obs.observationId}
                    data-observation-kind={obs.kind}
                    data-observation-stratum={obs.stratum}
                    data-epistemic-warrant={obs.warrant}
                    className="rounded-md bg-surface-raised/50 px-3 py-2 text-ink"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-ink-muted">
                      <span>
                        {obs.kind === 'finding_preserved'
                          ? 'Finding'
                          : obs.kind.replace(/_/g, ' ')}
                      </span>
                      {warrantLabel && (
                        <span
                          data-slot="xanadu-warrant-badge"
                          data-warrant={obs.warrant}
                          className="rounded bg-surface-raised px-1.5 py-0.5 text-[0.625rem] font-medium text-ink-muted"
                        >
                          {warrantLabel}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink">
                      {obs.summary}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      <button
                        type="button"
                        data-action="cite-observation"
                        onClick={() =>
                          askAbout({
                            label:
                              appReportLabel(obs) ??
                              (obs.kind === 'finding_preserved'
                                ? 'Preserved finding'
                                : 'Instrument observation'),
                            location:
                              obs.source.resource.kind === 'graph-object' &&
                              typeof obs.source.resource.objectId === 'string'
                                ? {
                                    resource: {
                                      kind: 'graph-object',
                                      objectId: obs.source.resource.objectId,
                                      objectType:
                                        typeof obs.source.resource
                                          .objectType === 'string'
                                          ? obs.source.resource.objectType
                                          : 'theorem.app',
                                    },
                                    ...(obs.source.revision !== undefined
                                      ? { revision: String(obs.source.revision) }
                                      : {}),
                                  }
                                : {
                                    resource: {
                                      kind: 'message',
                                      threadId: discussionThreadId,
                                      messageId: obs.observationId,
                                    },
                                  },
                            excerpt: JSON.stringify({
                              observationId: obs.observationId,
                              kind: obs.kind,
                              summary: obs.summary,
                              ...(obs.state ? { state: obs.state } : {}),
                            }),
                          })
                        }
                        className="inline-flex min-h-6 items-center rounded px-1.5 py-0.5 transition-colors hover:bg-surface-hover hover:text-ink"
                      >
                        Cite in reply
                      </button>
                      {appId && (
                        <button
                          type="button"
                          data-action="open-observation-instrument"
                          onClick={() => useArtifactView.getState().open(appId)}
                          className="inline-flex min-h-6 items-center rounded px-1.5 py-0.5 text-ochre-ink transition-colors hover:bg-surface-hover"
                        >
                          Open instrument
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </details>
        )}

        <div className="min-h-0 flex-1">
          <AdjacentDiscussion
            key={discussionThreadId}
            projectId={projectId}
            threadId={discussionThreadId}
          />
        </div>
      </div>
    </section>
  )
}
