// SOURCING: spaces.ts edits (what the screen shows at once) paired with theorem-canvas mutations (what the authority is told), one Op per user action
import type { Theorem } from './client'
import type { CanvasMutation, EdgeStyle, WireRect } from './canvas-wire'
import {
  movePlacement,
  moveGroup,
  removeConnections,
  removeGroups,
  removePlacements,
  resizeGroup,
  upsertConnection,
  upsertGroup,
  upsertPlacement,
} from './spaces'
import type { Op, Placement, Send } from './spaces'

const wire = (rect: Theorem.SpaceRect): WireRect => ({
  x: rect.x,
  y: rect.y,
  w: rect.w,
  h: rect.h,
})

const style = (c: Theorem.SpaceConnection): EdgeStyle => ({
  from_side: c.from_side,
  to_side: c.to_side,
  from_end: c.from_end,
  to_end: c.to_end,
  color: c.color,
})

/** A card placed on the canvas. Only a placed note is the authority's to create. */
export const placeCardOp = (placement: Placement): Op =>
  placement.target === 'object'
    ? {
        edit: upsertPlacement(placement),
        mints: placement.id,
        sends: [
          () => ({
            op: 'create',
            content: {
              content: 'reference',
              kind: placement.object.kind,
              id: placement.object.id,
            },
            rect: wire(placement.rect),
            label: placement.label,
          }),
        ],
      }
    : { edit: upsertPlacement(placement) }

/** A finished drag or resize of one card. */
export const moveCardOp = (id: string, rect: Theorem.SpaceRect): Op => ({
  edit: movePlacement(id, rect),
  sends: [
    (ledger) => ({
      op: 'move_resize',
      id: ledger.id(id),
      base_placement_revision: ledger.placement(id),
      rect: wire(rect),
    }),
  ],
})

const deletion =
  (id: string): Send =>
  (ledger) => ({
    op: 'delete',
    id: ledger.id(id),
    base_placement_revision: ledger.placement(id),
    base_content_revision: ledger.content(id),
  })

export const removeCardsOp = (ids: ReadonlySet<string>): Op => ({
  edit: removePlacements(ids),
  sends: [...ids].map(deletion),
})

/** Two cards joined; the arrow is the person's to restyle after. */
export const connectOp = (connection: Theorem.SpaceConnection): Op => ({
  edit: upsertConnection(connection),
  mints: connection.id,
  sends: [
    (ledger) => ({
      op: 'connect',
      from: ledger.id(connection.from),
      to: ledger.id(connection.to),
      ...style(connection),
      label: connection.label,
    }),
  ],
})

/** An edge's sides, ends or colour changed; the authority replaces the style whole. */
export const restyleEdgeOp = (connection: Theorem.SpaceConnection): Op => ({
  edit: upsertConnection(connection),
  sends: [
    (ledger) => ({
      op: 'restyle_edge',
      id: ledger.id(connection.id),
      base_revision: ledger.edge(connection.id),
      ...style(connection),
    }),
  ],
})

/** An empty label clears it. */
export const labelEdgeOp = (
  connection: Theorem.SpaceConnection,
  label: string,
): Op => ({
  edit: upsertConnection({ ...connection, label: label || undefined }),
  sends: [
    (ledger): CanvasMutation => ({
      op: 'label_edge',
      id: ledger.id(connection.id),
      base_revision: ledger.edge(connection.id),
      label: label || undefined,
    }),
  ],
})

export const disconnectOp = (ids: ReadonlySet<string>): Op => ({
  edit: removeConnections(ids),
  sends: [...ids].map((id): Send => (ledger) => ({
    op: 'disconnect',
    id: ledger.id(id),
    base_revision: ledger.edge(id),
  })),
})

const groupContent = (group: Theorem.SpaceGroup) => ({
  color: group.color,
  background: group.background,
  background_style: group.background_style,
})

export const createFrameOp = (group: Theorem.SpaceGroup): Op => ({
  edit: upsertGroup(group),
  mints: group.id,
  sends: [
    () => ({
      op: 'create',
      content: { content: 'group', ...groupContent(group) },
      rect: wire(group.rect),
      label: group.label,
    }),
  ],
})

/** Dragging a frame: the authority carries the cards inside it. */
export const moveFrameOp = (id: string, rect: Theorem.SpaceRect): Op => ({
  edit: moveGroup(id, rect),
  sends: [
    (ledger) => ({
      op: 'move_resize',
      id: ledger.id(id),
      base_placement_revision: ledger.placement(id),
      rect: wire(rect),
    }),
  ],
})

/** Resizing a frame leaves what is in it where it is. */
export const resizeFrameOp = (id: string, rect: Theorem.SpaceRect): Op => ({
  ...moveFrameOp(id, rect),
  edit: resizeGroup(id, rect),
})

/** A frame's label, colour or background. */
export const editFrameOp = (group: Theorem.SpaceGroup): Op => ({
  edit: upsertGroup(group),
  sends: [
    (ledger) => ({
      op: 'edit_content',
      id: ledger.id(group.id),
      base_content_revision: ledger.content(group.id),
      edit: { edit: 'group', label: group.label, ...groupContent(group) },
    }),
  ],
})

export const removeFramesOp = (ids: ReadonlySet<string>): Op => ({
  edit: removeGroups(ids),
  sends: [...ids].map(deletion),
})
