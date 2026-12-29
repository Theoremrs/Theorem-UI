// SOURCING: @editorjs/editorjs 2.31.7, the page binding (@theorem/automerge-editorjs `mountPage`), the
// Editorcn controls (editorjs-cn: `createEditorJsController`, `Editorcn`, `BubbleMenu`, `InsertMenu`,
// `BlockHandle`, `KeyboardShortcuts`) over the page owner (@/lib/pages/editorcn-owner), and the note's
// single open engine document (../engine/document `openEngineDocument`).
//
// A note is a page, and this is its one editor: Editor.js draws the page through the binding, every edit is
// a page operation committed as incremental Automerge bytes through the sync core, and the Editorcn controls
// (selection bubble, `/` insert menu, block handle with drag and keyboard moves) act through one controller
// that the page owner gates. A pane remembers its caret and scroll place (`paneOnScreen`), and a `#heading` /
// `#^block` / slide slice resolves exclusively from CRDT block IDs without mount-local sets or silent
// duplicate-heading retargeting.
import { ArrowDown, ArrowUp, CornerDownLeft } from 'lucide-react'
import { Kbd, KbdGroup } from '@/components/coss/kbd'
import { Button } from '@/components/ui/button'
import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { PageBinding } from '@theorem/automerge-editorjs'
import { BlockHandle, BubbleMenu, Editorcn, InsertMenu, KeyboardShortcuts } from 'editorjs-cn/react'
import 'editorjs-cn/style.css'
import 'katex/dist/katex.min.css'
import type { PageOwner } from '@/lib/pages/editorcn-owner'
import type { Note } from '@/lib/theorem/notes'
import type { AgentBlockEdit } from '@/lib/theorem/notes-index/ai'
import type { LinkCandidate } from '@/lib/theorem/notes-index/resolve'
import { cn } from '@/lib/utils'
import type { EngineDocumentDeps, NoteEngineDocument } from '../engine/document'
import { NOTE_ICONS } from './block-icons'
import { EmbedPortals, EmbedPreviews, writeEmbedSource } from './embed-preview'
import { useKindPrepare } from './kind-prepare'
import { KindSlots } from './kind-tools'
import { KindPortals } from './kind-views'
import { usePageAgentEdits } from './page-agent-edits'
import { usePageAsks } from './page-asks'
import { handleNoteAuxClick, handleNoteClick } from './page-click'
import { usePageEmbedInserts } from './page-embed-actions'
import { usePageHeadingFolds } from './page-folding'
import type { PageSlice } from './page-headings'
import { CandidatePicker, openCandidate, useNoteLinks } from './page-link-api'
import { usePageMoveBlocks } from './page-move-blocks'
import type { MoveBlocksDeps } from './page-move-blocks'
import { usePagePasteDrop } from './page-paste-drop'
import type { PasteDropDeps } from './page-paste-drop'
import { PageSuggestions } from './page-suggestions'
import { usePageTasks } from './page-tasks'
import type { AutoFocus } from './page-focus'
import { usePageTyping } from './page-typing'
import type { TaskDeps } from './page-tasks'
import { SliceNotice } from './slice-notice'
import { useMountedPage } from './use-mounted-page'
import type { MountFeatures } from './use-mounted-page'

// Group only commands the mounted controller actually offers. New hosted
// kinds keep their registered icon and order, including inside a page slice.
function insertSection(id: string): string {
  switch (id) {
    case 'insert:paragraph':
    case 'insert:heading-1':
    case 'insert:heading-2':
    case 'insert:heading-3':
      return 'Text'
    case 'insert:list':
    case 'insert:numbered-list':
    case 'insert:checklist':
      return 'Lists'
    case 'insert:quote':
    case 'insert:callout':
    case 'insert:toggle':
    case 'insert:code':
    case 'insert:math':
    case 'insert:diagram':
    case 'insert:divider':
      return 'Blocks'
    case 'insert:ask':
      return 'Assistant'
    case 'insert:collection-table':
    case 'insert:collection-kanban':
    case 'insert:collection-gallery':
    case 'insert:saved-query':
      return 'Views'
    case 'insert:note-embed':
    case 'insert:conversation':
    case 'insert:artifact':
      return 'From your workspace'
    default:
      return 'Media and objects'
  }
}

const insertShortcuts = (
  <div className="note-insert-keys" aria-hidden="true">
    <span><KbdGroup><Kbd><ArrowUp /></Kbd><Kbd><ArrowDown /></Kbd></KbdGroup> Navigate</span>
    <span><Kbd>Esc</Kbd> Close</span>
    <span><Kbd><CornerDownLeft /></Kbd> Select</span>
  </div>
)

export { NOTE_MARKS, NOTE_VARIANTS, noteVariants } from './note-page-config'
export { paneOnScreen } from './pane-place'

export interface NotePageEditorProps {
  note: Note
  slice?: PageSlice
  /** Persists a resolved or renamed heading section's durable `headingBlockId` back to a mutable host container. */
  onBindSlice?: (next: PageSlice) => void
  className?: string
  /** The workspace pane this editor answers to, for its caret/scroll place. */
  paneKey?: string
  /** Where the caret goes when the page opens: the first line (`true`), or the text under a point. */
  autoFocus?: AutoFocus
  /** The document routes to open over; the app's own by default. */
  deps?: EngineDocumentDeps
  /** What is shown, with the failure, when the document cannot be opened. */
  fallback?: ReactNode
  pasteDeps?: PasteDropDeps
  taskDeps?: TaskDeps
  moveDeps?: MoveBlocksDeps
  agentEditsOverride?: readonly AgentBlockEdit[]
  projectIdOverride?: string
}

/**
 * A note's page in Editor.js, with the Editorcn controls, over `NoteEngineDocument`: the features written
 * around the page (links, tasks, moves, asks, paste and drop, agent edits, folds) over the one mounted page.
 */
export function NotePageEditor({
  note,
  slice,
  onBindSlice,
  className,
  paneKey,
  autoFocus,
  deps,
  fallback,
  pasteDeps,
  taskDeps,
  moveDeps,
  agentEditsOverride,
  projectIdOverride,
}: NotePageEditorProps) {
  const holder = useRef<HTMLDivElement>(null)
  // The Editorcn controls' layers go here, not into the holder: Editor.js empties the holder when it is
  // destroyed, and React must still be able to take its own layers away afterwards.
  const [chrome, setChrome] = useState<HTMLDivElement | null>(null)
  const documentRef = useRef<NoteEngineDocument | null>(null)
  const mountOwnerRef = useRef<PageOwner | null>(null)
  const bindingRef = useRef<PageBinding | null>(null)
  const { api: linkApi } = useNoteLinks()
  const [pickingCandidates, setPickingCandidates] = useState<{
    candidates: LinkCandidate[]
    anchor: HTMLAnchorElement
  }>()
  const [slots] = useState(() => new KindSlots())
  const [embeds] = useState(() => new EmbedPreviews())
  // The features need the controller the mounted page makes, and it needs their controls when it opens: it
  // reads them through `features`, current after every commit.
  const features = useRef<MountFeatures>({
    contributions: () => [],
    prepare: async () => ({ status: 'cancelled' }),
    revealBlock: () => undefined,
    toggleFoldAtCursor: () => false,
  })
  const mounted = useMountedPage({
    note,
    slice,
    deps,
    autoFocus,
    paneKey,
    onBindSlice,
    holder,
    documentRef,
    mountOwnerRef,
    bindingRef,
    slots,
    embeds,
    features,
  })
  const { controller, writes, opening, sliceIssue, refusal } = mounted
  const failure = typeof opening === 'object' ? opening.failure : undefined
  const kinds = useKindPrepare()
  const embedInserts = usePageEmbedInserts({ excludeNote: note.documentId, documentRef })
  const pageAsks = usePageAsks({ note, holderRef: holder, documentRef, projectIdOverride })
  const revision = controller?.getState().revision
  const pageTasks = usePageTasks({
    documentId: note.documentId,
    editable: note.editable,
    holderRef: holder,
    documentRef,
    revision,
    deps: taskDeps,
  })
  const moveBlocks = usePageMoveBlocks({ documentId: note.documentId, documentRef, deps: moveDeps })
  const agentEdits = usePageAgentEdits({
    documentId: note.documentId,
    editable: note.editable,
    holderRef: holder,
    documentRef,
    revision,
    editsOverride: agentEditsOverride,
  })
  const pasteDrop = usePagePasteDrop({
    note,
    holderRef: holder,
    documentRef,
    bindingRef,
    controller,
    deps: pasteDeps,
    pageDeps: deps,
  })
  // One function for the life of the editor: a new one each render would redraw every fold chevron (and read
  // the whole page's outline) on each render, a caret move among them.
  const readPage = useCallback(() => documentRef.current?.session.doc ?? null, [])
  usePageTyping({ holderRef: holder, documentRef, bindingRef, controller })
  const folding = usePageHeadingFolds({
    documentId: note.documentId,
    holderRef: holder,
    bindingRef,
    controller,
    page: readPage,
  })
  useLayoutEffect(() => {
    features.current = {
      contributions: () => [
        ...embedInserts.contributions,
        ...pageAsks.contributions,
        pageTasks.contribution,
        ...moveBlocks.contributions,
      ],
      prepare: kinds.prepare,
      revealBlock: (blockId) => folding.revealBlock(blockId),
      toggleFoldAtCursor: () => folding.toggleFoldAtCursor(),
    }
  })

  const readOnly = !note.editable
  return (
    <div
      ref={setChrome}
      className={cn('theorem-note note-engine note-page-editor relative', className)}
      data-note-engine=""
      data-note-page
      aria-busy={opening === 'loading'}
      onBlurCapture={() => bindingRef.current?.flush()}
      onContextMenu={() => bindingRef.current?.flush()}
      onPasteCapture={pasteDrop.onPasteCapture}
      onCopyCapture={pasteDrop.onCopyCapture}
      onCutCapture={pasteDrop.onCutCapture}
      onCopy={pasteDrop.onCopy}
      onCut={pasteDrop.onCopy}
      onDragOver={pasteDrop.onDragOver}
      onDropCapture={pasteDrop.onDropCapture}
      onAuxClick={handleNoteAuxClick}
      onClick={(event) =>
        handleNoteClick(event, {
          linkApi,
          documentId: note.documentId,
          readOnly,
          binding: () => bindingRef.current,
          pick: setPickingCandidates,
        })
      }
    >
      <div
        ref={holder}
        className="note-engine__holder note-page-holder"
        hidden={failure !== undefined || sliceIssue !== undefined}
      />
      {failure !== undefined && (
        <div role="alert" className="px-3 py-1 text-xs text-error-ink">
          {failure} This note is read-only until the editor opens.{' '}
          <Button type="button" variant="link" size="xs" className="h-auto p-0 underline" onClick={mounted.retry}>
            Try again
          </Button>
        </div>
      )}
      {failure !== undefined && fallback}
      {sliceIssue !== undefined && (
        <SliceNotice issue={sliceIssue} slice={slice} onBindSlice={onBindSlice} />
      )}
      {refusal !== undefined && (
        <p role="status" data-undo-refused="" className="px-3 py-1 text-xs text-ink-muted">
          {refusal}
        </p>
      )}
      {writes !== undefined && <KindPortals slots={slots} writes={writes} />}
      <EmbedPortals
        previews={embeds}
        onWriteCode={(blockId, nextSource) => {
          mountOwnerRef.current?.edit('update embed settings', (session) => {
            writeEmbedSource(session, blockId, nextSource)
          })
        }}
      />
      {kinds.element}
      {embedInserts.element}
      {pasteDrop.element}
      {pageTasks.errorElement}
      {moveBlocks.element}
      {agentEdits.element}
      {pageAsks.element}
      {kinds.uploading !== undefined && (
        <p role="status" className="text-xs text-muted-foreground">
          Uploading {kinds.uploading}…
        </p>
      )}
      {pickingCandidates && (
        <CandidatePicker
          candidates={pickingCandidates.candidates}
          anchor={pickingCandidates.anchor}
          onClose={() => setPickingCandidates(undefined)}
          onPick={(candidate) => {
            setPickingCandidates(undefined)
            void openCandidate(linkApi, candidate)
          }}
        />
      )}
      {controller !== undefined && (
        <Editorcn controller={controller} container={chrome} icons={NOTE_ICONS}>
          <BubbleMenu />
          <InsertMenu
            sectionFor={insertSection}
            footer={insertShortcuts}
            onQueryChange={(query) => {
              if (query !== '' || !chrome) return
              const pane = chrome.closest<HTMLElement>('[data-note-scroll]')
              const caret = document.getSelection()
              const block = caret?.anchorNode?.parentElement?.closest('.ce-block')
              if (!pane || !block || !chrome.contains(block) || block.nextElementSibling) return
              const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
              if (pane.clientWidth > 36 * rem || !caret?.rangeCount) return
              // Use the page’s existing trailing writing space for the slash
              // menu without moving the caret or scrolling the whole window.
              const bottom = caret.getRangeAt(0).getBoundingClientRect().bottom
              const edge = Math.min(pane.getBoundingClientRect().bottom, window.innerHeight)
              const room = Math.min(14 * rem, window.innerHeight * 0.35) + 48
              if (bottom + room > edge) pane.scrollTop += bottom + room - edge
            }}
          />
          <PageSuggestions
            source={note.documentId}
            capabilities={mounted.capabilities}
            edit={mounted.edit}
          />
          <BlockHandle />
          <KeyboardShortcuts />
        </Editorcn>
      )}
    </div>
  )
}
