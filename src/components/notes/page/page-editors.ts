// SOURCING: zustand (which page editor answers for which workspace pane) and the Editorcn controller's own
// state and subscription, read with useSyncExternalStore.
//
// The panels beside a note (Insert, Format, Outline), its commands and its context menu act on the editor
// open in a pane. One note can be open in several places at once; only the pane's editor answers for it.
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { PageDocument } from '@theorem/automerge-editorjs'
import type {
  ActionDescriptor,
  EditorController,
  SelectionTarget,
} from 'editorjs-cn/controller'
import type { PageOwner } from '@/lib/pages/editorcn-owner'
import { create } from 'zustand'

export interface PageEditor {
  readonly documentId: string
  readonly controller: EditorController
  /** Writes several page operations as one change. */
  readonly edit: PageOwner['edit']
  /** The page as it stands. */
  readonly page: () => PageDocument
  /** Unfolds any folded heading section or closed ancestor toggle hiding `blockId`. */
  readonly revealBlock?: (blockId: string) => void
  /** Toggles folding on the focused toggle block or the heading section above the cursor. */
  readonly toggleFoldAtCursor?: () => boolean
}

export const usePageEditors = create<{
  editors: Readonly<Record<string, PageEditor>>
}>(() => ({ editors: {} }))

/** Names `editor` as the one open in the pane `holder` sits in, when it sits in one; the return takes it back. */
export function registerPageEditor(
  holder: HTMLElement,
  editor: PageEditor,
): () => void {
  const pane = holder.closest<HTMLElement>('[data-note-pane]')?.dataset.notePane
  if (pane === undefined) return () => undefined
  usePageEditors.setState(({ editors }) => ({
    editors: { ...editors, [pane]: editor },
  }))
  return () =>
    usePageEditors.setState(({ editors }) => {
      if (editors[pane] !== editor) return { editors }
      const { [pane]: _closed, ...rest } = editors
      return { editors: rest }
    })
}

/** The page editor open in `paneId`. */
export const pageEditorIn = (paneId: string | undefined) =>
  paneId === undefined ? undefined : usePageEditors.getState().editors[paneId]

const never = () => () => undefined

/** The page editor open in `paneId`, drawn again whenever its page or its selection changes. */
export function usePageEditor(paneId: string): PageEditor | undefined {
  const editor = usePageEditors((state) => state.editors[paneId])
  useControllerState(editor)
  return editor
}

function useControllerState(editor: PageEditor | undefined) {
  const controller = editor?.controller
  const read = () => controller?.getState()
  return useSyncExternalStore(
    useMemo(
      () =>
        controller === undefined
          ? never
          : (notify: () => void) => controller.subscribe(() => notify()),
      [controller],
    ),
    read,
    read,
  )
}

/** What the pane's editor offers at its selection, and how to do one of them there. */
export function usePageActions(paneId: string) {
  const editor = usePageEditors((state) => state.editors[paneId])
  const state = useControllerState(editor)
  const actions = useMemo(
    (): readonly ActionDescriptor[] =>
      editor === undefined || state === undefined
        ? []
        : editor.controller.describeActions(state.selection),
    [editor, state],
  )
  const run = useCallback(
    (action: string) => runPageAction(editor, action),
    [editor],
  )
  return { actions, run }
}

/** Does `action` at `target`, the editor's selection by default. Resolves to why it was not done, if it was not. */
export async function runPageAction(
  editor: PageEditor | undefined,
  action: string,
  target: SelectionTarget | null | undefined = editor?.controller.getState()
    .selection,
): Promise<string | undefined> {
  if (editor === undefined) return undefined
  const result = await editor.controller.execute({
    action,
    target: target ?? null,
  })
  return result.status === 'refused' || result.status === 'conflict'
    ? result.message
    : undefined
}
