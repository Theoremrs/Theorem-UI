// SOURCING: SPEC §9.1 & api-contract.md §4 "Try without" MemoryFork creation, scope preview, isolation verification and keep/discard/apply workflow, drawn as an Index view: the CRM table frame (./table-frame) with one group per outcome; the ported Twenty Tag
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { useNavigate, useRouter } from '@tanstack/react-router'
import {
  AlertTriangle,
  Box,
  Check,
  GitBranch,
  Layers,
  LogOut,
  PencilLine,
  ShieldCheck,
  Tag as TagIcon,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Switch } from '@/components/coss/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useDataModel } from '@/components/records/queries'
import { recordTitle } from '@/components/records/model'
import { Button } from '@/components/ui/button'
import { TheoremError } from '@theoremharness/sdk'
import { describeError } from '@/lib/theorem/client'
import {
  applyMemoryFork,
  compareMemoryFork,
  getMemoryFork,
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
import {
  useActiveMemoryFork,
  incognitoHolds,
  useIncognitoMode,
} from '@/lib/theorem/memory-session'
import { useOnline } from './use-online'
import {
  describeIncompleteCoverage,
  describeIsolationMode,
  describeScope,
  formatDay,
} from './belief-model'
import { predicateName } from './belief-panel'
import { peek, release, useHeld } from './held-state'
import { useMemoryNavigate, withoutOriginKey } from './navigation'
import { builtInName } from './model'
import { namedAccount } from '@/components/sources/model'
import { crmKeys } from './queries'
import { useCrmRecordSearch } from './record-search'
import { forgetKeptFork, keepFork, useKeptFork } from './kept-forks'
import { ListTable, PageHeader } from './table-frame'
import type { ListColumn } from './table-frame'
import { InlineBanner } from './twenty/inline-banner'
import { Tag } from './twenty/tag'

function AmbiguousMatches({
  matches,
  selected,
  onToggle,
}: {
  matches: MemoryForkPreview['scopePreview']['ambiguousMatches']
  selected?: ReadonlySet<string>
  onToggle: (match: { id: string; label: string }) => void
}) {
  if (!matches.length) return null
  return (
    <div className="flex flex-col gap-1 border-t border-separator pt-2">
      <span className="font-medium text-ink">
        These could also be the person you mean:
      </span>
      {matches.map((match) => (
        <div key={match.id} className="flex items-center gap-2 text-ink">
          <Checkbox
            aria-label={`Also leave out ${match.label}`}
            checked={Boolean(selected?.has(match.id))}
            onCheckedChange={() => onToggle(match)}
          />
          <span>{match.label}</span>
        </div>
      ))}
    </div>
  )
}

function ScopePreviewBox({
  fork,
  ambiguousSelected,
  onToggleAmbiguous,
}: {
  fork: MemoryForkPreview
  ambiguousSelected?: ReadonlySet<string>
  /** Absent once the comparison is made: the matches are settled. */
  onToggleAmbiguous?: (match: { id: string; label: string }) => void
}) {
  const iso = describeIsolationMode(fork.isolationMode, fork.untraceableReasons)
  const { scopePreview } = fork
  return (
    <div className="flex flex-col gap-2 border-t border-separator pt-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <Tag
          tone={
            iso.variant === 'success'
              ? 'teal'
              : iso.variant === 'error'
                ? 'error'
                : 'ochre'
          }
        >
          {iso.label}
        </Tag>
        <span className="text-ink-muted">
          {iso.detail}
          {'strictIsolationVerified' in fork && fork.strictIsolationVerified
            ? ' This chat can’t look up excluded material.'
            : ''}
        </span>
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
          <span>Also known as {scopePreview.resolvedAliases.join(', ')}</span>
        )}
        {scopePreview.linkedAccounts.length > 0 && (
          <span>Accounts: {scopePreview.linkedAccounts.join(', ')}</span>
        )}
        <span>
          {counted(scopePreview.coauthoredItems, 'item')} written together
        </span>
        <span>
          {counted(scopePreview.indirectDependents, 'other conclusion')} may
          change
        </span>
      </div>
      {onToggleAmbiguous && (
        <AmbiguousMatches
          matches={scopePreview.ambiguousMatches}
          selected={ambiguousSelected}
          onToggle={onToggleAmbiguous}
        />
      )}
    </div>
  )
}

/** What a person can do with a row of the comparison. */
type RowEdits = Readonly<Record<string, string>>

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

interface OutcomeRow {
  readonly item: BeliefAssessmentView
  /** Only a row that carries a change worth applying can be selected. */
  readonly editable: boolean
}

const OUTCOMES: ReadonlyArray<
  [keyof MemoryForkCompareResponse, string, boolean]
> = [
  ['lostAllSupport', 'No longer supported', true],
  ['retainedIndependentSupport', 'Still supported by others', false],
  ['changedScopeOrStrength', 'Narrower or weaker', true],
  ['newlyAppeared', 'Newly appeared', false],
  ['unresolved', 'Undecided', true],
]

function ComparisonResults({
  compare,
  edits,
  canApply,
  onToggleEdit,
  onEditValue,
  onApply,
  busy,
}: {
  compare: MemoryForkCompareResponse
  edits: RowEdits
  canApply: boolean
  onToggleEdit: (item: BeliefAssessmentView) => void
  onEditValue: (issueKey: string, value: string) => void
  onApply: () => void
  busy: boolean
}) {
  const groups = OUTCOMES.flatMap(([key, title, editable]) => {
    const items = compare[key] as readonly BeliefAssessmentView[]
    return items.length
      ? [{ title, rows: items.map((item) => ({ item, editable })) }]
      : []
  })
  const columns: ListColumn<OutcomeRow>[] = [
    {
      key: 'belief',
      label: 'Belief',
      icon: TagIcon,
      width: 180,
      sort: (row) => predicateName(row.item),
      cell: ({ item }) => (
        <span className="font-medium">{predicateName(item)}</span>
      ),
    },
    {
      key: 'value',
      label: 'Value',
      icon: Box,
      width: 220,
      sort: (row) => row.item.displayValue,
      cell: ({ item }) => item.displayValue,
    },
    {
      key: 'scope',
      label: 'Scope',
      icon: Layers,
      width: 130,
      sort: (row) => row.item.scope,
      cell: ({ item }) => <Tag variant="outline">{describeScope(item.scope)}</Tag>,
    },
    {
      key: 'change',
      label: 'Change',
      icon: PencilLine,
      width: 260,
      narrow: 'line',
      cell: ({ item, editable }) =>
        editable && (
          <span className="flex items-center gap-2">
            <Checkbox
              checked={item.issueKey in edits}
              aria-label={`Change ${predicateName(item)}`}
              onCheckedChange={() => onToggleEdit(item)}
            />
            {item.issueKey in edits && (
              <Input
                size="sm"
                aria-label={`New value for ${predicateName(item)}`}
                placeholder="New value"
                value={edits[item.issueKey]}
                onChange={(e) => onEditValue(item.issueKey, e.target.value)}
              />
            )}
          </span>
        ),
    },
  ]
  const incompleteCoverage = describeIncompleteCoverage(
    compare.incompleteCoverageReasons,
  )
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-separator px-3 py-1.5 text-xs">
        <p className="flex min-w-60 flex-1 items-center gap-1.5 text-ink-muted">
          <AlertTriangle
            aria-hidden
            className="size-3.5 shrink-0 text-ochre-ink"
          />
          {compare.disclaimer}
        </p>
        <span className="text-ink-muted tabular-nums">
          {counted(compare.stableCount, 'other conclusion')} unchanged.
        </span>
        {Object.keys(edits).length > 0 && (
          <Button
            size="xs"
            variant="outline"
            disabled={!canApply || busy}
            onClick={onApply}
          >
            <Check aria-hidden />
            Apply selected edits ({Object.keys(edits).length})
          </Button>
        )}
      </div>
      {incompleteCoverage && (
        <div className="shrink-0 border-b border-separator px-3 py-2">
          <InlineBanner icon={<AlertTriangle />} tone="attention">
            {incompleteCoverage}
          </InlineBanner>
        </div>
      )}
      <ListTable
        label="beliefs"
        groups={groups}
        rowId={(row) => row.item.issueKey}
        rowLabel={(row) => predicateName(row.item)}
        columns={columns}
      />
    </>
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
  issueName: string
  eraStart: string
  eraEnd: string
  ambiguous: ReadonlyArray<{ id: string; label: string }>
  mode: ForkMode
  strict: boolean
}

/** The request a preview describes and a creation then sends, exactly. */
function buildForkRequest(
  scope: ForkScope,
): Omit<CreateMemoryForkRequest, 'operationId'> {
  const person = scope.person.trim()
  const source = scope.source.trim()
  const excluded = scope.personName || scope.sourceName || scope.issueName
  const label = excluded ? `Without ${excluded}` : 'Comparison'
  return {
    label,
    ...(person
      ? {
          excludePersonIds: [
            person,
            ...scope.ambiguous.map((match) => match.id),
          ],
        }
      : {}),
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
function startingValue(
  compare: MemoryForkCompareResponse,
  item: BeliefAssessmentView,
) {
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
    () =>
      model?.objectTypes.filter((type) => builtInName(type) === 'person') ?? [],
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
                  onChange({
                    typed: '',
                    person: match.id,
                    personName: match.name,
                  })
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
    queryFn: () => listSourceAdapters(),
    retry: false,
  })
  const options = (sources.data ?? []).map((source) => ({
    id: source.id,
    name: [
      adapters.data?.adapters.find((item) => item.id === source.adapter)
        ?.label ?? source.adapter,
      namedAccount(source.accountRef),
    ]
      .filter(Boolean)
      .join(' · '),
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
              options.find((option) => option.id === e.target.value)?.name ??
              '',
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
          Leave out what connects to it
        </label>
        <label className="flex items-center gap-1.5 text-ink">
          <input
            type="radio"
            name="fork-mode"
            checked={scope.mode === 'remove_mentions'}
            onChange={() => onChange({ mode: 'remove_mentions' })}
          />
          Only remove mentions
        </label>
        <label className="flex items-center gap-1.5 text-ink">
          <Switch
            checked={scope.strict}
            onCheckedChange={(strict) => onChange({ strict })}
          />
          Leave out completely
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
    (key) =>
      allRows(compare).find((row) => row.issueKey === key)?.predicate ??
      'another belief',
  )
  return `${applied} ${conflicts.length} could not be applied because ${names.join(', ')} changed since this comparison was made.`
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

const isGone = (error: unknown) =>
  error instanceof TheoremError && [404, 410].includes(error.statusCode ?? 0)

/** An expired or unknown fork is gone for good, here and in every chat. */
function forgetIfGone(forkId: string, error: unknown) {
  if (isGone(error)) {
    useActiveMemoryFork.getState().forget(forkId)
    forgetKeptFork(forkId)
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
    networkMode: 'always',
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
      for (const row of selected)
        refreshRecord(queryClient, row.crmFieldRef?.recordId)
    },
  })
}

function refreshRecord(queryClient: QueryClient, recordId: string | undefined) {
  if (!recordId) return
  void queryClient.invalidateQueries({ queryKey: crmKeys.record(recordId) })
  void queryClient.invalidateQueries({ queryKey: crmKeys.changes(recordId) })
}

function DiscardDialog({
  open,
  onOpenChange,
  busy,
  onDiscard,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  busy: boolean
  onDiscard: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Discard this comparison?</DialogTitle>
          <DialogDescription>
            Edits you already applied stay in your memory.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            disabled={busy}
            onClick={() => {
              onOpenChange(false)
              onDiscard()
            }}
          >
            Discard
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** What can be done with a comparison; one the server lost can only be left. */
function ForkActions({
  gone,
  ready,
  onLeave,
  onChat,
  onKeep,
  onDiscard,
}: {
  gone: boolean
  ready: boolean
  onLeave: () => void
  onChat: () => void
  onKeep: () => void
  onDiscard: () => void
}) {
  if (gone)
    return (
      <Button size="sm" onClick={onLeave}>
        <LogOut aria-hidden />
        Leave
      </Button>
    )
  return (
    <>
      <Button size="sm" disabled={!ready} onClick={onChat}>
        <ShieldCheck aria-hidden />
        Chat this way
      </Button>
      <Button size="sm" variant="ghost" onClick={onKeep}>
        Keep for later
      </Button>
      <Button size="sm" variant="ghost" onClick={onDiscard}>
        Discard…
      </Button>
    </>
  )
}

function ForkMessages({
  status,
  error,
}: {
  status: string | null
  error: Error | null
}) {
  return (
    <>
      {status && (
        <p role="status" className="text-ink">
          {status}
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

function ForkOutcomeView({
  fork,
  label,
  summary,
  activeThreadKey,
  heldKey,
  onDiscarded,
  onKeep,
  onLeave,
  children,
}: {
  heldKey: string
  /** Leaves the comparison as it is, to come back to. */
  onKeep: () => void
  /** Leaves one the server no longer has. */
  onLeave: () => void
  /** What the isolation covers, under the bar. */
  children?: ReactNode
  fork: MemoryForkView
  label: string
  summary: string
  activeThreadKey?: string
  onDiscarded: (message: string) => void
}) {
  const [edits, setEdits] = useHeld<RowEdits>(`${heldKey}:edits`, {})
  const [confirming, setConfirming] = useState(false)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)

  const compareQuery = useForkCompare(fork)
  const compare = compareQuery.data
  const rows = allRows(compare)
  const applyMut = useApplyEdits(
    fork,
    rows,
    edits,
    (message) => {
      setStatusMessage(message)
      setEdits({})
    },
    compare,
  )

  const discardMut = useMutation({
    mutationFn: () => discardMemoryFork(fork.forkId),
    onSuccess: () => {
      useActiveMemoryFork.getState().forget(fork.forkId)
      forgetKeptFork(fork.forkId)
      onDiscarded('Comparison discarded. Your memory is unchanged.')
    },
  })

  const incognito = useIncognitoMode((s) => incognitoHolds(s, activeThreadKey))
  const navigate = useNavigate()
  const activateFork = () => {
    // A reopened comparison learns how complete it is from its results.
    const active = buildActiveFork(
      { ...fork, isolationMode: compare?.isolationMode ?? fork.isolationMode },
      label,
      summary,
    )
    const store = useActiveMemoryFork.getState()
    if (activeThreadKey) {
      store.set(activeThreadKey, active)
      setStatusMessage(`This chat is now “${label}”.`)
    } else {
      store.setNextNewThreadFork(active)
      setStatusMessage(`Your next new chat will be “${label}”.`)
      void navigate({ to: '/' })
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

  const online = useOnline()
  const canApply = online && canApplyEdits(rows, edits)

  const error = compareQuery.error ?? applyMut.error ?? discardMut.error
  const gone = isGone(compareQuery.error) || isGone(discardMut.error)

  return (
    <>
      <PageHeader icon={<GitBranch aria-hidden />} title={label}>
        <ForkActions
          gone={gone}
          ready={Boolean(compare) && !incognito}
          onLeave={onLeave}
          onChat={activateFork}
          onKeep={() => {
            setEdits({})
            onKeep()
          }}
          onDiscard={() => setConfirming(true)}
        />
      </PageHeader>
      <DiscardDialog
        open={confirming}
        onOpenChange={setConfirming}
        busy={discardMut.isPending}
        onDiscard={() => discardMut.mutate()}
      />
      {incognito && !gone && (
        <p className="text-ink-muted">End Incognito to chat this way.</p>
      )}
      {children}
      {Object.keys(edits).length > 0 && (
        <p className="px-3 text-ink-muted">
          Edits you have not applied are not kept.
        </p>
      )}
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
          busy={applyMut.isPending || discardMut.isPending}
        />
      )}
      <ForkMessages status={statusMessage} error={error} />
    </>
  )
}

type Match = ForkScope['ambiguous'][number]

const toggled = (list: readonly Match[], match: Match) =>
  list.some((other) => other.id === match.id)
    ? list.filter((other) => other.id !== match.id)
    : [...list, match]

/** Every identity that will be left out, by name; an added one can be taken back. */
function LeftOut({
  scope,
  onRemove,
}: {
  scope: ForkScope
  onRemove?: (match: Match) => void
}) {
  const names = [scope.personName, scope.sourceName, scope.issueName].filter(
    Boolean,
  )
  if (!names.length) return null
  return (
    <ul aria-label="Left out" className="flex flex-wrap items-center gap-1.5">
      {names.map((name) => (
        <li key={name}>
          <Tag variant="outline">{name}</Tag>
        </li>
      ))}
      {scope.ambiguous.map((match) => (
        <li key={match.id} className="flex items-center gap-0.5">
          <Tag variant="outline">{match.label}</Tag>
          {onRemove && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Stop leaving out ${match.label}`}
              onClick={() => onRemove(match)}
            >
              <X aria-hidden />
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
}

/** What was previewed, the fork made of it and the notice left after it. */
interface ForkState {
  previewed: { scope: ForkScope; preview: MemoryForkPreview } | null
  fork: MemoryForkView | null
  discardedNotice: string | null
}

const UNMADE: ForkState = { previewed: null, fork: null, discardedNotice: null }

/** The scope being chosen, what was previewed of it and the fork made from that. */
function useForkScope(
  heldKey: string,
  initial: {
    personId: string
    sourceId: string
    issueKey: string
    name: string
  },
) {
  const [scope, setScope] = useHeld<ForkScope>(`${heldKey}:scope`, {
    person: initial.personId,
    personName: initial.personId && (initial.name || 'this person'),
    typed: '',
    source: initial.sourceId,
    sourceName: initial.sourceId && (initial.name || 'this source'),
    issueKey: initial.issueKey,
    issueName: initial.issueKey && initial.name,
    eraStart: '',
    eraEnd: '',
    ambiguous: [],
    mode: 'exclude_connected_evidence',
    strict: true,
  })
  // What was previewed is what is created; a changed scope has to be previewed again.
  const [{ previewed, fork, discardedNotice }, setState] = useHeld(
    heldKey,
    UNMADE,
  )
  const hold = (next: Partial<ForkState>) =>
    setState((current) => ({ ...current, ...next }))

  const previewMut = useMutation({
    // A notice about the last comparison is not about this one.
    onMutate: () => hold({ discardedNotice: null }),
    mutationFn: (next: ForkScope) =>
      previewMemoryFork(buildForkRequest(next)).then((preview) => ({
        scope: next,
        preview,
      })),
    onSuccess: (next) => hold({ previewed: next }),
  })

  const createMut = useMutation({
    mutationFn: (next: ForkScope) => createMemoryFork(buildForkRequest(next)),
    onSuccess: (created) => {
      keepFork(heldKey, created.forkId)
      hold({ fork: created, discardedNotice: null })
    },
  })

  const change = (next: Partial<ForkScope>) => {
    setScope((prev) => ({ ...prev, ...next }))
    hold({ previewed: null })
  }

  const toggleAmbiguous = (match: Match) => {
    if (!previewed) return
    const next = {
      ...previewed.scope,
      ambiguous: toggled(previewed.scope.ambiguous, match),
    }
    setScope(next)
    previewMut.mutate(next)
  }

  const request = previewed ? buildForkRequest(previewed.scope) : null

  const discard = (message: string) => {
    release(`${heldKey}:scope`, `${heldKey}:edits`)
    hold({ ...UNMADE, discardedNotice: message })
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
    label: request.label ?? 'Comparison',
    summary:
      scope.personName ||
      scope.sourceName ||
      scope.issueName ||
      'Custom exclusion',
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
  name,
  preview,
  ambiguous,
  creating,
  busy,
  onToggleAmbiguous,
  onCreate,
}: {
  /** What the person knows the left-out thing as. */
  name: string
  preview: MemoryForkPreview
  ambiguous: readonly string[]
  creating: boolean
  busy: boolean
  onToggleAmbiguous: (match: Match) => void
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
        <Button
          size="sm"
          className="self-start"
          disabled={busy}
          onClick={onCreate}
        >
          {creating ? 'Setting up…' : `Compare without ${name}`}
        </Button>
      )}
    </>
  )
}

function CreatedFork({
  scope,
  ...outcome
}: Parameters<typeof ForkOutcomeView>[0] & { scope: ForkScope }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ForkOutcomeView {...outcome}>
        <div className="flex shrink-0 flex-col gap-2 px-3 py-2 [&>*]:border-t-0 [&>*]:pt-0">
          <LeftOut scope={scope} />
          <ScopePreviewBox fork={outcome.fork} />
        </div>
      </ForkOutcomeView>
    </div>
  )
}

/**
 * Opened on a subject, the comparison is made at once when nothing about it
 * needs the person's say: every match certain and isolation complete.
 */
function useStartOnSubject(
  ready: boolean,
  {
    scope,
    previewed,
    fork,
    previewMut,
    createMut,
  }: ReturnType<typeof useForkScope>,
  /** One is already kept: the person says whether to make another. */
  kept: boolean,
) {
  const started = useRef(false)
  useEffect(() => {
    // What is already held was started before the width changed.
    if (!ready || started.current) return
    started.current = true
    if (previewed || fork || kept) return
    previewMut.mutate(scope, {
      onSuccess: ({ preview }) => {
        if (
          preview.isolationMode === 'strict' &&
          !preview.scopePreview.ambiguousMatches.length
        )
          createMut.mutate(scope)
      },
    })
    // Once, for the subject the view was opened on; the view is keyed by it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])
}

/** Choosing what to leave out, and seeing what that covers before it is made. */
function ForkSetup({
  setup,
  hasSubject,
}: {
  setup: ReturnType<typeof useForkScope>
  hasSubject: boolean
}) {
  const { scope, previewed, previewMut, createMut, change, toggleAmbiguous } =
    setup
  const [changing, setChanging] = useState(!hasSubject)
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-xl flex-col gap-3 px-4 py-6">
        {changing ? (
          <ForkScopeForm
            scope={scope}
            busy={previewMut.isPending}
            onChange={change}
            onPreview={() => previewMut.mutate(scope)}
          />
        ) : (
          <Button
            size="xs"
            variant="ghost"
            className="self-start"
            onClick={() => setChanging(true)}
          >
            Change what is left out
          </Button>
        )}
        {previewed && (
          <LeftOut scope={previewed.scope} onRemove={toggleAmbiguous} />
        )}
        {previewed && (
          <PreviewedScope
            name={
              previewed.scope.personName ||
              previewed.scope.sourceName ||
              previewed.scope.issueName ||
              'it'
            }
            preview={previewed.preview}
            ambiguous={previewed.scope.ambiguous.map((match) => match.id)}
            creating={createMut.isPending}
            busy={createMut.isPending || previewMut.isPending}
            onToggleAmbiguous={toggleAmbiguous}
            onCreate={() => createMut.mutate(previewed.scope)}
          />
        )}
      </div>
    </div>
  )
}

/**
 * A comparison kept from before, reopened from its id alone. Its scope and
 * expiry are read from the server; until it answers, or where it cannot, they
 * are left unsaid, and the server refuses it once it is gone.
 */
function useResumed(heldKey: string, keptId: string | undefined) {
  const [forkId, setForkId] = useHeld<string>(`${heldKey}:resumed`, '')
  const [declined, setDeclined] = useHeld(`${heldKey}:declined`, false)
  const read = useQuery({
    queryKey: ['theorem', 'memory', 'fork', forkId],
    queryFn: () =>
      // Only the comparison forgets a fork: a server without this route also
      // answers 404.
      getMemoryFork(forkId),
    enabled: Boolean(forkId),
    retry: false,
  })
  const unread: MemoryForkView | undefined = forkId
    ? {
        forkId,
        baseGraphVersion: 0,
        policyEpoch: 0,
        strictIsolationVerified: false,
        isolationMode: 'limited',
        untraceableReasons: [],
        scopePreview: {
          resolvedAliases: [],
          linkedAccounts: [],
          coauthoredItems: 0,
          indirectDependents: 0,
          ambiguousMatches: [],
        },
        expiresAt: '9999-12-31T00:00:00Z',
      }
    : undefined
  // An answer with no scope in it is not this route's.
  const covers = forkId && read.data?.scopePreview ? read.data : undefined
  return {
    fork: covers ?? unread,
    /** What the server said about it, once it has. */
    covers,
    offered: Boolean(keptId) && !declined,
    open: () => setForkId(keptId!),
    decline: () => {
      setForkId('')
      setDeclined(true)
    },
  }
}

function KeptOffer({
  name,
  onOpen,
  onNew,
}: {
  name: string
  onOpen: () => void
  onNew: () => void
}) {
  return (
    <div className="flex flex-col items-start gap-2 px-3 py-3">
      <p className="text-ink">You kept a comparison without {name}.</p>
      <span className="flex flex-wrap gap-1.5">
        <Button size="sm" onClick={onOpen}>
          Open the kept comparison
        </Button>
        <Button size="sm" variant="ghost" onClick={onNew}>
          Start a new one
        </Button>
      </span>
    </div>
  )
}

export function ForkCompare({
  heldKey = 'fork:chosen',
  defaultExcludePersonId = '',
  defaultExcludeSourceId = '',
  defaultExcludeIssueKey = '',
  subjectName = '',
  activeThreadKey,
}: {
  /** What the comparison is held under while the person is elsewhere. */
  heldKey?: string
  /** What the person knows the left-out thing as. */
  subjectName?: string
  defaultExcludePersonId?: string
  defaultExcludeSourceId?: string
  defaultExcludeIssueKey?: string
  activeThreadKey?: string
}) {
  const setup = useForkScope(heldKey, {
    personId: defaultExcludePersonId,
    sourceId: defaultExcludeSourceId,
    issueKey: defaultExcludeIssueKey,
    name: subjectName,
  })
  const { scope, fork, request, discard, previewMut, createMut } = setup
  const hasSubject = Boolean(
    defaultExcludePersonId || defaultExcludeSourceId || defaultExcludeIssueKey,
  )
  const router = useRouter()
  const { openSubject } = useMemoryNavigate()
  // Leaving a comparison goes back to where it was opened from. One reached by
  // its address alone has no such place, and goes to what it was about.
  const back = () => {
    if (!hasSubject || (heldKey && peek(withoutOriginKey(heldKey)))) router.history.back()
    else if (defaultExcludePersonId) openSubject({ kind: 'person', id: defaultExcludePersonId })
    else if (defaultExcludeSourceId) openSubject({ kind: 'source', id: defaultExcludeSourceId })
    else openSubject({ kind: 'issue', id: defaultExcludeIssueKey })
  }
  const leave = (message: string) => {
    discard(message)
    if (hasSubject) back()
  }
  const kept = useKeptFork(heldKey)
  const resumed = useResumed(heldKey, fork ? undefined : kept.forkId)
  const offered = hasSubject && !fork && !resumed.fork && resumed.offered
  useStartOnSubject(hasSubject && kept.known, setup, Boolean(kept.forkId))

  return (
    <section
      aria-label="Try without"
      className="flex h-full min-w-0 flex-col bg-background text-xs"
    >
      {!fork && !resumed.fork && (
        <>
          <PageHeader
            icon={<GitBranch aria-hidden />}
            title={subjectName ? `Try without ${subjectName}` : 'Try without'}
          />
          {offered ? (
            <KeptOffer
              name={subjectName}
              onOpen={resumed.open}
              onNew={() => {
                resumed.decline()
                previewMut.mutate(scope)
              }}
            />
          ) : (
            <ForkSetup setup={setup} hasSubject={hasSubject} />
          )}
        </>
      )}
      {fork && request && (
        <CreatedFork
          fork={fork}
          {...describeFork(request, scope)}
          scope={scope}
          heldKey={heldKey}
          activeThreadKey={activeThreadKey}
          onDiscarded={leave}
          onKeep={back}
          onLeave={() => leave('This comparison has expired.')}
        />
      )}
      {!fork && resumed.fork && (
        <ForkOutcomeView
          fork={resumed.fork}
          label={`Without ${subjectName}`}
          summary={subjectName}
          heldKey={heldKey}
          activeThreadKey={activeThreadKey}
          onDiscarded={(message) => {
            resumed.decline()
            leave(message)
          }}
          onKeep={back}
          onLeave={() => {
            resumed.decline()
            leave('This comparison has expired.')
          }}
        >
          {resumed.covers && (
            <div className="flex shrink-0 flex-col gap-2 px-3 py-2 [&>*]:border-t-0 [&>*]:pt-0">
              <ScopePreviewBox fork={resumed.covers} />
              <p className="text-ink-muted">
                Available until {formatDay(resumed.covers.expiresAt)}
              </p>
            </div>
          )}
        </ForkOutcomeView>
      )}
      <div className="shrink-0 px-3 empty:hidden [&>*]:py-1.5">
        <NoticeLine text={setup.discardedNotice} />
        <FailureLine error={previewMut.error ?? createMut.error} />
      </div>
    </section>
  )
}
