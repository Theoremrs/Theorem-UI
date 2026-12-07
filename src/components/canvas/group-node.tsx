// SOURCING: @xyflow/react custom node, NodeResizer and parentId subflows, coss ui input, canvas-colors for the JSON Canvas group colour and frame-background for its image. Translated from the program canvas's GroupNodeView (program-annotations.tsx).
import { useQueryClient } from '@tanstack/react-query'
import { NodeResizer } from '@xyflow/react'
import type { Node, NodeProps } from '@xyflow/react'
import { useState } from 'react'
import { Input } from '@/components/coss/input'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import type { Theorem } from '@/lib/theorem/client'
import { editFrameOp, removeFramesOp } from '@/lib/theorem/canvas-ops'
import { editSpace } from '@/lib/theorem/spaces'
import { colorOf } from './canvas-colors'
import { FrameBackground } from './frame-background'

export type GroupNodeData = { spaceId: string; group: Theorem.SpaceGroup }
export type GroupNode = Node<GroupNodeData, 'frame'>

export function GroupNodeView({ data, selected }: NodeProps<GroupNode>) {
  const queryClient = useQueryClient()
  const { group, spaceId } = data
  const [label, setLabel] = useState(group.label ?? '')
  const [shown, setShown] = useState(group.label)
  if (shown !== group.label) {
    setShown(group.label)
    setLabel(group.label ?? '')
  }
  const commit = () => {
    if (label !== (group.label ?? ''))
      editSpace(
        queryClient,
        spaceId,
        editFrameOp({ ...group, label: label || undefined }),
      )
  }
  const tint = colorOf(group.color)
  return (
    <div
      className="relative size-full rounded-2xl border border-separator bg-ink/4 data-[selected=true]:border-focus"
      data-selected={selected}
      style={
        tint
          ? {
              borderColor: selected ? undefined : tint,
              backgroundColor: `color-mix(in oklab, ${tint} 8%, transparent)`,
            }
          : undefined
      }
    >
      {group.background && (
        <FrameBackground
          src={group.background}
          fill={group.background_style ?? 'cover'}
        />
      )}
      <NodeResizer
        isVisible={selected}
        minWidth={200}
        minHeight={120}
        lineClassName="!border-focus"
        handleClassName="!size-2 !rounded-sm !border-focus !bg-raised"
      />
      <header className="relative flex h-9 items-center gap-1 ps-3 pe-1">
        <Input
          unstyled
          aria-label="Group label"
          placeholder="Group"
          className="nodrag nokey min-w-0 flex-1 [&_input]:text-xs [&_input]:font-medium [&_input]:text-ink-muted"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
        />
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Ungroup"
          title="Ungroup"
          className="nodrag opacity-0 transition-opacity hover:opacity-100 focus-visible:opacity-100 [.react-flow__node:hover_&]:opacity-100"
          onClick={() =>
            editSpace(queryClient, spaceId, removeFramesOp(new Set([group.id])))
          }
        >
          <Icon.Close className="size-3.5" />
        </Button>
      </header>
    </div>
  )
}
