// SOURCING: SPEC §9.1 & api-contract.md §4 "Try without" MemoryFork creation, scope preview, isolation verification, comparison buckets, and keep/discard/apply workflow
import { useMutation, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Check, GitBranch, ShieldCheck, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Switch } from '@/components/coss/switch'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  applyMemoryFork,
  compareMemoryFork,
  createMemoryFork,
  discardMemoryFork,
} from '@/lib/theorem/memory'
import type {
  BeliefAssessmentView,
  ForkMode,
  MemoryForkCompareResponse,
  MemoryForkView,
} from '@/lib/theorem/memory'
import { useActiveMemoryFork } from '@/lib/theorem/memory-session'
import { describeIsolationMode } from './belief-model'

function ScopePreviewBox({
  fork,
  ambiguousSelected,
  onToggleAmbiguous,
}: {
  fork: MemoryForkView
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
            Refine ambiguous matches:
          </span>
          {scopePreview.ambiguousMatches.map((match) => (
            <label key={match.id} className="flex items-center gap-2 text-ink">
              <Checkbox
                checked={ambiguousSelected.has(match.id)}
                onCheckedChange={() => onToggleAmbiguous(match.id)}
              />
              {match.label}
            </label>
          ))}
        </div>
      )}
    </div>
  )
}

function ComparisonBucket({
  title,
  items,
  selectedEdits,
  onToggleEdit,
}: {
  title: string
  items: readonly BeliefAssessmentView[]
  selectedEdits: ReadonlySet<string>
  onToggleEdit: (issueKey: string) => void
}) {
  if (!items.length) return null
  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-separator bg-background p-2.5">
      <h4 className="text-xs font-medium text-ink">
        {title} ({items.length})
      </h4>
      <ul className="flex flex-col gap-1 text-xs">
        {items.map((item) => (
          <li
            key={item.issueKey}
            className="flex items-start justify-between gap-2"
          >
            <label className="flex items-start gap-2 text-ink">
              <Checkbox
                checked={selectedEdits.has(item.issueKey)}
                onCheckedChange={() => onToggleEdit(item.issueKey)}
              />
              <span>
                <span className="font-medium">{item.predicate}:</span>{' '}
                {item.displayValue}
              </span>
            </label>
            <span className="shrink-0 text-ink-muted">{item.scope}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function ComparisonResults({
  compare,
  selectedEdits,
  onToggleEdit,
  onApply,
  onDiscard,
  onTryInChat,
  busy,
}: {
  compare: MemoryForkCompareResponse
  selectedEdits: ReadonlySet<string>
  onToggleEdit: (issueKey: string) => void
  onApply: () => void
  onDiscard: () => void
  onTryInChat?: () => void
  busy: boolean
}) {
  return (
    <div className="flex flex-col gap-2.5 text-xs">
      <p className="flex items-center gap-1.5 rounded-md border border-separator bg-background px-2.5 py-2 text-ink-muted">
        <AlertTriangle aria-hidden className="size-3.5 shrink-0 text-ochre-ink" />
        {compare.disclaimer}
      </p>
      <ComparisonBucket
        title="Lost all support"
        items={compare.lostAllSupport}
        selectedEdits={selectedEdits}
        onToggleEdit={onToggleEdit}
      />
      <ComparisonBucket
        title="Retained independent support"
        items={compare.retainedIndependentSupport}
        selectedEdits={selectedEdits}
        onToggleEdit={onToggleEdit}
      />
      <ComparisonBucket
        title="Changed scope or strength"
        items={compare.changedScopeOrStrength}
        selectedEdits={selectedEdits}
        onToggleEdit={onToggleEdit}
      />
      <ComparisonBucket
        title="Newly appeared"
        items={compare.newlyAppeared}
        selectedEdits={selectedEdits}
        onToggleEdit={onToggleEdit}
      />
      <ComparisonBucket
        title="Unresolved"
        items={compare.unresolved}
        selectedEdits={selectedEdits}
        onToggleEdit={onToggleEdit}
      />
      <p className="text-ink-muted tabular-nums">
        Stable conclusions: {compare.stableCount} unchanged.
      </p>
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {onTryInChat && (
          <Button size="xs" variant="outline" onClick={onTryInChat}>
            <ShieldCheck aria-hidden className="size-3" />
            Use this fork in chat
          </Button>
        )}
        <Button
          size="xs"
          disabled={selectedEdits.size === 0 || busy}
          onClick={onApply}
        >
          <Check aria-hidden className="size-3" />
          Apply selected edits ({selectedEdits.size})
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

function buildForkRequest(params: {
  personId: string
  sourceId: string
  issueKey: string
  eraStart: string
  eraEnd: string
  ambiguousSelected: ReadonlySet<string>
  mode: ForkMode
  strict: boolean
}) {
  const person = params.personId.trim()
  const source = params.sourceId.trim()
  const label = person
    ? `Without ${person}`
    : source
      ? `Without ${source}`
      : 'Memory fork'
  return {
    label,
    ...(person
      ? { excludePersonIds: [person, ...params.ambiguousSelected] }
      : {}),
    ...(source ? { excludeSourceIds: [source] } : {}),
    ...(params.issueKey ? { excludeIssueKeys: [params.issueKey] } : {}),
    ...(params.eraStart && params.eraEnd
      ? { excludeEra: { start: params.eraStart, end: params.eraEnd } }
      : {}),
    mode: params.mode,
    strict: params.strict,
  }
}

function collectSelectedEdits(
  compare: MemoryForkCompareResponse | undefined,
  forkId: string,
  selectedEdits: ReadonlySet<string>,
) {
  const all = compare
    ? [
        ...compare.lostAllSupport,
        ...compare.retainedIndependentSupport,
        ...compare.changedScopeOrStrength,
        ...compare.newlyAppeared,
        ...compare.unresolved,
      ]
    : []
  return all
    .filter((item) => selectedEdits.has(item.issueKey))
    .map((item) => ({
      issueKey: item.issueKey,
      value: item.value,
      rationale: `Applied reviewed edit from fork ${forkId}`,
    }))
}

function ForkScopeForm({
  personId,
  sourceId,
  eraStart,
  eraEnd,
  mode,
  strict,
  creating,
  onPersonChange,
  onSourceChange,
  onEraStartChange,
  onEraEndChange,
  onModeChange,
  onStrictChange,
  onCreate,
}: {
  personId: string
  sourceId: string
  eraStart: string
  eraEnd: string
  mode: ForkMode
  strict: boolean
  creating: boolean
  onPersonChange: (v: string) => void
  onSourceChange: (v: string) => void
  onEraStartChange: (v: string) => void
  onEraEndChange: (v: string) => void
  onModeChange: (v: ForkMode) => void
  onStrictChange: (v: boolean) => void
  onCreate: () => void
}) {
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        <Input
          size="sm"
          placeholder="Exclude person ID (e.g. person:noor)"
          aria-label="Exclude person ID"
          value={personId}
          onChange={(e) => onPersonChange(e.target.value)}
        />
        <Input
          size="sm"
          placeholder="Exclude source ID"
          aria-label="Exclude source ID"
          value={sourceId}
          onChange={(e) => onSourceChange(e.target.value)}
        />
        <Input
          size="sm"
          placeholder="Era start (YYYY-MM-DD)"
          aria-label="Era start"
          value={eraStart}
          onChange={(e) => onEraStartChange(e.target.value)}
        />
        <Input
          size="sm"
          placeholder="Era end (YYYY-MM-DD)"
          aria-label="Era end"
          value={eraEnd}
          onChange={(e) => onEraEndChange(e.target.value)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5 text-ink">
          <input
            type="radio"
            name="fork-mode"
            checked={mode === 'exclude_connected_evidence'}
            onChange={() => onModeChange('exclude_connected_evidence')}
          />
          Exclude connected evidence
        </label>
        <label className="flex items-center gap-1.5 text-ink">
          <input
            type="radio"
            name="fork-mode"
            checked={mode === 'remove_mentions'}
            onChange={() => onModeChange('remove_mentions')}
          />
          Remove mentions only
        </label>
        <label className="flex items-center gap-1.5 text-ink">
          <Switch checked={strict} onCheckedChange={onStrictChange} />
          Strict isolation
        </label>
      </div>

      <Button
        size="sm"
        className="self-start"
        disabled={creating}
        onClick={onCreate}
      >
        {creating ? 'Building clean view…' : 'Create isolated fork'}
      </Button>
    </>
  )
}

function toggleKeyInSet(
  setter: React.Dispatch<React.SetStateAction<Set<string>>>,
  id: string,
) {
  setter((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
}

function buildActiveFork(
  fork: MemoryForkView,
  personId: string,
  sourceId: string,
) {
  return {
    forkId: fork.forkId,
    label: personId ? `Without ${personId}` : 'Isolated fork',
    isolationMode: fork.isolationMode,
    excludedSummary: personId || sourceId || 'Custom exclusion',
  }
}

function clearForkActivation(
  forkId: string,
  activeThreadKey: string | undefined,
) {
  const store = useActiveMemoryFork.getState()
  if (activeThreadKey) store.set(activeThreadKey, null)
  if (store.defaultFork?.forkId === forkId) store.setDefaultFork(null)
}

function ForkOutcomeView({
  fork,
  personId,
  sourceId,
  activeThreadKey,
  ambiguousSelected,
  onToggleAmbiguous,
  onDiscarded,
}: {
  fork: MemoryForkView
  personId: string
  sourceId: string
  activeThreadKey?: string
  ambiguousSelected: ReadonlySet<string>
  onToggleAmbiguous: (id: string) => void
  onDiscarded: (message: string) => void
}) {
  const [selectedEdits, setSelectedEdits] = useState<Set<string>>(new Set())
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const setThreadFork = useActiveMemoryFork((s) => s.set)
  const setDefaultFork = useActiveMemoryFork((s) => s.setDefaultFork)

  const compareQuery = useQuery({
    queryKey: ['theorem', 'memory', 'fork-compare', fork.forkId],
    queryFn: () => compareMemoryFork(fork.forkId),
    enabled: fork.isolationMode !== 'declined',
  })

  const applyMut = useMutation({
    mutationFn: () =>
      applyMemoryFork(fork.forkId, {
        expectedParentVersion: fork.baseGraphVersion,
        reviewedEdits: collectSelectedEdits(
          compareQuery.data,
          fork.forkId,
          selectedEdits,
        ),
      }),
    onSuccess: (res) =>
      setStatusMessage(
        `Applied ${res.appliedCount} reviewed edits (graph v${res.newGraphVersion}).`,
      ),
  })

  const discardMut = useMutation({
    mutationFn: () => discardMemoryFork(fork.forkId),
    onSuccess: () => {
      clearForkActivation(fork.forkId, activeThreadKey)
      onDiscarded('Fork discarded. Parent memory remains unchanged.')
    },
  })

  const activateFork = () => {
    const active = buildActiveFork(fork, personId, sourceId)
    if (activeThreadKey) setThreadFork(activeThreadKey, active)
    else setDefaultFork(active)
    setStatusMessage(`Fork "${active.label}" is now active for chat.`)
  }

  const error = compareQuery.error ?? applyMut.error ?? discardMut.error

  return (
    <>
      <ScopePreviewBox
        fork={fork}
        ambiguousSelected={ambiguousSelected}
        onToggleAmbiguous={onToggleAmbiguous}
      />
      {compareQuery.data && (
        <ComparisonResults
          compare={compareQuery.data}
          selectedEdits={selectedEdits}
          onToggleEdit={(id) => toggleKeyInSet(setSelectedEdits, id)}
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
  const [personId, setPersonId] = useState(defaultExcludePersonId)
  const [sourceId, setSourceId] = useState(defaultExcludeSourceId)
  const [eraStart, setEraStart] = useState('')
  const [eraEnd, setEraEnd] = useState('')
  const [mode, setMode] = useState<ForkMode>('exclude_connected_evidence')
  const [strict, setStrict] = useState(true)
  const [fork, setFork] = useState<MemoryForkView | null>(null)
  const [ambiguousSelected, setAmbiguousSelected] = useState<Set<string>>(
    new Set(),
  )
  const [discardedNotice, setDiscardedNotice] = useState<string | null>(null)

  const createMut = useMutation({
    mutationFn: () =>
      createMemoryFork(
        buildForkRequest({
          personId,
          sourceId,
          issueKey: defaultExcludeIssueKey,
          eraStart,
          eraEnd,
          ambiguousSelected,
          mode,
          strict,
        }),
      ),
    onSuccess: (created) => {
      setFork(created)
      setDiscardedNotice(null)
    },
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

      <ForkScopeForm
        personId={personId}
        sourceId={sourceId}
        eraStart={eraStart}
        eraEnd={eraEnd}
        mode={mode}
        strict={strict}
        creating={createMut.isPending}
        onPersonChange={setPersonId}
        onSourceChange={setSourceId}
        onEraStartChange={setEraStart}
        onEraEndChange={setEraEnd}
        onModeChange={setMode}
        onStrictChange={setStrict}
        onCreate={() => createMut.mutate()}
      />

      {fork && (
        <ForkOutcomeView
          fork={fork}
          personId={personId}
          sourceId={sourceId}
          activeThreadKey={activeThreadKey}
          ambiguousSelected={ambiguousSelected}
          onToggleAmbiguous={(id) => toggleKeyInSet(setAmbiguousSelected, id)}
          onDiscarded={(msg) => {
            setFork(null)
            setDiscardedNotice(msg)
          }}
        />
      )}

      {discardedNotice && (
        <p role="status" className="text-ink">
          {discardedNotice}
        </p>
      )}
      {createMut.error && (
        <p role="alert" className="text-error-ink">
          {describeError(createMut.error)}
        </p>
      )}
    </section>
  )
}
