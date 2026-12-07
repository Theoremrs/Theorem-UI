/**
 * Independent consumer of @theorem/loro-editorjs.
 *
 * Imports ONLY the published binding, Editor.js, Loro and the plain schema
 * adapter — no Theorem application code (TR-B01). It exercises the whole path:
 * mount → type → remote patch → undo → incremental update bytes, and fails
 * loudly if a whole-document Editor.js call happens or identity drifts.
 */
import { GlobalRegistrator } from '@happy-dom/global-registrator'

GlobalRegistrator.register()
globalThis.requestIdleCallback ??= (callback) =>
  setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 50 }), 0)

const { default: EditorJS } = await import('@editorjs/editorjs')
// The base64 entry, as the binding itself imports it: one Loro instance for the
// doc and the session (the bare entry loads a second WASM build beside it).
const { LoroDoc } = await import('loro-crdt/base64')
const {
  LoroEditorSession,
  ParagraphTool,
  createPlainSchemaAdapter,
  mountEditorJs,
  offset,
} = await import('@theorem/loro-editorjs')

function assert(condition, message) {
  if (!condition) {
    console.error(`FAIL: ${message}`)
    process.exit(1)
  }
}

const doc = new LoroDoc()
doc.setPeerId('1')
const session = new LoroEditorSession({
  doc,
  adapter: createPlainSchemaAdapter({ kinds: ['paragraph', 'heading'] }),
  peer: '1',
  undo: { mergeInterval: 0 },
})
session.addBlock({
  id: 'intro',
  parent: null,
  kind: 'paragraph',
  text: 'Hello from the binding',
})
session.addBlock({
  id: 'detail',
  parent: 'intro',
  kind: 'paragraph',
  text: 'nested detail',
})
session.addBlock({
  id: 'outro',
  parent: null,
  kind: 'paragraph',
  text: 'The end',
})

const holder = document.createElement('div')
document.body.appendChild(holder)
const bridge = await mountEditorJs({
  session,
  holder,
  EditorJS,
  nativeTools: [{ kind: ParagraphTool.kind, tool: ParagraphTool }],
})
const editor = bridge.editor

// Instrument the whole-document entry points the binding must never use.
let wholeDocumentSaves = 0
let wholeDocumentRenders = 0
const realSave = editor.save.bind(editor)
editor.save = async () => {
  wholeDocumentSaves += 1
  return realSave()
}
editor.render = async () => {
  wholeDocumentRenders += 1
}

assert(editor.blocks.getBlocksCount() === 2, 'only root blocks are presented')
assert(
  editor.blocks.getById('ejs-intro') !== null,
  'presentation id derives from durable id',
)

const editable = editor.blocks
  .getById('ejs-intro')
  .holder.querySelector('[data-block-id]')
const selection = document.getSelection()
const range = document.createRange()
range.setStart(editable.firstChild, editable.firstChild.data.length)
range.collapse(true)
selection.removeAllRanges()
selection.addRange(range)

const typing = new Event('beforeinput', { bubbles: true, cancelable: true })
Object.assign(typing, { inputType: 'insertText', data: ' and Editor.js' })
editable.dispatchEvent(typing)
assert(
  session.blockText('intro') === 'Hello from the binding and Editor.js',
  'typing went through the session',
)
assert(
  editable.textContent === session.blockText('intro'),
  'the view projected the model text',
)

// A second peer edits the same document; only affected blocks change locally.
const peerDoc = new LoroDoc()
peerDoc.setPeerId('9')
peerDoc.import(doc.export({ mode: 'snapshot' }))
const peer = new LoroEditorSession({
  doc: peerDoc,
  adapter: createPlainSchemaAdapter({ kinds: ['paragraph', 'heading'] }),
  peer: '9',
  undo: false,
})
const version = doc.oplogVersion()
peer.insertText({ block: 'outro', at: offset(0, 'utf16'), text: 'Peer says: ' })
session.importRemote(peerDoc.export({ mode: 'update', from: version }))
assert(
  session.blockText('outro') === 'Peer says: The end',
  'remote edit imported',
)
assert(
  editor.blocks.getById('ejs-outro').holder.querySelector('[data-block-id]')
    .textContent === 'Peer says: The end',
  'remote projection reached the affected view',
)

// Undo is local: the remote paragraph change survives.
assert(session.undo(), 'undo available')
assert(
  session.blockText('intro') === 'Hello from the binding',
  'undo removed the local typing',
)
assert(
  session.blockText('outro') === 'Peer says: The end',
  'undo left the remote change intact',
)

const update = session.exportUpdate(version)
assert(
  update instanceof Uint8Array && update.length > 0,
  'incremental update bytes for a sync owner',
)
assert(
  wholeDocumentSaves === 0 && wholeDocumentRenders === 0,
  'no whole-document Editor.js calls',
)
assert(
  session.metrics.fullSnapshots === 1,
  'hydration is the only whole-document read',
)

console.log(
  JSON.stringify(
    {
      ok: true,
      blocks: session.blockIds().length,
      presented: editor.blocks.getBlocksCount(),
      wholeDocumentSaves,
      wholeDocumentRenders,
      fullSnapshots: session.metrics.fullSnapshots,
      transactions: session.metrics.transactions,
      updateBytes: update.length,
    },
    null,
    2,
  ),
)

bridge.dispose()
editor.destroy()
session.dispose()
