// SOURCING: coss ui anchored toast, so a refusal appears at the port that was refused.
// The words come from Theorem's verdict.
import {
  AnchoredToastProvider,
  anchoredToastManager,
} from '@/components/coss/toast'
import type { EdgeVerdict } from '@/lib/program/api'

function humanShapeLabel(shape: string | undefined): string {
  if (!shape) return 'This output'
  const cleaned = shape
    .replace(/^theorem\./i, '')
    .replace(/\.v\d+$/i, '')
    .replace(/[._-]+/g, ' ')
    .trim()
  if (!cleaned) return shape
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
}

/** Names the column and both shapes when Theorem did. */
export function describeMismatch(verdict: EdgeVerdict) {
  const mismatch = verdict.mismatch as
    | (EdgeVerdict['mismatch'] & {
        shape_mismatch?: { producer?: string; consumer?: string }
      })
    | undefined
  if (!mismatch) return 'These ports are not compatible.'
  const producer = mismatch.producer_shape ?? mismatch.shape_mismatch?.producer
  const consumer = mismatch.consumer_shape ?? mismatch.shape_mismatch?.consumer
  const shapes =
    producer || consumer
      ? `${humanShapeLabel(producer)} cannot connect to ${humanShapeLabel(consumer)}`
      : 'These ports are not compatible'
  const detail = [mismatch.producer_detail, mismatch.consumer_detail]
    .filter((part, index, all) => part && all.indexOf(part) === index)
    .join('; ')
  const reason = detail ? `${shapes}: ${detail}` : shapes
  return mismatch.column ? `Column ${mismatch.column}. ${reason}` : reason
}

export function refuseAt(anchor: Element | null, description: string) {
  anchoredToastManager.add({
    description,
    type: 'error',
    timeout: 8000,
    positionerProps: {
      anchor: anchor ?? document.querySelector('.react-flow'),
      sideOffset: 10,
    },
  })
}

/** The handle xyflow rendered for a port, for a toast to anchor to. */
export const handleElement = (
  nodeId: string,
  handleId: string | null | undefined,
) =>
  document.querySelector(
    `.react-flow__handle[data-nodeid="${CSS.escape(nodeId)}"][data-handleid="${CSS.escape(handleId ?? '')}"]`,
  )

export const ConnectionToasts = () => <AnchoredToastProvider />
