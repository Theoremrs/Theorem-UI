// SOURCING: @xyflow/react (NodeProps, Handle), React Flow UI BaseHandle styling, and the
// patch store. One node view for every operator: everything on it is read from the
// operator's spec (ports, parameter schema, effect, family). Nothing here knows an id.
import { Handle, Position } from '@xyflow/react'
import type { NodeProps, Node as FlowNode } from '@xyflow/react'
import { memo, useMemo } from 'react'
import {
  BODY_HANDLE,
  inHandle,
  outHandle,
  paramHandle,
  targetHandleOf,
} from '@/lib/patch/connect'
import { kindLabel } from '@/lib/patch/kinds'
import { humanize, paramFields, shownValue } from '@/lib/patch/schema'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type { Effect, JsonValue } from '@/lib/patch/types'
import { cn } from '@/lib/utils'
import { ItemsPreview } from './item-preview'
import { MARK_LABEL, doesWork, nodeLook, runLabel } from './node-state'
import type { Mark } from './node-state'
import { ParamControl } from './param-widgets'

export type PatchFlowNode = FlowNode<{ nodeId: string; label: string }, 'patch'>

const SOCKET =
  '!size-2.5 !rounded-full !border !border-separator !bg-raised transition-opacity hover:!border-focus hover:!bg-selected'

const EFFECT_HINT: Record<Effect, string | undefined> = {
  pure: undefined,
  reads: 'looks things up',
  generates: 'makes something new',
  acts: 'changes things',
}

const MARK_DOT: Record<Mark, string> = {
  running: 'bg-primary animate-pulse',
  done: 'bg-emerald-500/80',
  stale: 'border border-ink-faint bg-transparent',
  waiting: 'bg-amber-500/80',
  failed: 'bg-destructive',
  empty: 'hidden',
}

function StateMark({ mark }: { mark: Mark }) {
  if (mark === 'empty') return null
  return (
    <span
      data-mark={mark}
      title={MARK_LABEL[mark]}
      className="inline-flex shrink-0 items-center"
    >
      <span
        aria-hidden="true"
        className={cn('size-1.5 rounded-full', MARK_DOT[mark])}
      />
      <span className="sr-only">{MARK_LABEL[mark]}</span>
    </span>
  )
}

function PatchNodeView({ data, selected }: NodeProps<PatchFlowNode>) {
  const { nodeId } = data
  const store = usePatchStore()
  const node = usePatch((state) =>
    state.view?.patch.nodes.find((candidate) => candidate.id === nodeId),
  )
  const patch = usePatch((state) => state.view?.patch)
  const spec = usePatch((state) => (node ? state.specFor(node.op) : undefined))
  const status = usePatch((state) => state.view?.status[nodeId])
  const lastRun = usePatch((state) => state.lastRun[nodeId])
  const running = usePatch((state) => nodeId in state.running)
  const diagnostics = usePatch((state) => state.view?.diagnostics)

  const fields = useMemo(() => paramFields(spec), [spec])
  const wiredInto = useMemo(() => {
    const handles = new Set<string>()
    for (const wire of patch?.wires ?? [])
      if (wire.to.node === nodeId) handles.add(targetHandleOf(wire, spec))
    return handles
  }, [patch?.wires, nodeId, spec])

  if (!node || !patch) return null
  const title = node.label || spec?.title || node.op
  const titleOf = (id: string) => {
    const other = patch.nodes.find((candidate) => candidate.id === id)
    if (!other) return id
    return other.label || store.getState().specFor(other.op)?.title || other.op
  }
  const look = spec
    ? nodeLook({ nodeId, patch, status, lastRun, running, titleOf })
    : {
        mark: 'failed' as const,
        message: 'This step is not available here',
        outputs: undefined,
      }
  const action = runLabel(spec, status)
  const works = doesWork(spec, patch, nodeId)
  const hint = [spec?.family, spec ? EFFECT_HINT[spec.effect] : undefined]
    .filter(Boolean)
    .join(' · ')
  const shownOutputs = look.outputs ? Object.values(look.outputs).flat() : []
  const notes = (diagnostics ?? []).filter(
    (found) =>
      found.node_id === nodeId &&
      !found.wire_id &&
      (found.level === 'warning' || found.level === 'problem') &&
      found.code !== 'unknown_operator',
  )
  const conversions = lastRun?.conversions ?? []

  const setParam = (name: string, value: JsonValue) =>
    store.getState().edit([{ edit: 'set_param', node_id: nodeId, name, value }])

  return (
    <div
      data-slot="patch-node"
      data-node-id={nodeId}
      className={cn(
        'group/node w-64 rounded-lg border border-separator bg-raised text-ink shadow-sm',
        selected && 'border-focus shadow-md',
        node.disabled && 'opacity-60',
      )}
    >
      {/* Header: the body socket takes anything dropped on the node as a whole. */}
      <div className="relative flex items-start gap-1.5 px-2.5 pt-2 pb-1">
        <Handle
          type="target"
          id={BODY_HANDLE}
          position={Position.Left}
          title="Drop anything here"
          className={cn(
            SOCKET,
            '!top-3.5',
            !wiredInto.has(BODY_HANDLE) &&
              'opacity-0 group-hover/node:opacity-100',
          )}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <StateMark mark={look.mark} />
            <span className="truncate text-[13px] leading-tight font-semibold">
              {title}
            </span>
          </div>
          {hint && (
            <div className="truncate text-[11px] leading-tight text-ink-faint">
              {hint}
            </div>
          )}
        </div>
        {works &&
          (running ? (
            <button
              type="button"
              onClick={() => void store.getState().cancel(nodeId)}
              className="nodrag shrink-0 rounded px-1.5 py-0.5 text-[11px] text-ink-muted hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void store.getState().run(nodeId, action.force)}
              className="nodrag shrink-0 rounded border border-separator px-1.5 py-0.5 text-[11px] font-medium text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
            >
              {action.label}
            </button>
          ))}
      </div>

      {!spec && (
        // An operator that is not available still keeps its wires drawn.
        <Handle
          type="source"
          id={outHandle('out')}
          position={Position.Right}
          className={cn(SOCKET, 'opacity-0')}
        />
      )}

      {spec && (spec.inputs.length > 0 || spec.outputs.length > 0) && (
        <div className="grid grid-cols-2 gap-x-2 py-0.5 text-[11px] text-ink-muted">
          <div className="flex flex-col">
            {spec.inputs.map((port) => (
              <div
                key={port.name}
                className="relative flex h-5 items-center px-2.5"
                title={port.description || undefined}
              >
                <Handle
                  type="target"
                  id={inHandle(port.name)}
                  position={Position.Left}
                  className={SOCKET}
                />
                <span className="truncate">
                  {port.title || humanize(port.name)}
                  {port.kinds.length > 0 && (
                    <span className="text-ink-faint">
                      {' '}
                      · {[...new Set(port.kinds.map(kindLabel))].join(', ')}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
          <div className="flex flex-col">
            {spec.outputs.map((port) => (
              <div
                key={port.name}
                className="relative flex h-5 items-center justify-end px-2.5"
              >
                <span className="truncate">
                  {port.title || humanize(port.name)}
                </span>
                <Handle
                  type="source"
                  id={outHandle(port.name)}
                  position={Position.Right}
                  className={SOCKET}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {fields.length > 0 && (
        <div className="flex flex-col gap-1.5 py-1">
          {fields.map((field) => {
            const driven = wiredInto.has(paramHandle(field.name))
            return (
              <div key={field.name} className="relative px-2.5">
                <Handle
                  type="target"
                  id={paramHandle(field.name)}
                  position={Position.Left}
                  title={`Drive ${field.label} from a wire`}
                  className={cn(
                    SOCKET,
                    '!top-2.5',
                    !driven && 'opacity-0 group-hover/node:opacity-100',
                  )}
                />
                {driven ? (
                  <span className="flex items-center justify-between text-[11px] text-ink-muted">
                    <span>{field.label}</span>
                    <span className="text-ink-faint">from a wire</span>
                  </span>
                ) : (
                  <ParamControl
                    field={field}
                    value={shownValue(field, node.params)}
                    onChange={(value) => setParam(field.name, value)}
                  />
                )}
              </div>
            )
          })}
        </div>
      )}

      {shownOutputs.length > 0 && (
        <div className="px-2.5 pt-1 pb-2">
          <ItemsPreview
            items={shownOutputs}
            dim={
              look.mark === 'stale' ||
              (look.mark === 'running' && status?.freshness !== 'current')
            }
          />
        </div>
      )}

      {(look.message || notes.length > 0 || conversions.length > 0) && (
        <div className="flex flex-col gap-0.5 border-t border-separator/70 px-2.5 py-1.5 text-[11px] leading-snug">
          {look.message && (
            <p
              role={look.mark === 'failed' ? 'alert' : undefined}
              className={
                look.mark === 'failed' ? 'text-destructive' : 'text-ink-muted'
              }
            >
              {look.message}
            </p>
          )}
          {notes.map((found, index) => (
            <p key={index} className="text-ink-faint">
              {found.message}
            </p>
          ))}
          {conversions.map((conversion, index) => (
            <p key={`c${index}`} className="text-ink-faint">
              Turned {kindLabel(conversion.from)} into{' '}
              {kindLabel(conversion.to)}
            </p>
          ))}
        </div>
      )}
    </div>
  )
}

export const PatchNode = memo(PatchNodeView)
