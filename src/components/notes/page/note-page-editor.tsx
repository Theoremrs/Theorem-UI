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
import EditorJS from '@editorjs/editorjs'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { blockView, mountPage } from '@theorem/automerge-editorjs'
import type {
  EditorFactory,
  PageBinding,
  PageCapabilities,
} from '@theorem/automerge-editorjs'
import { createEditorJsController, lockedBlock } from 'editorjs-cn/controller'
import type {
  BlockCapabilityPolicy,
  BlockInsertResult,
  BlockVariantSpec,
  EditorJsController,
  EditorJsLike,
  MarkSpec,
} from 'editorjs-cn/controller'
import {
  BlockHandle,
  BubbleMenu,
  Editorcn,
  InsertMenu,
  KeyboardShortcuts,
} from 'editorjs-cn/react'
import 'editorjs-cn/style.css'
import 'katex/dist/katex.min.css'
import { Button } from '@/components/ui/button'
import { pageOwner } from '@/lib/pages/editorcn-owner'
import type { PageOwner } from '@/lib/pages/editorcn-owner'
import { describeError } from '@/lib/theorem/client'
import {
  noteKey,
  noteLibraryKey,
  onLeavePage,
  useNoteStatus,
} from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import type { AgentBlockEdit } from '@/lib/theorem/notes-index/ai'
import type { LinkCandidate } from '@/lib/theorem/notes-index/resolve'
import { cn } from '@/lib/utils'
import { useAnchors } from '../commands/anchors'
import { openEngineDocument } from '../engine/document'
import type { EngineDocumentDeps, NoteEngineDocument } from '../engine/document'
import { HostObjectContext } from '../queries/query-block'
import { NOTE_ICONS } from './block-icons'
import { MERMAID, mathPreview, mermaidPreview } from './code-preview'
import { EmbedPortals, EmbedPreviews } from './embed-preview'
import { useKindPrepare } from './kind-prepare'
import { KindSlots, noteKindTools } from './kind-tools'
import { KindPortals } from './kind-views'
import type { KindWrites } from './kind-views'
import { usePageAgentEdits } from './page-agent-edits'
import { usePageAsks } from './page-asks'
import { registerPageEditor } from './page-editors'
import { usePageEmbedInserts } from './page-embed-actions'
import { usePageHeadingFolds } from './page-folding'
import {
  blockBeforeSlice,
  matchingHeadings,
  pageSlides,
  resolvePageSlice,
} from './page-headings'
import type { Heading, PageSlice } from './page-headings'
import {
  CandidatePicker,
  followLink,
  noteHrefForDocument,
  noteValidateLink,
  openCandidate,
  useNoteLinks,
} from './page-link-api'
import { usePageMoveBlocks } from './page-move-blocks'
import type { MoveBlocksDeps } from './page-move-blocks'
import { usePagePasteDrop } from './page-paste-drop'
import type { PasteDropDeps } from './page-paste-drop'
import {
  PageSuggestions,
  openNativeReferenceMark,
  openSpecialNoteHref,
} from './page-suggestions'
import { usePageTasks } from './page-tasks'
import type { TaskDeps } from './page-tasks'

/** Where a pane's caret and scroll were, so opening the note again finds them. */
interface PanePlace {
  readonly block: string
  /** UTF-16 offset in the block's text. */
  readonly caret: number
  readonly scrollTop: number
}

const places = new Map<string, PanePlace>()

function scrollerOf(element: HTMLElement): HTMLElement | null {
  return element.closest<HTMLElement>('[data-note-scroll]')
}

function placeOf(binding: PageBinding, holder: HTMLElement): PanePlace | null {
  const caret = binding.caret()
  if (caret === null) return null
  return {
    block: caret.block,
    caret: caret.index,
    scrollTop: scrollerOf(holder)?.scrollTop ?? 0,
  }
}

function restore(
  binding: PageBinding,
  holder: HTMLElement,
  place: PanePlace,
): void {
  binding.setCaret(place.block, place.caret)
  const scroller = scrollerOf(holder)
  if (scroller !== null) scroller.scrollTop = place.scrollTop
}

/**
 * Whether this pane is the one on screen.
 *
 * The notes workspace and the shell's dock both render every open pane and hide
 * the ones that are not in front (dockview's `defaultRenderer`), so a pane can
 * mount while nobody is looking at it. A pane that is not on screen must not
 * steal the document selection from the note the person is typing in.
 */
export function paneOnScreen(
  style: { readonly visibility: string; readonly display: string },
  rects: number,
): boolean {
  return style.visibility !== 'hidden' && style.display !== 'none' && rects > 0
}

function onScreen(element: HTMLElement): boolean {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element)
  if (style === undefined) return true
  return paneOnScreen(style, element.getClientRects().length)
}

/** Every inline mark a note's text blocks support, matching `blocks-registration.json`. */
export const NOTE_MARKS: readonly MarkSpec[] = [
  {
    name: 'bold',
    label: 'Bold',
    tag: 'B',
    aliases: ['STRONG'],
    shortcut: 'Mod+B',
    icon: 'bold',
  },
  {
    name: 'italic',
    label: 'Italic',
    tag: 'I',
    aliases: ['EM'],
    shortcut: 'Mod+I',
    icon: 'italic',
  },
  {
    name: 'underline',
    label: 'Underline',
    tag: 'U',
    shortcut: 'Mod+U',
    icon: 'underline',
  },
  {
    name: 'strike',
    label: 'Strikethrough',
    tag: 'S',
    aliases: ['DEL', 'STRIKE'],
    shortcut: 'Mod+Shift+X',
    icon: 'strike',
  },
  {
    name: 'highlight',
    label: 'Highlight',
    tag: 'MARK',
    shortcut: 'Mod+Shift+H',
    icon: 'highlight',
  },
  {
    name: 'code',
    label: 'Inline code',
    tag: 'CODE',
    shortcut: 'Mod+E',
    icon: 'code',
  },
  {
    name: 'link',
    label: 'Link',
    tag: 'A',
    attributes: ['href'],
    valued: true,
    shortcut: 'Mod+K',
    icon: 'link',
  },
]

/** The block kinds a note can offer, as the page binding's tools draw them (`noteVariants`). */
export const NOTE_VARIANTS: readonly BlockVariantSpec[] = [
  {
    id: 'paragraph',
    kind: 'paragraph',
    tool: 'paragraph',
    label: 'Text',
    textBearing: true,
    keywords: ['p', 'text'],
  },
  {
    id: 'heading-1',
    icon: 'heading-1',
    kind: 'heading',
    tool: 'header',
    data: { level: 1 },
    label: 'Heading 1',
    textBearing: true,
    keywords: ['h1', 'title'],
  },
  {
    id: 'heading-2',
    icon: 'heading-2',
    kind: 'heading',
    tool: 'header',
    data: { level: 2 },
    label: 'Heading 2',
    textBearing: true,
    keywords: ['h2'],
  },
  {
    id: 'heading-3',
    icon: 'heading-3',
    kind: 'heading',
    tool: 'header',
    data: { level: 3 },
    label: 'Heading 3',
    textBearing: true,
    keywords: ['h3'],
  },
  {
    id: 'list',
    kind: 'list',
    tool: 'pageList',
    data: { style: 'unordered' },
    label: 'List',
    textBearing: true,
    keywords: ['bullet', 'ul'],
  },
  {
    id: 'numbered-list',
    icon: 'numbered-list',
    kind: 'list',
    tool: 'pageList',
    data: { style: 'ordered' },
    label: 'Numbered list',
    textBearing: true,
    keywords: ['numbered', 'ordered', 'ol'],
  },
  {
    id: 'checklist',
    kind: 'checklist',
    tool: 'pageChecklist',
    label: 'Checklist',
    textBearing: true,
    keywords: ['todo', 'task'],
  },
  {
    id: 'quote',
    kind: 'quote',
    tool: 'pageQuote',
    label: 'Quote',
    textBearing: true,
    keywords: ['blockquote'],
  },
  {
    id: 'callout',
    kind: 'callout',
    tool: 'pageCallout',
    label: 'Callout',
    textBearing: true,
    keywords: ['note', 'tip', 'warning', 'alert', 'admonition'],
  },
  {
    id: 'toggle',
    kind: 'toggle',
    tool: 'pageToggle',
    label: 'Toggle',
    textBearing: true,
    keywords: ['fold', 'collapse', 'details'],
  },
  {
    id: 'code',
    kind: 'code',
    tool: 'pageCode',
    label: 'Code',
    textBearing: true,
    keywords: ['snippet', 'fence'],
  },
  {
    id: 'math',
    kind: 'math',
    tool: 'pageMath',
    label: 'Math',
    textBearing: true,
    keywords: ['formula', 'equation', 'latex', 'katex'],
  },
  {
    id: 'diagram',
    kind: 'mermaid',
    tool: 'pageMermaid',
    label: 'Diagram',
    textBearing: true,
    keywords: ['mermaid', 'chart', 'flowchart', 'graph'],
  },
  {
    id: 'divider',
    kind: 'divider',
    tool: 'pageDivider',
    label: 'Divider',
    keywords: ['rule', 'hr', 'separator'],
  },
  {
    id: 'image',
    kind: 'image',
    tool: 'pageKind_image',
    label: 'Image',
    keywords: ['picture', 'photo', 'img'],
  },
  {
    id: 'embed',
    kind: 'embed',
    tool: 'pageKind_embed',
    label: 'Embed',
    keywords: ['link', 'url', 'video', 'youtube'],
  },
  {
    id: 'table',
    kind: 'table',
    tool: 'pageKind_table',
    label: 'Table',
    keywords: ['grid', 'rows', 'columns'],
  },
  {
    id: 'attachment',
    kind: 'attachment',
    tool: 'pageKind_attachment',
    label: 'File',
    keywords: ['attachment', 'upload', 'pdf', 'audio', 'video'],
  },
  {
    id: 'bookmark',
    kind: 'bookmark',
    tool: 'pageKind_bookmark',
    label: 'Bookmark',
    keywords: ['link', 'url', 'website', 'card'],
  },
]

/**
 * What a note offers on this server: only kinds its registration declares, since the page would refuse any
 * other. A server without the diagram kind keeps a diagram as a code block in Mermaid.
 */
export function noteVariants(
  capabilities: PageCapabilities,
): readonly BlockVariantSpec[] {
  return NOTE_VARIANTS.flatMap((variant): BlockVariantSpec[] => {
    if (capabilities.kinds.has(variant.kind)) return [variant]
    return variant.id === 'diagram'
      ? [
          {
            ...variant,
            icon: MERMAID,
            kind: 'code',
            tool: 'pageCode',
            data: { language: MERMAID },
          },
        ]
      : []
  })
}

type SliceIssue =
  | {
      readonly status: 'ambiguous'
      readonly heading: string
      readonly matches: readonly Heading[]
    }
  | {
      readonly status: 'missing'
      readonly reason: string
    }

function lockHeadingElement(holder: HTMLElement, headingId: string): void {
  const row = holder.querySelector<HTMLElement>(
    `.ce-block[data-id="${CSS.escape(headingId)}"]`,
  )
  if (!row) return
  for (const editable of row.querySelectorAll<HTMLElement>('[contenteditable]')) {
    editable.setAttribute('contenteditable', 'false')
    editable.setAttribute('data-locked-section-heading', '')
  }
}

export interface NotePageEditorProps {
  note: Note
  slice?: PageSlice
  /** Persists a resolved or renamed heading section's durable `headingBlockId` back to a mutable host container. */
  onBindSlice?: (next: PageSlice) => void
  className?: string
  /** The workspace pane this editor answers to, for its caret/scroll place. */
  paneKey?: string
  autoFocus?: boolean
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
 * A note's page in Editor.js, with the Editorcn controls, over `NoteEngineDocument`.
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
  const documentRef = useRef<NoteEngineDocument | null>(null)
  const mountOwnerRef = useRef<PageOwner | null>(null)
  const bindingRef = useRef<PageBinding | null>(null)
  const activeMountRef = useRef<
    | {
        documentId: string
        deps: EngineDocumentDeps | undefined
        kind: 'whole' | 'block' | 'slide' | 'section' | 'unresolved'
        id?: string
        slide?: number
        initialHeading?: string
        locked?: boolean
      }
    | null
  >(null)
  const prevTargetSnapshotRef = useRef<string>('')
  const mountEpochRef = useRef(0)
  const queryClient = useQueryClient()
  const { api: linkApi } = useNoteLinks()
  const [controller, setController] = useState<EditorJsController>()
  const [opening, setOpening] = useState<
    'loading' | 'ready' | { failure: string }
  >('loading')
  const failure = typeof opening === 'object' ? opening.failure : undefined
  const [attempt, setAttempt] = useState(0)
  const [sliceIssue, setSliceIssue] = useState<SliceIssue>()
  const [pickingCandidates, setPickingCandidates] = useState<{
    candidates: LinkCandidate[]
    anchor: DOMRect
  }>()
  const [slots] = useState(() => new KindSlots())
  const [embeds] = useState(() => new EmbedPreviews())
  const [writes, setWrites] = useState<KindWrites>()
  const kinds = useKindPrepare()
  const embedInserts = usePageEmbedInserts({
    excludeNote: note.documentId,
    documentRef,
  })
  const pageAsks = usePageAsks({
    note,
    holderRef: holder,
    documentRef,
    projectIdOverride,
  })
  const pageTasks = usePageTasks({
    documentId: note.documentId,
    editable: note.editable,
    holderRef: holder,
    documentRef,
    revision: controller?.getState().revision,
    deps: taskDeps,
  })
  const moveBlocks = usePageMoveBlocks({
    documentId: note.documentId,
    documentRef,
    deps: moveDeps,
  })
  const agentEdits = usePageAgentEdits({
    documentId: note.documentId,
    editable: note.editable,
    holderRef: holder,
    documentRef,
    revision: controller?.getState().revision,
    editsOverride: agentEditsOverride,
  })
  const pasteDrop = usePagePasteDrop({
    note,
    holderRef: holder,
    documentRef,
    controller,
    deps: pasteDeps,
  })
  const folding = usePageHeadingFolds({
    documentId: note.documentId,
    holderRef: holder,
    bindingRef,
    controller,
    page: () => documentRef.current?.session.doc ?? null,
  })
  const foldingRef = useRef(folding)
  const prepare = useRef(kinds.prepare)
  const onBindSliceRef = useRef(onBindSlice)
  const latestSliceRef = useRef(slice)
  useLayoutEffect(() => {
    foldingRef.current = folding
    prepare.current = kinds.prepare
    onBindSliceRef.current = onBindSlice
    latestSliceRef.current = slice
  })

  const readOnly = !note.editable
  const placeKey =
    paneKey ??
    (slice !== undefined
      ? `${note.documentId}:slice:${slice.block ?? slice.headingBlockId ?? slice.heading ?? slice.slide ?? ''}`
      : note.documentId)
  const placeKeyRef = useRef(placeKey)
  useLayoutEffect(() => {
    placeKeyRef.current = placeKey
  })

  // Keep a mounted section slice alive when `onBindSlice` promotes `{ heading }` -> `{ heading, headingBlockId }`
  // or updates `heading` while typing, and remount only when the target document/slice genuinely changes.
  const targetSnapshot = JSON.stringify({
    doc: note.documentId,
    block: slice?.block ?? null,
    slide: slice?.slide ?? null,
    hId: slice?.headingBlockId ?? null,
    h: slice?.heading ?? null,
    lock: Boolean(slice?.lockSectionRootHeading),
  })
  if (targetSnapshot !== prevTargetSnapshotRef.current) {
    prevTargetSnapshotRef.current = targetSnapshot
    const active = activeMountRef.current
    const sameMountedSection =
      active !== null &&
      active.documentId === note.documentId &&
      active.deps === deps &&
      active.kind === 'section' &&
      slice !== undefined &&
      slice.block === undefined &&
      slice.slide === undefined &&
      active.locked === Boolean(slice.lockSectionRootHeading) &&
      ((slice.headingBlockId !== undefined &&
        active.id === slice.headingBlockId) ||
        (slice.headingBlockId === undefined &&
          active.initialHeading === (slice.heading ?? '')))
    if (!sameMountedSection) {
      mountEpochRef.current += 1
    }
  }
  const mountEpoch = mountEpochRef.current

  useEffect(() => {
    const element = holder.current
    if (element === null) return
    const currentSliceAtStart = latestSliceRef.current
    activeMountRef.current =
      currentSliceAtStart === undefined
        ? { documentId: note.documentId, deps, kind: 'whole' }
        : currentSliceAtStart.block !== undefined
          ? {
              documentId: note.documentId,
              deps,
              kind: 'block',
              id: currentSliceAtStart.block.replace(/^\^/, ''),
            }
          : currentSliceAtStart.slide !== undefined
            ? {
                documentId: note.documentId,
                deps,
                kind: 'slide',
                slide: currentSliceAtStart.slide,
              }
            : {
                documentId: note.documentId,
                deps,
                kind: 'section',
                id: currentSliceAtStart.headingBlockId,
                initialHeading: currentSliceAtStart.heading ?? '',
                locked: Boolean(currentSliceAtStart.lockSectionRootHeading),
              }
    // Editor.js paints editable blocks before it binds Enter. During that
    // gap a browser line break would merge two paragraphs into one block.
    element.inert = true
    setOpening('loading')
    setSliceIssue(undefined)
    const state = { cancelled: false }
    const abandoned = () => state.cancelled
    let openedDoc: NoteEngineDocument | null = null
    let localOwner: PageOwner | null = null
    let binding: PageBinding | null = null
    let made: EditorJsController | null = null
    let release: (() => Promise<void> | void) | null = null
    let stopLeave: (() => void) | null = null
    let stopCommitted: (() => void) | null = null
    let stopOwnerSync: (() => void) | null = null
    let stopSliceWatch: (() => void) | null = null
    let unregister: (() => void) | null = null

    const teardownMounted = () => {
      unregister?.()
      unregister = null
      made?.dispose()
      made = null
      setController(undefined)
      setWrites(undefined)
      if (binding !== null) {
        binding.flush()
        localOwner?.bind(null)
        binding.destroy()
        binding = null
      }
      bindingRef.current = null
    }

    void (async () => {
      try {
        const document = await openEngineDocument(note.documentId, deps)
        if (abandoned()) return
        openedDoc = document
        documentRef.current = document
        release = document.retain()

        const currentSlice = latestSliceRef.current
        const resolved =
          currentSlice === undefined
            ? undefined
            : resolvePageSlice(document.session.doc, currentSlice)

        if (resolved !== undefined && resolved.status !== 'resolved') {
          activeMountRef.current = {
            documentId: note.documentId,
            deps,
            kind: 'unresolved',
          }
          setSliceIssue(resolved)
          setOpening('ready')
          // Recover automatically if a sync pull resolves the missing or duplicate target.
          stopSliceWatch = document.session.onChange(() => {
            const nextSlice = latestSliceRef.current
            if (nextSlice === undefined) return
            const check = resolvePageSlice(document.session.doc, nextSlice)
            if (check.status === 'resolved') {
              setAttempt((value) => value + 1)
            } else {
              setSliceIssue(check)
            }
          })
          return
        }

        const sliceSpec = resolved?.spec
        const lockedRootHeadingId =
          currentSlice?.lockSectionRootHeading === true &&
          sliceSpec?.kind === 'section'
            ? sliceSpec.headingBlockId
            : undefined

        if (sliceSpec?.kind === 'section') {
          activeMountRef.current = {
            documentId: note.documentId,
            deps,
            kind: 'section',
            id: sliceSpec.headingBlockId,
            initialHeading: currentSlice?.heading ?? '',
            locked: Boolean(currentSlice?.lockSectionRootHeading),
          }
        }

        localOwner = pageOwner({
          session: document.session,
          capabilities: document.capabilities,
          ...(readOnly ? { readOnly: 'This note is read-only.' } : {}),
        })
        mountOwnerRef.current = localOwner
        stopOwnerSync = document.subscribeOwnerSync((report) =>
          localOwner?.sync(report),
        )

        binding = await mountPage({
          session: document.session,
          holder: element,
          EditorJS: EditorJS as unknown as EditorFactory,
          readOnly,
          indent: 24,
          kindTools: noteKindTools(slots),
          capabilities: document.capabilities,
          ...(sliceSpec !== undefined && { slice: sliceSpec }),
          tools: {
            pageCode: {
              config: { preview: embeds.preview(mermaidPreview()) },
            },
            pageMermaid: { config: { preview: mermaidPreview() } },
            pageMath: { config: { preview: mathPreview() } },
          },
          editorConfig: {
            placeholder: readOnly ? '' : 'Type / for blocks',
            autofocus: autoFocus === true,
            inlineToolbar: false,
          },
        })
        if (abandoned()) {
          binding.destroy()
          binding = null
          localOwner.dispose()
          localOwner = null
          mountOwnerRef.current = null
          stopOwnerSync()
          stopOwnerSync = null
          await release()
          release = null
          return
        }
        bindingRef.current = binding
        localOwner.bind(binding)

        if (
          sliceSpec?.kind === 'section' &&
          resolved?.boundHeading !== undefined &&
          onBindSliceRef.current
        ) {
          const bound = resolved.boundHeading
          const latest = latestSliceRef.current
          if (
            latest?.headingBlockId !== bound.id ||
            latest?.heading !== bound.text
          ) {
            onBindSliceRef.current({
              ...latest,
              heading: bound.text,
              headingBlockId: bound.id,
            })
          }
        }

        if (lockedRootHeadingId !== undefined) {
          lockHeadingElement(element, lockedRootHeadingId)
        }

        const ownerForMount = localOwner
        const capabilityPolicy: BlockCapabilityPolicy =
          lockedRootHeadingId === undefined
            ? ownerForMount.capabilities
            : (block) => {
                if (block.id === lockedRootHeadingId) {
                  return {
                    ...lockedBlock(
                      'Section transclusion heading is anchored by name; rename it in the source note',
                    ),
                    kind: 'heading',
                  }
                }
                return ownerForMount.capabilities(block)
              }

        made = createEditorJsController({
          editor: binding.editor as unknown as EditorJsLike,
          holder: element,
          documentId: note.documentId,
          marks: NOTE_MARKS,
          validateLink: noteValidateLink,
          variants: noteVariants(document.capabilities),
          contributions: [
            ...embedInserts.contributions,
            ...pageAsks.contributions,
            pageTasks.contribution,
            ...moveBlocks.contributions,
          ],
          owner: ownerForMount.owner,
          capabilities: capabilityPolicy,
          history: ownerForMount.history,
          convertBlock: (id, kind, data) => {
            if (lockedRootHeadingId !== undefined && id === lockedRootHeadingId) {
              return {
                status: 'refused',
                reason: 'not-applicable',
                message:
                  'Section transclusion heading is anchored by name; rename it in the source note',
              }
            }
            return ownerForMount.changeKind(id, kind, { ...(data ?? {}) })
          },
          insertBlock: async (kind, data, at): Promise<BlockInsertResult> => {
            const prepared = await prepare.current(kind, data)
            if (prepared.status === 'cancelled')
              return {
                status: 'refused',
                reason: 'not-applicable',
                message: 'Nothing was added.',
                code: 'cancelled',
              }
            if (prepared.status === 'failed')
              return {
                status: 'refused',
                reason: 'unsupported',
                message: prepared.message,
              }
            const replace =
              at.replace !== null &&
              blockView(document.session.doc, at.replace).text === ''
                ? at.replace
                : null
            let after =
              at.replace !== null && replace === null ? at.replace : at.after
            if (after === null && replace === null && sliceSpec !== undefined) {
              if (sliceSpec.kind === 'section') {
                after = sliceSpec.headingBlockId
              } else if (sliceSpec.kind === 'block') {
                after = sliceSpec.blockId
              } else if (currentSlice?.slide !== undefined) {
                const firstInSlide =
                  pageSlides(document.session.doc)[currentSlice.slide]
                    ?.blockIds[0]
                after = blockBeforeSlice(document.session.doc, firstInSlide)
              }
            }
            return ownerForMount.insert(kind, prepared.attrs, {
              after,
              replace,
            })
          },
        })
        setController(made)

        unregister = registerPageEditor(element, {
          documentId: note.documentId,
          controller: made,
          edit: (label, run) => ownerForMount.edit(label, run),
          page: () => document.session.doc,
          revealBlock: (blockId) => foldingRef.current.revealBlock(blockId),
          toggleFoldAtCursor: () => foldingRef.current.toggleFoldAtCursor(),
        })
        setWrites({
          read: (id) => blockView(document.session.doc, id).attrs,
          write: (id, attrs) =>
            ownerForMount.setAttrs(id, attrs, { fromTool: true }),
        })

        // Watch live changes on a slice for external heading rename/delete or durable label sync.
        if (sliceSpec !== undefined) {
          let lastHeadingText =
            sliceSpec.kind === 'section' &&
            document.session.doc.blocks[sliceSpec.headingBlockId] !== undefined
              ? blockView(document.session.doc, sliceSpec.headingBlockId).text
              : undefined
          stopSliceWatch = document.session.onChange(() => {
            if (lockedRootHeadingId !== undefined) {
              queueMicrotask(() => {
                if (!abandoned()) lockHeadingElement(element, lockedRootHeadingId)
              })
            }
            if (sliceSpec.kind === 'section') {
              const rootId = sliceSpec.headingBlockId
              const rootRecord = document.session.doc.blocks[rootId]
              if (
                rootRecord === undefined ||
                blockView(document.session.doc, rootId).trashed
              ) {
                activeMountRef.current = {
                  documentId: note.documentId,
                  deps,
                  kind: 'unresolved',
                }
                teardownMounted()
                setSliceIssue({
                  status: 'missing',
                  reason: `Section "${latestSliceRef.current?.heading ?? rootId}" was removed from this note.`,
                })
                return
              }
              const currentText = blockView(document.session.doc, rootId).text
              if (
                lockedRootHeadingId !== undefined &&
                latestSliceRef.current?.heading !== undefined
              ) {
                const wanted = latestSliceRef.current.heading
                const stillMatches = matchingHeadings(
                  document.session.doc,
                  wanted,
                ).some((h) => h.id === rootId)
                if (!stillMatches) {
                  activeMountRef.current = {
                    documentId: note.documentId,
                    deps,
                    kind: 'unresolved',
                  }
                  teardownMounted()
                  setSliceIssue({
                    status: 'missing',
                    reason: `Heading "${wanted}" was renamed to "${currentText}" in the source note.`,
                  })
                  return
                }
              } else if (
                onBindSliceRef.current &&
                currentText !== lastHeadingText
              ) {
                lastHeadingText = currentText
                onBindSliceRef.current({
                  ...latestSliceRef.current,
                  heading: currentText,
                  headingBlockId: rootId,
                })
              }
            } else if (sliceSpec.kind === 'block') {
              const rootId = sliceSpec.blockId
              if (
                document.session.doc.blocks[rootId] === undefined ||
                blockView(document.session.doc, rootId).trashed
              ) {
                teardownMounted()
                setSliceIssue({
                  status: 'missing',
                  reason: `Block ^${rootId} was removed from this note.`,
                })
              }
            }
          })
        }

        stopLeave = onLeavePage((reason) => {
          binding?.flush()
          return reason === 'settle' ? document.settle() : document.flush()
        }, note.documentId)
        element.inert = false

        const place = places.get(placeKeyRef.current)
        if (place !== undefined && onScreen(element)) {
          restore(binding, element, place)
        }

        stopCommitted = document.onCommitted(() => {
          void queryClient.invalidateQueries({
            queryKey: noteKey(note.documentId),
          })
          void queryClient.invalidateQueries({ queryKey: noteLibraryKey })
        })
        setOpening('ready')
      } catch (error) {
        if (abandoned()) return
        useNoteStatus.getState().set(note.documentId, 'error')
        setOpening({ failure: describeError(error, 'document') })
      }
    })()

    return () => {
      state.cancelled = true
      activeMountRef.current = null
      documentRef.current = null
      mountOwnerRef.current = null
      stopLeave?.()
      stopCommitted?.()
      stopOwnerSync?.()
      stopSliceWatch?.()
      unregister?.()
      made?.dispose()
      setController(undefined)
      setWrites(undefined)
      if (binding !== null) {
        const place = placeOf(binding, element)
        if (place !== null) places.set(placeKeyRef.current, place)
        binding.flush()
        localOwner?.bind(null)
        binding.destroy()
      }
      bindingRef.current = null
      localOwner?.dispose()
      void openedDoc
      void release?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    note.documentId,
    mountEpoch,
    deps,
    queryClient,
    attempt,
  ])

  return (
    <div
      className={cn(
        'theorem-note note-engine note-page-editor relative',
        className,
      )}
      data-note-engine=""
      data-note-page
      aria-busy={opening === 'loading'}
      onBlurCapture={() => bindingRef.current?.flush()}
      onContextMenu={() => bindingRef.current?.flush()}
      onPasteCapture={pasteDrop.onPasteCapture}
      onDragOver={pasteDrop.onDragOver}
      onDropCapture={pasteDrop.onDropCapture}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0) return
        const targetEl = event.target as Element | null
        const anchor = targetEl?.closest<HTMLAnchorElement>(
          '.note-page-holder a[href]',
        )
        if (!anchor) {
          const refMark = targetEl?.closest<HTMLElement>(
            '.note-page-holder [data-mark="reference"][data-value]',
          )
          const rawValue = refMark?.getAttribute('data-value')
          if (rawValue) {
            const openedRef = openNativeReferenceMark(
              rawValue,
              event.metaKey || event.ctrlKey,
            )
            if (openedRef?.kind === 'handled') {
              event.preventDefault()
              return
            }
            if (openedRef?.kind === 'document') {
              event.preventDefault()
              if (openedRef.fragment) {
                useAnchors
                  .getState()
                  .request(openedRef.documentId, openedRef.fragment)
              }
              linkApi.open(openedRef.documentId)
            }
          }
          return
        }
        const href = anchor.getAttribute('href') ?? ''
        const special = openSpecialNoteHref(
          href,
          event.metaKey || event.ctrlKey,
        )
        if (special?.kind === 'handled') {
          event.preventDefault()
          return
        }
        if (special?.kind === 'document') {
          event.preventDefault()
          if (special.fragment) {
            useAnchors.getState().request(special.documentId, special.fragment)
          }
          linkApi.open(special.documentId)
          return
        }
        if (special?.kind === 'target') {
          event.preventDefault()
          const rect = anchor.getBoundingClientRect()
          void followLink(linkApi, note.documentId, special.target).then(
            (followed) => {
              if (followed.kind === 'ambiguous') {
                setPickingCandidates({
                  candidates: followed.candidates,
                  anchor: rect,
                })
              } else if (
                followed.kind === 'created' &&
                !readOnly &&
                anchor.isConnected
              ) {
                anchor.setAttribute(
                  'href',
                  noteHrefForDocument(followed.documentId),
                )
                bindingRef.current?.flush()
              }
            },
          )
          return
        }
        if (
          (readOnly || event.metaKey || event.ctrlKey) &&
          /^https?:|^mailto:/i.test(href)
        ) {
          event.preventDefault()
          window.open(href, '_blank', 'noopener,noreferrer')
        }
      }}
    >
      <div
        ref={holder}
        className="note-engine__holder note-page-holder"
        hidden={failure !== undefined || sliceIssue !== undefined}
      />
      {failure !== undefined && (
        <div role="alert" className="px-3 py-1 text-xs text-error-ink">
          {failure} This note is read-only until the editor opens.{' '}
          <button
            type="button"
            className="underline"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      )}
      {failure !== undefined && fallback}
      {sliceIssue?.status === 'ambiguous' && (
        <div
          role="alert"
          data-slice-ambiguous={sliceIssue.heading}
          className="flex flex-col gap-2 rounded-md border border-border bg-card/50 px-3 py-2 text-xs text-ink-muted"
        >
          <p>
            Multiple headings named &ldquo;{sliceIssue.heading}&rdquo; exist in
            this note. Pick a section to bind so edits never target the wrong
            heading.
          </p>
          {onBindSlice !== undefined && (
            <div className="flex flex-wrap gap-2">
              {sliceIssue.matches.map((match, index) => (
                <Button
                  key={match.id}
                  type="button"
                  variant="outline"
                  size="xs"
                  data-bind-heading-id={match.id}
                  onClick={() =>
                    onBindSlice({
                      ...slice,
                      heading: match.text,
                      headingBlockId: match.id,
                    })
                  }
                >
                  Section {index + 1}: H{match.level} {match.text}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}
      {sliceIssue?.status === 'missing' && (
        <p
          role="status"
          data-slice-missing=""
          className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-ink-muted"
        >
          {sliceIssue.reason}
        </p>
      )}
      {writes !== undefined && <KindPortals slots={slots} writes={writes} />}
      <HostObjectContext.Provider value={note.documentId}>
        <EmbedPortals
          previews={embeds}
          onWriteCode={(blockId, nextSource) => {
            mountOwnerRef.current?.edit('update embed settings', (session) => {
              const current = blockView(session.doc, blockId).text
              if (current === nextSource) return
              if (current.length > 0)
                session.deleteText(blockId, 0, current.length)
              if (nextSource.length > 0)
                session.insertText(blockId, 0, nextSource)
            })
          }}
        />
      </HostObjectContext.Provider>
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
        <Editorcn
          controller={controller}
          container={holder.current}
          icons={NOTE_ICONS}
        >
          <BubbleMenu />
          <InsertMenu />
          <PageSuggestions
            source={note.documentId}
            capabilities={documentRef.current?.capabilities}
            edit={(label, run) =>
              mountOwnerRef.current
                ? mountOwnerRef.current.edit(label, run)
                : {
                    status: 'refused',
                    reason: 'not-ready',
                    message: 'The page is still opening',
                  }
            }
          />
          <BlockHandle />
          <KeyboardShortcuts />
        </Editorcn>
      )}
    </div>
  )
}
