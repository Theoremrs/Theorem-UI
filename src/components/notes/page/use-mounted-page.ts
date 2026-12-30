// SOURCING: @editorjs/editorjs 2.31.7, the page binding (@theorem/automerge-editorjs `mountPage`), the Editorcn
// controller (editorjs-cn `createEditorJsController`) over the page owner (@/lib/pages/editorcn-owner), the
// note's single open engine document (../engine/document `openEngineDocument`), and React effects.
//
// Opening a note's page (or a slice of it) in an Editor.js and keeping it open: the engine document is
// opened and held, the owner and binding are made over it, the controller is made over those, and every
// piece is given back, in the reverse order, when the editor closes. A slice that stops holding (its root
// removed or renamed away) closes the editor and says why, and opens it again when it holds again.
import EditorJS from '@editorjs/editorjs'
import { useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { MutableRefObject, RefObject } from 'react'
import { blockView, mountPage } from '@theorem/automerge-editorjs'
import type { PageBinding, PageCapabilities, PageChange, PageSliceSpec } from '@theorem/automerge-editorjs'
import { createEditorJsController, lockedBlock } from 'editorjs-cn/controller'
import type {
  BlockCapabilityPolicy,
  BlockInsertResult,
  ActionContribution,
  EditorJsController,
  EditorJsLike,
} from 'editorjs-cn/controller'
import { pageOwner } from '@/lib/pages/editorcn-owner'
import { newBlockId } from '@/lib/pages/markdown-blocks'
import type { PageOwner } from '@/lib/pages/editorcn-owner'
import { describeError } from '@/lib/theorem/client'
import { noteKey, noteLibraryKey, onLeavePage, useNoteStatus, whileExposed } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import { openEngineDocument } from '../engine/document'
import type { EngineDocumentDeps, NoteEngineDocument } from '../engine/document'
import { mathPreview, mermaidPreview } from './code-preview'
import type { EmbedPreviews } from './embed-preview'
import type { useKindPrepare } from './kind-prepare'
import { noteKindTools } from './kind-tools'
import type { KindSlots } from './kind-tools'
import type { KindWrites } from './kind-views'
import { NOTE_MARKS, noteVariants } from './note-page-config'
import { documentAsEditorSees } from './page-document-view'
import { registerPageEditor } from './page-editors'
import { blockBeforeSlice, pageSlides, recheckSlice, resolvePageSlice } from './page-headings'
import type { PageSlice, SliceIssue } from './page-headings'
import { noteValidateLink } from './page-link-api'
import { focusPage } from './page-focus'
import type { AutoFocus } from './page-focus'
import { onScreen, placeOf, places, restore } from './pane-place'
import { sliceIdentity, staysMounted } from './slice-mount'
import type { MountedSection } from './slice-mount'

export type Opening = 'loading' | 'ready' | { failure: string }

/** What the editor takes from the features written around it, as they are when it opens. */
export interface MountFeatures {
  /** The controls the features add to the controller (insert menu, asks, tasks, moves). */
  readonly contributions: () => readonly ActionContribution[]
  readonly prepare: ReturnType<typeof useKindPrepare>['prepare']
  readonly revealBlock: (blockId: string) => void
  readonly toggleFoldAtCursor: () => boolean
}

export interface MountedPageInput {
  readonly note: Note
  readonly slice: PageSlice | undefined
  readonly deps: EngineDocumentDeps | undefined
  readonly autoFocus: AutoFocus | undefined
  readonly paneKey: string | undefined
  readonly onBindSlice: ((next: PageSlice) => void) | undefined
  readonly holder: RefObject<HTMLDivElement | null>
  readonly documentRef: MutableRefObject<NoteEngineDocument | null>
  readonly mountOwnerRef: MutableRefObject<PageOwner | null>
  readonly bindingRef: MutableRefObject<PageBinding | null>
  readonly slots: KindSlots
  readonly embeds: EmbedPreviews
  readonly features: RefObject<MountFeatures>
}

export interface MountedPage {
  readonly controller: EditorJsController | undefined
  readonly writes: KindWrites | undefined
  readonly opening: Opening
  /** The registration the open page is edited under. */
  readonly capabilities: PageCapabilities | undefined
  /** A named operation through the open page's owner, refused while it is still opening. */
  readonly edit: PageOwner['edit']
  readonly sliceIssue: SliceIssue | undefined
  /** Why an undo was not done here, for a moment. */
  readonly refusal: string | undefined
  /** Open again after a failure. */
  readonly retry: () => void
}

type State = { cancelled: boolean }

/** Whether the editor was closed while the mount was waiting (a read of what an await may have changed). */
const cancelled = (env: MountEnv): boolean => env.state.cancelled

/** Editor.js paints editable blocks before it binds Enter; a browser line break in that gap would merge two paragraphs. */
const inert = (element: HTMLElement, on: boolean) => {
  element.inert = on
}

function lockHeadingElement(holder: HTMLElement, headingId: string): void {
  const row = holder.querySelector<HTMLElement>(`.ce-block[data-id="${CSS.escape(headingId)}"]`)
  if (!row) return
  for (const editable of row.querySelectorAll<HTMLElement>('[contenteditable]')) {
    editable.setAttribute('contenteditable', 'false')
    editable.setAttribute('data-locked-section-heading', '')
  }
}

const LOCKED_HEADING = 'Section transclusion heading is anchored by name; rename it in the source note'

/** A section held by its name keeps its root heading: it cannot be converted or edited from inside. */
const policyFor = (owner: PageOwner, lockedRootId: string | undefined): BlockCapabilityPolicy =>
  lockedRootId === undefined
    ? owner.capabilities
    : (block) =>
        block.id === lockedRootId
          ? { ...lockedBlock(LOCKED_HEADING), kind: 'heading' }
          : owner.capabilities(block)

export function useMountedPage(input: MountedPageInput): MountedPage {
  const { note, deps } = input
  const queryClient = useQueryClient()
  const [controller, setController] = useState<EditorJsController>()
  const [writes, setWrites] = useState<KindWrites>()
  const [capabilities, setCapabilities] = useState<PageCapabilities>()
  const [opening, setOpening] = useState<Opening>('loading')
  const [sliceIssue, setSliceIssue] = useState<SliceIssue>()
  const [refusal, setRefusal] = useState<string>()
  const [attempt, setAttempt] = useState(0)
  const [epoch, setEpoch] = useState(0)

  // What the mount reads when it starts, kept current after every commit (never written while rendering).
  const latest = useRef(input)
  const mountedSection = useRef<MountedSection | null>(null)
  const shownIdentity = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    latest.current = input
  })
  const identity = sliceIdentity(input.slice)

  useEffect(() => {
    if (refusal === undefined) return
    const timer = setTimeout(() => setRefusal(undefined), 6000)
    return () => clearTimeout(timer)
  }, [refusal])

  // The editor stays on a section whose name was bound to its heading block, or whose heading was renamed;
  // any other change of what is shown is another editor.
  useEffect(() => {
    const was = shownIdentity.current
    shownIdentity.current = identity
    if (was === undefined || was === identity) return
    if (!staysMounted(mountedSection.current, latest.current.slice)) setEpoch((value) => value + 1)
  }, [identity])

  useEffect(() => {
    const element = input.holder.current
    if (element === null) return
    inert(element, true)
    const state: State = { cancelled: false }
    const teardowns: Array<() => void> = []
    const env: MountEnv = {
      latest,
      mountedSection,
      state,
      teardowns,
      element,
      queryClient,
      attempt: () => setAttempt((value) => value + 1),
      setters: { setController, setWrites, setCapabilities, setOpening, setSliceIssue, setRefusal },
    }
    void openMount(env).catch((error: unknown) => {
      if (state.cancelled) return
      useNoteStatus.getState().set(note.documentId, 'error')
      setOpening({ failure: describeError(error, 'document') })
    })
    return () => {
      state.cancelled = true
      mountedSection.current = null
      for (const teardown of teardowns.reverse()) teardown()
      // What the next mount starts from.
      setOpening('loading')
      setSliceIssue(undefined)
      setCapabilities(undefined)
    }
    // The mount follows the document, the route it opens over, and a request to open again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note.documentId, note.editable, epoch, deps, attempt])

  const { mountOwnerRef } = input
  const edit = useCallback<PageOwner['edit']>(
    (label, run) =>
      mountOwnerRef.current === null
        ? { status: 'refused', reason: 'not-ready', message: 'The page is still opening' }
        : mountOwnerRef.current.edit(label, run),
    [mountOwnerRef],
  )

  return {
    controller,
    writes,
    capabilities,
    edit,
    opening,
    sliceIssue,
    refusal,
    retry: () => setAttempt((value) => value + 1),
  }
}

interface MountEnv {
  readonly latest: MutableRefObject<MountedPageInput>
  readonly mountedSection: MutableRefObject<MountedSection | null>
  readonly state: State
  readonly teardowns: Array<() => void>
  readonly element: HTMLDivElement
  readonly queryClient: ReturnType<typeof useQueryClient>
  readonly attempt: () => void
  readonly setters: {
    setController: (value: EditorJsController | undefined) => void
    setWrites: (value: KindWrites | undefined) => void
    setCapabilities: (value: PageCapabilities | undefined) => void
    setOpening: (value: Opening) => void
    setSliceIssue: (value: SliceIssue | undefined) => void
    setRefusal: (value: string | undefined) => void
  }
}

/** What the slice resolved to, or null when it does not hold (its notice is shown, and it is watched for). */
interface Target {
  readonly spec: PageSliceSpec | undefined
  /** The heading whose name this editor holds the section by (a transclusion), if any. */
  readonly lockedRootId: string | undefined
  readonly boundHeading: { id: string; text: string } | undefined
}

function resolveTarget(env: MountEnv, document: NoteEngineDocument): Target | null {
  const { slice } = env.latest.current
  const resolved = slice === undefined ? undefined : resolvePageSlice(document.session.doc, slice)
  if (resolved !== undefined && resolved.status !== 'resolved') {
    env.setters.setSliceIssue(resolved)
    env.setters.setOpening('ready')
    env.teardowns.push(watchForRecovery(env, document))
    return null
  }
  const spec = resolved?.spec
  const locked = slice?.lockSectionRootHeading === true
  if (spec?.kind === 'section') {
    env.mountedSection.current = { rootId: spec.headingBlockId, name: slice?.heading ?? '', locked }
  }
  return {
    spec,
    lockedRootId: locked && spec?.kind === 'section' ? spec.headingBlockId : undefined,
    boundHeading: resolved?.boundHeading,
  }
}

/** The owner of this editor's part of the page, and the features' view of the document through it. */
function makeOwner(env: MountEnv, document: NoteEngineDocument, spec: PageSliceSpec | undefined): PageOwner {
  const { latest, teardowns } = env
  const owner = pageOwner({
    session: document.session,
    capabilities: document.capabilities,
    ...(spec !== undefined && { slice: spec }),
    ...(latest.current.note.editable ? {} : { readOnly: 'This note is read-only.' }),
  })
  latest.current.mountOwnerRef.current = owner
  latest.current.documentRef.current = documentAsEditorSees(document, owner)
  teardowns.push(() => {
    latest.current.mountOwnerRef.current = null
    latest.current.documentRef.current = null
    owner.dispose()
  })
  teardowns.push(document.subscribeOwnerSync((report) => owner.sync(report)))
  return owner
}

/** Everything that follows the binding: the controller and what is registered with it. */
function attachController(
  env: MountEnv,
  document: NoteEngineDocument,
  binding: PageBinding,
  owner: PageOwner,
  lockedRootId: string | undefined,
): void {
  const { latest, element, setters, teardowns } = env
  const controller = makeController(env, document, binding, owner, lockedRootId)
  setters.setController(controller)
  teardowns.push(() => {
    controller.dispose()
    setters.setController(undefined)
    setters.setWrites(undefined)
  })
  teardowns.push(
    registerPageEditor(element, {
      documentId: latest.current.note.documentId,
      controller,
      edit: (label, run) => owner.edit(label, run),
      page: () => document.session.doc,
      revealBlock: (blockId) => latest.current.features.current.revealBlock(blockId),
      toggleFoldAtCursor: () => latest.current.features.current.toggleFoldAtCursor(),
    }),
  )
  setters.setCapabilities(document.capabilities)
  setters.setWrites({
    read: (id) => blockView(document.session.doc, id).attrs,
    write: (id, attrs) => owner.setAttrs(id, attrs, { fromTool: true }),
    replace: (id, kind, attrs) =>
      owner.edit('choose a section', (session) => {
        const old = blockView(session.doc, id)
        const made = newBlockId()
        session.createBlock(made, { kind, attrs }, old.parent, { at: 'after', block: id })
        session.trashBlock(id)
      }),
  })
}

/** Open the document, then either the slice's notice (it does not hold) or the editor. */
async function openMount(env: MountEnv): Promise<void> {
  const { latest, element, setters, teardowns } = env
  const { note, deps } = latest.current
  const document = await openEngineDocument(note.documentId, deps)
  if (cancelled(env)) return
  const release = document.retain()
  teardowns.push(() => void release())

  const target = resolveTarget(env, document)
  if (target === null) return
  const { spec, lockedRootId } = target
  const owner = makeOwner(env, document, spec)
  const binding = await mountBinding(env, document, spec)
  if (cancelled(env)) {
    binding.destroy()
    return
  }
  latest.current.bindingRef.current = binding
  owner.bind(binding)
  teardowns.push(() => closeBinding(env, binding, owner))

  if (spec?.kind === 'section' && lockedRootId === undefined) bindResolvedHeading(env, target.boundHeading)
  if (lockedRootId !== undefined) lockHeadingElement(element, lockedRootId)
  attachController(env, document, binding, owner, lockedRootId)
  if (spec !== undefined) teardowns.push(...watchSlice(env, document, spec, lockedRootId))
  teardowns.push(
    onLeavePage((reason) => {
      try {
        // The page is going: a field that writes only when left (an address) is written too.
        binding.flush({ final: true })
      } finally {
        // What the editor held is the page's now, and what the device has not answered for is written down
        // where a page that goes cannot lose it (the next open of the note puts it back), even when the
        // editor could not say what it held.
        document.setEditing(false)
        if (reason === 'leave') document.keepForLeaving()
      }
      return reason === 'settle' ? document.settle() : document.flush()
    }, note.documentId),
  )
  teardowns.push(whileExposed(() => document.exposed))
  teardowns.push(watchTyping(element, binding, document))
  inert(element, false)
  const place = places.get(placeKeyOf(latest.current))
  if (onScreen(element)) {
    // The place the person left, else the caret a page opened to be written in asks for.
    const { autoFocus } = latest.current
    if (place !== undefined) restore(binding, element, place)
    else if (autoFocus !== undefined && note.editable) focusPage(binding, element, autoFocus)
  }
  // Not a teardown: what draws this note outside an editor (a card, a row of the list) must hear the push that
  // is accepted after the editor has gone, which is when most people's last words are accepted.
  refreshOnCommit(document, env.queryClient)
  setters.setOpening('ready')
}

const refreshing = new WeakMap<object, WeakSet<QueryClient>>()

/**
 * Whatever draws a note outside its editor reads the note again each time the authority accepts a push of it,
 * for as long as the document is held on this device: the document finishes a push after its last editor has
 * gone, and the listener goes with the document, not with an editor. Once per document and cache.
 */
export function refreshOnCommit(document: Pick<NoteEngineDocument, 'documentId' | 'onCommitted'>, queryClient: QueryClient): void {
  const held = refreshing.get(document) ?? new WeakSet<QueryClient>()
  refreshing.set(document, held)
  if (held.has(queryClient)) return
  held.add(queryClient)
  document.onCommitted((documentId) => {
    void queryClient.invalidateQueries({ queryKey: noteKey(documentId) })
    void queryClient.invalidateQueries({ queryKey: noteLibraryKey })
  })
}

/** How long after the last key the editor has written what it held (Editor.js reports typing up to 400 ms late). */
const TYPING_SETTLES_MS = 450

/**
 * The note is not saved while Editor.js holds text the page does not: from the first key until the binding
 * has written it, the chip says so. A binding that still has something unwritten after a moment is asked to
 * write it, so the chip cannot stay on `Saving…` for a key that changed nothing.
 */
function watchTyping(element: HTMLElement, binding: PageBinding, document: NoteEngineDocument): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let tries = 0
  // An input method's candidate text is not the person's text yet: the binding does not write it, and neither does this.
  let composing = false
  const settle = () => {
    timer = undefined
    if (composing) return
    if (binding.hasPendingEdits() && tries < 2) {
      tries += 1
      timer = setTimeout(settle, TYPING_SETTLES_MS / 2)
      return
    }
    if (binding.hasPendingEdits()) binding.flush()
    // Text a field keeps until it is left (an address) is still the person's, not the page's: the note is
    // saving until it is written, and the field being left settles it again (`left`).
    if (binding.hasPendingEdits()) return
    document.setEditing(false)
  }
  const left = () => {
    clearTimeout(timer)
    tries = 0
    timer = setTimeout(settle, TYPING_SETTLES_MS)
  }
  const typed = () => {
    tries = 0
    document.setEditing(true)
    clearTimeout(timer)
    timer = setTimeout(settle, TYPING_SETTLES_MS)
  }
  const startComposing = () => {
    composing = true
    clearTimeout(timer)
    document.setEditing(true)
  }
  const endComposing = () => {
    composing = false
    tries = 0
    clearTimeout(timer)
    timer = setTimeout(settle, TYPING_SETTLES_MS)
  }
  element.addEventListener('input', typed, true)
  element.addEventListener('focusout', left, true)
  element.addEventListener('compositionstart', startComposing, true)
  element.addEventListener('compositionend', endComposing, true)
  return () => {
    element.removeEventListener('input', typed, true)
    element.removeEventListener('focusout', left, true)
    element.removeEventListener('compositionstart', startComposing, true)
    element.removeEventListener('compositionend', endComposing, true)
    clearTimeout(timer)
    document.setEditing(false)
  }
}

const placeKeyOf = ({ paneKey, note, slice }: MountedPageInput): string =>
  paneKey ?? (slice === undefined ? note.documentId : `${note.documentId}:slice:${sliceIdentity(slice)}`)

function mountBinding(env: MountEnv, document: NoteEngineDocument, spec: PageSliceSpec | undefined) {
  const { note, slots, embeds } = env.latest.current
  const readOnly = !note.editable
  return mountPage({
    session: document.session,
    holder: env.element,
    EditorJS,
    readOnly,
    indent: 24,
    onRefuse: env.setters.setRefusal,
    kindTools: noteKindTools(slots, document.kindTools),
    capabilities: document.capabilities,
    ...(spec !== undefined && { slice: spec }),
    tools: {
      // Editor.js's own paragraph keeps its inline toolbar unless told otherwise: Editorcn's bubble is the
      // one toolbar over a selection.
      paragraph: { inlineToolbar: false },
      pageCode: { config: { preview: embeds.preview(mermaidPreview()) } },
      pageMermaid: { config: { preview: mermaidPreview() } },
      pageMath: { config: { preview: mathPreview() } },
    },
    editorConfig: {
      placeholder: readOnly ? '' : 'Type / for blocks',
      inlineToolbar: false,
    },
  })
}

/** The editor closes: where the person was is kept for the next time, what they wrote is written. */
function closeBinding(env: MountEnv, binding: PageBinding, owner: PageOwner): void {
  const place = placeOf(binding, env.element)
  if (place !== null) places.set(placeKeyOf(env.latest.current), place)
  binding.flush({ final: true })
  owner.bind(null)
  binding.destroy()
  env.latest.current.bindingRef.current = null
}

/** A section first asked for by name is bound to its heading block, so a rename or a twin cannot move it. */
function bindResolvedHeading(env: MountEnv, bound: { id: string; text: string } | undefined): void {
  const { slice, onBindSlice } = env.latest.current
  if (bound === undefined || onBindSlice === undefined) return
  if (slice?.headingBlockId === bound.id && slice.heading === bound.text) return
  onBindSlice({ ...slice, heading: bound.text, headingBlockId: bound.id })
}

function makeController(
  env: MountEnv,
  document: NoteEngineDocument,
  binding: PageBinding,
  owner: PageOwner,
  lockedRootId: string | undefined,
): EditorJsController {
  const { latest, element } = env
  const { note, slice } = latest.current
  return createEditorJsController({
    editor: binding.editor as unknown as EditorJsLike,
    holder: element,
    documentId: note.documentId,
    marks: NOTE_MARKS,
    validateLink: noteValidateLink,
    variants: noteVariants(document.capabilities, document.kindTools),
    contributions: [...latest.current.features.current.contributions()],
    owner: owner.owner,
    capabilities: policyFor(owner, lockedRootId),
    history: owner.history,
    convertBlock: (id, kind, data) =>
      id === lockedRootId
        ? { status: 'refused', reason: 'not-applicable', message: LOCKED_HEADING }
        : owner.changeKind(id, kind, { ...(data ?? {}) }),
    insertBlock: async (kind, data, at): Promise<BlockInsertResult> => {
      const prepare = latest.current.features.current.prepare
      const operation = document.kindTools[kind]?.insert?.prepare
      const prepared = operation === undefined
        ? { status: 'ready' as const, attrs: { ...data } }
        : await operation.run(prepare)
      if (cancelled(env)) {
        return { status: 'refused', reason: 'not-ready', message: 'This editor was closed.' }
      }
      if (prepared.status === 'cancelled') {
        return { status: 'refused', reason: 'not-applicable', message: 'Nothing was added.', code: 'cancelled' }
      }
      if (prepared.status === 'failed') {
        return { status: 'refused', reason: 'unsupported', message: prepared.message }
      }
      const replace =
        at.replace !== null && blockView(document.session.doc, at.replace).text === '' ? at.replace : null
      const after = at.replace !== null && replace === null ? at.replace : at.after
      return owner.insert(kind, prepared.attrs, {
        after: after ?? beforeSlide(document, slice, replace),
        replace,
      })
    },
  })
}

/** A slide's blocks are the page's top level: the first of them goes after what precedes the slide. */
function beforeSlide(document: NoteEngineDocument, slice: PageSlice | undefined, replace: string | null): string | null {
  if (replace !== null || slice === undefined) return null
  const page = document.session.doc
  const index = slice.slide
  const first =
    slice.slideBlock !== undefined
      ? pageSlides(page).find((slide) => slide.blockIds.includes(slice.slideBlock!))?.blockIds[0]
      : index === undefined
        ? undefined
        : pageSlides(page)[index]?.blockIds[0]
  return blockBeforeSlice(page, first)
}

/** While the slice does not show: the editor opens when a sync pull makes it resolve. */
function watchForRecovery(env: MountEnv, document: NoteEngineDocument): () => void {
  return document.session.onChange(() => {
    const slice = env.latest.current.slice
    if (slice === undefined) return
    const check = resolvePageSlice(document.session.doc, slice)
    if (check.status === 'resolved') env.attempt()
    else env.setters.setSliceIssue(check)
  })
}

const rootOf = (spec: PageSliceSpec): string | undefined =>
  spec.kind === 'section' ? spec.headingBlockId : spec.kind === 'block' ? spec.blockId : undefined

/** Keeps a section's name once its heading has one different from the last kept: never empty, never twice. */
function nameKeeper(env: MountEnv, document: NoteEngineDocument, spec: PageSliceSpec, locked: boolean): () => void {
  if (spec.kind !== 'section' || locked) return () => undefined
  let kept = blockView(document.session.doc, spec.headingBlockId).text
  return () => {
    const { slice, onBindSlice } = env.latest.current
    if (slice === undefined || onBindSlice === undefined) return
    if (document.session.doc.blocks[spec.headingBlockId] === undefined) return
    const name = blockView(document.session.doc, spec.headingBlockId).text
    if (name.trim() === '' || name === kept) return
    kept = name
    onBindSlice({ ...slice, heading: name, headingBlockId: spec.headingBlockId })
  }
}

/** A change to the slice's root closes the editor when the slice no longer holds there. */
function onSliceChange(env: MountEnv, document: NoteEngineDocument, spec: PageSliceSpec, change: PageChange): void {
  const slice = env.latest.current.slice
  const rootId = rootOf(spec)
  if (rootId === undefined || slice === undefined || !(change.structure || change.blocks.has(rootId))) return
  if (recheckSlice(document.session.doc, spec, slice).status !== 'resolved') env.attempt()
}

/**
 * While the editor shows a slice: a root that goes missing (or a locked heading renamed away) closes it with
 * the reason; the name of a section is kept when its heading is left, and when the editor closes.
 */
function watchSlice(
  env: MountEnv,
  document: NoteEngineDocument,
  spec: PageSliceSpec,
  lockedRootId: string | undefined,
): Array<() => void> {
  const { element } = env
  const keepName = nameKeeper(env, document, spec, lockedRootId !== undefined)
  const onFocusOut = (event: FocusEvent) => {
    const row = (event.target as Element | null)?.closest<HTMLElement>('.ce-block[data-id]')
    if (row?.dataset.id === rootOf(spec)) keepName()
  }
  element.addEventListener('focusout', onFocusOut)
  const stopWatch = document.session.onChange((change) => {
    if (lockedRootId !== undefined) {
      queueMicrotask(() => {
        if (!cancelled(env)) lockHeadingElement(element, lockedRootId)
      })
    }
    onSliceChange(env, document, spec, change)
  })
  return [() => element.removeEventListener('focusout', onFocusOut), keepName, stopWatch]
}
