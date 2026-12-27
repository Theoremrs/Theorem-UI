// SOURCING: @milkdown/crepe (Markdown that formats as it is typed: marks, headings, lists, quotes, links and their tooltip, CodeMirror code blocks whose language VS Code's detector fills in when none is typed (chat/code-language), the selection toolbar, the placeholder) over the note editor's Markdown round trip in notes/crepe-markdown; assistant-ui's headless composer seams (unstable_useComposerInput for the text and its disabled state, unstable_useTriggerPopoverRootContextOptional and unstable_useTriggerPopoverAriaProps for the / menu, useThreadViewportStore for the jump to the latest message); mdast-util-to-markdown's own link handler
//
// The composer's input as a Crepe editor. assistant-ui's ComposerPrimitive.Input
// is a text area with no seam for another editor, and nothing upstream joins
// Crepe to it, so what that input does besides hold text is repeated here
// against the same composer state: explicit send goes through the form, the / menu
// reads the keys and the caret, a pasted file or a long pasted text becomes
// an attachment (pasted-text), and the cursor comes back after a send or a
// thread switch. The text itself stays in
// assistant-ui's composer, so everything that reads or writes it keeps working.
import {
  unstable_useComposerInput,
  unstable_useTriggerPopoverAriaProps,
  unstable_useTriggerPopoverRootContextOptional,
  useAui,
  useThreadViewportStore,
} from '@assistant-ui/react'
import type { TriggerItem } from '@assistant-ui/react'
import { Crepe } from '@milkdown/crepe'
import '@milkdown/crepe/theme/common/style.css'
import {
  editorViewOptionsCtx,
  parserCtx,
  remarkStringifyOptionsCtx,
  serializerCtx,
} from '@milkdown/kit/core'
import { uploadPlugin } from '@milkdown/kit/plugin/upload'
import { remarkPreserveEmptyLinePlugin } from '@milkdown/kit/preset/commonmark'
import { redo, undo } from '@milkdown/kit/prose/history'
import { Plugin, PluginKey, Selection } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import type { Serializer } from '@milkdown/kit/transformer'
import { $prose } from '@milkdown/kit/utils'
import { Milkdown, MilkdownProvider } from '@milkdown/react'
import type { Link } from 'mdast'
import { defaultHandlers } from 'mdast-util-to-markdown'
import type { Handle } from 'mdast-util-to-markdown'
import {
  createElement,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type {
  ClipboardEvent,
  ComponentType,
  FocusEvent,
  KeyboardEvent,
} from 'react'
import {
  codeClipboardHtml,
  insertCodeBlock,
  leaveCodeBlock,
  openCodeFence,
  pasteMarkdownCode,
} from './composer-code'
import { codeLanguagePlugin } from './code-language'
import { COMPOSER_INSERT, COMPOSER_PASTE } from './composer-events'
import {
  composerCodeAttributes,
  composerCodeTheme,
} from './composer-code-mirror'
import { composerDirectivesPlugin } from './composer-directives'
import { loadOnceUntilFailure } from './composer-engine-loader'
import { composerSerializer, serializeComposerText } from './composer-markdown'
import { isLongPaste, pastedTextFile, takesPastedText } from './pasted-text'
import { isPrivateChat } from '@/lib/theorem/memory-session'
import { useCrepeMarkdown } from '@/components/notes/crepe-markdown'
import { cn } from '@/lib/utils'

type Popover = NonNullable<
  ReturnType<typeof unstable_useTriggerPopoverRootContextOptional>
>
type Trigger = Parameters<
  Parameters<Popover['subscribeLifecycle']>[0]['added']
>[0]

/** The serializer closes a document with a line break the composer's text does not carry. */
const asText = (markdown: string) => markdown.replace(/\n+$/, '')

/** A link that reads as its own address goes out as the address it was typed or pasted as. */
const link: Handle = (node: Link, parent, state, info) => {
  const [only] = node.children
  const bare =
    !node.title &&
    node.children.length === 1 &&
    only?.type === 'text' &&
    [only.value, `http://${only.value}`, `mailto:${only.value}`].includes(
      node.url,
    )
  return bare ? only.value : defaultHandlers.link(node, parent, state, info)
}

/** Stands where the caret is while the document is written out; nobody types it. */
const CARET = ''

/**
 * Whether any trigger could match this text at all.
 *
 * assistant-ui resolves every matcher's answer against the composer's text:
 * `resolveTriggerMatch` rejects a match unless the text itself starts with the
 * trigger character at the reported offset. A character the text does not
 * contain therefore cannot open a menu, whatever the matcher returns or where
 * the caret is. Asking that question of the text we already serialized is
 * exact for every matcher, unlike asking it of the document's own text
 * content, which omits the Markdown a link URL or an image address carries.
 */
function triggerPossible(text: string, chars: Iterable<string>) {
  for (const char of chars) if (text.includes(char)) return true
  return false
}

/**
 * Where the caret is in the composer's text. The document is written out with
 * a stand-in typed at the caret, which lands where the next character would:
 * inside a mark the caret is at the end of, ahead of the marks that close it.
 * What precedes the stand-in is the text before the caret, as far as it agrees
 * with the composer's text.
 */
function caretOffset(view: EditorView, serialize: Serializer, text: string) {
  const { doc, selection, tr } = view.state
  const marked = serialize(tr.insertText(CARET, selection.head).doc)
  const found = marked.indexOf(CARET)
  const before =
    found < 0
      ? asText(serialize(doc.cut(0, selection.head)))
      : marked.slice(0, found)
  let at = 0
  while (at < before.length && before[at] === text[at]) at++
  return at
}

function Editor({
  label,
  placeholder,
  autoFocus,
  onFocus,
  onBlur,
  className,
}: ComposerEditorProps) {
  const aui = useAui()
  const { value, setText, isDisabled } = unstable_useComposerInput()
  const popover = unstable_useTriggerPopoverRootContextOptional()
  const aria = unstable_useTriggerPopoverAriaProps()
  const crepeRef = useRef<Crepe>(undefined)
  const viewRef = useRef<EditorView>(undefined)
  const serializeRef = useRef<Serializer>(undefined)
  const wrapperRef = useRef<HTMLDivElement>(null)

  /** Tells the / menu where the caret is, as the text area's selection did. */
  const place = (view: EditorView) => {
    const serialize = serializeRef.current
    const triggers = popover?.getTriggers()
    if (!serialize || !triggers?.size) return
    if (view.state.selection.$head.parent.type.spec.code) {
      for (const { resource } of triggers.values())
        resource.setCursorPosition(0)
      return
    }
    const text = aui.composer.getState().text
    // Writing the document out a second time to place the caret is only worth
    // it when a menu could open. Ordinary prose carries no trigger character,
    // so typing it costs one serialization, not two.
    if (!triggerPossible(text, triggers.keys())) return
    const at = caretOffset(view, serialize, text)
    for (const { resource } of triggers.values()) resource.setCursorPosition(at)
  }

  const focusEnd = () => {
    const view = viewRef.current
    if (!view || !autoFocus || isDisabled) return
    view.dispatch(view.state.tr.setSelection(Selection.atEnd(view.state.doc)))
    view.focus()
  }

  // The editor is built once; it calls the latest of these.
  const live = useRef({ place, focusEnd })
  useLayoutEffect(() => {
    live.current = { place, focusEnd }
  })

  useCrepeMarkdown({
    markdown: value,
    onChange: setText,
    read: asText,
    reportEditsSynchronously: true,
    build: (root, editor) => {
      const crepe = new Crepe({
        root,
        defaultValue: editor.markdown,
        // A message has no use for block handles and their slash menu (which
        // would open over the / tools menu), image blocks, tables or LaTeX.
        features: {
          [Crepe.Feature.BlockEdit]: false,
          [Crepe.Feature.ImageBlock]: false,
          [Crepe.Feature.Table]: false,
          [Crepe.Feature.Latex]: false,
        },
        featureConfigs: {
          // prosemirror-virtual-cursor listens to document `selectionchange` and calls
          // `element.offsetWidth` to restart its CSS animation on every keystroke, forcing
          // synchronous full-document reflows even while the chat sheet is hidden under the
          // workbench. Keep gap/drop cursors and drop the virtual cursor.
          [Crepe.Feature.Cursor]: { virtual: false },
          [Crepe.Feature.Placeholder]: { text: placeholder ?? '', mode: 'doc' },
          [Crepe.Feature.CodeMirror]: {
            theme: composerCodeTheme,
            extensions: [composerCodeAttributes],
          },
        },
      })
      crepe.editor
        .config((ctx) => {
          ctx.update(editorViewOptionsCtx, (options) => ({
            ...options,
            transformPastedHTML: codeClipboardHtml,
            handlePaste: (view, event) =>
              !!event.clipboardData &&
              pasteMarkdownCode(view, event.clipboardData, ctx.get(parserCtx)),
            attributes: () => ({
              role: 'textbox',
              'data-appearance-part': 'editor-viewport',
              'data-appearance-recipe': 'composer.content',
              'data-placeholder-foreground-role': placeholder
                ? 'placeholder'
                : '',
              'data-appearance-pair': 'primary/composer',
              'data-foreground-role': 'primary',
              'data-background-role': 'composer',
              'aria-multiline': 'true',
              'aria-label': label,
              ...(placeholder ? { 'aria-placeholder': placeholder } : {}),
              ...(crepe.readonly ? { 'aria-disabled': 'true' } : {}),
              enterkeyhint: 'send',
              'aria-description':
                'Enter sends. Shift+Enter inserts a new line.',
            }),
          }))
          ctx.update(remarkStringifyOptionsCtx, (options) => ({
            ...options,
            handlers: {
              ...options.handlers,
              text: serializeComposerText,
              link,
            },
          }))
        })
        .use(
          $prose((ctx) => {
            return new Plugin({
              key: new PluginKey('theorem-composer'),
              view: (view) => {
                viewRef.current = view
                const serialize = composerSerializer(ctx.get(serializerCtx))
                serializeRef.current = serialize
                return {
                  // The composer's text follows every edit at once, so sending
                  // uses what is on screen; Milkdown's own listener waits.
                  update: (current, before) => {
                    const edited = before.doc !== current.state.doc
                    if (edited)
                      editor.report(asText(serialize(current.state.doc)))
                    if (current.composing) return
                    // The caret's Markdown offset only changes when the document
                    // changes or the caret head moves; extending or collapsing a
                    // selection around a fixed head leaves the / menu's position
                    // unchanged, so it needs no new serialization.
                    if (
                      edited ||
                      before.selection.head !== current.state.selection.head
                    )
                      live.current.place(current)
                  },
                  destroy: () => {
                    viewRef.current = undefined
                  },
                }
              },
            })
          }),
        )
        // A tool, skill or @ pick reads as a chip of its label while it is written.
        .use($prose(() => composerDirectivesPlugin()))
        // A fence opened without a language word takes the one its code reads as.
        .use($prose(() => codeLanguagePlugin()))
      // An empty line is an empty line, not a `<br />`, and a dropped or
      // pasted file is an attachment, not an image in the text.
      void crepe.editor.remove(remarkPreserveEmptyLinePlugin)
      void crepe.editor.remove(uploadPlugin)
      crepe.setReadonly(isDisabled)
      crepe.on((listener) => listener.mounted(() => live.current.focusEnd()))
      crepeRef.current = crepe
      return crepe
    },
  })

  useEffect(() => {
    crepeRef.current?.setReadonly(isDisabled)
  }, [isDisabled])

  // Sending from a code block clears the block the cursor was in, and the
  // cursor with it; it stays in the input, as it did in the text area.
  const sentFromHere = useRef(false)
  useEffect(() => {
    if (!sentFromHere.current) return
    sentFromHere.current = false
    const view = viewRef.current
    if (view && !view.hasFocus()) view.focus()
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
      if (!wrapper || active === viewRef.current?.dom) return
      const thread = wrapper.closest('[data-aui-thread-root]')
      const elsewhere =
        active &&
        active !== document.body &&
        !wrapper.closest('[data-aui-composer-type]')?.contains(active) &&
        (!thread?.contains(active) ||
          active.closest('[data-aui-thread-root]') !== thread)
      if (!elsewhere) live.current.focusEnd()
    }
    const offSwitch = aui.on('threads.selectionChanged', () =>
      live.current.focusEnd(),
    )
    const offRun = aui.on('thread.runStart', onRunStart)
    const offScroll = viewport
      ?.getState()
      .onScrollToBottom(() => live.current.focusEnd())
    return () => {
      offSwitch()
      offRun()
      offScroll?.()
    }
  }, [aui, viewport])

  // The open / menu is announced on the input, as on the text area.
  const controls = aria['aria-controls']
  const active = aria['aria-activedescendant']
  useEffect(() => {
    const input = viewRef.current?.dom
    if (!input || !controls) return
    const set = {
      'aria-controls': controls,
      'aria-expanded': 'true',
      'aria-haspopup': 'listbox',
      ...(active ? { 'aria-activedescendant': active } : {}),
    }
    for (const [name, to] of Object.entries(set)) input.setAttribute(name, to)
    return () => {
      for (const name of Object.keys(set)) input.removeAttribute(name)
    }
  }, [controls, active])

  // A pick from the / menu replaces what was typed after the slash, in the
  // editor itself, so the caret and the formatting around it stay put.
  const pick = useEffectEvent(
    (char: string, item: TriggerItem, onInserted: () => void) => {
      const view = viewRef.current
      const serialize = serializeRef.current
      const trigger = popover?.getTriggers().get(char)
      if (!view || !serialize || !trigger?.matcher) return false
      if (trigger.behavior?.kind !== 'directive') return false
      if (view.state.selection.$head.parent.type.spec.code) return false
      const text = aui.composer.getState().text
      const at = caretOffset(view, serialize, text)
      const match = trigger.matcher(text, char, at)
      if (!match) return false
      const typed = text.slice(match.offset, match.endOffset)
      const { doc, selection } = view.state
      const from = selection.head - typed.length
      if (from < 0 || doc.textBetween(from, selection.head) !== typed)
        return false
      const spaced =
        selection.head < doc.content.size &&
        doc.textBetween(selection.head, selection.head + 1) === ' '
      const written = trigger.behavior.formatter.serialize(item)
      const tr = view.state.tr.insertText(
        spaced ? written : `${written} `,
        from,
        selection.head,
      )
      const after = tr.doc.resolve(from + written.length + 1)
      view.dispatch(tr.setSelection(Selection.near(after)))
      view.focus()
      onInserted()
      return true
    },
  )
  useEffect(() => {
    if (!popover) return
    const unregister = new Map<string, () => void>()
    const added = (trigger: Trigger) => {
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
    const off = popover.subscribeLifecycle({ added, removed })
    return () => {
      off()
      for (const char of [...unregister.keys()]) removed(char)
    }
  }, [popover])

  // Text another control puts in the draft (the + menu's Tools writes a
  // slash), at the end and as if typed, so the / menu and undo follow it.
  useEffect(() => {
    const wrapper = wrapperRef.current
    if (!wrapper) return
    const insert = (event: Event) => {
      const view = viewRef.current
      const text = (event as CustomEvent<string | null>).detail
      if (!view || isDisabled) return
      if (text == null) {
        insertCodeBlock(view)
        return
      }
      if (!text) return
      const end = Selection.atEnd(view.state.doc)
      const before = view.state.doc.textBetween(0, end.head, '\n')
      const written = before && !/\s$/u.test(before) ? ` ${text}` : text
      const tr = view.state.tr.setSelection(end).insertText(written)
      view.dispatch(tr.scrollIntoView())
      view.focus()
    }
    // A pasted text taken back out of its attachment lands at the caret as
    // the paste would have. Taking the event tells the sender it landed.
    const paste = (event: Event) => {
      const view = viewRef.current
      const text = (event as CustomEvent<string>).detail
      if (!view || isDisabled || !text) return
      event.preventDefault()
      pasteAsClipboard(view, text)
      if (view.hasFocus()) return
      // The sender focuses the editor once it can. Focus from outside puts
      // the browser's caret at the start, which the editor would read back;
      // the editor's own focus keeps it after the paste. A click places it.
      const dom = view.dom
      const keep = () => {
        dom.removeEventListener('pointerdown', click)
        view.focus()
      }
      const click = () => dom.removeEventListener('focus', keep)
      dom.addEventListener('focus', keep, { once: true })
      dom.addEventListener('pointerdown', click, { once: true })
    }
    wrapper.addEventListener(COMPOSER_INSERT, insert)
    wrapper.addEventListener(COMPOSER_PASTE, paste)
    return () => {
      wrapper.removeEventListener(COMPOSER_INSERT, insert)
      wrapper.removeEventListener(COMPOSER_PASTE, paste)
    }
  }, [isDisabled])

  // Ahead of the editor's own keys: the / menu's, then the composer's.
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const view = viewRef.current
    if (!view || isDisabled) return
    if (
      event.nativeEvent.isComposing ||
      view.composing ||
      event.keyCode === 229
    )
      return
    // A code block is its own CodeMirror. Native fields supplied by the editor
    // keep their own handlers, but Enter must not implicitly submit this form.
    const inCode = (event.target as Element).closest('.cm-content') !== null
    if (!inCode && event.target !== view.dom) {
      if (event.key === 'Enter' && (event.target as Element).matches('input'))
        event.preventDefault()
      return
    }

    const explicitSend =
      event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey
    if (inCode && !explicitSend) {
      const historyShortcut =
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        event.key.toLowerCase() === 'z'
      const handled = historyShortcut
        ? (event.shiftKey ? redo : undo)(view.state, view.dispatch)
        : event.altKey && event.key === 'ArrowDown' && leaveCodeBlock(view)
      if (handled) {
        view.focus()
        event.preventDefault()
        event.stopPropagation()
      }
      return
    }

    if (!explicitSend && !(event.key === 'Enter' && event.shiftKey))
      for (const { resource } of popover?.getTriggers().values() ?? [])
        if (resource.handleKeyDown(event)) {
          event.stopPropagation()
          return
        }

    switch (event.key) {
      case 'Tab':
        // Tab moves on from the input, as it did from the text area, rather
        // than indenting.
        event.stopPropagation()
        return
      case 'Escape':
        if (!aui.composer.getState().canCancel) return
        event.preventDefault()
        event.stopPropagation()
        aui.composer.cancel()
        // Leaving an edit puts the cursor back in the thread's own composer.
        if (aui.composer.getState().type === 'edit')
          event.currentTarget
            .closest('[data-aui-thread-root]')
            ?.querySelector<HTMLElement>(
              '[data-aui-composer-type="thread"] .ProseMirror',
            )
            ?.focus({ preventScroll: true })
        return
      case 'Enter':
        break
      default:
        return
    }

    if (!explicitSend) {
      if (event.shiftKey || event.altKey) return
      if (openCodeFence(view)) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
    }
    // The same form handles new turns, edits and input to a running turn.
    event.preventDefault()
    event.stopPropagation()
    sentFromHere.current = inCode
    event.currentTarget.closest('form')?.requestSubmit()
  }

  const onPasteCapture = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!aui.thread.getState().capabilities.attachments) return
    const files = Array.from(event.clipboardData.files)
    if (files.length) {
      event.preventDefault()
      event.stopPropagation()
      for (const file of files)
        // A refused file is reported by the composer's own error event.
        aui.composer.addAttachment(file).catch(() => undefined)
      return
    }
    // A long paste into the message goes in as an attachment. A field of its
    // own (a link's address, a code block's language) and a code block, which
    // takes what is pasted into it as code, keep their paste. A private chat
    // uploads nothing for a paste: an upload outlives the session, and a paste
    // is not a file the person chose to attach. It goes in the message instead.
    const view = viewRef.current
    const text = event.clipboardData.getData('text/plain')
    const composer = aui.composer.getState()
    const target = event.target as Element
    if (
      !view ||
      isDisabled ||
      !isLongPaste(text) ||
      !view.dom.contains(target) ||
      target.closest('input, textarea, select, .cm-content') ||
      !takesPastedText(composer.attachmentAccept)
    )
      return
    event.preventDefault()
    event.stopPropagation()
    if (isPrivateChat(aui.threadListItem.getState())) {
      pasteVerbatim(view, text)
      return
    }
    const taken = composer.attachments.map((attachment) => attachment.name)
    // A paste the composer could not attach is written out after all.
    aui.composer
      .addAttachment(pastedTextFile(text, taken))
      .catch(() => pasteAsClipboard(view, text))
  }

  const within = (event: FocusEvent<HTMLDivElement>) =>
    event.currentTarget.contains(event.relatedTarget)

  return (
    <div
      ref={wrapperRef}
      className={cn('theorem-note theorem-composer', className)}
      onKeyDownCapture={onKeyDownCapture}
      onPasteCapture={onPasteCapture}
      onFocus={(event) => {
        if (!within(event)) onFocus?.()
      }}
      onBlur={(event) => {
        if (!within(event)) onBlur?.()
      }}
    >
      <Milkdown />
    </div>
  )
}

// The events and the two writes are the composer protocol, not one editor's:
// they live in ./composer-events (see there), and are re-exported from this
// module for the controls that have always imported them here.
export {
  COMPOSER_INSERT,
  COMPOSER_PASTE,
  insertInComposer,
  pasteInComposer,
} from './composer-events'

/** Runs the editor's own paste on a text, as if it came off the clipboard. */
/**
 * A long paste as it was: in a code block, the one place this editor does not
 * read what it is given as Markdown and write it back differently.
 */
function pasteVerbatim(view: EditorView, text: string) {
  const { schema, tr } = view.state
  const block = schema.nodes.code_block
  if (!block) return pasteAsClipboard(view, text)
  const content = schema.text(text.replace(/\r\n?/g, '\n'))
  // Named as plain text, or the composer guesses a language for it.
  view.dispatch(tr.replaceSelectionWith(block.create({ language: 'text' }, content)).scrollIntoView())
}

function pasteAsClipboard(view: EditorView, text: string) {
  const data = new DataTransfer()
  data.setData('text/plain', text)
  const event = new ClipboardEvent('paste', { clipboardData: data })
  // Not every engine takes the clipboard from the event's init.
  if (!event.clipboardData)
    Object.defineProperty(event, 'clipboardData', { value: data })
  view.pasteText(text, event)
}

type ComposerEditorProps = {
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

/**
 * Whether the Document Engine composer profile is the input.
 *
 * An explicit URL choice lasts for this browser tab, even when chat navigation
 * drops the query string. Markdown remains the default. Remove the gate and
 * the fallback editor together after parity sign-off (SPEC §9.4, TR-U08).
 */
const COMPOSER_PROFILE = 'theorem.composer'
type ComposerProfile = 'engine' | 'markdown'

function requestedComposerProfile(): ComposerProfile | undefined {
  if (typeof window === 'undefined') return undefined
  const value = new URLSearchParams(window.location.search).get('composer')
  return value === 'engine' || value === 'markdown' ? value : undefined
}

function composerProfile(
  requested: ComposerProfile | undefined,
): ComposerProfile {
  if (requested !== undefined) return requested
  if (typeof window === 'undefined') return 'markdown'
  try {
    const stored = window.sessionStorage.getItem(COMPOSER_PROFILE)
    if (stored === 'engine' || stored === 'markdown') return stored
    if (window.localStorage.getItem(COMPOSER_PROFILE) === 'engine')
      return 'engine'
  } catch {
    // Storage can be disabled; the current URL still works on its own.
  }
  return 'markdown'
}

const loadEngine = loadOnceUntilFailure(() =>
  import('./composer-engine').then(
    (module) => module.ComposerEngine as ComponentType<ComposerEditorProps>,
  ),
)

/**
 * The profile's component once its bundle is here, or `'failed'` when the
 * bundle could not load.
 *
 * Imported on mount, never at module load: Editor.js's UMD and Loro's WASM reach
 * for the DOM as they are evaluated, and the shell is also rendered on the
 * server (the /login route).
 */
function useComposerEngine():
  ComponentType<ComposerEditorProps> | 'failed' | undefined {
  const [Engine, setEngine] = useState<
    ComponentType<ComposerEditorProps> | 'failed'
  >()
  useEffect(() => {
    let alive = true
    loadEngine().then(
      (component) => {
        if (alive) setEngine(() => component)
      },
      () => {
        if (alive) setEngine('failed')
      },
    )
    return () => {
      alive = false
    }
  }, [])
  return Engine
}

/**
 * The input of an assistant-ui composer as an editor: what is typed formats as
 * it is typed, and the composer's text is what is sent. Rendered inside
 * `ComposerPrimitive.Root` in place of `ComposerPrimitive.Input`.
 *
 * The Markdown editor (Milkdown/Crepe) is the default; the Document Engine
 * profile is the opt-in rollout candidate.
 */
export function ComposerEditor(props: ComposerEditorProps) {
  const requested = requestedComposerProfile()
  useEffect(() => {
    if (requested === undefined) return
    try {
      window.sessionStorage.setItem(COMPOSER_PROFILE, requested)
    } catch {
      // Storage is optional; the explicit URL choice still applies.
    }
  }, [requested])
  if (composerProfile(requested) !== 'engine')
    return (
      <MilkdownProvider>
        <Editor {...props} />
      </MilkdownProvider>
    )
  return <ProfileInput {...props} />
}

/**
 * The rollout candidate, imported only when it is chosen. When its bundle
 * cannot load, the Markdown editor stands in, so the composer never vanishes.
 */
function ProfileInput(props: ComposerEditorProps) {
  const Engine = useComposerEngine()
  if (Engine === undefined) return null
  if (Engine === 'failed')
    return (
      <MilkdownProvider>
        <Editor {...props} />
      </MilkdownProvider>
    )
  // `createElement` rather than JSX: the component arrives from an import the
  // boundary is chosen at render time, not a component defined here.
  return createElement(Engine, props)
}
