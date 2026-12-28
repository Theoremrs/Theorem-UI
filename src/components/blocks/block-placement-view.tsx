// SOURCING: the app's Button and field styles; TanStack Query (lib/blocks/reuse
// /queries) so two views of one instance read one record; lib/blocks/reuse/run
// for the sandboxed run and its recording. State grammar (DESIGN.md): running,
// refused and newer elsewhere each say so, with the way out.
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { getBlockReuseClient } from '@/lib/blocks/reuse/client'
import { blockName } from '@/lib/blocks/reuse/placements'
import {
  useBlockInstance,
  useBlockKeys,
  useBlockOutputs,
  useBlockRevision,
} from '@/lib/blocks/reuse/queries'
import { runBlock } from '@/lib/blocks/reuse/run'
import { ReuseRefusalError } from '@/lib/blocks/reuse/types'
import type { BlockInstance, InvocationReceipt } from '@/lib/blocks/reuse/types'
import type { BundleSettingSpec } from '@/lib/customize/contracts'

export interface BlockPlacementViewProps {
  readonly instanceId: string
  readonly placementId?: string
  /** A wired input. Without one, the person types it here. */
  readonly input?: unknown
  readonly renderSlotChild?: (
    slotId: string,
    childInstanceId: string,
  ) => React.ReactNode
  readonly onInvocation?: (receipt: InvocationReceipt) => void
  /** The last recorded result, whenever it changes. */
  readonly onResult?: (result: unknown) => void
  /** How deep this view sits inside another block's slots. */
  readonly depth?: number
}

const field =
  'min-w-0 flex-1 rounded border border-separator bg-sheet px-2 py-1 text-sm text-ink focus-visible:outline-2 focus-visible:outline-focus'

const MAX_SLOT_DEPTH = 4

const reasonOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

/** Blank is an empty object; text that is not JSON is passed as text. */
function parseInput(text: string): unknown {
  if (!text.trim()) return {}
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

function SettingControl({
  setting,
  value,
  onCommit,
}: {
  setting: BundleSettingSpec
  value: unknown
  onCommit: (value: unknown) => void
}) {
  const [draft, setDraft] = useState<string>()
  if (setting.kind === 'boolean')
    return (
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          data-setting-name={setting.name}
          checked={value === true}
          onChange={(event) => onCommit(event.target.checked)}
        />
        {setting.label}
      </label>
    )
  const shown = draft ?? String(value ?? '')
  const commit = () => {
    if (draft === undefined) return
    setDraft(undefined)
    if (draft === String(value ?? '')) return
    onCommit(setting.kind === 'number' ? Number(draft) : draft)
  }
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="shrink-0 text-ink-muted">{setting.label}</span>
      <input
        type={setting.kind === 'number' ? 'number' : 'text'}
        data-setting-name={setting.name}
        className={field}
        value={shown}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
        }}
      />
    </label>
  )
}

interface LastRun {
  readonly input?: unknown
  readonly result: unknown
}

/**
 * A run made in this page keeps its answer in the block's state. The engine
 * keeps only its own state, so its answer is known while this tab has it.
 */
function lastRun(
  record: BlockInstance | undefined,
  answered: Record<string, unknown> | undefined,
): LastRun | undefined {
  const kept = record?.stateSnapshot.last as
    { input?: unknown; outputs?: Record<string, unknown> } | undefined
  const last = kept ?? (answered && { outputs: answered })
  if (!last) return undefined
  const outputs = last.outputs ?? {}
  return {
    input: kept?.input,
    result:
      (last.outputs && !('result' in outputs) ? outputs : outputs.result) ??
      null,
  }
}

function RunControls({
  operations,
  executable,
  running,
  onRun,
  onStop,
}: {
  operations: ReadonlyArray<{ readonly name: string }>
  executable: boolean
  running: boolean
  onRun: (operation: string) => void
  onStop: () => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {operations.map(({ name }) => (
        <Button
          key={name}
          size="sm"
          variant="outline"
          data-operation-name={name}
          disabled={running || !executable}
          onClick={() => onRun(name)}
        >
          {name === 'refresh' ? 'Refresh' : name}
        </Button>
      ))}
      {running && (
        <>
          <span role="status" className="text-xs text-ink-muted">
            Running…
          </span>
          <Button size="sm" variant="ghost" onClick={onStop}>
            Stop
          </Button>
        </>
      )}
    </div>
  )
}

/** The blocks filling this one's slots, a few levels deep. */
function FilledSlots({
  slots,
  depth,
  render = (_slotId, childInstanceId) => (
    <BlockPlacementView instanceId={childInstanceId} depth={depth + 1} />
  ),
}: {
  slots: BlockInstance['filledSlots']
  depth: number
  render?: BlockPlacementViewProps['renderSlotChild']
}) {
  if (depth >= MAX_SLOT_DEPTH) return null
  return Object.entries(slots).map(([slotId, slot]) => (
    <div
      key={slotId}
      data-filled-slot-id={slotId}
      className="rounded border border-separator"
    >
      {render(slotId, slot.childInstanceId)}
    </div>
  ))
}

export function BlockPlacementView({
  instanceId,
  placementId,
  input,
  renderSlotChild,
  onInvocation,
  onResult,
  depth = 0,
}: BlockPlacementViewProps) {
  const queryClient = useQueryClient()
  const keys = useBlockKeys()
  const key = keys.instance(instanceId)
  const instance = useBlockInstance(instanceId)
  const record = instance.data
  const revision = useBlockRevision(
    record?.definitionId ?? '',
    record?.effectiveRevisionId ?? '',
  )
  const [typed, setTyped] = useState<string>()
  const [running, setRunning] = useState(false)
  const [problem, setProblem] = useState<string>()
  const current = useRef<AbortController>(undefined)

  // A run belongs to one epoch and revision of the instance, and to this view.
  useEffect(
    () => () => current.current?.abort(),
    [instanceId, record?.activationEpoch, record?.effectiveRevisionId],
  )

  const last = lastRun(record, useBlockOutputs(instanceId))
  const report = useRef(onResult)
  useEffect(() => {
    report.current = onResult
  }, [onResult])
  const resultKey = last && JSON.stringify(last.result)
  useEffect(() => {
    if (resultKey !== undefined) report.current?.(JSON.parse(resultKey))
  }, [resultKey])

  if (instance.error)
    return (
      <div className="flex flex-col items-start gap-2 p-3 text-sm">
        <p role="alert" className="text-error-ink">
          {reasonOf(instance.error)}
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void instance.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  if (!record || (!revision.data && !revision.error))
    return <p className="p-3 text-sm text-ink-muted">Opening the block…</p>
  if (!revision.data)
    return (
      <p role="alert" className="p-3 text-sm text-error-ink">
        {reasonOf(revision.error)}
      </p>
    )

  const { revision: block, program } = revision.data
  const settings: ReadonlyArray<BundleSettingSpec> =
    program?.settingsSchema ?? []
  const wired = input !== undefined
  const text =
    typed ??
    (last?.input === undefined ? '' : JSON.stringify(last.input, null, 2))

  const refresh = () => queryClient.invalidateQueries({ queryKey: key })

  const change = async (name: string, value: unknown) => {
    setProblem(undefined)
    try {
      const next = await getBlockReuseClient().updateInstance({
        instanceId,
        settingsOverrides: { ...record.settingsOverrides, [name]: value },
      })
      queryClient.setQueryData(key, next)
    } catch (error) {
      setProblem(reasonOf(error))
      await refresh()
    }
  }

  const run = async (operation: string) => {
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    setRunning(true)
    setProblem(undefined)
    try {
      const done = await runBlock(getBlockReuseClient(), {
        instance: record,
        operation,
        input: wired ? input : parseInput(text),
        placementId,
        signal: controller.signal,
      })
      queryClient.setQueryData(key, done.instance)
      queryClient.setQueryData(keys.outputs(instanceId), done.receipt.outputs)
      onInvocation?.(done.receipt)
    } catch (error) {
      // A run this view ended itself has nothing to tell the person.
      if (!controller.signal.aborted) {
        setProblem(reasonOf(error))
        if (error instanceof ReuseRefusalError) await refresh()
      }
    } finally {
      if (current.current === controller) setRunning(false)
    }
  }

  return (
    <div
      data-slot="block-placement"
      data-instance-id={instanceId}
      data-placement-id={placementId}
      className="flex flex-col gap-3 p-3 text-ink"
    >
      <p className="text-sm font-medium capitalize">
        {blockName(record.definitionId)}
      </p>
      {!block.executable && (
        <p role="status" className="text-sm text-ink-muted">
          This block is saved but cannot run here.{' '}
          {block.unusableReason?.message}
        </p>
      )}
      {settings.map((setting) => (
        <SettingControl
          key={setting.name}
          setting={setting}
          value={
            record.settingsOverrides[setting.name] ??
            block.defaults[setting.name]
          }
          onCommit={(value) => void change(setting.name, value)}
        />
      ))}
      {!wired && block.executable && (
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-ink-muted">Input (JSON or text)</span>
          <textarea
            data-slot="block-input"
            className={field}
            rows={2}
            value={text}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
      )}
      <RunControls
        operations={block.operations}
        executable={block.executable}
        running={running}
        onRun={(operation) => void run(operation)}
        onStop={() => {
          current.current?.abort()
          setRunning(false)
        }}
      />
      {problem && (
        <p
          role="alert"
          data-slot="placement-problem"
          className="text-sm text-error-ink"
        >
          {problem}
        </p>
      )}
      <pre
        data-slot="placement-output"
        className="max-h-48 overflow-auto whitespace-pre-wrap rounded border border-separator bg-raised p-2 text-xs"
      >
        {resultKey ?? 'No result yet'}
      </pre>
      <FilledSlots
        slots={record.filledSlots}
        depth={depth}
        render={renderSlotChild}
      />
    </div>
  )
}
