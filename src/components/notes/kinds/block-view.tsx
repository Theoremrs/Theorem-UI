// SOURCING: @prosemirror-adapter/react through Milkdown's $view, the same way handlers/markdown/views mounts wiki embeds, so each block keeps React's context inside the editor; its setAttrs writes a block's settings as one undoable step; the block registry (blocks/registry) draws a fence kind an installed block owns.
import { $view } from '@milkdown/kit/utils'
import { useNodeViewContext } from '@prosemirror-adapter/react'
import { useEffect, useRef } from 'react'
import { nodeViewFactoryCtx } from '@/components/handlers/markdown/syntax'
import { parseEmbed } from '@/lib/theorem/embeds'
import type { EmbedRef } from '@/lib/theorem/embeds'
import { useNote } from '@/lib/theorem/notes'
import { useBlockRegistry } from '../blocks/registry'
import { EmbedCard } from '../note-excerpt'
import { theoremBlockNode } from './block-syntax'
import { BLOCK_CONTROLS, EmbedBlock } from './embed-block'

function NoteBlock({ embed }: { embed: EmbedRef }) {
  const note = useNote(embed.id)
  return (
    <div className="theorem-embed">
      <EmbedCard
        documentId={embed.id}
        title={note.data?.title ?? embed.title ?? 'Note'}
        markdown={note.data?.markdown}
      />
    </div>
  )
}

function BlockView() {
  const { node, selected, setAttrs, view } = useNodeViewContext()
  const raw = String(node.attrs.ref)
  const embed = parseEmbed(raw)
  const Render = useBlockRegistry((state) => {
    for (const block of state.blocks.values())
      if (block.embed && block.embed.kind === embed?.kind)
        return block.embed.render
    return undefined
  })
  const root = useRef<HTMLDivElement>(null)
  useDragGuard(root)
  if (!embed) return null
  // New settings are merged over the stored ones, so a field this client
  // does not know survives the write.
  const update = view.editable
    ? (next: EmbedRef) => {
        let stored: Record<string, unknown> = {}
        try {
          stored = JSON.parse(raw) as Record<string, unknown>
        } catch {
          // parseEmbed read it, so it parses; this keeps the types honest.
        }
        setAttrs({ ref: JSON.stringify({ ...stored, ...next }) })
      }
    : undefined
  return (
    <div
      ref={root}
      contentEditable={false}
      data-selected={selected}
      data-block-kind={embed.kind}
      data-block-id={embed.block}
      // A note can open with a block selected, so the ring waits for focus.
      className="theorem-block my-2 rounded-lg [.ProseMirror-focused_&]:data-[selected=true]:outline-2 [.ProseMirror-focused_&]:data-[selected=true]:outline-focus"
    >
      {embed.kind === 'document' ? (
        <NoteBlock embed={embed} />
      ) : Render ? (
        // eslint-disable-next-line react-hooks/static-components -- the registry returns each installed block's module-level renderer.
        <Render embed={embed} update={update} />
      ) : (
        <EmbedBlock embed={embed} />
      )}
    </div>
  )
}

/**
 * The editor makes a block's element draggable, so its handle can move it.
 * A press that starts on the block's own controls (a card to drag between
 * columns, a field to edit) is theirs, so that press does not drag the block.
 */
function useDragGuard(root: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const own = root.current?.closest<HTMLElement>('[draggable="true"]')
    const inner = root.current
    if (!own || !inner) return
    let pressed = false
    const down = (event: PointerEvent) => {
      pressed = inControls(event)
    }
    const start = (event: DragEvent) => {
      if (!pressed) return
      event.preventDefault()
      event.stopPropagation()
    }
    inner.addEventListener('pointerdown', down, true)
    own.addEventListener('dragstart', start)
    return () => {
      inner.removeEventListener('pointerdown', down, true)
      own.removeEventListener('dragstart', start)
    }
  }, [root])
}

function inControls(event: Event) {
  return (
    event.target instanceof Element &&
    event.target.closest(`[${BLOCK_CONTROLS}], .theorem-embed`) !== null
  )
}

export const theoremBlockView = $view(theoremBlockNode, (ctx) => {
  const create = ctx.get(nodeViewFactoryCtx.key)
  if (!create) throw new Error('The note editor sets nodeViewFactoryCtx.')
  return create({
    component: BlockView,
    stopEvent: inControls,
    ignoreMutation: () => true,
  })
})
