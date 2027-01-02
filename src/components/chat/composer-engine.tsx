// SOURCING: Editor.js through the Automerge page binding
// (`mountPage`, `PageSession`, `PageTextSurface` from
// `@theorem/automerge-editorjs`), the composer's draft document
// (./composer-draft), the interaction grammar the Notes editor already types
// with (`@/components/notes/engine/grammar`: the three-backtick fence, the
// three-hyphen divider, `#`/list/checklist/quote markers and mark pairs, as
// pure rules), the directive syntax a chip is drawn from
// (./composer-directive-text), and assistant-ui's headless composer seams
// (`unstable_useComposerInput` for the text and its disabled state, the trigger
// popover context for the `/` and `@` menus).
//
// This is the composer's production input (`composer-editor.tsx` renders it in
// place of `ComposerPrimitive.Input`, as the Markdown editor did). The sheet's
// block rules draw it: the wrapper carries the Notes editor's own classes, so a
// heading, a list, a quote, a code block and a checklist read as they do in a
// note, at the composer's measure.
//
// The composer's input as a block editor over its own Automerge page. What the
// person types is a text operation in the draft; what the composer and the
// message carry is the draft's projection, re-rendered only for the block an
// edit touched. A caret is a typed position (block + offset), and the `/` and
// `@` menus are told where it is from the projection's own map -- never by
// writing the draft out again with a stand-in character, which is what the
// Markdown editor had to do.
import EditorJS from '@editorjs/editorjs'
import {
  unstable_useComposerInput,
  unstable_useTriggerPopoverAriaProps,
  unstable_useTriggerPopoverRootContextOptional,
  useAui,
  useThreadViewportStore,
} from '@assistant-ui/react'
import type { TriggerItem } from '@assistant-ui/react'
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type {
  ClipboardEvent as ReactClipboardEvent,
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { mountPage } from '@theorem/automerge-editorjs'
import type { PageBinding } from '@theorem/automerge-editorjs'
import { createPortal } from 'react-dom'
import { BubbleMenu, Editorcn } from 'editorjs-cn/react'
import 'editorjs-cn/style.css'
import { useCdfPortalAttributes } from '@/components/ui/cdf-profile-scope'
import { cn } from '@/lib/utils'
import { codeSurfaceOf } from './composer-code-block'
import { fenceLine, pastedCode } from './composer-code-mirror'
import type { PastedCode } from './composer-code-mirror'
import { caretOffsets, setCaretOffset } from './composer-dom'
import { COMPOSER_INSERT, COMPOSER_PASTE } from './composer-events'
import {
  ComposerDraft,
  DEFAULT_KIND,
  applyDraftOperations,
  blockText,
  breakLine,
  childIds,
  newBlockId,
  parentOf,
  pastedParagraphs,
  writeParagraphs,
} from './composer-draft'
import type { DraftOperation, DraftPlace } from './composer-draft'
import { composerPageTools } from './composer-page-tools'
import { capturedRegistration } from '@/lib/pages/registry/captured'
import { markDefinitions } from '@/lib/pages/registry/registry'
import type { BlockRegistration } from '@/lib/pages/registry/registry'
import { rememberCaret } from './composer-caret-memory'
import { createComposerSelection } from './composer-selection'
import { isLongPaste, pastedTextFile, takesPastedText } from './pasted-text'
import { isIsolatedChat } from '@/lib/theorem/memory-session'

/** The draft's registration: the roster as this build captured it. */
const registration = (): BlockRegistration => capturedRegistration()

export { COMPOSER_INSERT, COMPOSER_PASTE } from './composer-events'

/** What the composer's editor needs from the composer around it. */
export interface ComposerEngineProps {
  /** The input's accessible name. */
  label: string
  placeholder?: string
  /** Takes the cursor on mount, on a thread switch and when a run starts. */
  autoFocus?: boolean
  /** The cursor entered or left the editor as a whole. */
  onFocus?: () => void
  onBlur?: () => void
  className?: string
}

type BlockElement = HTMLElement & { dataset: DOMStringMap }

/** The editable the caret is in, when it is in this editor. */
function activeBlock(holder: HTMLElement | null): BlockElement | null {
  if (holder === null) return null
  const selection = holder.ownerDocument.getSelection()
  if (selection === null || selection.rangeCount === 0) return null
  const anchor = selection.getRangeAt(0).startContainer
  const start = anchor.nodeType === 1 ? anchor : anchor.parentElement
  const element = (start as Element | null)?.closest<BlockElement>(
    '[data-block-id]',
  )
  if (element === null || element === undefined) return null
  return holder.contains(element) ? element : null
}

/**
 * The composer's input: the draft as Editor.js blocks.
 *
 * The draft is this component's; assistant-ui's composer text is its
 * projection, kept equal to it so everything that reads the draft (the send
 * button's state, the `/` and `@` menus, the message itself) sees what is
 * written.
 */
export function ComposerEngine({
  label,
  placeholder,
  autoFocus,
  onFocus,
  onBlur,
  className,
}: ComposerEngineProps) {
  const aui = useAui()
  const { value, setText, isDisabled } = unstable_useComposerInput()
  const popover = unstable_useTriggerPopoverRootContextOptional()
  const aria = unstable_useTriggerPopoverAriaProps()
  const wrapperRef = useRef<HTMLDivElement>(null)
  const holder = useRef<HTMLDivElement>(null)
  const draftRef = useRef<ComposerDraft | null>(null)
  const bridgeRef = useRef<PageBinding | null>(null)
  const sentFromHere = useRef(false)
  const [formatting, setFormatting] = useState<ReturnType<typeof createComposerSelection>>()
  const [chrome, setChrome] = useState<HTMLDivElement | null>(null)
  const chromeRef = useRef<HTMLDivElement | null>(null)
  const { dataAttributes, scopeStyle } = useCdfPortalAttributes()
  // Each time the composer puts the caret somewhere itself (./composer-caret-memory).
  const placements = useRef(0)
  const [failure, setFailure] = useState<string>()
  const live = useRef({ setText, isDisabled, value, placeholder, autoFocus })
  useLayoutEffect(() => {
    live.current = { setText, isDisabled, value, placeholder, autoFocus }
  })
  useLayoutEffect(() => {
    chromeRef.current = chrome
    formatting?.refresh()
  }, [chrome, formatting, isDisabled, className])

  /**
   * Tell the `/` and `@` menus where the caret is, in the composer's own text.
   *
   * The offset is the draft's typed position, read through the projection's
   * map: no second rendering of the draft, and no stand-in character typed into
   * it to find where the caret would land.
   */
  const place = () => {
    const draft = draftRef.current
    const triggers = popover?.getTriggers()
    if (draft === null || !triggers?.size) return
    const element = activeBlock(holder.current)
    if (element === null || element.dataset.kind === 'code') {
      for (const { resource } of triggers.values())
        resource.setCursorPosition(0)
      return
    }
    const block = element.dataset.blockId
    const offsets = block === undefined ? null : caretOffsets(element)
    if (block === undefined || offsets === null) return
    const at = draft.offsetOf(block, offsets.start)
    for (const { resource } of triggers.values()) resource.setCursorPosition(at)
  }

  /**
   * Put the caret in a block, at one end of what it holds.
   *
   * A prose block takes it on its contenteditable; a code block takes it in its
   * own view, which is where the caret was and where the keys are the code's.
   */
  const focusBlock = (element: HTMLElement | null, at: 'start' | 'end') => {
    if (element === null) return
    placements.current += 1
    const code = codeSurfaceOf(element)
    if (code !== null) {
      code.focus(at)
      return
    }
    element.focus()
    setCaretOffset(element, at === 'start' ? 0 : element.textContent.length)
  }

  /** The caret to the end of the draft, for focus put on the input as a whole. */
  const focusLast = () => {
    const draft = draftRef.current
    const holderElement = holder.current
    if (draft === null || holderElement === null || live.current.isDisabled)
      return
    const block = draft.blocks().at(-1)
    if (block === undefined) return
    focusBlock(
      holderElement.querySelector<BlockElement>(
        `[data-block-id="${block.id}"]`,
      ),
      'end',
    )
  }

  /** The caret to the end of the draft, where a composer that takes the cursor puts it. */
  const focusEnd = () => {
    if (live.current.autoFocus) focusLast()
  }

  const callbacks = useRef({ place, focusEnd, focusLast })
  useLayoutEffect(() => {
    callbacks.current = { place, focusEnd, focusLast }
  })

  // The hint shows while nothing is drawn in the draft: what is on screen, not what the composer's text says (that
  // is written after the binding's flush, and not at all while an input method composes). The sheet reads this
  // attribute because a `:has()` over the blocks' `:empty` makes the browser recheck the whole page for every key
  // typed anywhere. Whatever changes the holder's markup (a key, a composition, a draft cleared or restored, a
  // block drawn again) is seen by the observer before the next frame.
  useLayoutEffect(() => {
    const element = holder.current
    if (element === null) return
    const show = () => {
      let empty = true
      for (const block of element.querySelectorAll('[data-block-id]')) {
        // Drawn: a character, or an element that is not the line break an empty line holds (a list item with no
        // words, a chip, a file).
        if (block.textContent !== '' || block.querySelector(':not(br)') !== null) {
          empty = false
          break
        }
      }
      const said = empty ? 'true' : 'false'
      if (element.getAttribute('data-draft-empty') !== said) element.setAttribute('data-draft-empty', said)
    }
    show()
    const observer = new MutationObserver(show)
    observer.observe(element, { childList: true, subtree: true, characterData: true })
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const element = holder.current
    if (element === null) return
    const state: { cancelled: boolean } = { cancelled: false }
    // Read through a call: the cleanup that sets it runs outside this closure,
    // so a narrowed local would not describe it.
    const abandoned = () => state.cancelled
    let draft: ComposerDraft | null = null
    let binding: PageBinding | null = null
    /** The element this mount puts its editor in; the mount's own to remove. */
    let lease: HTMLElement | null = null
    let stopDraft: (() => void) | null = null
    let stopSession: (() => void) | null = null
    let selection: ReturnType<typeof createComposerSelection> | undefined
    let stopMemory: (() => void) | null = null

    // The holder can outlive an effect (including StrictMode cleanup/replay).
    // Editor.js can leave its editable placeholder behind even when destroyed.
    // Remove this mount's private child, never the next mount's editor.
    function retire(): void {
      lease?.remove()
      if (binding !== null) {
        binding.destroy()
        binding = null
      }
    }

    void (async () => {
      try {
        await start(element)
      } catch (error) {
        retire()
        // An input that could not be built says so: a composer that silently
        // takes no text is worse than one that admits it.
        if (!abandoned()) {
          console.error('composer: the message input failed to open', error)
          setFailure(
            error instanceof Error
              ? error.message
              : 'The message input failed to open.',
          )
        }
      }
    })()
    async function start(where: HTMLElement) {
      const roster = registration()
      // The draft starts from what the composer already holds: a reopened
      // draft, or a message being edited. That is an import, once.
      draft = new ComposerDraft({
        registration: roster,
        text: live.current.value,
      })
      const mount = where.ownerDocument.createElement('div')
      // Only the hydrated model may be edited, not Editor.js's initial block.
      mount.inert = true
      lease = mount
      where.append(mount)
      draftRef.current = draft
      const history = (direction: 'undo' | 'redo'): boolean => {
        binding?.flush()
        return direction === 'undo'
          ? draft!.session.undo()
          : draft!.session.redo()
      }
      binding = await mountPage({
        session: draft.session,
        holder: mount,
        EditorJS,
        readOnly: live.current.isDisabled,
        tools: composerPageTools({
          session: draft.session,
          capabilities: draft.capabilities,
          registration: roster,
          flush: () => binding?.flush(),
          history,
        }),
        editorConfig: {
          placeholder: live.current.placeholder ?? '',
          minHeight: 0,
          // The composer supplies its own formatting toolbar.
          inlineToolbar: false,
        },
      })
      // The disabled-state effect cannot reach a bridge still mounting.
      // Reconcile changes during startup before the holder becomes interactive.
      while (!abandoned() && binding.isReadOnly() !== live.current.isDisabled) {
        await binding.setReadOnly(live.current.isDisabled)
      }
      // Cleanup may already have detached the mount and disposed its draft.
      if (abandoned()) {
        retire()
        return
      }
      // A restored draft can land while Editor.js is opening: redraw the page
      // as it stands now once mountPage is subscribed.
      draftRef.current = draft
      bridgeRef.current = binding
      if (live.current.value !== draft.text) {
        draft.reset(live.current.value)
      } else {
        draft.session.replaceDocument(draft.session.doc)
      }
      // Every authored transaction reaches the composer as its projection. The
      // projection is the draft's own, block by block: an edit renders the
      // block it touched.
      stopDraft = draft.subscribe(() => {
        const text = draft!.text
        live.current.setText(text)
      })
      stopSession = draft.session.onChange(() => callbacks.current.place())
      selection = createComposerSelection(where, {
        draft,
        marks: markDefinitions(roster),
        editable: () => !live.current.isDisabled,
        chrome: () => chromeRef.current,
        flush: () => binding?.flush(),
        placingSelection: () => { placements.current += 1 },
      })
      setFormatting(selection)
      stopMemory = rememberCaret(where, {
        placements: () => placements.current,
      })
      mount.inert = false
      mount.dataset.composerReady = 'true'
      callbacks.current.focusEnd()
      callbacks.current.place()
    }

    return () => {
      state.cancelled = true
      stopDraft?.()
      stopSession?.()
      selection?.dispose()
      stopMemory?.()
      retire()
      bridgeRef.current = null
      draft?.dispose()
      draftRef.current = null
    }
  }, [])

  // A disabled composer is not written into: the blocks keep what they hold.
  useEffect(() => {
    const mounted = bridgeRef.current
    if (mounted !== null) {
      // The binding owns Editor.js's read-only state.
      void mounted.setReadOnly(isDisabled)
    }
    if (!isDisabled) return
    holder.current?.blur()
  }, [isDisabled])

  // The composer's text can change without the editor: a draft restored on a
  // thread switch, a dictation transcript, a message opened for editing. That
  // arrives as the draft's new blocks, once.
  useEffect(() => {
    const draft = draftRef.current
    if (draft === null) return
    if (value === draft.text) return
    draft.reset(value)
    callbacks.current.place()
  }, [value])

  // Sending from a code block clears the block the cursor was in, and the
  // cursor with it; it stays in the input, as it did in the text area.
  useEffect(() => {
    if (!sentFromHere.current) return
    sentFromHere.current = false
    focusBlock(activeBlock(holder.current), 'start')
  }, [value])

  // The cursor comes back to the thread's composer when the thread changes,
  // when the person jumps to the latest message, and when a run starts unless
  // they have put it somewhere else.
  const viewport = useThreadViewportStore({ optional: true })
  useEffect(() => {
    if (aui.composer.getState().type !== 'thread') return
    const onRunStart = () => {
      const wrapper = wrapperRef.current
      const active = document.activeElement
      if (!wrapper || active === holder.current) return
      const thread = wrapper.closest('[data-aui-thread-root]')
      const elsewhere =
        active &&
        active !== document.body &&
        !wrapper.closest('[data-aui-composer-type]')?.contains(active) &&
        (!thread?.contains(active) ||
          active.closest('[data-aui-thread-root]') !== thread)
      if (!elsewhere) callbacks.current.focusEnd()
    }
    const offSwitch = aui.on('threads.selectionChanged', () =>
      callbacks.current.focusEnd(),
    )
    const offRun = aui.on('thread.runStart', onRunStart)
    const offScroll = viewport
      ?.getState()
      .onScrollToBottom(() => callbacks.current.focusEnd())
    return () => {
      offSwitch()
      offRun()
      offScroll?.()
    }
  }, [aui, viewport])

  // The open menu is announced on the input, as on the text area.
  const controls = aria['aria-controls']
  const active = aria['aria-activedescendant']
  useEffect(() => {
    const element = holder.current
    if (!element || !controls) return
    const set: Record<string, string> = {
      'aria-controls': controls,
      'aria-expanded': 'true',
      'aria-haspopup': 'listbox',
      ...(active ? { 'aria-activedescendant': active } : {}),
    }
    for (const [name, to] of Object.entries(set)) element.setAttribute(name, to)
    return () => {
      for (const name of Object.keys(set)) element.removeAttribute(name)
    }
  }, [controls, active])

  /**
   * Where a gesture lands when no caret is read: the end of the draft.
   *
   * The browser states the caret through the selection; a gesture that arrives
   * without one (a refocused block, a test) still belongs to the last line the
   * person was writing.
   */
  const here = (
    draft: ComposerDraft,
  ): { block: string; at: number; to: number; element: HTMLElement } | null => {
    const focused = activeBlock(holder.current)
    if (focused !== null) {
      const block = focused.dataset.blockId
      const offsets = block === undefined ? null : caretOffsets(focused)
      if (block !== undefined && offsets !== null)
        return { block, at: offsets.start, to: offsets.end, element: focused }
    }
    const last = draft.blocks().at(-1)
    if (last === undefined) return null
    const element = holder.current?.querySelector<HTMLElement>(
      `[data-block-id="${last.id}"]`,
    )
    if (element === null || element === undefined) return null
    const size = blockText(draft.session, last.id).length
    return { block: last.id, at: size, to: size, element }
  }

  /**
   * Write text at the caret of the block the caret is in, or at the end.
   *
   * A line break in the text stays in its block; a blank line starts a new
   * paragraph (a block of its own).
   */
  const write = (text: string): HTMLElement | null => {
    const draft = draftRef.current
    if (draft === null || text === '') return null
    bridgeRef.current?.flush()
    const caret = here(draft)
    if (caret === null) return null
    // In a code block the text goes in where that editor's caret is; the view
    // writes it to the draft itself, as one edit.
    const code = codeSurfaceOf(caret.element)
    if (code !== null) {
      code.insert(text)
      return caret.element
    }
    // The last block takes no text (a divider): the draft starts one.
    if (!draft.takesText(caret.block)) {
      draft.insert(text)
      return caret.element
    }
    return landed(
      writeParagraphs(
        draft.session,
        draft.capabilities,
        { block: caret.block, index: caret.at },
        caret.to - caret.at,
        pastedParagraphs(text),
      ),
    )
  }

  /** Put the caret where a write ended, in the block element that holds it. */
  const landed = (place: DraftPlace): HTMLElement | null => {
    const element =
      holder.current?.querySelector<HTMLElement>(
        `[data-block-id="${place.block}"]`,
      ) ?? null
    if (element !== null) {
      element.focus()
      setCaretOffset(element, place.index)
    }
    return element
  }

  /**
   * Put a pasted code block where the caret is.
   *
   * The block the caret is in becomes the code block when it holds nothing (a
   * fence replaces the line it was pasted onto), and the code goes in after it
   * otherwise; the caret lands after what was pasted either way.
   */
  const pasteCode = (code: PastedCode) => {
    const draft = draftRef.current
    if (draft === null) return
    bridgeRef.current?.flush()
    const element = activeBlock(holder.current)
    let created: string
    try {
      created = draft.insertCodeBlock({
        at: element?.dataset.blockId ?? null,
        language: code.language,
        text: code.text,
      })
    } catch {
      return
    }
    focusBlock(
      holder.current?.querySelector<HTMLElement>(
        `[data-block-id="${created}"]`,
      ) ?? null,
      'end',
    )
  }

  // A pick from the `/` menu replaces what was typed after the slash, in the
  // draft itself, at the position the match names.
  const pick = useEffectEvent(
    (char: string, item: TriggerItem, onInserted: () => void) => {
      const draft = draftRef.current
      const trigger = popover?.getTriggers().get(char)
      bridgeRef.current?.flush()
      const element = activeBlock(holder.current)
      if (draft === null || !trigger?.matcher || element === null) return false
      if (trigger.behavior?.kind !== 'directive') return false
      const block = element.dataset.blockId
      const offsets = block === undefined ? null : caretOffsets(element)
      if (block === undefined || offsets === null) return false
      const text = aui.composer.getState().text
      const at = draft.offsetOf(block, offsets.start)
      const match = trigger.matcher(text, char, at)
      if (!match) return false
      const typed = text.slice(match.offset, match.endOffset)
      // The typed run is the run the match names, in the draft's own offsets:
      // the model text it stands for is read from the projection's map.
      const found = draft.positionOf(match.offset)
      if (found === null || found.block !== block) return false
      const model = blockText(draft.session, block)
      const from = found.at
      const to = from + typed.length
      if (model.slice(from, to) !== typed) return false
      const written = trigger.behavior.formatter.serialize(item)
      const spaced = model.length > to && model[to] === ' '
      applyDraftOperations(
        draft.session,
        draft.capabilities,
        [
          {
            type: 'text',
            block,
            index: from,
            remove: typed.length,
            insert: '',
          },
          {
            type: 'text',
            block,
            index: from,
            remove: 0,
            insert: spaced ? written : `${written} `,
          },
        ],
        `composer:pick:${block}`,
      )
      element.focus()
      setCaretOffset(element, from + written.length + 1)
      onInserted()
      return true
    },
  )
  useEffect(() => {
    if (!popover) return
    const unregister = new Map<string, () => void>()
    const added = (trigger: {
      char: string
      resource: {
        registerSelectItemOverride: (
          override: (item: TriggerItem, onInserted: () => void) => boolean,
        ) => () => void
      }
    }) => {
      unregister.get(trigger.char)?.()
      unregister.set(
        trigger.char,
        trigger.resource.registerSelectItemOverride((item, onInserted) =>
          pick(trigger.char, item, onInserted),
        ),
      )
    }
    const removed = (char: string) => {
      unregister.get(char)?.()
      unregister.delete(char)
    }
    for (const trigger of popover.getTriggers().values()) added(trigger)
    const off = popover.subscribeLifecycle({
      added: added,
      removed,
    })
    return () => {
      off()
      for (const char of [...unregister.keys()]) removed(char)
    }
  }, [popover])

  // Text another control puts in the draft (the + menu's Skills writes a slash
  // directive), and a pasted text taken back out of its attachment.
  useEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return
    const insert = (event: Event) => {
      const draft = draftRef.current
      if (draft === null || live.current.isDisabled) return
      bridgeRef.current?.flush()
      const text = (event as CustomEvent<string | null>).detail
      if (text == null) {
        const created = draft.openCodeBlock()
        const target =
          holder.current?.querySelector<HTMLElement>(
            `[data-block-id="${created}"]`,
          ) ?? null
        if (target !== null) focusBlock(target, 'end')
        else callbacks.current.focusEnd()
        return
      }
      if (!text) return
      draft.insert(text)
      callbacks.current.focusEnd()
    }
    const paste = (event: Event) => {
      if (draftRef.current === null || live.current.isDisabled) return
      const text = (event as CustomEvent<string>).detail
      if (!text) return
      event.preventDefault()
      // The dialog held the page while it closed, so the caret is where the
      // text went in, not where it was: it goes there.
      focusBlock(write(text), 'end')
    }
    // The menus are told where the caret is whenever it moves: a keystroke (`onInput` below), and every other
    // way it goes, which the browser reports only as a change of the selection (arrow keys, Home and End, a
    // click, a drag). Only a selection in this editor is read; a caret that leaves the query closes the menu
    // and one that comes back opens it, from the draft's typed positions and not from the draft's text.
    const doc = wrapper.ownerDocument
    const moved = () => {
      const selection = doc.getSelection()
      if (selection === null || selection.rangeCount === 0) return
      if (holder.current?.contains(selection.anchorNode) === true)
        callbacks.current.place()
    }
    wrapper.addEventListener(COMPOSER_INSERT, insert)
    wrapper.addEventListener(COMPOSER_PASTE, paste)
    doc.addEventListener('selectionchange', moved)
    return () => {
      wrapper.removeEventListener(COMPOSER_INSERT, insert)
      wrapper.removeEventListener(COMPOSER_PASTE, paste)
      doc.removeEventListener('selectionchange', moved)
    }
  }, [])

  /**
   * Open the code block a fence line states, in place of the line.
   *
   * A fence a person types is opened on its third backtick, by the interaction
   * grammar; this is the same fence arriving as text the draft already holds (a
   * paste of literal fences, a transcript), which Enter opens. One transaction:
   * kind, fence word and the consumed line are one undo step.
   */
  const openFence = (block: string, language: string) => {
    const draft = draftRef.current
    if (draft === null) return
    bridgeRef.current?.flush()
    const session = draft.session
    const text = blockText(session, block)
    const ops: DraftOperation[] = [
      {
        type: 'text',
        block,
        index: 0,
        remove: text.length,
        insert: '',
      },
      {
        type: 'kind',
        block,
        kind: 'code',
        ...(language === '' ? {} : { attrs: { language } }),
      },
    ]
    try {
      applyDraftOperations(session, draft.capabilities, ops, `fence:${block}`)
    } catch {
      return
    }
    focusBlock(
      holder.current?.querySelector<HTMLElement>(
        `[data-block-id="${block}"]`,
      ) ?? null,
      'start',
    )
  }

  /**
   * A fence line under other lines of the block, opened with Enter: the text up to the line break stays as it
   * was and a code block with the fence word follows it. One transaction, as `openFence`.
   */
  const openFenceAfter = (block: string, keep: number, language: string) => {
    const draft = draftRef.current
    if (draft === null) return
    bridgeRef.current?.flush()
    const session = draft.session
    const text = blockText(session, block)
    const created = newBlockId()
    const ops: DraftOperation[] = [
      {
        type: 'text',
        block,
        index: keep,
        remove: text.length - keep,
        insert: '',
      },
      {
        type: 'add',
        id: created,
        parent: parentOf(session, block),
        after: block,
        kind: 'code',
        text: '',
        ...(language === '' ? {} : { attrs: { language } }),
      },
    ]
    try {
      applyDraftOperations(session, draft.capabilities, ops, `fence:${block}`)
    } catch {
      return
    }
    focusBlock(
      holder.current?.querySelector<HTMLElement>(
        `[data-block-id="${created}"]`,
      ) ?? null,
      'start',
    )
  }

  /** Shift+Enter: a line break in the block, or the end of it on an empty line. */
  const lineBreak = () => {
    const draft = draftRef.current
    if (draft === null) return
    bridgeRef.current?.flush()
    const caret = here(draft)
    if (caret === null) return
    let place: DraftPlace
    try {
      place = breakLine(draft.session, draft.capabilities, {
        block: caret.block,
        index: caret.at,
      })
    } catch {
      return
    }
    landed(place)
  }

  // Ahead of the block's own keys: Enter sends, Shift+Enter breaks the line,
  // and the keys a message composer owns are the composer's.
  const onKeyDownCapture = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const draft = draftRef.current
    const host = holder.current
    if (draft === null || live.current.isDisabled || host === null) return
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
      return
    // The composer's keys are the keys of its text. A control a block carries
    // (the code block's language search, its copy button) is not the text: its
    // keys are its own, and Enter in one must not implicitly submit the form.
    const target = event.target
    // React delivers capture events from portaled controls to this component.
    // The link address has its own form and needs the browser's Enter action.
    if (!(target instanceof Element) || !host.contains(target)) return
    const typing = target === host ? host : target.closest('[contenteditable="true"]')
    if (typing === null || !host.contains(typing)) {
      if (event.key === 'Enter' && target.matches('input, textarea'))
        event.preventDefault()
      return
    }
    const element = activeBlock(host)
    const inCode = element?.dataset.kind === 'code'
    const explicitSend =
      event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey
    if (inCode && !explicitSend) {
      // A code block takes its own keys -- Enter, Tab's indentation, an undo --
      // and leaves them to its view; the gestures the composer keeps are the
      // ones that leave the block and the one that sends.
      if (event.altKey && event.key === 'ArrowDown') {
        const block = element.dataset.blockId
        if (block !== undefined) {
          const parent = parentOf(draft.session, block)
          const index = childIds(draft.session, parent).indexOf(block)
          let next = childIds(draft.session, parent)[index + 1]
          if (next === undefined) {
            const created = newBlockId()
            try {
              draft.session.batch('code:after', (tx) => {
                tx.createBlock(
                  created,
                  { kind: DEFAULT_KIND, text: '' },
                  parent,
                  { at: 'after', block },
                )
              })
              next = created
            } catch {
              next = undefined
            }
          }
          const after =
            next === undefined
              ? null
              : host.querySelector<HTMLElement>(`[data-block-id="${next}"]`)
          if (after !== null) {
            focusBlock(after, 'start')
            event.preventDefault()
            event.stopPropagation()
            return
          }
        }
      }
      return
    }
    // A fence line states a code block: Enter opens it, where the line is.
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      const block = element?.dataset.blockId
      const fence =
        block === undefined ? null : fenceLine(blockText(draft.session, block))
      if (block !== undefined && fence !== null) {
        event.preventDefault()
        event.stopPropagation()
        openFence(block, fence.language)
        return
      }
      // Or the last line of the block, after a line break: sending the half of a fence is never wanted.
      const text = block === undefined ? '' : blockText(draft.session, block)
      const lineStart = text.lastIndexOf('\n') + 1
      const last = lineStart === 0 ? null : fenceLine(text.slice(lineStart))
      if (block !== undefined && last !== null) {
        event.preventDefault()
        event.stopPropagation()
        openFenceAfter(block, lineStart - 1, last.language)
        return
      }
    }
    if (!explicitSend && !(event.key === 'Enter' && event.shiftKey))
      for (const { resource } of popover?.getTriggers().values() ?? [])
        if (resource.handleKeyDown(event)) {
          event.stopPropagation()
          return
        }
    switch (event.key) {
      case 'Tab':
        // Tab moves on from the input, as it did from the text area.
        event.stopPropagation()
        return
      case 'Escape':
        if (!aui.composer.getState().canCancel) return
        event.preventDefault()
        event.stopPropagation()
        aui.composer.cancel()
        if (aui.composer.getState().type === 'edit')
          event.currentTarget
            .closest('[data-aui-thread-root]')
            ?.querySelector<HTMLElement>(
              '[data-aui-composer-type="thread"] [contenteditable="true"]',
            )
            ?.focus({ preventScroll: true })
        return
      case 'Enter':
        break
      default:
        return
    }
    if (!explicitSend) {
      if (event.shiftKey) {
        event.preventDefault()
        event.stopPropagation()
        lineBreak()
        return
      }
      if (event.altKey) return
    }
    // The same form handles new turns, edits and input to a running turn.
    event.preventDefault()
    event.stopPropagation()
    sentFromHere.current = inCode
    // Flush pending DOM edits and any fence word still being typed before the
    // form submission reads the draft model.
    if (inCode) codeSurfaceOf(element)?.settle()
    bridgeRef.current?.flush()
    event.currentTarget.closest('form')?.requestSubmit()
  }

  const onPasteCapture = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const target = event.target
    if (!(target instanceof Element) || !event.currentTarget.contains(target))
      return
    const takes = aui.thread.getState().capabilities.attachments
    const files = Array.from(event.clipboardData.files)
    if (files.length) {
      if (!takes) return
      event.preventDefault()
      event.stopPropagation()
      for (const file of files)
        aui.composer.addAttachment(file).catch(() => undefined)
      return
    }
    // A field of its own and a code block, which takes what is pasted into it
    // as code, keep their paste.
    const text = event.clipboardData.getData('text/plain')
    const composer = aui.composer.getState()
    if (
      live.current.isDisabled ||
      target.closest('input, textarea, select, [data-kind="code"]') !== null
    )
      return
    // A paste that is a code block becomes one, whether or not the composer
    // takes attachments: the fence it carries is the block's own text and word,
    // not text typed into a paragraph.
    const code = pastedCode(text, event.clipboardData.getData('text/html'))
    if (code !== null) {
      event.preventDefault()
      event.stopPropagation()
      pasteCode(code)
      return
    }
    // A long paste into the message goes in as an attachment when plain-text
    // attachments are accepted; otherwise (or for a short paste) write inline.
    if (
      !takes ||
      !takesPastedText(composer.attachmentAccept) ||
      !isLongPaste(text)
    ) {
      event.preventDefault()
      event.stopPropagation()
      write(text)
      return
    }
    event.preventDefault()
    event.stopPropagation()
    // An isolated chat uploads nothing for a paste, which would outlive the
    // session: it goes in the message, verbatim, as a code block.
    if (isIsolatedChat(aui.threadListItem.getState())) {
      pasteCode({ language: 'text', text })
      return
    }
    const host = holder.current
    const on =
      target === host
        ? host.querySelector('[data-block-id]')
        : target.closest('[data-block-id]')
    if (on === null) {
      // Not over a block (the shell's padding): the text goes to the draft.
      write(text)
      return
    }
    const taken = composer.attachments.map((attachment) => attachment.name)
    aui.composer
      .addAttachment(pastedTextFile(text, taken))
      .catch(() => write(text))
  }

  const within = (event: ReactFocusEvent<HTMLDivElement>) =>
    event.currentTarget.contains(event.relatedTarget)

  return (
    <div
      ref={wrapperRef}
      className={cn('theorem-note note-engine theorem-composer', className)}
      onKeyDownCapture={onKeyDownCapture}
      onPasteCapture={onPasteCapture}
      // The caret the menus are placed by is read once the editor's own input
      // and caret handling for this keystroke are done, not from inside the
      // patch that delivered it: `input` is that moment for a keystroke the
      // browser itself entered.
      onInput={() => callbacks.current.place()}
      onFocus={(event) => {
        if (!within(event)) onFocus?.()
      }}
      onBlur={(event) => {
        if (!within(event)) onBlur?.()
      }}
    >
      {failure !== undefined && (
        <p role="alert" className="px-1 text-xs text-error-ink">
          {failure}
        </p>
      )}
      <div
        ref={holder}
        className="theorem-composer-engine"
        // The input's name and role are the holder's; the keys and the caret are its blocks'. Focus put
        // on the holder (a label, assistive technology, a press on its padding) goes on to the caret.
        tabIndex={-1}
        onFocus={(event) => {
          if (event.target === event.currentTarget)
            callbacks.current.focusLast()
        }}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        {...(placeholder ? { 'aria-placeholder': placeholder } : {})}
        {...(isDisabled ? { 'aria-disabled': 'true' } : {})}
        enterKeyHint="send"
        aria-description="Enter sends. Shift+Enter inserts a new line."
        data-appearance-part="editor-viewport"
        data-appearance-recipe="composer.content"
        data-appearance-pair="primary/composer"
        data-foreground-role="primary"
        data-background-role="composer"
        data-placeholder={placeholder ?? ''}
        data-note-engine=""
      />
      {formatting && createPortal(
        <div
          ref={setChrome}
          data-composer-formatting=""
          {...dataAttributes}
          style={scopeStyle}
          // A link form is portaled out of the message form. Keep its React
          // submit and key events in the popup as well.
          onSubmit={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <Editorcn controller={formatting.controller} container={chrome} variant="compact">
            <BubbleMenu sections={['mark', 'link']} />
          </Editorcn>
        </div>,
        document.body,
      )}
    </div>
  )
}
