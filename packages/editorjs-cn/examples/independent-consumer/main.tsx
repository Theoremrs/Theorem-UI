/**
 * Independent consumer of editorjs-cn.
 *
 * Imports only the packed package, Editor.js (+ the Header tool), Base UI and
 * React. It mounts a real Editor.js, renders the toolbar, selection bubble and
 * insert menu from the package, runs real commands through the controller and
 * prints a summary. It fails loudly on any mismatch.
 */
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { EditorJsLike } from 'editorjs-cn'

GlobalRegistrator.register()
;(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true
globalThis.requestIdleCallback ??= ((callback: IdleRequestCallback) =>
  setTimeout(
    () => callback({ didTimeout: false, timeRemaining: () => 50 }),
    0,
  )) as never

const { default: EditorJS } = await import('@editorjs/editorjs')
const { default: Header } = await import('@editorjs/header')
const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const cn = await import('editorjs-cn')

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    console.error(`FAIL: ${message}`)
    process.exit(1)
  }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

const holder = document.createElement('div')
document.body.appendChild(holder)
const editor = new EditorJS({
  holder,
  minHeight: 0,
  inlineToolbar: false,
  tools: { header: { class: Header as never, inlineToolbar: false } },
  data: {
    blocks: [
      {
        id: 'intro',
        type: 'paragraph',
        data: { text: 'Format this sentence please' },
      },
      { id: 'second', type: 'paragraph', data: { text: 'Second block' } },
    ],
  },
})
await editor.isReady

const controller = cn.createEditorJsController({
  editor: editor as unknown as EditorJsLike,
  holder,
  documentId: 'example',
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
  ],
})

const ui = document.createElement('div')
document.body.appendChild(ui)
const root = createRoot(ui)
await act(async () => {
  root.render(
    <cn.EditorcnUI controller={controller}>
      <cn.EditorcnUI.Toolbar>
        <cn.EditorcnUI.BlockType />
        <cn.EditorcnUI.Separator />
        <cn.EditorcnUI.Group group="mark" label="Marks" />
        <cn.EditorcnUI.Link />
      </cn.EditorcnUI.Toolbar>
      <cn.EditorcnUI.BubbleMenu />
      <cn.EditorcnUI.InsertMenu />
      <cn.EditorcnUI.Shortcuts />
    </cn.EditorcnUI>,
  )
})

const input = (id: string) =>
  editor.blocks
    .getById(id)!
    .holder.querySelector<HTMLElement>('[contenteditable="true"]')!
const select = (id: string, start: number, end: number) => {
  const text = input(id).firstChild!
  const range = document.createRange()
  range.setStart(text, start)
  range.setEnd(text, end)
  input(id).focus()
  document.getSelection()!.removeAllRanges()
  document.getSelection()!.addRange(range)
  document.dispatchEvent(new Event('selectionchange'))
}

await act(async () => {
  select('intro', 7, 11)
  await settle()
})
const toolbar = document.querySelector(
  '[role="toolbar"][aria-label="Formatting"]',
)
assert(toolbar !== null, 'toolbar rendered')
const bubble = document.querySelector(
  '[role="toolbar"][aria-label="Selection formatting"]',
)
assert(bubble !== null, 'selection bubble rendered for a range')
const bold = toolbar.querySelector<HTMLButtonElement>(
  'button[aria-label="Bold"]',
)
assert(
  bold !== null && bold.getAttribute('aria-pressed') === 'false',
  'bold offered, not pressed',
)

await act(async () => {
  bold.click()
  await settle()
})
assert(
  input('intro').innerHTML === 'Format <b>this</b> sentence please',
  'bold applied through the controller',
)
assert(bold.getAttribute('aria-pressed') === 'true', 'bold now pressed')

await act(async () => {
  select('second', 0, 6)
  await settle()
  input('second').dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'ArrowUp',
      altKey: true,
      shiftKey: true,
      bubbles: true,
    }),
  )
  await settle()
})
assert(
  editor.blocks.getBlockIndex('second') === 0,
  'keyboard move reordered blocks',
)
assert(
  document.querySelector('[role="status"]')?.textContent ===
    'Moved block to position 1 of 2',
  'move announced',
)

const saved = await editor.save()
assert(
  saved.blocks.map((block) => block.id).join(',') === 'second,intro',
  'ids survive the move',
)

console.log(
  JSON.stringify(
    {
      ok: true,
      offered: controller.describeActions().map((action) => action.id),
      saved: saved.blocks.map((block) => ({ id: block.id, type: block.type })),
    },
    null,
    2,
  ),
)

await act(async () => root.unmount())
controller.dispose()
editor.destroy()
process.exit(0)
