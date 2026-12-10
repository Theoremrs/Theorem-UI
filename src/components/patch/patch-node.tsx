// SOURCING: @xyflow/react (NodeProps, Handle, NodeResizeControl, useConnection), React
// Flow UI BaseHandle styling, lucide-react icons, and the patch store. Every node is one
// container and wears one of two faces, chosen from its operator's spec (lib/patch/role):
// an input holds what a person put in; a step does work and has Run. What a step made
// is drawn beside it as its own card (result-node.tsx). Nothing here knows an operator id.
import {
  Handle,
  NodeResizeControl,
  Position,
  useConnection,
  useUpdateNodeInternals,
} from '@xyflow/react'
import type { NodeProps, Node as FlowNode } from '@xyflow/react'
import { Eye, Plus, SlidersHorizontal } from 'lucide-react'
import { memo, useEffect, useMemo } from 'react'
import {
  BODY_HANDLE,
  inHandle,
  outHandle,
  paramHandle,
  targetHandleOf,
} from '@/lib/patch/connect'
import { itemsOf, kindLabel } from '@/lib/patch/kinds'
import { uiOf, uiWith } from '@/lib/patch/place'
import { MADE_BELOW, resultItems, resultPutAway } from '@/lib/patch/result'
import { essentialFields, heldField } from '@/lib/patch/role'
import { humanize, paramFields, shownValue } from '@/lib/patch/schema'
import { usePatch, usePatchStore } from '@/lib/patch/store'
import type {
  Effect,
  JsonValue,
  Node,
  OperatorSpec,
  PortSpec,
} from '@/lib/patch/types'
import { cn } from '@/lib/utils'
import { useCanvasActions } from './canvas-actions'
import { InputSurface } from './input-surface'
import { MARK_LABEL, doesWork, nodeLook, runLabel } from './node-state'
import type { Mark } from './node-state'
import { ParamControl } from './param-widgets'

export type PatchFlowNode = FlowNode<{ nodeId: string; label: string }, 'patch'>

export const SOCKET =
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

export function StateMark({ mark }: { mark: Mark }) {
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

/** The small "what next" button on a node's edge: add a step fed by this node. */
export function AddAfter({ nodeId }: { nodeId: string }) {
  const actions = useCanvasActions()
  if (!actions) return null
  return (
    <button
      type="button"
      aria-label="Do something with this"
      title="Do something with this"
      onClick={() => actions.addAfter(nodeId)}
      className="nodrag absolute -end-2.5 -bottom-2.5 z-10 hidden size-5 items-center justify-center rounded-full border border-separator bg-raised text-ink-muted shadow-sm group-hover/node:flex hover:border-focus hover:text-ink focus-visible:flex"
    >
      <Plus aria-hidden="true" className="size-3" />
    </button>
  )
}

// One socket on a side sits level with the node's first line; several run down the
// edge below it.
const SOCKET_ALONE = 16
const SOCKET_TOP = 36
const SOCKET_STEP = 18
const socketTop = (count: number, index: number) =>
  count === 1 ? SOCKET_ALONE : SOCKET_TOP + index * SOCKET_STEP
/** The height a node needs for the sockets on one side. */
const socketsHeight = (count: number) =>
  count <= 1 ? 0 : SOCKET_TOP + (count - 1) * SOCKET_STEP + 14

/**
 * A node's sockets along one edge. Their names stay out of the way: they show while a
 * wire is being drawn, when the node is opened, or under the pointer.
 */
export function EdgeSockets({
  side,
  ports,
  idFor,
  named,
  quiet,
}: {
  side: 'in' | 'out'
  ports: ReadonlyArray<PortSpec>
  idFor: (port: string) => string
  /** Show the names now. */
  named: boolean
  /** Hide a socket that has nothing to say until the pointer is over the node. */
  quiet?: (port: PortSpec) => boolean
}) {
  return (
    <>
      {ports.map((port, index) => (
        <div
          key={port.name}
          className={cn(
            'absolute h-0 w-0',
            side === 'in' ? 'start-0' : 'end-0',
          )}
          style={{ top: socketTop(ports.length, index) }}
        >
          <Handle
            type={side === 'in' ? 'target' : 'source'}
            id={idFor(port.name)}
            position={side === 'in' ? Position.Left : Position.Right}
            title={port.description || port.title || humanize(port.name)}
            className={cn(
              SOCKET,
              quiet?.(port) && 'opacity-0 group-hover/node:opacity-100',
            )}
          />
          <span
            data-slot="socket-name"
            className={cn(
              'pointer-events-none absolute top-0 -translate-y-1/2 rounded bg-raised/95 px-1 text-[11px] leading-4 whitespace-nowrap text-ink-muted transition-opacity',
              side === 'in' ? 'end-2.5' : 'start-2.5',
              named ? 'opacity-100' : 'opacity-0 group-hover/node:opacity-100',
            )}
          >
            {port.title || humanize(port.name)}
            {side === 'in' && port.kinds.length > 0 && (
              <span className="text-ink-faint">
                {' '}
                {[...new Set(port.kinds.map(kindLabel))].join(', ')}
              </span>
            )}
          </span>
        </div>
      ))}
    </>
  )
}

/** Keep wires anchored when a node's sockets move without the node changing size. */
function useSocketsMoved(nodeId: string, signature: string) {
  const update = useUpdateNodeInternals()
  useEffect(() => {
    update(nodeId)
  }, [update, nodeId, signature])
}

function InputFace({
  node,
  spec,
  held,
  selected,
}: {
  node: Node
  spec: OperatorSpec
  held: string
  selected: boolean
}) {
  const store = usePatchStore()
  const actions = useCanvasActions()
  const open = uiOf(node).open === true
  // An input is its content. Anything else it can be told is behind the settings mark.
  const others = useMemo(
    () => paramFields(spec).filter((field) => field.name !== held),
    [spec, held],
  )
  const setParam = (name: string, value: JsonValue) =>
    store
      .getState()
      .edit([{ edit: 'set_param', node_id: node.id, name, value }])
  return (
    <div
      data-slot="patch-node"
      data-node-id={node.id}
      data-face="input"
      className={cn(
        'group/node relative w-full min-w-48 rounded-lg border border-separator bg-raised text-ink shadow-sm',
        // Another input held over this one: letting go adds it here.
        'in-[.patch-combine-target]:border-focus in-[.patch-combine-target]:ring-2 in-[.patch-combine-target]:ring-focus/40',
        selected && 'border-focus shadow-md',
        node.disabled && 'opacity-60',
      )}
    >
      {/* An input takes nothing from a wire; this only keeps an old wire into it drawn. */}
      <Handle
        type="target"
        id={BODY_HANDLE}
        position={Position.Left}
        isConnectable={false}
        className={cn(SOCKET, '!top-4 pointer-events-none opacity-0')}
      />
      <NodeResizeControl
        position="right"
        minWidth={192}
        maxWidth={960}
        className="!w-2 !border-0 !bg-transparent"
        onResizeEnd={(_, size) =>
          store.getState().edit([
            {
              edit: 'set_ui',
              node_id: node.id,
              ui: uiWith(node, { w: Math.round(size.width) }),
            },
          ])
        }
      />
      <InputSurface
        nodeId={node.id}
        items={itemsOf(node.params?.[held])}
        onChange={(items) => setParam(held, items)}
        onAddAfter={actions ? () => actions.addAfter(node.id) : undefined}
        onLeave={actions ? () => actions.select(node.id) : undefined}
        onDiscard={() =>
          store.getState().edit([{ edit: 'remove_node', node_id: node.id }])
        }
      />
      {others.length > 0 && (
        <SettingsMark
          node={node}
          open={open}
          className="absolute end-1 top-1 hidden group-hover/node:flex focus-visible:flex aria-expanded:flex"
        />
      )}
      {open && others.length > 0 && (
        <div className="flex flex-col gap-1.5 border-t border-separator/70 px-2.5 py-2">
          {others.map((field) => (
            <ParamControl
              key={field.name}
              field={field}
              value={shownValue(field, node.params)}
              onChange={(value) => setParam(field.name, value)}
            />
          ))}
        </div>
      )}
      <EdgeSockets
        side="out"
        ports={spec.outputs.slice(0, 1)}
        idFor={outHandle}
        named={false}
      />
      <AddAfter nodeId={node.id} />
    </div>
  )
}

function SettingsMark({
  node,
  open,
  className,
}: {
  node: Node
  open: boolean
  className?: string
}) {
  const store = usePatchStore()
  return (
    <button
      type="button"
      aria-label="Settings"
      aria-expanded={open}
      title={open ? 'Hide settings' : 'Show settings'}
      onClick={() =>
        // How a node is shown is not something to undo.
        store.getState().edit(
          [
            {
              edit: 'set_ui',
              node_id: node.id,
              ui: uiWith(node, { open: open ? null : true }),
            },
          ],
          { record: false },
        )
      }
      className={cn(
        'nodrag size-5 shrink-0 items-center justify-center rounded text-ink-faint hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus aria-expanded:text-ink',
        className ?? 'flex',
      )}
    >
      <SlidersHorizontal aria-hidden="true" className="size-3" />
    </button>
  )
}

function StepFace({
  node,
  spec,
  selected,
}: {
  node: Node
  spec: OperatorSpec | undefined
  selected: boolean
}) {
  const nodeId = node.id
  const store = usePatchStore()
  const patch = usePatch((state) => state.view?.patch)
  const status = usePatch((state) => state.view?.status[nodeId])
  const lastRun = usePatch((state) => state.lastRun[nodeId])
  const running = usePatch((state) => nodeId in state.running)
  const diagnostics = usePatch((state) => state.view?.diagnostics)
  const wiring = useConnection((connection) => connection.inProgress)
  const actions = useCanvasActions()
  const open = uiOf(node).open === true

  const fields = useMemo(() => paramFields(spec), [spec])
  const essential = useMemo(() => essentialFields(spec, fields), [spec, fields])
  const wiredInto = useMemo(() => {
    const handles = new Set<string>()
    for (const wire of patch?.wires ?? [])
      if (wire.to.node === nodeId) handles.add(targetHandleOf(wire, spec))
    return handles
  }, [patch?.wires, nodeId, spec])
  // Closed, a step shows what it needs to be used; a setting driven by a wire stays
  // in view so the wire has somewhere to land.
  const shown = open
    ? fields
    : fields.filter(
        (field) =>
          essential.includes(field) || wiredInto.has(paramHandle(field.name)),
      )
  useSocketsMoved(nodeId, `${open}:${shown.map((field) => field.name).join()}`)

  if (!patch) return null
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
  const about = [spec?.summary, spec ? EFFECT_HINT[spec.effect] : undefined]
    .filter(Boolean)
    .join(' · ')
  const notes = (diagnostics ?? []).filter(
    (found) =>
      found.node_id === nodeId &&
      !found.wire_id &&
      (found.level === 'warning' || found.level === 'problem') &&
      found.code !== 'unknown_operator',
  )
  const conversions = lastRun?.conversions ?? []
  const inputs = spec?.inputs ?? []
  const outputs = spec?.outputs ?? []

  const setParam = (name: string, value: JsonValue) =>
    store.getState().edit([{ edit: 'set_param', node_id: nodeId, name, value }])

  return (
    <div
      data-slot="patch-node"
      data-node-id={nodeId}
      data-face="step"
      className={cn(
        'group/node relative w-64 rounded-lg border border-separator bg-raised text-ink shadow-sm',
        selected && 'border-focus shadow-md',
        node.disabled && 'opacity-60',
      )}
      style={{
        minHeight: Math.max(
          socketsHeight(inputs.length),
          socketsHeight(outputs.length),
        ),
      }}
    >
      {/* Anything dropped on the node as a whole lands here; the node sorts it out. */}
      <Handle
        type="target"
        id={BODY_HANDLE}
        position={Position.Left}
        title="Drop anything on this step"
        className={cn(
          SOCKET,
          '!top-4',
          !wiredInto.has(BODY_HANDLE) && 'pointer-events-none opacity-0',
        )}
      />
      <div className="flex items-center gap-1.5 py-1.5 ps-2.5 pe-1.5">
        <StateMark mark={look.mark} />
        <span
          className="min-w-0 flex-1 truncate text-[13px] leading-tight font-semibold"
          title={about || undefined}
        >
          {title}
        </span>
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
              className="nodrag shrink-0 rounded border border-separator px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
            >
              {action.label}
            </button>
          ))}
        {actions && works && resultPutAway(node) && resultItems(status) && (
          // Only while the card is away: the way to get it back.
          <button
            type="button"
            aria-label="Show what this made"
            title="Show what this made"
            onClick={() => actions.showResult(nodeId)}
            className="nodrag flex size-5 shrink-0 items-center justify-center rounded text-ink-faint hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-focus"
          >
            <Eye aria-hidden="true" className="size-3" />
          </button>
        )}
        {fields.length > 0 && <SettingsMark node={node} open={open} />}
      </div>
      {/* A result card under this step hangs from here. */}
      <Handle
        type="source"
        id={MADE_BELOW}
        position={Position.Bottom}
        isConnectable={false}
        className={cn(SOCKET, '!left-6 pointer-events-none opacity-0')}
      />

      {!spec && (
        // A step that is not available still keeps its wires drawn.
        <Handle
          type="source"
          id={outHandle('out')}
          position={Position.Right}
          className={cn(SOCKET, 'opacity-0')}
        />
      )}

      {open && about && (
        <p className="px-2.5 pb-1 text-[11px] leading-snug text-ink-faint">
          {about}
        </p>
      )}

      {shown.length > 0 && (
        <div className="flex flex-col gap-1.5 pt-0.5 pb-2">
          {shown.map((field) => {
            const driven = wiredInto.has(paramHandle(field.name))
            return (
              <div key={field.name} className="relative px-2.5">
                <Handle
                  type="target"
                  id={paramHandle(field.name)}
                  position={Position.Left}
                  title={`Set ${field.label} from a wire`}
                  className={cn(
                    SOCKET,
                    '!top-2.5',
                    !driven &&
                      !wiring &&
                      (open
                        ? 'opacity-0 group-hover/node:opacity-100'
                        : 'pointer-events-none opacity-0'),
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
                    bare={!open}
                    onChange={(value) => setParam(field.name, value)}
                  />
                )}
              </div>
            )
          })}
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

      <EdgeSockets
        side="in"
        ports={inputs}
        idFor={inHandle}
        named={wiring || open}
        quiet={(port) =>
          !wiring && !port.required && !wiredInto.has(inHandle(port.name))
        }
      />
      <EdgeSockets
        side="out"
        ports={outputs}
        idFor={outHandle}
        named={open && outputs.length > 1}
      />
      {outputs.length > 0 && <AddAfter nodeId={nodeId} />}
    </div>
  )
}

function PatchNodeView({ data, selected }: NodeProps<PatchFlowNode>) {
  const { nodeId } = data
  const node = usePatch((state) =>
    state.view?.patch.nodes.find((candidate) => candidate.id === nodeId),
  )
  const spec = usePatch((state) => (node ? state.specFor(node.op) : undefined))
  if (!node) return null
  const held = heldField(spec)
  return spec && held ? (
    <InputFace node={node} spec={spec} held={held} selected={selected} />
  ) : (
    <StepFace node={node} spec={spec} selected={selected} />
  )
}

export const PatchNode = memo(PatchNodeView)
