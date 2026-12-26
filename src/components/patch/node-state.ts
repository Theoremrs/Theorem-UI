// SOURCING: none. What a node shows about itself, from the host's status, the latest
// run result and whether it is running now. Plain words only.
import type {
  NodeRun,
  NodeStatus,
  OperatorSpec,
  Outputs,
  Patch,
  PendingProgramRun,
} from '@/lib/patch/types'
import { readPendingProgramRun } from '@/lib/patch/types'

export type Mark =
  | 'running'
  | 'awaiting_approval'
  | 'parked'
  | 'interrupted'
  | 'done'
  | 'stale'
  | 'waiting'
  | 'failed'
  | 'empty'

export type NodeLook = {
  mark: Mark
  /** Shown under the node when waiting or failed. */
  message?: string
  /** The result to preview: current, or the previous one while stale. */
  outputs?: Outputs
}

function pendingProgramLook(
  pending: PendingProgramRun,
  outputs: Outputs | undefined,
): NodeLook {
  // A request the person's grant already covers is on its way: it is not waiting for them.
  if (pending.state === 'awaiting_approval' && pending.granted === true) {
    return { mark: 'running', message: 'Starting your approved run…', outputs }
  }
  if (pending.state === 'awaiting_approval') {
    return {
      mark: 'awaiting_approval',
      message: 'Approve this image run to continue.',
      outputs,
    }
  }
  if (pending.state === 'failed') {
    return {
      mark: 'failed',
      message: 'The image run did not finish.',
      outputs,
    }
  }
  if (pending.state === 'interrupted') {
    return {
      mark: 'interrupted',
      message: 'The run was interrupted. Resume it to carry on.',
      outputs,
    }
  }
  if (pending.state === 'parked') {
    return {
      mark: 'parked',
      message: 'Waiting for your confirmation.',
      outputs,
    }
  }
  return {
    mark: 'running',
    message: 'Running in Theorem…',
    outputs,
  }
}

export function nodeLook(args: {
  nodeId: string
  patch: Patch
  status: NodeStatus | undefined
  lastRun: NodeRun | undefined
  pendingProgram?: PendingProgramRun
  running: boolean
  titleOf: (nodeId: string) => string
}): NodeLook {
  const { status, lastRun, pendingProgram, running } = args
  const outputs =
    status?.outputs && Object.keys(status.outputs).length > 0
      ? status.outputs
      : undefined
  if (running) return { mark: 'running', outputs }
  // A request still pending always wins: after Rerun the block is current (its old picture
  // matches) while a new request waits, and that is what the person must see.
  if (pendingProgram) return pendingProgramLook(pendingProgram, outputs)
  // A failure of a forced run on a current block is shown too; other runs end as Done.
  if (
    lastRun &&
    (status?.freshness !== 'current' || lastRun.state === 'failed')
  ) {
    const detailPending = readPendingProgramRun(lastRun.detail)
    if (detailPending) return pendingProgramLook(detailPending, outputs)
    if (lastRun.state === 'failed')
      return {
        mark: 'failed',
        message: lastRun.message ?? 'Something went wrong',
        outputs,
      }
    if (lastRun.state === 'waiting')
      return {
        mark: 'waiting',
        message: lastRun.needs?.[0]?.message ?? lastRun.message,
        outputs,
      }
    if (lastRun.state === 'blocked') {
      const names = (lastRun.blocked_by ?? []).map(args.titleOf)
      return {
        mark: 'waiting',
        message: names.length
          ? `Waiting for ${names.join(', ')}`
          : lastRun.message,
        outputs,
      }
    }
    if (lastRun.state === 'cancelled')
      return { mark: outputs ? 'stale' : 'empty', message: 'Stopped', outputs }
  }
  if (status?.freshness === 'current') return { mark: 'done', outputs }
  const need = status?.needs?.[0]?.message
  if (need) return { mark: 'waiting', message: need, outputs }
  if (status?.freshness === 'stale') return { mark: 'stale', outputs }
  return { mark: 'empty', outputs }
}

export const MARK_LABEL: Record<Mark, string> = {
  running: 'Running',
  awaiting_approval: 'Awaiting approval',
  parked: 'Needs attention',
  interrupted: 'Interrupted',
  done: 'Done',
  stale: 'Out of date',
  waiting: 'Waiting',
  failed: 'Failed',
  empty: 'Not run yet',
}

/**
 * Does running this node do anything? Not for a pure node with no inputs declared
 * and nothing wired in: it only holds what it shows.
 */
export function doesWork(
  spec: OperatorSpec | undefined,
  patch: Patch,
  nodeId: string,
): boolean {
  if (!spec) return false
  if (spec.hints?.runnable === false) return false
  if (spec.effect !== 'pure') return true
  const wired = patch.wires.some((wire) => wire.to.node === nodeId)
  return spec.inputs.length > 0 || wired
}

/**
 * The nodes to run so that the whole canvas has run: each one that does work and feeds
 * nothing else that does. Running a node runs what it needs, so these cover the rest.
 */
export function runTargets(
  patch: Patch,
  specFor: (op: string) => OperatorSpec | undefined,
): Array<string> {
  const working = new Set(
    patch.nodes
      .filter(
        (node) => !node.disabled && doesWork(specFor(node.op), patch, node.id),
      )
      .map((node) => node.id),
  )
  const feeds = new Set(
    patch.wires
      .filter((wire) => working.has(wire.to.node))
      .map((wire) => wire.from.node),
  )
  return [...working].filter((id) => !feeds.has(id))
}

/** Where a whole canvas stands: the most pressing thing any of its working nodes says. */
export function canvasMark(marks: ReadonlyArray<Mark>): Mark | undefined {
  const order: Array<Mark> = [
    'running',
    'awaiting_approval',
    'parked',
    'interrupted',
    'failed',
    'waiting',
    'stale',
    'empty',
    'done',
  ]
  return order.find((mark) => marks.includes(mark))
}

/** "Another" for a generator that already has a current result; otherwise "Run". */
export function runLabel(
  spec: OperatorSpec | undefined,
  status: NodeStatus | undefined,
) {
  const another =
    spec?.effect === 'generates' && status?.freshness === 'current'
  return another
    ? ({ label: 'Another', force: 'target' } as const)
    : ({ label: 'Run', force: 'none' } as const)
}
