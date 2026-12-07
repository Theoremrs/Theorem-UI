// SOURCING: the SDK's spaces client for the board (canvasRead, canvasMutate); its fetch passthrough for the JSON Canvas file routes, whose `.canvas` text goes out and comes back byte for byte rather than through the client's JSON parse. The types here narrow the SDK's to the content and edits this UI writes (theorem-canvas, theorem.canvas.v1)
import { TheoremError } from '@theoremharness/sdk'
import { mutate, theorem } from './client'
import type { Theorem } from './client'
import { readTheoremJson } from './passthrough'

export type Actor =
  { actor: 'user' | 'system' } | { actor: 'agent'; id: string }
export type WireRect = { x: number; y: number; w: number; h: number }
export type Side = 'top' | 'right' | 'bottom' | 'left'
export type End = 'none' | 'arrow'

export type CanvasObject = {
  id: string
  type: string
  content: { kind: string; id: string; revision: number }
  placement_revision: number
  placement_actor: Actor
  rect: WireRect
  label?: string
  group?: GroupContent
}

export type CanvasEdge = {
  id: string
  from: string
  to: string
  from_side?: Side
  to_side?: Side
  from_end?: End
  to_end?: End
  color?: string
  label?: string
  revision: number
  actor: Actor
}

export type CanvasBoard = {
  contract: string
  space_id: string
  revision: number
  objects: CanvasObject[]
  edges?: CanvasEdge[]
}

export type EdgeStyle = {
  from_side?: Side
  to_side?: Side
  from_end?: End
  to_end?: End
  color?: string
}

export type GroupContent = {
  color?: string
  /** An image URL or vault path drawn behind the frame (NP-CANVAS-04). */
  background?: string
  background_style?: Theorem.CanvasGroupStyle.BackgroundStyle
}

/** Every change to a board, as theorem-canvas takes it (tagged by `op`). */
export type CanvasMutation =
  | {
      op: 'create'
      content:
        | { content: 'reference'; kind: string; id: string; revision?: number }
        | { content: 'note'; text: string }
        | ({ content: 'group' } & GroupContent)
      rect: WireRect
      label?: string
    }
  | {
      op: 'move_resize'
      id: string
      base_placement_revision: number
      rect: WireRect
    }
  | {
      op: 'edit_content'
      id: string
      base_content_revision: number
      edit:
        | { edit: 'note_text'; text: string }
        | ({ edit: 'group'; label?: string } & GroupContent)
    }
  | {
      op: 'delete'
      id: string
      base_placement_revision: number
      base_content_revision: number
    }
  | ({
      op: 'connect'
      from: string
      to: string
      label?: string
    } & EdgeStyle)
  | ({ op: 'restyle_edge'; id: string; base_revision: number } & EdgeStyle)
  | { op: 'label_edge'; id: string; base_revision: number; label?: string }
  | { op: 'disconnect'; id: string; base_revision: number }

export type CanvasReceipt = {
  contract: string
  operation_key: string
  space_id: string
  revision: number
  object: CanvasObject | null
  edge?: CanvasEdge
  reconciled?: { reconciled: string }
}

const base = (spaceId: string) =>
  `/api/spaces/v1/${encodeURIComponent(spaceId)}`

// The spec types an object's content as an open object; the shapes above are
// the ones this canvas reads and writes.
export const fetchBoard = async (spaceId: string): Promise<CanvasBoard> =>
  (await theorem().spaces.canvasRead({ spaceId })) as unknown as CanvasBoard

/** One mutation. A stale one throws a TheoremError 409 whose body is the refusal. */
export const postMutation = (spaceId: string, mutation: CanvasMutation) =>
  mutate(
    async (headers): Promise<CanvasReceipt> =>
      (await theorem().spaces.canvasMutate({
        spaceId,
        ...headers,
        // The idempotency key doubles as the operation key, so a retry after a
        // dropped answer returns the first receipt instead of applying twice.
        operation_key: headers['Idempotency-Key'],
        mutation,
      })) as CanvasReceipt,
  )

export const isStale = (error: unknown) =>
  error instanceof TheoremError && error.statusCode === 409

/** The raw `.canvas` file, untouched. */
export async function exportJsonCanvas(spaceId: string): Promise<string> {
  const response = await theorem().fetch(
    new URL(`${base(spaceId)}/jsoncanvas`, window.location.origin).toString(),
    { method: 'GET' },
  )
  if (!response.ok) await readTheoremJson(response)
  return response.text()
}

/** Imports a `.canvas` file's text as a new board and answers its Space id. */
export async function importJsonCanvas(
  text: string,
  title: string,
): Promise<string> {
  const record = await mutate(async (headers) =>
    readTheoremJson<{ space: { id: string } }>(
      await theorem().fetch(
        new URL(
          `/api/spaces/v1/jsoncanvas/imports?title=${encodeURIComponent(title)}`,
          window.location.origin,
        ).toString(),
        {
          method: 'POST',
          headers: {
            ...headers,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          // The file goes through as written; the server normalises it.
          body: text,
        },
      ),
    ),
  )
  return record.space.id
}
