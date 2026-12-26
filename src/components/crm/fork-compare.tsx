// SOURCING: SPEC §9.1 & api-contract.md §4 "Try without" MemoryFork creation, scope preview, isolation verification, comparison buckets, and keep/discard/apply workflow
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, GitBranch, ShieldCheck, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Switch } from '@/components/coss/switch'
import { useDataModel } from '@/components/records/queries'
import { recordTitle } from '@/components/records/model'
import { Button } from '@/components/ui/button'
import { TheoremError } from '@theoremharness/sdk'
import { describeError } from '@/lib/theorem/client'
import {
  applyMemoryFork,
  compareMemoryFork,
  createMemoryFork,
  discardMemoryFork,
  listSourceAdapters,
  listSources,
  previewMemoryFork,
} from '@/lib/theorem/memory'
import type {
  BeliefAssessmentView,
  CreateMemoryForkRequest,
  ForkMode,
  MemoryForkCompareResponse,
  MemoryForkPreview,
  MemoryForkView,
} from '@/lib/theorem/memory'
import { useActiveMemoryFork } from '@/lib/theorem/memory-session'
import { describeIsolationMode } from './belief-model'
import { builtInName } from './model'
import { crmKeys } from './queries'
import { useCrmRecordSearch } from './record-search'

function ScopePreviewBox({
  fork,
  ambiguousSelected,
  onToggleAmbiguous,
}: {
  fork: MemoryForkPreview
  ambiguousSelected: ReadonlySet<string>
  onToggleAmbiguous: (id: string) => void
}) {
  const iso = describeIsolationMode(fork.isolationMode, fork.untraceableReasons)
  const { scopePreview } = fork
  return (
    <div className="flex flex-col gap-2 rounded-md border border-separator bg-background p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={iso.variant} size="sm">
          {iso.label}
        </Badge>
        <span className="text-ink-muted">{iso.detail}</span>
      </div>
      {iso.reasons.length > 0 && (
        <ul className="list-disc ps-4 text-error-ink">
          {iso.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-ink-muted">
        {scopePreview.resolvedAliases.length > 0 && (
          <span>Aliases: {scopePreview.resolvedAliases.join(', ')}</span>
        )}
        {scopePreview.linkedAccounts.length > 0 && (
          <span>Accounts: {scopePreview.linkedAccounts.join(', ')}</span>
        )}
        <span>Coauthored items: {scopePreview.coauthoredItems}</span>
        <span>Indirect dependents: {scopePreview.indirectDependents}</span>
      </div>
      {scopePreview.ambiguousMatches.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-separator pt-2">
          <span className="font-medium text-ink">
            These could also be the person you mean:
          </span>
          {scopePreview.ambiguousMatches.map((match) => (
            <div key={match.id} className="flex items-center gap-2 text-ink">
              <Checkbox
                aria-label={`Also leave out ${match.label}`}
                checked={ambiguousSelected.has(match.id)}
                onCheckedChange={() => onToggleAmbiguous(match.id)}
              />
              <span>{match.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** What a person can do with a row of the comparison. */
type RowEdits = Readonly<Record<string, string>>

function ComparisonBucket({
  title,
  items,
  editable,
  edits,
  onToggleEdit,
  onEditValue,
}: {
  title: string
  items: readonly BeliefAssessmentView[]
  /** Only rows that carry a change worth applying can be selected. */
  editable: boolean
  edits: RowEdits
  onToggleEdit: (item: BeliefAssessmentView) => void
  onEditValue: (issueKey: string, value: string) => void
}) {
  if (!items.length) return null
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-separator bg-background p-2.5">
      <h4 className="text-xs font-medium text-ink">
        {title} ({items.length})
      </h4>
      <ul className="flex flex-col gap-1.5 text-xs">
        {items.map((item) => {
          const selected = item.issueKey in edits
          return (
            <li key={item.issueKey} className="flex flex-col gap-1">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 text-ink">
                  {editable && (
                    <Checkbox
                      checked={selected}
                      aria-label={`Change ${item.predicate}`}
                      onCheckedChange={() => onToggleEdit(item)}
                    />
                  )}
                  <span>
                    <span className="font-medium">{item.predicate}:</span>{' '}
                    {item.displayValue}
                  </span>
                </div>
                <span className="shrink-0 text-ink-muted">{item.scope}</span>
              </div>
              {selected && (
                <Input
                  size="sm"
                  aria-label={`New value for ${item.predicate}`}
                  placeholder="New value"
                  value={edits[item.issueKey]}
                  onChange={(e) => onEditValue(item.issueKey, e.target.value)}
                />
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function ComparisonResults({
  compare,
  edits,
  canApply,
  onToggleEdit,
  onEditValue,
  onApply,
  onDiscard,
  onTryInChat,
  busy,
}: {
  compare: MemoryForkCompareResponse
  edits: RowEdits
  canApply: boolean
  onToggleEdit: (item: BeliefAssessmentView) => void
  onEditValue: (issueKey: string, value: string) => void
  onApply: () => void
  onDiscard: () => void
  onTryInChat: () => void
  busy: boolean
}) {
  const bucket = (
    title: string,
    items: readonly BeliefAssessmentView[],
    editable: boolean,
  ) => (
    <ComparisonBucket
      title={title}
      items={items}
      editable={editable}
      edits={edits}
      onToggleEdit={onToggleEdit}
      onEditValue={onEditValue}
    />
  )
  return (
    <div className="flex flex-col gap-2.5 text-xs">
      <p className="flex items-center gap-1.5 rounded-md border border-separator bg-background px-2.5 py-2 text-ink-muted">
        <AlertTriangle aria-hidden className="size-3.5 shrink-0 text-ochre-ink" />
        {compare.disclaimer}
      </p>
      {bucket('Lost all support', compare.lostAllSupport, true)}
      {bucket('Retained independent support', compare.retainedIndependentSupport, false)}
      {bucket('Changed scope or strength', compare.changedScopeOrStrength, true)}
      {bucket('Newly appeared', compare.newlyAppeared, false)}
      {bucket('Unresolved', compare.unresolved, true)}
      <p className="text-ink-muted tabular-nums">
        Stable conclusions: {compare.stableCount} unchanged.
      </p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button size="xs" variant="outline" onClick={onTryInChat}>
          <ShieldCheck aria-hidden className="size-3" />
          Use this fork in chat
        </Button>
        <Button size="xs" disabled={!canApply || busy} onClick={onApply}>
          <Check aria-hidden className="size-3" />
          Apply selected edits ({Object.keys(edits).length})
        </Button>
        <Button
          size="xs"
          variant="ghost"
          className="text-error-ink hover:text-error-ink"
          disabled={busy}
          onClick={onDiscard}
        >
          <Trash2 aria-hidden className="size-3" />
          Discard fork
        </Button>
      </div>
    </div>
  )
}

interface ForkScope {
  /** The record chosen, and the name it is shown by; `typed` is a name not yet matched. */
  person: string
  personName: string
  typed: string
  source: string
  sourceName: string
  issueKey: string
  eraStart: string
  eraEnd: string
  ambiguous: readonly string[]
  mode: ForkMode
  strict: boolean
}

/** The request a preview describes and a creation then sends, exactly. */
function buildForkRequest(scope: ForkScope): Omit<CreateMemoryForkRequest, 'operationId'> {
  const person = scope.person.trim()
  const source = scope.source.trim()
  const excluded = scope.personName || scope.sourceName
  const label = excluded ? `Without ${excluded}` : 'Memory fork'
  return {
    label,
    ...(person ? { excludePersonIds: [person, ...scope.ambiguous] } : {}),
    ...(source ? { excludeSourceIds: [source] } : {}),
    ...(scope.issueKey ? { excludeIssueKeys: [scope.issueKey] } : {}),
    ...(scope.eraStart && scope.eraEnd
      ? { excludeEra: { start: scope.eraStart, end: scope.eraEnd } }
      : {}),
    mode: scope.mode,
    strict: scope.strict,
  }
}

function allRows(compare: MemoryForkCompareResponse | undefined) {
  return compare
    ? [
        ...compare.lostAllSupport,
        ...compare.changedScopeOrStrength,
        ...compare.unresolved,
      ]
    : []
}

/** The row's value a person starts from: a belief with no support left starts empty. */
function startingValue(compare: MemoryForkCompareResponse, item: BeliefAssessmentView) {
  return compare.lostAllSupport.includes(item) ? '' : item.displayValue
}

/** Finds the person by name, so nobody has to know a record's id. */
function PersonPicker({
  scope,
  onChange,
}: {
  scope: ForkScope
  onChange: (next: Partial<ForkScope>) => void
}) {
  const model = useDataModel().data
  const types = useMemo(
    () => model?.objectTypes.filter((type) => builtInName(type) === 'person') ?? [],
    [model],
  )
  const typed = scope.typed.trim()
  const found = useCrmRecordSearch(types, typed, typed !== '')
  const matches = types.flatMap((type) =>
    found.recordsOf(type).map((record) => ({
      id: record.id,
      name: recordTitle(type, record),
    })),
  )
  const failed = types.some((type) => found.statusOf(type) === 'failed')
  return (
    <div className="flex flex-col gap-1">
      <Input
        size="sm"
        placeholder="Person to leave out"
        aria-label="Person to leave out"
        value={scope.typed || scope.personName}
        onChange={(e) =>
          onChange({
            typed: e.target.value,
            person: '',
            personName: '',
            ambiguous: [],
          })
        }
      />
      {typed !== '' && matches.length > 0 && (
        <ul className="flex flex-wrap gap-1">
          {matches.map((match) => (
            <li key={match.id}>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  onChange({ typed: '', person: match.id, personName: match.name })
                }
              >
                {match.name}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {failed && (
        <p role="alert" className="text-error-ink">
          Could not search your people.
        </p>
      )}
    </div>
  )
}

function SourcePicker({
  scope,
  onChange,
}: {
  scope: ForkScope
  onChange: (next: Partial<ForkScope>) => void
}) {
  const sources = useQuery({
    queryKey: ['theorem', 'memory', 'sources', {}],
    queryFn: async () => (await listSources({})).sources,
    retry: false,
  })
  const adapters = useQuery({
    queryKey: ['theorem', 'memory', 'source-adapters'],
    queryFn: listSourceAdapters,
    retry: false,
  })
  const options = (sources.data ?? []).map((source) => ({
    id: source.id,
    name: `${
      adapters.data?.adapters.find((item) => item.id === source.adapter)?.label ??
      source.adapter
    } · ${source.accountRef}`,
  }))
  return (
    <div className="flex flex-col gap-1">
      <select
        aria-label="Source to leave out"
        className="h-7.5 rounded-lg border border-input bg-background px-2 text-ink"
        value={scope.source}
        onChange={(e) =>
          onChange({
            source: e.target.value,
            sourceName:
              options.find((option) => option.id === e.target.value)?.name ?? '',
          })
        }
      >
        <option value="">No source left out</option>
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
      {sources.error && (
        <p role="alert" className="text-error-ink">
          Could not list your sources: {describeError(sources.error)}
        </p>
      )}
    </div>
  )
}

function ForkScopeForm({
  scope,
  busy,
  onChange,
  onPreview,
}: {
  scope: ForkScope
  busy: boolean
  onChange: (next: Partial<ForkScope>) => void
  onPreview: () => void
}) {
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        <PersonPicker scope={scope} onChange={onChange} />
        <SourcePicker scope={scope} onChange={onChange} />
        <Input
          size="sm"
          type="date"
          aria-label="Era start"
          value={scope.eraStart}
          onChange={(e) => onChange({ eraStart: e.target.value })}
        />
        <Input
          size="sm"
          type="date"
          aria-label="Era end"
          value={scope.eraEnd}
          onChange={(e) => onChange({ eraEnd: e.target.value })}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-ink">
          <input
            type="radio"
            name="fork-mode"
            checked={scope.mode === 'exclude_connected_evidence'}
            onChange={() => onChange({ mode: 'exclude_connected_evidence' })}
          />
          Exclude connected evidence
        </label>
        <label className="flex items-center gap-1.5 text-ink">
          <input
            type="radio"
            name="fork-mode"
            checked={scope.mode === 'remove_mentions'}
            onChange={() => onChange({ mode: 'remove_mentions' })}
          />
          Remove mentions only
        </label>
        <label className="flex items-center gap-1.5 text-ink">
          <Switch
            checked={scope.strict}
            onCheckedChange={(strict) => onChange({ strict })}
          />
          Strict isolation
        </label>
      </div>

      <Button
        size="sm"
        className="self-start"
        disabled={busy || scope.typed.trim() !== ''}
        onClick={onPreview}
      >
        {busy ? 'Checking…' : 'Preview'}
      </Button>
    </>
  )
}

function buildActiveFork(fork: MemoryForkView, label: string, summary: string) {
  return {
    forkId: fork.forkId,
    label,
    isolationMode: fork.isolationMode,
    excludedSummary: summary,
    expiresAt: fork.expiresAt,
  }
}

function describeApplied(
  appliedCount: number,
  conflicts: readonly string[],
  compare: MemoryForkCompareResponse | undefined,
): string {
  const applied = `Applied ${appliedCount} reviewed ${appliedCount === 1 ? 'edit' : 'edits'}.`
  if (!conflicts.length) return applied
  const names = conflicts.map(
    (key) => allRows(compare).find((row) => row.issueKey === key)?.predicate ?? 'another belief',
  )
  return `${applied} ${conflicts.length} could not be applied because ${names.join(', ')} changed since the fork was made.`
}

function useForkCompare(fork: MemoryForkView) {
  return useQuery({
    queryKey: ['theorem', 'memory', 'fork-compare', fork.forkId],
    queryFn: () =>
      compareMemoryFork(fork.forkId).catch((error: unknown) => {
        forgetIfGone(fork.forkId, error)
        throw error
      }),
    enabled: fork.isolationMode !== 'declined',
    retry: false,
  })
}

/** An expired or unknown fork is gone for good, here and in every chat. */
function forgetIfGone(forkId: string, error: unknown) {
  if (error instanceof TheoremError && [404, 410].includes(error.statusCode ?? 0)) {
    useActiveMemoryFork.getState().forget(forkId)
  }
}

/** Every selected row carries a value that is not the one it already has. */
function canApplyEdits(rows: readonly BeliefAssessmentView[], edits: RowEdits) {
  const selected = rows.filter((row) => row.issueKey in edits)
  return (
    selected.length > 0 &&
    selected.every((row) => {
      const text = edits[row.issueKey]!.trim()
      return text !== '' && text !== row.displayValue
    })
  )
}

function useApplyEdits(
  fork: MemoryForkView,
  rows: readonly BeliefAssessmentView[],
  edits: RowEdits,
  onApplied: (message: string) => void,
  compare: MemoryForkCompareResponse | undefined,
) {
  const queryClient = useQueryClient()
  const selected = rows.filter((row) => row.issueKey in edits)
  return useMutation({
    mutationFn: () =>
      applyMemoryFork(fork.forkId, {
        expectedParentVersion: fork.baseGraphVersion,
        reviewedEdits: selected.map((row) => ({
          issueKey: row.issueKey,
          value: edits[row.issueKey]!.trim(),
          rationale: 'Reviewed after trying without',
        })),
      }),
    onSuccess: (res) => {
      onApplied(describeApplied(res.appliedCount, res.conflicts, compare))
      void queryClient.invalidateQueries({ queryKey: ['theorem', 'memory'] })
      for (const row of selected) refreshRecord(queryClient, row.crmFieldRef?.recordId)
    },
  })
}

function refreshRecord(queryClient: QueryClient, recordId: string | undefined) {
  if (!recordId) return
  void queryClient.invalidateQueries({ queryKey: crmKeys.record(recordId) })
  void queryClient.invalidateQueries({ queryKey: crmKeys.changes(recordId) })
}

function ForkOutcomeView({
  fork,
  label,
  summary,
  activeThreadKey,
  onDiscarded,
}: {
  fork: MemoryForkView
  label: string
  summary: string
  activeThreadKey?: string
  onDiscarded: (message: string) => void
}) {
  const [edits, setEdits] = useState<RowEdits>({})
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const compareQuery = useForkCompare(fork)
  const compare = compareQuery.data
  const rows = allRows(compare)
  const applyMut = useApplyEdits(fork, rows, edits, (message) => {
    setStatusMessage(message)
    setEdits({})
  }, compare)

  const discardMut = useMutation({
    mutationFn: () => discardMemoryFork(fork.forkId),
    onSuccess: () => {
      useActiveMemoryFork.getState().forget(fork.forkId)
      onDiscarded('Fork discarded. Parent memory remains unchanged.')
    },
  })

  const activateFork = () => {
    const active = buildActiveFork(fork, label, summary)
    const store = useActiveMemoryFork.getState()
    if (activeThreadKey) {
      store.set(activeThreadKey, active)
      setStatusMessage(`"${label}" is now active for this conversation.`)
    } else {
      store.setNextNewThreadFork(active)
      setStatusMessage(`"${label}" will be used for your next new conversation.`)
    }
  }

  const toggleEdit = (item: BeliefAssessmentView) =>
    setEdits((prev) => {
      if (item.issueKey in prev) {
        const { [item.issueKey]: _dropped, ...rest } = prev
        return rest
      }
      return { ...prev, [item.issueKey]: startingValue(compare!, item) }
    })

  const canApply = canApplyEdits(rows, edits)

  const error = compareQuery.error ?? applyMut.error ?? discardMut.error

  return (
    <>
      {compare && (
        <ComparisonResults
          compare={compare}
          edits={edits}
          canApply={canApply}
          onToggleEdit={toggleEdit}
          onEditValue={(issueKey, value) =>
            setEdits((prev) => ({ ...prev, [issueKey]: value }))
          }
          onApply={() => applyMut.mutate()}
          onDiscard={() => discardMut.mutate()}
          onTryInChat={activateFork}
          busy={applyMut.isPending || discardMut.isPending}
        />
      )}
      {statusMessage && (
        <p role="status" className="text-ink">
          {statusMessage}
        </p>
      )}
      {error && (
        <p role="alert" className="text-error-ink">
          {describeError(error)}
        </p>
      )}
    </>
  )
}

const toggled = (list: readonly string[], id: string) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id]

/** The scope being chosen, what was previewed of it and the fork made from that. */
function useForkScope(initial: {
  personId: string
  sourceId: string
  issueKey: string
}) {
  const [scope, setScope] = useState<ForkScope>({
    person: initial.personId,
    personName: initial.personId && 'this person',
    typed: '',
    source: initial.sourceId,
    sourceName: initial.sourceId && 'this source',
    issueKey: initial.issueKey,
    eraStart: '',
    eraEnd: '',
    ambiguous: [],
    mode: 'exclude_connected_evidence',
    strict: true,
  })
  // What was previewed is what is created; a changed scope has to be previewed again.
  const [previewed, setPreviewed] = useState<{
    scope: ForkScope
    preview: MemoryForkPreview
  } | null>(null)
  const [fork, setFork] = useState<MemoryForkView | null>(null)
  const [discardedNotice, setDiscardedNotice] = useState<string | null>(null)

  const previewMut = useMutation({
    mutationFn: (next: ForkScope) =>
      previewMemoryFork(buildForkRequest(next)).then((preview) => ({
        scope: next,
        preview,
      })),
    onSuccess: setPreviewed,
  })

  const createMut = useMutation({
    mutationFn: (next: ForkScope) => createMemoryFork(buildForkRequest(next)),
    onSuccess: (created) => {
      setFork(created)
      setDiscardedNotice(null)
    },
  })

  const change = (next: Partial<ForkScope>) => {
    setScope((prev) => ({ ...prev, ...next }))
    setPreviewed(null)
  }

  const toggleAmbiguous = (id: string) => {
    if (!previewed) return
    previewMut.mutate({
      ...previewed.scope,
      ambiguous: toggled(previewed.scope.ambiguous, id),
    })
  }

  const request = previewed ? buildForkRequest(previewed.scope) : null

  const discard = (message: string) => {
    setFork(null)
    setPreviewed(null)
    setDiscardedNotice(message)
  }
  return {
    scope,
    previewed,
    fork,
    request,
    discardedNotice,
    previewMut,
    createMut,
    change,
    toggleAmbiguous,
    discard,
  }
}

/** What the fork is called and what it leaves out, as the chat pill shows them. */
function describeFork(
  request: Omit<CreateMemoryForkRequest, 'operationId'>,
  scope: ForkScope,
) {
  return {
    label: request.label ?? 'Isolated fork',
    summary: scope.personName || scope.sourceName || 'Custom exclusion',
  }
}

function NoticeLine({ text }: { text: string | null }) {
  if (!text) return null
  return (
    <p role="status" className="text-ink">
      {text}
    </p>
  )
}

function FailureLine({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <p role="alert" className="text-error-ink">
      {describeError(error)}
    </p>
  )
}

function PreviewedScope({
  preview,
  ambiguous,
  creating,
  busy,
  onToggleAmbiguous,
  onCreate,
}: {
  preview: MemoryForkPreview
  ambiguous: readonly string[]
  creating: boolean
  busy: boolean
  onToggleAmbiguous: (id: string) => void
  onCreate: () => void
}) {
  return (
    <>
      <ScopePreviewBox
        fork={preview}
        ambiguousSelected={new Set(ambiguous)}
        onToggleAmbiguous={onToggleAmbiguous}
      />
      {preview.isolationMode !== 'declined' && (
        <Button size="sm" className="self-start" disabled={busy} onClick={onCreate}>
          {creating ? 'Building clean view…' : 'Create isolated fork'}
        </Button>
      )}
    </>
  )
}

function CreatedFork({
  ambiguous,
  ...outcome
}: {
  ambiguous: readonly string[] | undefined
} & Parameters<typeof ForkOutcomeView>[0]) {
  return (
    <>
      <ScopePreviewBox
        fork={outcome.fork}
        ambiguousSelected={new Set(ambiguous)}
        onToggleAmbiguous={() => undefined}
      />
      <ForkOutcomeView {...outcome} />
    </>
  )
}

export function ForkCompare({
  defaultExcludePersonId = '',
  defaultExcludeSourceId = '',
  defaultExcludeIssueKey = '',
  activeThreadKey,
}: {
  defaultExcludePersonId?: string
  defaultExcludeSourceId?: string
  defaultExcludeIssueKey?: string
  activeThreadKey?: string
}) {
  const {
    scope,
    previewed,
    fork,
    request,
    discardedNotice,
    previewMut,
    createMut,
    change,
    toggleAmbiguous,
    discard,
  } = useForkScope({
    personId: defaultExcludePersonId,
    sourceId: defaultExcludeSourceId,
    issueKey: defaultExcludeIssueKey,
  })

  return (
    <section
      aria-label="Try without fork comparison"
      className="flex flex-col gap-3 rounded-lg border border-separator bg-raised p-3.5 text-xs"
    >
      <div className="flex items-center gap-1.5 text-sm font-medium text-ink">
        <GitBranch aria-hidden className="size-4 text-ink-muted" />
        Try without (isolated memory fork)
      </div>

      {fork ? (
        request && (
          <CreatedFork
            fork={fork}
            ambiguous={previewed?.scope.ambiguous}
            {...describeFork(request, scope)}
            activeThreadKey={activeThreadKey}
            onDiscarded={discard}
          />
        )
      ) : (
        <>
          <ForkScopeForm
            scope={scope}
            busy={previewMut.isPending}
            onChange={change}
            onPreview={() => previewMut.mutate(scope)}
          />
          {previewed && (
            <PreviewedScope
              preview={previewed.preview}
              ambiguous={previewed.scope.ambiguous}
              creating={createMut.isPending}
              busy={createMut.isPending || previewMut.isPending}
              onToggleAmbiguous={toggleAmbiguous}
              onCreate={() => createMut.mutate(previewed.scope)}
            />
          )}
        </>
      )}

      <NoticeLine text={discardedNotice} />
      <FailureLine error={previewMut.error ?? createMut.error} />
    </section>
  )
}
