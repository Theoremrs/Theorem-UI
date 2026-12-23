// SOURCING: @codemirror/view (the editor this block is), @codemirror/state
// (its document, its selection and the compartment its language loads into),
// @codemirror/commands (the standard keymap, Tab as indentation),
// @codemirror/language-data (the languages the fence word's picker lists), the
// composer's own CodeMirror configuration (./composer-code-mirror: the theme,
// the content attributes, the language support a fence word names), the
// detection rule a bare fence is read by (./code-language-detect), the rule a
// keystroke is to a fence word that is still being typed (./composer-fence) and
// the minimal text delta (./composer-dom) a CodeMirror change becomes.
//
// The composer profile's code block: one block of the draft, edited through a
// CodeMirror view of its own. The model block stays the editable authority --
// the view is a projection of it, and every change the person makes is a text
// operation on it, exactly as the surrounding blocks' edits are. Nothing here
// serializes the draft, reads another block, or holds text of its own.
import { defaultKeymap, indentWithTab } from '@codemirror/commands'
import { languages } from '@codemirror/language-data'
import { Compartment, EditorSelection, EditorState } from '@codemirror/state'
import type { Extension } from '@codemirror/state'
import { EditorView, drawSelection, keymap } from '@codemirror/view'
import { SETTLE_MS, detectCodeLanguage } from './code-language-detect'
import { minimalTextDelta } from './composer-dom'
import { fenceKey } from './composer-fence'
import {
  codeLanguage,
  composerCodeAttributes,
  composerCodeTheme,
} from './composer-code-mirror'

/** What the block tool lends its code surface: the model, and its edits. */
export interface CodeBlockPort {
  /** The block's text, as the draft holds it. */
  readonly text: () => string
  /** Replace a run of the block's text, as one transaction. */
  readonly edit: (change: {
    readonly index: number
    readonly deleted: number
    readonly inserted: string
  }) => void
  /** The block's fence word, when it states one. */
  readonly language: () => string
  /** The block's fence word, written as one attribute. */
  readonly setLanguage: (language: string, origin?: 'fence') => void
  /** The draft's own history: an undo in code is an undo of the draft. */
  readonly history: (direction: 'undo' | 'redo') => boolean
  /**
   * Leave the block for prose where it stands: the same block, in place, as
   * one transaction, with the code's own state (its fence word) dropped.
   */
  readonly exit: () => void
  /** A composer that is not being written into. */
  readonly readOnly: boolean
}

/** Where a caret goes when something outside the block puts it there. */
export type CodeCaret = 'start' | 'end'

/** One code block's editing surface, as the composer around it needs it. */
export interface CodeSurface {
  /** The view's current text. */
  readonly text: () => string
  /** Read the block's text again. */
  readonly setText: (text: string) => void
  /** Read the block's fence word again. */
  readonly setLanguage: (language: string) => void
  readonly focus: (at?: CodeCaret) => void
  /** The view's selection, when the caret is in it. */
  readonly selection: () => { from: number; to: number } | null
  /** The collapsed caret's UTF-16 offset, or null when it is a range. */
  readonly caret: () => number | null
  /** Put the caret at a UTF-16 offset and focus the view. */
  readonly setCaret: (index: number) => void
  /** Write text at the caret, as one edit. */
  readonly insert: (text: string) => void
  /**
   * Write the fence word that is still being typed, when something outside the
   * view needs the block whole (a send reads the model, not the view).
   */
  readonly settle: () => void
  readonly destroy: () => void
}

/** What a code block is, beyond the model it reads. */
export interface CodeSurfaceOptions {
  /**
   * The block was just opened by a typed fence, so the next word typed is the
   * fence's word rather than the code's first line.
   */
  readonly fence?: boolean
}

const surfaces = new WeakMap<Element, CodeSurface>()

/**
 * The code surface a block element is drawing, when it is a code block.
 *
 * The composer holds its blocks as elements, so this is how a caret that is
 * elsewhere -- the `+` menu's code block, a leave gesture, a send -- is put into
 * one: the block element names its surface, and the surface owns the view.
 */
export function codeSurfaceOf(element: Element | null): CodeSurface | null {
  if (element === null) return null
  return surfaces.get(element) ?? null
}

/** A language the detector chose for a block, and the code it read for it. */
interface Detected {
  readonly language: string
  readonly code: string
}

/**
 * Build the code surface of one block inside `element`.
 *
 * The element is the block's own (it carries the block id and the kind); this
 * fills it with the code block's chrome -- the fence word and its picker, copy
 * -- and with the editor itself.
 */
export function createCodeSurface(
  element: HTMLElement,
  port: CodeBlockPort,
  options: CodeSurfaceOptions = {},
): CodeSurface {
  element.replaceChildren()
  const shell = document.createElement('div')
  shell.className = 'composer-code'

  const tools = document.createElement('div')
  tools.className = 'tools'
  const language = document.createElement('button')
  language.type = 'button'
  language.className = 'language-button'
  language.dataset.expanded = 'false'
  language.setAttribute('aria-haspopup', 'listbox')
  language.setAttribute('aria-expanded', 'false')
  const word = document.createElement('span')
  word.className = 'language-button__word'
  const expand = document.createElement('span')
  expand.className = 'expand-icon'
  expand.setAttribute('aria-hidden', 'true')
  expand.textContent = '\u25be'
  language.append(word, expand)

  const group = document.createElement('div')
  group.className = 'tools-button-group'
  const copy = document.createElement('button')
  copy.type = 'button'
  copy.className = 'copy-button'
  copy.setAttribute('aria-label', 'Copy code')
  copy.textContent = 'Copy'
  group.append(copy)
  tools.append(language, group)

  const picker = document.createElement('div')
  picker.className = 'language-picker'
  picker.hidden = true
  const wrapper = document.createElement('div')
  wrapper.className = 'list-wrapper'
  const box = document.createElement('div')
  box.className = 'search-box'
  const search = document.createElement('input')
  search.type = 'search'
  search.className = 'search-input'
  search.placeholder = 'Search language'
  search.setAttribute('aria-label', 'Search language')
  box.append(search)
  const list = document.createElement('ul')
  list.className = 'language-list'
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', 'Code language')
  wrapper.append(box, list)
  picker.append(wrapper)

  const host = document.createElement('div')
  host.className = 'codemirror-host'
  shell.append(tools, picker, host)
  element.append(shell)

  let destroyed = false
  let applying = false
  let languageWord = ''
  let detected: Detected | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const support = new Compartment()

  /** The fence word the block shows, in its own control. */
  const labelLanguage = (next: string): void => {
    word.textContent = next === '' ? 'Text' : next
    language.setAttribute('aria-label', `Code language: ${next || 'text'}`)
  }

  const applyLanguage = (next: string): void => {
    languageWord = next
    labelLanguage(next)
    const description = codeLanguage(next)
    if (description === null) {
      view.dispatch({ effects: support.reconfigure([]) })
      return
    }
    void description
      .load()
      .then((found: Extension) => {
        if (destroyed || languageWord !== next) return
        view.dispatch({ effects: support.reconfigure(found) })
      })
      .catch(() => undefined)
  }

  /** A fence with no word of its own takes the one its code reads as. */
  const detect = (): void => {
    if (port.readOnly) return
    const current = port.language()
    // A language the person, an import or a paste stated is theirs; only a
    // block the detector filled in is read again.
    if (current !== '' && current !== detected?.language) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (destroyed) return
      const code = view.state.doc.toString()
      if (detected !== null && detected.code === code) return
      void detectCodeLanguage(code)
        .then((found) => {
          if (destroyed || found === undefined) return
          if (view.state.doc.toString() !== code) return
          const stated = port.language()
          if (stated !== '' && stated !== detected?.language) return
          if (stated === found) return
          detected = { language: found, code }
          port.setLanguage(found)
        })
        .catch(() => undefined)
    }, SETTLE_MS)
  }

  const state = EditorState.create({
    doc: port.text(),
    extensions: [
      EditorView.editable.of(!port.readOnly),
      EditorView.lineWrapping,
      // The selection and the caret are drawn by the view, in the theme's own
      // colors, so a selected range reads the same focused or not and in every
      // palette, instead of the platform's.
      drawSelection(),
      composerCodeTheme,
      composerCodeAttributes,
      EditorState.tabSize.of(2),
      support.of([]),
      keymap.of([
        // The draft's history, not the view's: an undo here is an undo of the
        // model, and the same undo the blocks around it answer to.
        { key: 'Mod-z', preventDefault: true, run: () => port.history('undo') },
        {
          key: 'Mod-Shift-z',
          preventDefault: true,
          run: () => port.history('redo'),
        },
        { key: 'Mod-y', preventDefault: true, run: () => port.history('redo') },
        indentWithTab,
        ...defaultKeymap,
      ]),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged || applying) return
        const delta = minimalTextDelta(port.text(), update.state.doc.toString())
        if (delta === null) return
        port.edit(delta)
        detect()
      }),
    ],
  })

  const view = new EditorView({ state, parent: host })

  // ---------------------------------------------------------- the fence word

  /**
   * The word typed straight after the fence that opened this block.
   *
   * `null` once the word is done. A fence is three backticks and then its word,
   * and that order is what keeps `c++` a language: the word is typed into the
   * code block the fence made and read as the block's fence word, not as its
   * first line. It is the person's word, so it is written as one attribute, in
   * one transaction, when it ends -- and the detector leaves it alone.
   */
  let fenceWord: string | null = options.fence === true ? '' : null

  /** End the fence word: what was typed becomes the block's own. */
  const endFence = (): void => {
    if (fenceWord === null) return
    const pending = fenceWord
    fenceWord = null
    if (pending === '') {
      labelLanguage(languageWord)
      return
    }
    // A word stated by someone else in the meantime (a pick from the block's
    // own list, an import, a detection) is not the fence's to overwrite.
    if (port.language() !== '') return
    detected = null
    applyLanguage(pending)
    port.setLanguage(pending, 'fence')
  }

  /** Only unmodified Backspace can leave the block. */
  const plainBackspace = (event: KeyboardEvent): boolean =>
    event.key === 'Backspace' &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.shiftKey

  /**
   * A keystroke at the block's boundary.
   *
   * While a fence word is being typed the key is the word's (./composer-fence:
   * the rule itself), read in the capture phase so a character the word carries
   * never reaches the view -- and a keystroke that is the code's own ends the
   * word and is then the view's, untouched.
   *
   * A code block that holds nothing has nothing left to edit, and a word taken
   * back to nothing is done: a plain Backspace takes the block back to the
   * paragraph it was typed from, in place, rather than sitting in the code. Code
   * with text is the code's -- the view deletes a character, as it always did --
   * and a view that is only a view of the block cannot answer a key that ends its
   * own block, so the key is read here, ahead of the view, and the block's owner
   * converts it.
   */
  const onCodeKey = (event: KeyboardEvent): void => {
    if (
      port.readOnly ||
      event.isComposing ||
      event.keyCode === 229 ||
      view.composing
    )
      return
    if (fenceWord !== null) {
      const kind = fenceKey(
        event.key,
        event.metaKey || event.ctrlKey || event.altKey,
      )
      if (kind === 'word') {
        event.preventDefault()
        fenceWord += event.key
        labelLanguage(fenceWord)
        return
      }
      // A word with a letter left takes that letter back; an empty one is done,
      // and the same key is then the block's own (below).
      if (kind === 'erase' && fenceWord !== '') {
        event.preventDefault()
        fenceWord = fenceWord.slice(0, -1)
        labelLanguage(fenceWord)
        return
      }
      // The word's punctuation is the fence's, not the code's first character.
      if (kind === 'break') event.preventDefault()
      const leaving = kind === 'erase'
      endFence()
      if (!leaving) return
    }
    if (!plainBackspace(event) || view.state.doc.length !== 0) return
    event.preventDefault()
    event.stopPropagation()
    port.exit()
  }

  host.addEventListener('keydown', onCodeKey, true)
  // A slash in code belongs to CodeMirror. Let it handle the key first,
  // then stop Editor.js from treating it as a toolbox shortcut.
  const keepCodeSlash = (event: KeyboardEvent) => {
    if (event.key === '/' || event.code === 'Slash') event.stopPropagation()
  }
  host.addEventListener('keydown', keepCodeSlash)
  // Tab is the view's whole: indentation, and, after Escape, the way out of the
  // block. Editor.js reads the same key on the block's holder and, with the
  // caret at the end, makes a block after this one and cancels the key, so
  // the way out is shut. The view has already had the key; the editor does not.
  const keepCodeTab = (event: KeyboardEvent) => {
    if (event.key === 'Tab') event.stopPropagation()
  }
  host.addEventListener('keydown', keepCodeTab)
  // A paste is code, so the word is done before it arrives; leaving the block
  // (a click elsewhere, the composer's leave gesture, a send) writes it too.
  host.addEventListener('paste', endFence, true)
  const onLeave = (): void => endFence()
  view.contentDOM.addEventListener('blur', onLeave)

  // --------------------------------------------------------------- the picker

  const closePicker = (): void => {
    picker.hidden = true
    language.dataset.expanded = 'false'
    language.setAttribute('aria-expanded', 'false')
  }

  const choose = (next: string): void => {
    closePicker()
    if (next !== languageWord || next !== port.language()) {
      detected = null
      port.setLanguage(next)
      applyLanguage(next)
    }
    view.focus()
  }

  /** The languages a search names, as the picker lists them. */
  const matches = (query: string): string[] => {
    const wanted = query.trim().toLowerCase()
    const seen = new Set<string>()
    const names: string[] = []
    for (const description of languages) {
      if (wanted !== '') {
        const haystack = [
          description.name,
          ...description.alias,
          ...description.extensions,
        ].map((value) => value.toLowerCase())
        if (!haystack.some((value) => value.includes(wanted))) continue
      }
      const name = description.name
      if (seen.has(name)) continue
      seen.add(name)
      names.push(name)
      if (names.length >= 50) break
    }
    return names
  }

  const fill = (): void => {
    const names = matches(search.value)
    list.replaceChildren(
      ...names.map((name) => {
        const item = document.createElement('li')
        item.className = 'language-list-item'
        item.setAttribute('role', 'option')
        item.setAttribute('aria-selected', String(name === languageWord))
        item.tabIndex = 0
        item.dataset.language = name
        item.textContent = name
        item.addEventListener('click', () => choose(name))
        return item
      }),
    )
    if (names.length === 0) {
      const empty = document.createElement('li')
      empty.className = 'language-list-item no-result'
      empty.textContent = 'No result'
      list.append(empty)
    }
  }

  language.addEventListener('mousedown', (event) => event.preventDefault())
  language.addEventListener('click', () => {
    if (port.readOnly) return
    if (!picker.hidden) {
      closePicker()
      return
    }
    picker.hidden = false
    language.dataset.expanded = 'true'
    language.setAttribute('aria-expanded', 'true')
    search.value = ''
    fill()
    search.focus()
  })
  search.addEventListener('input', fill)
  search.addEventListener('keydown', (event) => {
    // The composer keeps this field's keys, so Enter in it never sends; what
    // Enter does here is take the first language the search names.
    if (event.key === 'Escape') {
      event.preventDefault()
      closePicker()
      view.focus()
      return
    }
    if (event.key !== 'Enter') return
    event.preventDefault()
    const name =
      list.querySelector<HTMLElement>('[data-language]')?.dataset.language
    if (name === undefined) closePicker()
    else choose(name)
  })
  const dismiss = (event: MouseEvent): void => {
    if (picker.hidden) return
    const target = event.target as Node | null
    if (target === null || picker.contains(target) || language.contains(target))
      return
    closePicker()
  }
  document.addEventListener('mousedown', dismiss)

  copy.addEventListener('click', () => {
    // A copy the browser refuses leaves the code where it is.
    try {
      void navigator.clipboard
        .writeText(view.state.doc.toString())
        .catch(() => undefined)
    } catch {
      // No clipboard on this page (an insecure context): nothing to copy to.
    }
  })

  const surface: CodeSurface = {
    text() {
      return view.state.doc.toString()
    },
    setText(text) {
      const current = view.state.doc.toString()
      if (current === text) return
      const delta = minimalTextDelta(current, text)
      if (delta === null) return
      applying = true
      try {
        view.dispatch({
          changes: {
            from: delta.index,
            to: delta.index + delta.deleted,
            insert: delta.inserted,
          },
        })
      } finally {
        applying = false
      }
      detect()
    },
    setLanguage(next) {
      if (next === languageWord) return
      applyLanguage(next)
    },
    focus(at = 'end') {
      view.focus()
      const length = view.state.doc.length
      view.dispatch({
        selection: EditorSelection.cursor(at === 'start' ? 0 : length),
        scrollIntoView: true,
      })
    },
    selection() {
      const { from, to } = view.state.selection.main
      return { from, to }
    },
    caret() {
      const { from, to } = view.state.selection.main
      return from === to ? from : null
    },
    setCaret(index) {
      const at = Math.max(0, Math.min(Math.trunc(index), view.state.doc.length))
      view.focus()
      view.dispatch({
        selection: EditorSelection.cursor(at),
        scrollIntoView: true,
      })
    },
    insert(text) {
      endFence()
      const { from, to } = view.state.selection.main
      view.dispatch({
        changes: { from, to, insert: text },
        selection: EditorSelection.cursor(from + text.length),
      })
      view.focus()
    },
    settle() {
      endFence()
    },
    destroy() {
      destroyed = true
      clearTimeout(timer)
      document.removeEventListener('mousedown', dismiss)
      host.removeEventListener('keydown', onCodeKey, true)
      host.removeEventListener('keydown', keepCodeSlash)
      host.removeEventListener('keydown', keepCodeTab)
      host.removeEventListener('paste', endFence, true)
      view.contentDOM.removeEventListener('blur', onLeave)
      surfaces.delete(element)
      view.destroy()
      shell.remove()
    },
  }

  applyLanguage(port.language())
  detect()
  surfaces.set(element, surface)
  return surface
}
