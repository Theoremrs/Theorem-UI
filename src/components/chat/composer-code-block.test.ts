// SOURCING: the code block's CodeMirror surface (./composer-code-block) as the
// block tool lends it: the model's text read into the view, an edit in the view
// applied as one text operation on that text, the fence word's picker and the
// copy control. The editor is the real CodeMirror view; there is no second
// document anywhere in the test either.
import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { click, waitFor } from '../../../test/blocks/render'
import { createCodeSurface } from './composer-code-block'
import type { CodeSurfaceOptions } from './composer-code-block'

const mounted: Array<() => void> = []

afterEach(async () => {
  await act(async () => {
    for (const dispose of mounted.splice(0)) dispose()
  })
})

/** One code block, with the model the surface reads and writes. */
function block(
  initial = '',
  language = '',
  options: CodeSurfaceOptions = {},
  port: { readOnly?: boolean } = {},
) {
  const element = document.createElement('div')
  document.body.append(element)
  const model = { text: initial, language }
  const edits: Array<{ index: number; deleted: number; inserted: string }> = []
  const languages: string[] = []
  let exits = 0
  const surface = createCodeSurface(
    element,
    {
      text: () => model.text,
      edit: (change) => {
        edits.push(change)
        model.text =
          model.text.slice(0, change.index) +
          change.inserted +
          model.text.slice(change.index + change.deleted)
      },
      language: () => model.language,
      setLanguage: (next) => {
        languages.push(next)
        model.language = next
      },
      history: () => false,
      // The block's owner converts the block; the surface only asks it to.
      exit: () => {
        exits += 1
      },
      readOnly: port.readOnly ?? false,
    },
    options,
  )
  mounted.push(() => {
    surface.destroy()
    element.remove()
  })
  return {
    element,
    model,
    edits,
    languages,
    exits: () => exits,
    surface,
  }
}

const content = (element: HTMLElement) =>
  element.querySelector<HTMLElement>('.cm-content')

/** The view's lines, as CodeMirror lays them out. */
const lines = (element: HTMLElement) =>
  [...element.querySelectorAll('.cm-line')].map((line) => line.textContent)

/** One key, as the browser reports it to the view while the caret is in it. */
function key(element: HTMLElement, name: string, init: KeyboardEventInit = {}) {
  const target = content(element)
  if (target === null) throw new Error('no code view')
  const event = new KeyboardEvent('keydown', {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  })
  target.dispatchEvent(event)
  return event
}

/** The word the block's own control states. */
const word = (element: HTMLElement, value: string) =>
  waitFor(
    () =>
      element.querySelector('.language-button__word')?.textContent === value,
  )

const languageButton = (element: HTMLElement) =>
  waitFor(() => element.querySelector<HTMLButtonElement>('.language-button'))

async function openLanguage(element: HTMLElement) {
  await click(await languageButton(element))
  return waitFor(() =>
    document.querySelector<HTMLInputElement>(
      '.language-picker input[role="combobox"]',
    ),
  )
}

describe('a code block’s editor', () => {
  test('is a CodeMirror view showing the block’s text', () => {
    const { element } = block('const first = 1')
    expect(content(element)).not.toBeNull()
    expect(lines(element)).toEqual(['const first = 1'])
  })

  test('draws its own selection and caret layers, so the theme colors them', () => {
    const { element } = block('const first = 1')
    // drawSelection: the view paints the selection and caret in its own layers,
    // which the composer's code theme colors in every palette.
    expect(element.querySelector('.cm-selectionLayer')).not.toBeNull()
    expect(element.querySelector('.cm-cursorLayer')).not.toBeNull()
  })

  test('follows the model, which is the text the message carries', () => {
    const { element, surface } = block('const first = 1')
    surface.setText('const first = 1\nconst second = 2')
    expect(lines(element)).toEqual(['const first = 1', 'const second = 2'])
  })

  test('writes an edit in the view to the block as one text operation', () => {
    const { model, edits, surface } = block('const a = 1')
    // What is written goes in at the view's own caret, which is where the
    // person is: a fresh view states it at the start of the text.
    surface.insert('let ')
    expect(model.text).toBe('let const a = 1')
    expect(edits).toEqual([{ index: 0, deleted: 0, inserted: 'let ' }])
  })

  test('is not a second document: setting the text it already has is a no-op', () => {
    const { edits, surface } = block('const a = 1')
    surface.setText('const a = 1')
    expect(edits).toEqual([])
  })

  test('searches by file extension and updates the existing code block on selection', async () => {
    const { element, model, surface, languages } = block('const a = 1', 'ts')
    await word(element, 'ts')
    expect(element.querySelector('.tools input')).toBeNull()
    const editor = content(element)
    const search = await openLanguage(element)
    expect(search.placeholder).toBe('Search language')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      setter.call(search, 'pyw')
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const python = await waitFor(() =>
      [...document.querySelectorAll('[role="option"]')].find(
        (option) => option.textContent === 'Python',
      ),
    )
    await click(python)
    expect(model.language).toBe('Python')
    expect(languages).toEqual(['Python'])
    expect(content(element)).toBe(editor)
    expect(document.activeElement).toBe(editor)
    await act(async () => surface.setLanguage('ts'))
    await word(element, 'ts')
  })

  test('keeps a copy control beside the language', async () => {
    const { element } = block('const a = 1')
    const copy = await waitFor(() => element.querySelector('.copy-button'))
    expect(copy.getAttribute('aria-label')).toBe('Copy code')
  })
})

// The word typed straight after the fence that opened the block: Markdown writes
// it between the backticks and the code, and it is the block's language rather
// than its first line of code.
describe('the word a fence is typed with', () => {
  test('is the block’s language, never its first line of code', async () => {
    const { element, model } = block('', '', { fence: true })
    for (const character of 'py') {
      const event = key(element, character)
      expect(event.defaultPrevented).toBe(true)
    }
    // Shown while it is being typed, and still no text in the block.
    await word(element, 'py')
    expect(model.text).toBe('')
    key(element, ' ')
    expect(model.language).toBe('py')
    expect(model.text).toBe('')
    await word(element, 'py')
    // The code then goes in as the code, the word being the block's already.
    key(element, 'p')
    expect(model.text).toBe('')
  })

  test('ends on a key the code owns, and that key is still the code’s', () => {
    const { element, model } = block('', '', { fence: true })
    key(element, 'c')
    const open = key(element, '(')
    expect(open.defaultPrevented).toBe(false)
    expect(model.language).toBe('c')
  })

  test('is taken back a character at a time', async () => {
    const { element, model } = block('', '', { fence: true })
    key(element, 'p')
    key(element, 'y')
    key(element, 'Backspace')
    await word(element, 'p')
    key(element, ' ')
    expect(model.language).toBe('p')
  })

  test('is written whole when a send reads the model', () => {
    const { element, model, surface } = block('', '', { fence: true })
    for (const character of 'c++') key(element, character)
    // The message is taken from the model, so the word is written first.
    expect(model.language).toBe('')
    surface.settle()
    expect(model.language).toBe('c++')
    expect(model.text).toBe('')
  })

  test('is left as it is when the block already states a word of its own', () => {
    // A language chosen while the fence word was being typed is the person's
    // choice, and the word they were typing does not replace it.
    const { element, model, surface } = block('', '', { fence: true })
    key(element, 'p')
    model.language = 'rust'
    surface.setLanguage('rust')
    key(element, ' ')
    expect(model.language).toBe('rust')
  })

  test('is only the fence’s in a block a fence opened', () => {
    // A code block from the `+` menu, a paste or a reopened draft has no word
    // being typed: its first characters are the code, as they always were.
    const { element, model } = block('')
    const first = key(element, 'p')
    expect(first.defaultPrevented).toBe(false)
    expect(model.language).toBe('')
  })
})

// A code block that holds nothing is one Backspace away from the paragraph it
// was typed from, as it is in the Markdown editor this profile follows. Code
// with text is the code's own: the view deletes a character, as it always did.
describe('a code block that holds nothing', () => {
  test('is left for prose with one Backspace', () => {
    const { element, exits } = block()
    const pressed = key(element, 'Backspace')
    expect(pressed.defaultPrevented).toBe(true)
    expect(exits()).toBe(1)
  })

  test('is left the moment its fence opened it, with no word typed', () => {
    const { element, exits, model } = block('', '', { fence: true })
    key(element, 'Backspace')
    expect(exits()).toBe(1)
    // The block leaves: nothing was written as code, and no word was stated.
    expect(model.text).toBe('')
    expect(model.language).toBe('')
  })

  test('is left once a language is settled, and states no language of its own', () => {
    // The word was ended by the space: Backspace is not the word's any more, so
    // it neither takes a letter back nor writes the word again on its way out.
    const { element, exits, languages, model } = block('', 'py')
    key(element, 'Backspace')
    expect(exits()).toBe(1)
    expect(languages).toEqual([])
    expect(model.language).toBe('py')
  })

  test('keeps its code when it holds text, and deletes one character', () => {
    const { element, exits, model } = block('let a = 1')
    // The caret is inside the code, one character in, as a click there puts it.
    key(element, 'ArrowRight')
    key(element, 'Backspace')
    expect(exits()).toBe(0)
    // The view's own deletion, not a jump out of the block or its text lost.
    expect(model.text).toBe('et a = 1')
  })

  test('takes a typed word back a letter at a time, then leaves', async () => {
    const { element, exits } = block('', '', { fence: true })
    key(element, 'p')
    key(element, 'y')
    key(element, 'Backspace')
    await word(element, 'p')
    expect(exits()).toBe(0)
    key(element, 'Backspace')
    await word(element, 'Text')
    expect(exits()).toBe(0)
    // The word is done and empty, so the same key now leaves the block.
    key(element, 'Backspace')
    expect(exits()).toBe(1)
  })

  test('leaves a modified Backspace, and a composing one, to the key’s own', () => {
    for (const init of [
      { ctrlKey: true },
      { altKey: true },
      { metaKey: true },
      { shiftKey: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      const { element, exits } = block()
      key(element, 'Backspace', init)
      expect(exits()).toBe(0)
    }
  })

  test('is not left from the language control’s own keys', async () => {
    const { element, exits } = block()
    const search = await openLanguage(element)
    search.focus()
    // Backspace in the search takes back a letter of the query there; the block
    // is not the field's to leave.
    search.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Backspace',
        bubbles: true,
        cancelable: true,
      }),
    )
    expect(exits()).toBe(0)
  })

  test('is not left by a composer that is not being written into', () => {
    const { element, exits } = block('', '', {}, { readOnly: true })
    key(element, 'Backspace')
    expect(exits()).toBe(0)
  })
})

describe('Tab in a code block', () => {
  // Editor.js listens for Tab on the block's holder, above the view: it moves
  // on to the next block, or makes one at the end of the draft, and cancels
  // the key. The view's Tab (indentation, or the way out after Escape) is the
  // whole of the block's Tab, so the key stops at the block.
  const tab = (init: KeyboardEventInit = {}) => ({
    key: 'Tab',
    keyCode: 9,
    ...init,
  })
  const above = () => {
    // A count: a failing diff of DOM events is slow to print.
    const seen = { count: 0 }
    const count = () => {
      seen.count += 1
    }
    document.body.addEventListener('keydown', count)
    mounted.push(() => document.body.removeEventListener('keydown', count))
    return seen
  }

  test('indents in the view and goes no further', () => {
    const { element } = block('a')
    const seen = above()
    const event = key(element, 'Tab', tab())
    expect(event.defaultPrevented).toBe(true)
    expect(seen.count).toBe(0)
  })

  test('is left to the browser after Escape, forwards and backwards, and goes no further', () => {
    const { element } = block('a')
    const seen = above()
    key(element, 'Escape', { keyCode: 27 })
    seen.count = 0
    const forwards = key(element, 'Tab', tab())
    expect(forwards.defaultPrevented).toBe(false)
    key(element, 'Escape', { keyCode: 27 })
    seen.count = 0
    const backwards = key(element, 'Tab', tab({ shiftKey: true }))
    expect(backwards.defaultPrevented).toBe(false)
    expect(seen.count).toBe(0)
  })
})
