import EditorJS from '@editorjs/editorjs'
import Header from '@editorjs/header'

import {
  createEditorJsController,
  variantsFromTools,
  type EditorJsControllerOptions,
  type EditorJsLike,
} from '../src/controller/index.ts'

export const TOOLS = {
  header: {
    class: Header as never,
    config: { levels: [2, 3], defaultLevel: 2 },
  },
}

export interface Mounted {
  editor: EditorJS
  holder: HTMLElement
  controller: ReturnType<typeof createEditorJsController>
  input(blockIndex: number): HTMLElement
  select(blockIndex: number, start: number, end?: number): void
  dispose(): void
}

export async function mount(
  blocks: { type: string; data: Record<string, unknown> }[],
  options: Partial<EditorJsControllerOptions> = {},
  extraTools: Record<string, never> = {},
): Promise<Mounted> {
  const holder = document.createElement('div')
  document.body.appendChild(holder)
  const editor = new EditorJS({
    holder,
    tools: { ...TOOLS, ...extraTools },
    data: {
      blocks: blocks.map((block, index) => ({ id: `b${index}`, ...block })),
    },
    minHeight: 0,
  })
  await editor.isReady
  const controller = createEditorJsController({
    editor: editor as unknown as EditorJsLike,
    holder,
    documentId: 'doc-1',
    variants: [
      {
        id: 'paragraph',
        kind: 'paragraph',
        tool: 'paragraph',
        label: 'Text',
        textBearing: true,
      },
      {
        id: 'heading-2',
        kind: 'heading',
        tool: 'header',
        data: { level: 2 },
        label: 'Heading 2',
        textBearing: true,
      },
      {
        id: 'heading-3',
        kind: 'heading',
        tool: 'header',
        data: { level: 3 },
        label: 'Heading 3',
        textBearing: true,
      },
      ...variantsFromTools(extraTools),
    ],
    ...options,
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const input = (blockIndex: number) =>
    editor.blocks
      .getBlockByIndex(blockIndex)!
      .holder.querySelector<HTMLElement>('[contenteditable="true"]')!
  const select = (blockIndex: number, start: number, end = start) => {
    const el = input(blockIndex)
    el.focus()
    const { node: sn, offset: so } = locate(el, start)
    const { node: en, offset: eo } = locate(el, end)
    const range = document.createRange()
    range.setStart(sn, so)
    range.setEnd(en, eo)
    const selection = document.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
  }
  return {
    editor,
    holder,
    controller,
    input,
    select,
    dispose() {
      controller.dispose()
      editor.destroy()
      holder.remove()
    },
  }
}

function locate(root: Node, offset: number): { node: Node; offset: number } {
  let remaining = offset
  const walker = document.createTreeWalker(root, 4)
  let node = walker.nextNode()
  let last: Node | null = null
  while (node !== null) {
    const length = (node as Text).data.length
    if (remaining <= length) return { node, offset: remaining }
    remaining -= length
    last = node
    node = walker.nextNode()
  }
  return last
    ? { node: last, offset: (last as Text).data.length }
    : { node: root, offset: 0 }
}

export const settle = () => new Promise((resolve) => setTimeout(resolve, 10))
