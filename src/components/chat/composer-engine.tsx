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
import { cn } from '@/lib/utils'
import { codeSurfaceOf } from './composer-code-block'
import { fenceLine, pastedCode } from './composer-code-mirror'
import type { PastedCode } from './composer-code-mirror'
import { composerDirectives } from './composer-directive-text'
import { caretOffsets, setCaretOffset } from './composer-dom'
import {
  COMPOSER_INSERT,
  COMPOSER_PASTE,
  COMPOSER_REMOVE_PICK,
} from './composer-events'
import {
  ComposerDraft,
  applyDraftOperations,
  blockText,
  childIds,
  newBlockId,
  parentOf,
} from './composer-draft'
import type { DraftOperation } from './composer-draft'
import { composerPageTools } from './composer-page-tools'
import { capturedRegistration, markDefinitions } from './composer-registration'
import type { BlockRegistration } from './composer-registration'
import { installComposerSelection } from './composer-selection'
import { isLongPaste, pastedTextFile, takesPastedText } from './pasted-text'

/** The draft's registration: the roster as this build captured it. */
const registration = (): BlockRegistration => capturedRegistration()

export {
  COMPOSER_INSERT,
  COMPOSER_PASTE,
  COMPOSER_REMOVE_PICK,
} from './composer-events'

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
  const [failure, setFailure] = useState<string>()
  const live = useRef({ setText, isDisabled, value, placeholder, autoFocus })
  useLayoutEffect(() => {
    live.current = { setText, isDisabled, value, placeholder, autoFocus }
  })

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
    const code = codeSurfaceOf(element)
    if (code !== null) {
      code.focus(at)
      return
    }
    element.focus()
    setCaretOffset(element, at === 'start' ? 0 : element.textContent.length)
  }

  const focusEnd = () => {
    const draft = draftRef.current
    const holderElement = holder.current
    if (draft === null || holderElement === null || !live.current.autoFocus)
      return
    if (live.current.isDisabled) return
    const block = draft.blocks().at(-1)
    if (block === undefined) return
    focusBlock(
      holderElement.querySelector<BlockElement>(
        `[data-block-id="${block.id}"]`,
      ),
      'end',
    )
  }

  const callbacks = useRef({ place, focusEnd })
  useLayoutEffect(() => {
    callbacks.current = { place, focusEnd }
  })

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
    let stopSelection: (() => void) | null = null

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
      // A restored draft can land while Editor.js is opening: the binding read
      // its initial blocks before that replacement. Draw the page as it stands
      // now, through the same reset path a thread switch uses.
      draft.session.replaceDocument(draft.session.doc)
      bridgeRef.current = binding
      // Every authored transaction reaches the composer as its projection. The
      // projection is the draft's own, block by block: an edit renders the
      // block it touched.
      stopDraft = draft.subscribe(() => {
        const text = draft!.text
        live.current.setText(text)
      })
      stopSession = draft.session.onChange(() => callbacks.current.place())
      // The marks over a selection and the address a link is given are the
      // draft's own operations (./composer-selection). The tools offered are the
      // roster's inline tools narrowed to the ones the composer already had over
      // a selection, so the profile changes where a mark is written, not which
      // marks exist.
      stopSelection = installComposerSelection(where, {
        session: draft.session,
        marks: markDefinitions(roster),
        open: () => !live.current.isDisabled,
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
      stopSelection?.()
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

  /** Write text at the caret of the block the caret is in, or at the end. */
  const write = (text: string): HTMLElement | null => {
    const draft = draftRef.current
    if (draft === null || text === '') return null
    const element = activeBlock(holder.current)
    const block = element?.dataset.blockId
    if (element === null || block === undefined) {
      draft.insert(text)
      const last = draft.blocks().at(-1)
      return last === undefined
        ? null
        : (holder.current?.querySelector<HTMLElement>(
            `[data-block-id="${last.id}"]`,
          ) ?? null)
    }
    // In a code block the text goes in where that editor's caret is; the view
    // writes it to the draft itself, as one edit.
    const code = codeSurfaceOf(element)
    if (code !== null) {
      code.insert(text)
      return element
    }
    const offsets = caretOffsets(element)
    const at = offsets?.start ?? blockText(draft.session, block).length
    applyDraftOperations(
      draft.session,
      draft.capabilities,
      [{ type: 'text', block, index: at, remove: 0, insert: text }],
      `composer:write:${block}`,
    )
    setCaretOffset(element, at + text.length)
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
      const model = draft.text
      const written = model !== '' && !/\s$/u.test(model) ? ` ${text}` : text
      draft.insert(written)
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
    const removePick = (event: Event) => {
      const draft = draftRef.current
      if (draft === null || live.current.isDisabled) return
      const detail = (event as CustomEvent<string>).detail
      if (!detail) return
      bridgeRef.current?.flush()
      const ops: DraftOperation[] = []
      let touched: string | undefined
      for (const block of draft.blocks()) {
        if (block.kind === 'code') continue
        const text = blockText(draft.session, block.id)
        const named = composerDirectives(text).filter(
          ({ type, id }) => type === 'pick' && id === detail,
        )
        // From the end of each block, so earlier offsets stay valid.
        for (const { from, to } of named.toReversed()) {
          ops.push({
            type: 'text',
            block: block.id,
            index: from,
            remove: to - from,
            insert: '',
          })
          touched = block.id
        }
      }
      if (!ops.length) return
      event.preventDefault()
      applyDraftOperations(
        draft.session,
        draft.capabilities,
        ops,
        `composer:remove-pick:${detail}`,
      )
      if (touched !== undefined) {
        focusBlock(
          holder.current?.querySelector<HTMLElement>(
            `[data-block-id="${touched}"]`,
          ) ?? null,
          'end',
        )
      }
    }
    // The caret the `/` and `@` menus are placed by is read once the keystroke's
    // own work is done. A text edit is the binding's model write, and the caret
    // that belongs to it is restored one microtask later (see `afterInput`); this
    // listener is on the holder, so the block's own `beforeinput` is heard first
    // and this microtask is queued after that caret's.
    const placed = () => queueMicrotask(() => callbacks.current.place())
    wrapper.addEventListener(COMPOSER_INSERT, insert)
    wrapper.addEventListener(COMPOSER_PASTE, paste)
    wrapper.addEventListener(COMPOSER_REMOVE_PICK, removePick)
    wrapper.addEventListener('beforeinput', placed)
    return () => {
      wrapper.removeEventListener(COMPOSER_INSERT, insert)
      wrapper.removeEventListener(COMPOSER_PASTE, paste)
      wrapper.removeEventListener(COMPOSER_REMOVE_PICK, removePick)
      wrapper.removeEventListener('beforeinput', placed)
    }
  }, [])

  /**
   * Where a gesture lands when no caret is read: the end of the draft.
   *
   * The browser states the caret through the selection; a gesture that arrives
   * without one (a refocused block, a test) still belongs to the last line the
   * person was writing.
   */
  const here = (
    draft: ComposerDraft,
  ): { block: string; at: number; element: HTMLElement } | null => {
    const focused = activeBlock(holder.current)
    if (focused !== null) {
      const block = focused.dataset.blockId
      const offsets = block === undefined ? null : caretOffsets(focused)
      if (block !== undefined && offsets !== null)
        return { block, at: offsets.start, element: focused }
    }
    const last = draft.blocks().at(-1)
    if (last === undefined) return null
    const element = holder.current?.querySelector<HTMLElement>(
      `[data-block-id="${last.id}"]`,
    )
    if (element === null || element === undefined) return null
    return {
      block: last.id,
      at: blockText(draft.session, last.id).length,
      element,
    }
  }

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

  /** Break the block at the caret, carrying the rest into the one after it. */
  const split = () => {
    const draft = draftRef.current
    if (draft === null) return
    const caret = here(draft)
    if (caret === null) return
    const block = caret.block
    const parent = parentOf(draft.session, block)
    const index = childIds(draft.session, parent).indexOf(block)
    try {
      draft.session.splitBlock(
        block,
        caret.at,
        newBlockId(),
        draft.capabilities,
      )
    } catch {
      return
    }
    const next = childIds(draft.session, parent)[index + 1]
    if (next === undefined) return
    focusBlock(
      holder.current?.querySelector<HTMLElement>(`[data-block-id="${next}"]`) ??
        null,
      'start',
    )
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
    const target = event.target as Element | null
    const typing = target?.closest('[contenteditable="true"]') ?? null
    if (typing === null || !host.contains(typing)) {
      if (event.key === 'Enter' && target?.matches('input, textarea') === true)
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
          const next = childIds(draft.session, parent)[index + 1]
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
        split()
        return
      }
      if (event.altKey) return
    }
    // The same form handles new turns, edits and input to a running turn.
    event.preventDefault()
    event.stopPropagation()
    sentFromHere.current = inCode
    // A fence word still being typed is the block's, not the view's: the send
    // reads the model, so it is written before the message is taken.
    if (inCode) codeSurfaceOf(element)?.settle()
    event.currentTarget.closest('form')?.requestSubmit()
  }

  const onPasteCapture = (event: ReactClipboardEvent<HTMLDivElement>) => {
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
    const target = event.target as Element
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
    // A long paste into the message goes in as an attachment.
    if (!takes || !takesPastedText(composer.attachmentAccept)) return
    if (!isLongPaste(text)) {
      // A short paste is the editor's own text edit, at the caret.
      event.preventDefault()
      event.stopPropagation()
      write(text)
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const on = (event.target as Element).closest('[data-block-id]')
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
    </div>
  )
}
