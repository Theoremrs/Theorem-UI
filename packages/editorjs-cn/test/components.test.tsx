import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import type { ActionContribution } from '../src/controller/index.ts'
import {
  ActionGroupControls,
  BlockHandle,
  BlockTypeMenu,
  BoldControl,
  BubbleMenu,
  ControlsGroup,
  Editorcn,
  InsertMenu,
  ItalicControl,
  KeyboardShortcuts,
  LinkControl,
  Toolbar,
  UndoControl,
} from '../src/index.ts'
import { mount, settle, type Mounted } from './mount.ts'

let mounted: Mounted | null = null
let root: Root | null = null
let host: HTMLElement | null = null

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  mounted?.dispose()
  mounted = null
  root = null
  host = null
  document.body.innerHTML = ''
})

const paragraph = (text: string) => ({ type: 'paragraph', data: { text } })

async function render(ui: React.ReactNode) {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => {
    root!.render(ui)
  })
}

const button = (name: string) =>
  document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)

async function selectAndSettle(
  blockIndex: number,
  start: number,
  end?: number,
) {
  await act(async () => {
    mounted!.select(blockIndex, start, end)
    await settle()
  })
}

describe('components over a real Editor.js mount', () => {
  test('a toggle reflects and changes the selection’s mark', async () => {
    mounted = await mount([paragraph('Hello brave world')])
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <BoldControl />
          <ItalicControl />
        </Toolbar>
      </Editorcn>,
    )
    await selectAndSettle(0, 6, 11)
    const bold = button('Bold')!
    expect(bold.getAttribute('aria-pressed')).toBe('false')
    expect(bold.querySelector('svg.lucide-bold.ec-icon')?.getAttribute('aria-hidden')).toBe('true')
    expect(bold.hasAttribute('aria-disabled')).toBe(false)
    await act(async () => {
      bold.click()
      await settle()
    })
    expect(mounted.input(0).innerHTML).toBe('Hello <b>brave</b> world')
    expect(button('Bold')!.getAttribute('aria-pressed')).toBe('true')
  })

  test('an unavailable control stays reachable, says why, and does nothing', async () => {
    mounted = await mount([paragraph('Hello')])
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <LinkControl />
        </Toolbar>
      </Editorcn>,
    )
    await selectAndSettle(0, 2)
    const link = button('Link')!
    expect(link.getAttribute('aria-disabled')).toBe('true')
    expect(link.disabled).toBe(false)
    expect(link.tabIndex).toBe(0)
    expect(link.getAttribute('aria-description')).toBe('Select text to link it')
    // happy-dom does not model the keyboard focus-visible heuristic.
    const matches = link.matches.bind(link)
    Object.defineProperty(link, 'matches', {
      value: (selector: string) => selector === ':focus-visible' || matches(selector),
    })
    await act(async () => {
      link.focus()
      await settle()
    })
    expect(document.activeElement).toBe(link)
    expect(document.querySelector('.ec-tooltip[data-open]')?.textContent).toBe(
      'Link (Select text to link it)',
    )
    await act(async () => {
      link.click()
      await settle()
    })
    expect(document.querySelector('.ec-link-editor[data-open]')).toBeNull()
    expect(mounted.input(0).innerHTML).toBe('Hello')
  })

  test('a mark control at a caret is available, for what is typed next', async () => {
    mounted = await mount([paragraph('Hello')])
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <BoldControl />
        </Toolbar>
      </Editorcn>,
    )
    await selectAndSettle(0, 2)
    const bold = button('Bold')!
    expect(bold.getAttribute('aria-disabled')).not.toBe('true')
    expect(bold.getAttribute('aria-pressed')).toBe('false')
    await act(async () => {
      bold.click()
      await settle()
    })
    expect(button('Bold')!.getAttribute('aria-pressed')).toBe('true')
    // Nothing in the text changed: the mark is for what is typed next.
    expect(mounted.input(0).innerHTML).toBe('Hello')
  })

  test('controls for actions the surface does not offer are omitted', async () => {
    mounted = await mount([paragraph('Hello')])
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <BoldControl />
          <UndoControl />
        </Toolbar>
      </Editorcn>,
    )
    await selectAndSettle(0, 0, 5)
    expect(button('Bold')).not.toBeNull()
    // The reference controller has no owner history, so no undo is offered.
    expect(button('Undo')).toBeNull()
  })

  test('a read-only surface renders no mutating toolbar', async () => {
    mounted = await mount([paragraph('Hello')])
    await act(async () => {
      await mounted!.editor.readOnly.toggle(true)
      await settle()
    })
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <BoldControl />
        </Toolbar>
      </Editorcn>,
    )
    await act(settle)
    expect(mounted.controller.getState().editable).toBe(false)
    expect(document.querySelector('[role="toolbar"]')).toBeNull()
  })

  test('the toolbar is one tab stop with arrow-key movement', async () => {
    mounted = await mount([paragraph('Hello')])
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <ControlsGroup label="Marks">
            <BoldControl />
            <ItalicControl />
          </ControlsGroup>
          <LinkControl />
        </Toolbar>
      </Editorcn>,
    )
    await selectAndSettle(0, 0, 5)
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button'),
    )
    expect(items.map((item) => item.tabIndex)).toEqual([0, -1, -1])
    await act(async () => {
      items[0]!.focus()
      items[0]!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      )
    })
    expect(document.activeElement).toBe(items[1]!)
    expect(items.map((item) => item.tabIndex)).toEqual([-1, 0, -1])
    await act(async () => {
      items[1]!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
      )
    })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Link')
    await act(async () => {
      items[2]!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      )
    })
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Bold')
  })

  test('a contributed action appears in its group and runs through execute', async () => {
    const calls: unknown[] = []
    const discuss: ActionContribution = {
      describe: (target) => ({
        id: 'reference:discuss',
        label: 'Discuss selection',
        group: 'reference',
        kind: 'command',
        effect: 'reference',
        applicability: 'range',
        enabled: target?.kind === 'range',
        ...(target?.kind !== 'range' && {
          disabledReason: 'Select text to discuss it',
        }),
      }),
      run: async (request) => {
        calls.push(request.target)
        return { status: 'accepted', revision: 'x', selection: request.target }
      },
    }
    mounted = await mount([paragraph('Hello world')], {
      contributions: [discuss],
    })
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <ActionGroupControls group="reference" label="References" />
        </Toolbar>
      </Editorcn>,
    )
    await selectAndSettle(0, 0, 5)
    const control = button('Discuss selection')!
    expect(control).not.toBeNull()
    await act(async () => {
      control.click()
      await settle()
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      kind: 'range',
      start: { blockId: 'b0', offset: 0 },
    })
  })

  test('the block type menu names the current type', async () => {
    mounted = await mount([
      { type: 'header', data: { text: 'Title', level: 2 } },
    ])
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <BlockTypeMenu />
        </Toolbar>
      </Editorcn>,
    )
    await selectAndSettle(0, 1)
    await act(settle)
    expect(button('Block type: Heading 2')).not.toBeNull()
  })

  test('the selection bubble opens for a range and not for a caret', async () => {
    mounted = await mount([paragraph('Hello brave world')])
    await render(
      <Editorcn controller={mounted.controller}>
        <BubbleMenu />
      </Editorcn>,
    )
    await selectAndSettle(0, 2)
    expect(
      document.querySelector('[aria-label="Selection formatting"]'),
    ).toBeNull()
    await selectAndSettle(0, 6, 11)
    await act(settle)
    const bubble = document.querySelector('[aria-label="Selection formatting"]')
    expect(bubble).not.toBeNull()
    expect(bubble!.querySelector('button[aria-label="Bold"]')).not.toBeNull()
    // It did not take focus from the editor.
    expect(
      mounted.input(0).contains(document.activeElement) ||
        document.activeElement === mounted.input(0),
    ).toBe(true)
  })

  test('a narrow pane keeps marks reachable through More without repeating primary actions', async () => {
    mounted = await mount([paragraph('Hello brave world')])
    const pane = document.createElement('div')
    Object.defineProperty(pane, 'clientWidth', { value: 340 })
    document.body.append(pane)
    await render(
      <Editorcn controller={mounted.controller} container={pane}>
        <BubbleMenu />
      </Editorcn>,
    )
    await selectAndSettle(0, 6, 11)
    expect(button('Bold')).not.toBeNull()
    expect(button('Italic')).not.toBeNull()
    expect(button('Link')).not.toBeNull()
    await act(async () => {
      button('More actions')!.click()
      await settle()
    })
    const menu = pane.querySelector<HTMLElement>('[role="menu"]')!
    expect(menu.textContent).not.toContain('Bold')
    expect(menu.textContent).toContain('Clear formatting')
    expect(document.getSelection()?.toString()).toBe('brave')
  })

  test('the selection bubble has one tab stop and Escape restores the selected range', async () => {
    mounted = await mount([paragraph('Hello brave world'), paragraph('Second block')])
    await render(
      <Editorcn controller={mounted.controller}>
        <BubbleMenu sections={['mark', 'link']} />
      </Editorcn>,
    )
    await selectAndSettle(0, 6, 11)
    const bubble = document.querySelector('[aria-label="Selection formatting"]')!
    const keys = [...bubble.querySelectorAll<HTMLButtonElement>('button')]
    const press = (element: HTMLElement, key: string, altKey = false) =>
      act(async () => {
        element.dispatchEvent(new KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true }))
        await settle()
      })
    expect(keys.map((key) => key.tabIndex)).toEqual([0, ...keys.slice(1).map(() => -1)])
    await press(mounted.input(0), 'F10', true)
    expect(document.activeElement?.getAttribute('aria-label')).toBe(keys[0]!.getAttribute('aria-label'))
    await press(keys[0]!, 'ArrowRight')
    expect(document.activeElement?.getAttribute('aria-label')).toBe(keys[1]!.getAttribute('aria-label'))
    const focus = spyOn(mounted.controller, 'focus')
    const revision = mounted.controller.getState().revision
    await press(keys[1]!, 'Escape')
    await act(async () => {
      mounted!.input(1).textContent = 'Updated second block'
      await settle()
    })
    expect(mounted.controller.getState().revision).not.toBe(revision)
    expect(focus).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.ec-bubble[data-open]') === null).toBe(true)
    expect(document.activeElement === mounted.input(0)).toBe(true)
    expect(document.getSelection()?.toString()).toBe('brave')
    await selectAndSettle(0, 12, 17)
    expect(document.querySelector('.ec-bubble[data-open]')).not.toBeNull()

    const link = button('Link')!
    await act(async () => {
      link.focus()
      link.click()
      await settle()
    })
    const field = document.querySelector<HTMLInputElement>('.ec-link-editor[data-open] input')!
    expect(document.activeElement === field).toBe(true)
    await press(field, 'Escape')
    expect(document.querySelector('.ec-link-editor[data-open]') === null).toBe(true)
    expect(document.querySelector('.ec-bubble[data-open]') !== null).toBe(true)
    expect(document.activeElement === link).toBe(true)
  })

  test('the block grip can open its menu and drag without activating the menu', async () => {
    mounted = await mount([paragraph('one'), paragraph('two')])
    mounted.controller.blockGeometry = (id) =>
      new DOMRect(100, id === 'b0' ? 10 : 40, 200, 30)
    await render(
      <Editorcn controller={mounted.controller}>
        <BlockHandle />
      </Editorcn>,
    )
    await selectAndSettle(0, 1)
    const grip = button('Block actions')!
    expect(grip.getAttribute('aria-haspopup')).toBe('menu')
    await act(async () => {
      grip.focus()
      grip.click()
      await settle()
    })
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="Block actions"]')!
    expect(menu.hasAttribute('data-open')).toBe(true)
    expect(menu.textContent).toContain('Move down')
    await act(async () => {
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await settle()
    })
    expect(document.activeElement).toBe(grip)
    expect(grip.getAttribute('aria-expanded')).toBe('false')
    const pointer = (type: string, clientY: number) => new PointerEvent(type, {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientY,
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      grip.dispatchEvent(pointer('pointerdown', 20))
      grip.dispatchEvent(pointer('pointermove', 65))
    })
    expect(document.querySelector('.ec-drop-indicator')).not.toBeNull()
    await act(async () => {
      grip.dispatchEvent(pointer('pointerup', 65))
      grip.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }))
      await settle()
    })
    expect(mounted.editor.blocks.getBlockIndex('b0')).toBe(1)
    expect(grip.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[role="status"]')?.textContent).toBe('Moved block to position 2 of 2')
  })

  test('keyboard reorder moves the block and announces where it landed', async () => {
    mounted = await mount([paragraph('one'), paragraph('two')])
    await render(
      <Editorcn controller={mounted.controller}>
        <KeyboardShortcuts />
      </Editorcn>,
    )
    await selectAndSettle(1, 1)
    await act(async () => {
      mounted!
        .input(1)
        .dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'ArrowUp',
            altKey: true,
            shiftKey: true,
            bubbles: true,
          }),
        )
      await settle()
    })
    expect(mounted.editor.blocks.getBlockIndex('b1')).toBe(0)
    await act(settle)
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      'Moved block to position 1 of 2',
    )
  })

  test('KeyboardShortcuts does not swallow Mod+Z or formatting shortcuts targeting a nested editor', async () => {
    let outerUndoCalls = 0
    mounted = await mount([paragraph('outer one'), paragraph('outer two')], {
      history: {
        state: () => ({ canUndo: true, canRedo: false }),
        subscribe: () => () => {},
        undo: () => {
          outerUndoCalls += 1
          return true
        },
        redo: () => true,
      },
    })
    await render(
      <Editorcn controller={mounted.controller}>
        <KeyboardShortcuts />
      </Editorcn>,
    )
    const nestedHolder = document.createElement('div')
    nestedHolder.className = 'note-engine__holder'
    const nestedCodex = document.createElement('div')
    nestedCodex.className = 'codex-editor'
    const nestedEditable = document.createElement('div')
    nestedEditable.contentEditable = 'true'
    nestedCodex.append(nestedEditable)
    nestedHolder.append(nestedCodex)
    mounted.holder.querySelector('.ce-block[data-id="b1"]')!.append(nestedHolder)

    let innerSawUndo = false
    let innerSawBold = false
    nestedHolder.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'z' && (e.metaKey || e.ctrlKey)) innerSawUndo = true
        if (e.key === 'b' && (e.metaKey || e.ctrlKey)) innerSawBold = true
      },
      true,
    )
    const mac = /Mac|iPhone|iPad/.test(navigator.platform)
    const ev = new KeyboardEvent('keydown', {
      key: 'z',
      metaKey: mac,
      ctrlKey: !mac,
      bubbles: true,
      cancelable: true,
    })
    nestedEditable.dispatchEvent(ev)
    expect(outerUndoCalls).toBe(0)
    expect(innerSawUndo).toBe(true)
    expect(ev.defaultPrevented).toBe(false)

    const evB = new KeyboardEvent('keydown', {
      key: 'b',
      metaKey: mac,
      ctrlKey: !mac,
      bubbles: true,
      cancelable: true,
    })
    nestedEditable.dispatchEvent(evB)
    expect(innerSawBold).toBe(true)
    expect(evB.defaultPrevented).toBe(false)

    // Positive control: Mod+Z on the outer editor's own block invokes outer undo.
    const outerEv = new KeyboardEvent('keydown', {
      key: 'z',
      metaKey: mac,
      ctrlKey: !mac,
      bubbles: true,
      cancelable: true,
    })
    await act(async () => {
      mounted!.input(0).dispatchEvent(outerEv)
      await settle()
    })
    expect(outerEv.defaultPrevented).toBe(true)
    expect(outerUndoCalls).toBe(1)
  })

  test('typing the insert trigger lists registered blocks and Enter inserts one', async () => {
    mounted = await mount([paragraph('Intro'), paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu />
      </Editorcn>,
    )
    const input = mounted.input(1)
    await act(async () => {
      input.textContent = '/head'
      mounted!.select(1, 5)
      input.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          data: 'd',
          inputType: 'insertText',
        }),
      )
      await settle()
    })
    const options = Array.from(
      document.querySelectorAll('[role="option"]'),
    ).map((o) => o.textContent)
    expect(options).toEqual(['Heading 2', 'Heading 3'])
    expect(input.getAttribute('aria-activedescendant')).not.toBeNull()
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      )
      await settle()
    })
    expect(mounted.editor.blocks.getBlocksCount()).toBe(2)
    const inserted = mounted.editor.blocks.getBlockByIndex(1)!
    expect(inserted.name).toBe('header')
    expect(inserted.holder.textContent).toBe('')
  })

  const typeInto = async (text: string) => {
    const input = mounted!.input(1)
    await act(async () => {
      input.textContent = text
      mounted!.select(1, text.length)
      input.dispatchEvent(
        new InputEvent('input', { bubbles: true, data: text.slice(-1), inputType: 'insertText' }),
      )
      await settle()
    })
  }
  const listed = () => Array.from(document.querySelectorAll('[role="option"]')).map((o) => o.textContent)

  test('a query of two words finds a block by the words of its name, in any order', async () => {
    mounted = await mount([paragraph('Intro'), paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu />
      </Editorcn>,
    )
    await typeInto('/heading 2')
    expect(listed()).toEqual(['Heading 2'])
    await typeInto('/2 heading')
    expect(listed()).toEqual(['Heading 2'])
    await typeInto('/heading ')
    expect(listed()).toEqual(['Heading 2', 'Heading 3'])
  })

  test('a space ends the query when no block can match it', async () => {
    mounted = await mount([paragraph('Intro'), paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu />
      </Editorcn>,
    )
    await typeInto('/heading')
    expect(listed()).toEqual(['Heading 2', 'Heading 3'])
    await typeInto('/zzzz qq')
    expect(document.querySelector('[role="listbox"]')).toBeNull()
    expect(listed()).toEqual([])
    // The menu does not come back when the words after it are typed on.
    await typeInto('/zzzz qq heading')
    expect(listed()).toEqual([])
  })

  test('a bare trigger that Editor.js puts in by itself, with no input event, still opens the menu', async () => {
    // Editor.js takes a `/` typed on an empty line (it inserts the character in script and fires no `input`).
    mounted = await mount([paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu />
      </Editorcn>,
    )
    const input = mounted.input(0)
    await act(async () => {
      input.textContent = '/'
      mounted!.select(0, 1)
      input.dispatchEvent(
        new KeyboardEvent('keyup', { key: '/', bubbles: true }),
      )
      await settle()
    })
    expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(0)
  })

  test('an IME confirming Enter is not taken by the insert menu', async () => {
    mounted = await mount([paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu />
      </Editorcn>,
    )
    const input = mounted.input(0)
    await act(async () => {
      input.textContent = '/'
      mounted!.select(0, 1)
      input.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          data: '/',
          inputType: 'insertText',
        }),
      )
      await settle()
    })
    expect(document.querySelectorAll('[role="option"]').length).toBeGreaterThan(
      0,
    )
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      )
      await settle()
    })
    expect(mounted.editor.blocks.getBlockByIndex(0)!.name).toBe('paragraph')
  })

  test('supports multi-character triggers, spaces in queries, details and custom item selection', async () => {
    const picked: Array<{ id: string; start: number; end: number; before: string }> = []
    mounted = await mount([paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu
          trigger="[["
          allowSpaces
          closeSequence="]]"
          label="Link to note"
          items={(query) => [
            {
              id: 'note-alpha',
              label: 'Project Alpha',
              detail: 'Projects',
              onSelect: (_caret, range) => {
                picked.push({
                  id: `${query}:note-alpha`,
                  start: range.start,
                  end: range.end,
                  before: range.before,
                })
              },
            },
          ]}
        />
      </Editorcn>,
    )
    const input = mounted.input(0)
    await act(async () => {
      input.textContent = 'See [[Project Al'
      mounted!.select(0, 16)
      input.dispatchEvent(
        new InputEvent('input', {
          bubbles: true,
          data: 'l',
          inputType: 'insertText',
        }),
      )
      await settle()
    })
    const options = Array.from(document.querySelectorAll('[role="option"]'))
    expect(options).toHaveLength(1)
    expect(options[0]?.textContent).toContain('Project Alpha')
    expect(options[0]?.textContent).toContain('Projects')

    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      )
      await settle()
    })
    expect(picked).toEqual([
      {
        id: 'Project Al:note-alpha',
        start: 4,
        end: 16,
        before: 'See [[Project Al',
      },
    ])
  })
})

describe('link editor', () => {
  test('Mod+K opens one address field and Escape returns to the editor', async () => {
    mounted = await mount([paragraph('Read the docs')])
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <LinkControl />
        </Toolbar>
        <BubbleMenu sections={['link']} />
        <KeyboardShortcuts />
      </Editorcn>,
    )
    await selectAndSettle(0, 9, 13)
    const editor = mounted.input(0)
    const mac = /Mac|iPhone|iPad/.test(navigator.platform)
    await act(async () => {
      editor.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'k',
        metaKey: mac,
        ctrlKey: !mac,
        bubbles: true,
        cancelable: true,
      }))
      await settle()
    })
    const fields = document.querySelectorAll<HTMLInputElement>('.ec-link-editor[data-open] input')
    expect(fields).toHaveLength(1)
    expect(document.activeElement).toBe(fields[0]!)
    await act(async () => {
      fields[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      await settle()
    })
    expect(document.querySelector('.ec-link-editor[data-open]')).toBeNull()
    expect(document.activeElement).toBe(editor)
    expect(document.getSelection()?.toString()).toBe('docs')
  })

  test('refuses an unsafe address in place and applies a valid one to the captured range', async () => {
    mounted = await mount([paragraph('Read the docs')])
    await render(
      <Editorcn controller={mounted.controller}>
        <Toolbar>
          <LinkControl />
        </Toolbar>
      </Editorcn>,
    )
    await selectAndSettle(0, 9, 13)
    await act(async () => {
      button('Link')!.click()
      await settle()
    })
    const field = document.querySelector<HTMLInputElement>('input[type="url"]')!
    expect(field).not.toBeNull()
    const setValue = (value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        'value',
      )!.set!
      setter.call(field, value)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }
    await act(async () => {
      setValue('javascript:alert(1)')
      field.form!.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      )
      await settle()
    })
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.querySelector('.ec-field-error')?.textContent).toContain(
      'javascript:',
    )
    expect(mounted.input(0).innerHTML).toBe('Read the docs')
    await act(async () => {
      setValue('example.com')
      field.form!.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      )
      await settle()
    })
    expect(mounted.input(0).innerHTML).toBe(
      'Read the <a href="https://example.com/">docs</a>',
    )
    expect(document.activeElement).toBe(mounted.input(0))
    expect(document.getSelection()?.toString()).toBe('docs')
  })
})

describe('typed menus on one line', () => {
  const typeInto = async (input: HTMLElement, text: string) =>
    act(async () => {
      input.textContent = text
      mounted!.select(0, text.length)
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: text.at(-1) ?? '', inputType: 'insertText' }))
      await settle()
    })
  const enter = async (input: HTMLElement) =>
    act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      await settle()
    })

  test('the sectioned insert menu preserves visible order, keyboard indices and the footer boundary', async () => {
    const picked: string[] = []
    mounted = await mount([paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu
          sectionFor={(id) => id === 'callout' ? 'Layout' : 'Basic'}
          footer={<div data-test-menu-footer=""><kbd>Enter</kbd> to insert</div>}
          items={[
            { id: 'paragraph', label: 'Text paragraph', icon: 'paragraph', keywords: ['common'] },
            { id: 'heading', label: 'Heading', icon: 'heading' },
            { id: 'callout', label: 'Text callout', icon: 'plus' },
            { id: 'quote', label: 'Text quote', icon: 'quote', keywords: ['common'] },
          ].map((item) => ({
            ...item,
            onSelect: () => void picked.push(item.id),
          }))}
        />
      </Editorcn>,
    )
    const input = mounted.input(0)
    const popup = () => document.querySelector<HTMLElement>('.ec-insert-menu[data-open]')!
    const sections = () => [...popup().querySelectorAll('[role="group"]')].map((group) => {
      const heading = document.getElementById(group.getAttribute('aria-labelledby') ?? '')
      expect(heading?.className).toBe('ec-menu-heading')
      return [
        heading?.textContent,
        ...[...group.querySelectorAll('.ec-option')].map((option) => option.textContent),
      ]
    })
    await typeInto(input, '/')
    expect(popup().hasAttribute('data-sectioned')).toBe(true)
    expect(sections()).toEqual([
      ['Basic', 'Text paragraph', 'Heading'],
      ['Layout', 'Text callout'],
      ['Basic', 'Text quote'],
    ])
    expect(popup().querySelector('[role="listbox"]')?.nextElementSibling?.hasAttribute('data-test-menu-footer')).toBe(true)

    await typeInto(input, '/unmatched')
    expect(popup().querySelectorAll('[role="group"]')).toHaveLength(0)
    expect(popup().querySelector('[data-test-menu-footer]')).toBeNull()

    await typeInto(input, '/common')
    expect(sections()).toEqual([['Basic', 'Text paragraph', 'Text quote']])

    await typeInto(input, '/text')
    expect(sections()).toEqual([
      ['Basic', 'Text paragraph'],
      ['Layout', 'Text callout'],
      ['Basic', 'Text quote'],
    ])
    await act(async () => {
      for (let step = 0; step < 2; step += 1) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      }
      await settle()
    })
    const active = document.getElementById(input.getAttribute('aria-activedescendant') ?? '')
    expect(active?.textContent).toBe('Text quote')
    expect(active?.getAttribute('aria-selected')).toBe('true')
    expect(active?.getAttribute('data-icon')).toBe('quote')
    await enter(input)
    expect(picked).toEqual(['quote'])
  })

  test('the sectioned insert menu scrolls the header into view for the first option in a group', async () => {
    mounted = await mount([paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu
          sectionFor={(id) => id === 'first' ? 'Basic' : 'More'}
          items={[
            { id: 'first', label: 'First', onSelect: () => undefined },
            { id: 'second', label: 'Second', onSelect: () => undefined },
          ]}
        />
      </Editorcn>,
    )
    const input = mounted.input(0)
    await typeInto(input, '/')
    const list = document.querySelector<HTMLElement>('.ec-insert-menu[data-open] .ec-listbox')!
    const [heading] = list.querySelectorAll<HTMLElement>('[role="group"]:last-child .ec-menu-heading')
    const [option] = list.querySelectorAll<HTMLElement>('[role="group"]:last-child .ec-option')
    Object.defineProperty(list, 'clientHeight', { value: 60 })
    list.getBoundingClientRect = () => new DOMRect(0, 100, 160, 60)
    heading!.getBoundingClientRect = () => new DOMRect(0, 170 - list.scrollTop, 160, 30)
    option!.getBoundingClientRect = () => new DOMRect(0, 200 - list.scrollTop, 160, 30)
    list.scrollTop = 90

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      await settle()
    })
    expect(option!.getAttribute('aria-selected')).toBe('true')
    expect(list.scrollTop).toBe(70)
  })

  test('when two menus match one line only the one nearest the caret opens, and Enter picks once', async () => {
    const picked: string[] = []
    mounted = await mount([paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu
          trigger="@"
          allowSpaces
          label="Mention"
          items={[{ id: 'ada', label: 'Ada', onSelect: () => void picked.push('@') }]}
        />
        <InsertMenu
          trigger="/"
          label="Blocks"
          items={[{ id: 'blk', label: 'Block', onSelect: () => void picked.push('/') }]}
        />
      </Editorcn>,
    )
    const input = mounted.input(0)
    await typeInto(input, '@ada /')
    // A menu that just closed stays in the page while it animates out; only an open one is on screen.
    const open = document.querySelectorAll('.ec-insert-menu[data-open] [role="listbox"]')
    expect(open).toHaveLength(1)
    expect(open[0]?.getAttribute('aria-label')).toBe('Blocks')
    await enter(input)
    expect(picked).toEqual(['/'])
  })

  test('a menu that needs a mark stays closed in a block whose kind holds none', async () => {
    mounted = await mount([paragraph('')], {
      capabilities: () => ({ editable: true, marks: ['bold'] }),
    })
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu
          trigger="#"
          requiresMark="link"
          items={[{ id: 'tag', label: '#todo', onSelect: () => undefined }]}
        />
      </Editorcn>,
    )
    await typeInto(mounted.input(0), 'x #to')
    expect(document.querySelectorAll('.ec-insert-menu[data-open]')).toHaveLength(0)
  })

  test('a pick that waits can ask where the query is now, and gets the text typed meanwhile', async () => {
    let seen: { before: string; end: number } | null | undefined
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    mounted = await mount([paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu
          trigger="[["
          allowSpaces
          closeSequence="]]"
          items={[
            {
              id: 'road',
              label: 'Roadmap',
              prefiltered: true,
              onSelect: async (_caret, _range, live) => {
                await gate
                const now = live()
                seen = now && { before: now.range.before, end: now.range.end }
              },
            },
          ]}
        />
      </Editorcn>,
    )
    const input = mounted.input(0)
    await typeInto(input, 'See [[Road')
    await enter(input)
    await typeInto(input, 'See [[Roadmap')
    await act(async () => {
      release()
      await settle()
    })
    expect(seen).toEqual({ before: 'See [[Roadmap', end: 13 })
  })

  test('a query typed out in full is reported: [[Note]] with its closing brackets, #tag with a space', async () => {
    const typed: Array<{ trigger: string; query: string; end: number }> = []
    mounted = await mount([paragraph('')])
    await render(
      <Editorcn controller={mounted.controller}>
        <InsertMenu
          trigger="[["
          allowSpaces
          closeSequence="]]"
          items={[]}
          onComplete={({ query, range }) => void typed.push({ trigger: '[[', query, end: range.end })}
        />
        <InsertMenu
          trigger="#"
          hideWhenEmpty
          items={[]}
          onComplete={({ query, range }) => void typed.push({ trigger: '#', query, end: range.end })}
        />
      </Editorcn>,
    )
    const input = mounted.input(0)
    await typeInto(input, 'See [[Road')
    expect(typed).toEqual([])
    await typeInto(input, 'See [[Road]')
    expect(typed).toEqual([])
    await typeInto(input, 'See [[Road]]')
    expect(typed).toEqual([{ trigger: '[[', query: 'Road', end: 12 }])
    typed.length = 0
    await typeInto(input, 'a #todo')
    expect(typed).toEqual([])
    await typeInto(input, 'a #todo ')
    expect(typed).toEqual([{ trigger: '#', query: 'todo', end: 8 }])
    typed.length = 0
    await typeInto(input, '# ')
    expect(typed).toEqual([])
  })
})
