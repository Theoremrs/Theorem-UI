// SOURCING: ../engine/document (`openEngineDocument`, the one open page per tab every pane shares) and the
// page owner's `edit` gate (lib/pages/editorcn-owner).
//
// An edit to a page note from outside its editor: a highlight from a PDF, a transcript, a restored
// revision. It runs on the same open page the editor shows, through the same owner gate, so it is one
// undo step, lands in the same outbox, and an open editor draws it at once. Nothing is written as Markdown.
import type { PageCapabilities, PageSession } from '@theorem/automerge-editorjs'
import { outline } from '@theorem/automerge-editorjs'
import { importNoteBlocks } from '@/lib/pages/note-markdown'
import { sessionWriter, writeSpecs } from '@/lib/pages/write-specs'
import { openEngineDocument } from '../engine/document'
import type { EngineDocumentDeps } from '../engine/document'

/** Run `edit` on the page note `documentId` as one undo step; throws with the owner's reason when refused. */
export async function editPageNote<T>(
  documentId: string,
  label: string,
  edit: (session: PageSession, capabilities: PageCapabilities) => T,
  deps?: EngineDocumentDeps,
): Promise<T> {
  const opened = await openEngineDocument(documentId, deps)
  const release = opened.retain()
  try {
    let result: T | undefined
    const outcome = opened.owner.edit(label, (session) => {
      result = edit(session, opened.capabilities)
    })
    if (outcome.status === 'refused') throw new Error(outcome.message)
    // A discrete action is sent now, not after the typing pause; held on the device if it cannot be.
    await opened.flush()
    return result as T
  } finally {
    await release()
  }
}

/** Read the page note `documentId` as this tab holds it, edits not yet sent included. */
export async function readPageNote<T>(
  documentId: string,
  read: (page: PageSession['doc']) => T,
  deps?: EngineDocumentDeps,
): Promise<T> {
  const opened = await openEngineDocument(documentId, deps)
  const release = opened.retain()
  try {
    return read(opened.session.doc)
  } finally {
    await release()
  }
}

/**
 * Make the page note `documentId` read as `markdown`, as page operations on its live blocks: the blocks the
 * Markdown describes are written ahead of the blocks that were there, which are trashed, not erased. One
 * undo step, and nothing is written to the server as Markdown.
 */
export function replacePageMarkdown(
  documentId: string,
  markdown: string,
  deps?: EngineDocumentDeps,
): Promise<void> {
  return editPageNote(
    documentId,
    'replace',
    (session, capabilities) => {
      const before = outline(session.doc)
        .ordered.filter(([, depth]) => depth === 0)
        .map(([id]) => id)
      writeSpecs(
        sessionWriter(session),
        importNoteBlocks(markdown, capabilities),
        capabilities,
        { parent: null, after: null },
      )
      for (const id of before) session.trashBlock(id)
    },
    deps,
  )
}
