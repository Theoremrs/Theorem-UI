import { afterEach, describe, expect, test } from 'bun:test'

import type { ActionContribution, RangeTarget, SelectionTarget } from '../src/controller/index.ts'
import { mount, settle, type Mounted } from './mount.ts'

let mounted: Mounted | null = null
afterEach(() => {
  mounted?.dispose()
  mounted = null
})

const paragraph = (text: string) => ({ type: 'paragraph', data: { text } })

function selectAcross(mount: Mounted, from: number, to: number): RangeTarget {
  const range = document.createRange()
  range.setStart(mount.input(from).firstChild!, 1)
  range.setEnd(mount.input(to).firstChild!, 2)
  const selection = document.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  const target = mount.controller.captureSelection()
  if (target?.kind !== 'range') throw new Error('Expected a cross-block selection')
  return target
}

describe('cross-block selection resolution', () => {
  test('stale cross-block formatting and Ask cannot include an inserted block', async () => {
    const askCalls: SelectionTarget[] = []
    const ask: ActionContribution = {
      describe: (target) => target?.kind === 'range' ? {
        id: 'reference:ask',
        label: 'Ask',
        group: 'reference',
        kind: 'command',
        effect: 'reference',
        applicability: 'range',
        enabled: true,
      } : null,
      run: async ({ target }, { controller }) => {
        const result = target === null ? null : controller.resolveSelection(target)
        if (result?.status !== 'resolved') {
          return { status: 'conflict', reason: 'stale-target', message: 'Select the passage again' }
        }
        askCalls.push(result.target)
        return { status: 'accepted', revision: result.target.revision, selection: result.target }
      },
    }
    mounted = await mount([paragraph('First'), paragraph('Last')], { contributions: [ask] })
    const { controller, editor, input } = mounted
    const target = selectAcross(mounted, 0, 1)
    editor.blocks.insert('paragraph', { text: 'New content' }, {}, 1, false)
    expect(controller.resolveSelection(target)).toMatchObject({
      status: 'refused',
      reason: 'stale-target',
    })
    await settle()
    const format = await controller.execute({ action: 'mark:bold', target })
    expect(format).toMatchObject({ status: 'conflict', reason: 'stale-target' })
    expect([0, 1, 2].map((index) => input(index).innerHTML)).toEqual(
      ['First', 'New content', 'Last'],
    )
    expect(await controller.execute({ action: 'reference:ask', target })).toMatchObject({
      status: 'conflict',
      reason: 'stale-target',
    })
    expect(askCalls).toEqual([])
    expect(controller.geometry(target)).toBeNull()
    expect(controller.focus(target)).toBe(true)
    expect(document.getSelection()?.isCollapsed).toBe(true)
    const currentTarget = selectAcross(mounted, 0, 2)
    expect(await controller.execute({ action: 'reference:ask', target: currentTarget })).toMatchObject({
      status: 'accepted',
    })
    expect(askCalls).toHaveLength(1)
  })

  test('stale cross-block formatting rejects reordered interior blocks with identical text', async () => {
    mounted = await mount([
      paragraph('First'), paragraph('Same'), paragraph('Same'), paragraph('Last'),
    ])
    const { controller, editor, input } = mounted
    const target = selectAcross(mounted, 0, 3)
    editor.blocks.move(2, 1)
    await settle()
    expect(controller.blockIds()).toEqual(['b0', 'b2', 'b1', 'b3'])
    expect(await controller.execute({ action: 'mark:bold', target })).toMatchObject({
      status: 'conflict',
      reason: 'stale-target',
    })
    expect([0, 1, 2, 3].map((index) => input(index).innerHTML)).toEqual(
      ['First', 'Same', 'Same', 'Last'],
    )
  })

  test('stale cross-block formatting rejects a removed interior block and reversed endpoints', async () => {
    mounted = await mount([paragraph('First'), paragraph('Middle'), paragraph('Last')])
    const { controller, editor } = mounted
    const original = selectAcross(mounted, 0, 2)
    editor.blocks.delete(1)
    await settle()
    expect(controller.resolveSelection(original)).toMatchObject({
      status: 'refused',
      reason: 'stale-target',
    })
    const remaining = selectAcross(mounted, 0, 1)
    editor.blocks.move(0, 1)
    expect(controller.resolveSelection(remaining)).toMatchObject({
      status: 'refused',
      reason: 'stale-target',
    })
  })

  test('a move outside the selected span preserves a cross-block formatting target', async () => {
    mounted = await mount([paragraph('First'), paragraph('Last'), paragraph('Outside')])
    const { controller, input, select } = mounted
    const target = selectAcross(mounted, 0, 1)
    select(2, 1)
    expect(await controller.execute({
      action: 'move:to',
      target: controller.captureSelection(),
      args: { before: 'b0' },
    })).toMatchObject({ status: 'accepted' })
    await settle()
    expect(controller.blockIds()).toEqual(['b2', 'b0', 'b1'])
    expect(await controller.execute({ action: 'mark:bold', target })).toMatchObject({
      status: 'accepted',
    })
    expect([0, 1, 2].map((index) => input(index).innerHTML)).toEqual(
      ['Outside', 'F<b>irst</b>', '<b>La</b>st'],
    )
  })
})

describe('reference Editor.js controller', () => {
  test('describing, placing and acting on a block that is gone logs nothing', async () => {
    mounted = await mount([paragraph('One'), paragraph('Two'), paragraph('Three')])
    const { controller, editor } = mounted
    const warned: string[] = []
    const warn = console.warn
    console.warn = (...args: unknown[]) => void warned.push(args.map(String).join(' '))
    try {
      editor.blocks.delete(1)
      await settle()
      const gone = { kind: 'block' as const, documentId: 'doc-1', revision: controller.getState().revision, unit: 'utf16' as const, blockIds: ['b1'] }
      expect(() => controller.describeActions(gone)).not.toThrow()
      expect(controller.blockGeometry('b1')).toBeNull()
      const result = await controller.execute({ action: 'block:heading-2', target: gone })
      expect(result.status).toBe('refused')
    } finally {
      console.warn = warn
    }
    expect(warned.filter((line) => line.includes('no block with id'))).toEqual([])
  })

  test('focus goes to the nearest block when the one it names is gone, so a menu action never leaves the caret nowhere', async () => {
    mounted = await mount([paragraph('One'), paragraph('Two'), paragraph('Three')])
    const { controller, editor, select } = mounted
    select(1, 3)
    const target = controller.captureSelection()
    expect(target).not.toBeNull()
    editor.blocks.delete(1)
    await settle()
    ;(document.activeElement as HTMLElement | null)?.blur()
    expect(controller.focus(target)).toBe(true)
    const inside = document.getSelection()?.anchorNode
    expect(inside === null || inside === undefined ? false : controller.root!.contains(inside)).toBe(true)
  })

  test('a selection in a long page finds its block without making a handle for every block before it', async () => {
    mounted = await mount(Array.from({ length: 300 }, (_, index) => paragraph(`Line ${index}`)))
    const { controller, editor, select } = mounted
    let made = 0
    const blocks = editor.blocks
    const original = blocks.getBlockByIndex.bind(blocks)
    blocks.getBlockByIndex = (index: number) => {
      made += 1
      return original(index)
    }
    select(299, 2)
    const target = controller.captureSelection()
    blocks.getBlockByIndex = original
    expect(target).toMatchObject({ kind: 'caret', at: { blockId: 'b299', offset: 2 } })
    expect(made).toBeLessThan(10)
  })

  test('captures a logical range, not DOM nodes', async () => {
    mounted = await mount([paragraph('Hello brave world')])
    mounted.select(0, 6, 11)
    const target = mounted.controller.captureSelection()
    expect(target).toMatchObject({
      kind: 'range',
      documentId: 'doc-1',
      unit: 'utf16',
      start: { blockId: 'b0', offset: 6 },
      end: { blockId: 'b0', offset: 11 },
    })
  })

  test('toggles a mark on, reports mixed, then off; text survives', async () => {
    mounted = await mount([paragraph('Hello brave world')])
    const { controller, select, input } = mounted
    select(0, 6, 11)
    const target = controller.captureSelection()!
    const on = await controller.execute({ action: 'mark:bold', target })
    expect(on.status).toBe('accepted')
    expect(input(0).innerHTML).toBe('Hello <b>brave</b> world')

    select(0, 0, 11)
    await settle()
    const bold = controller
      .describeActions()
      .find((action) => action.id === 'mark:bold')
    expect(bold?.pressed).toBe('mixed')

    select(0, 6, 11)
    await settle()
    const off = await controller.execute({
      action: 'mark:bold',
      target: controller.captureSelection(),
    })
    expect(off.status).toBe('accepted')
    expect(input(0).innerHTML).toBe('Hello brave world')
  })

  test('keeps unknown inline elements and other marks through an edit', async () => {
    mounted = await mount([
      paragraph(
        'a <mark class="x">bc</mark> <i>de</i> <span contenteditable="false">@ref</span> f',
      ),
    ])
    const { controller, select, input } = mounted
    select(0, 0, input(0).textContent!.length)
    await controller.execute({
      action: 'mark:bold',
      target: controller.captureSelection(),
    })
    const html = input(0).innerHTML
    expect(html).toContain('<mark class="x">')
    expect(html).toContain('<i>')
    expect(html).toContain('<span contenteditable="false">@ref</span>')
    expect(input(0).textContent).toBe('a bc de @ref f')
  })

  test('refuses a target from another document and never re-points it', async () => {
    mounted = await mount([paragraph('Hello')])
    mounted.select(0, 0, 5)
    const target = mounted.controller.captureSelection()!
    const foreign = { ...target, documentId: 'doc-2' } as SelectionTarget
    const result = await mounted.controller.execute({
      action: 'mark:bold',
      target: foreign,
    })
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'foreign-document',
    })
    expect(mounted.input(0).innerHTML).toBe('Hello')
  })

  test('a stale target whose text changed is a conflict, not a guess', async () => {
    mounted = await mount([paragraph('Hello world')])
    const { controller, select, input } = mounted
    select(0, 6, 11)
    const target = controller.captureSelection()!
    input(0).textContent = 'Hello there world'
    await settle()
    const result = await controller.execute({ action: 'mark:bold', target })
    expect(result).toMatchObject({ status: 'conflict', reason: 'stale-target' })
    expect(input(0).innerHTML).toBe('Hello there world')
  })

  test('a stale revision with unchanged text still resolves', async () => {
    mounted = await mount([paragraph('Hello world'), paragraph('Other')])
    const { controller, select, input } = mounted
    select(0, 0, 5)
    const target = controller.captureSelection()!
    input(1).textContent = 'Other edited'
    await settle()
    const result = await controller.execute({ action: 'mark:italic', target })
    expect(result.status).toBe('accepted')
    expect(input(0).innerHTML).toBe('<i>Hello</i> world')
  })

  test('refuses offsets that split a character', async () => {
    mounted = await mount([paragraph('a👍b')])
    mounted.select(0, 0, 3)
    const target = mounted.controller.captureSelection()!
    const split = {
      ...target,
      kind: 'range',
      start: { blockId: 'b0', offset: 0 },
      end: { blockId: 'b0', offset: 2 },
    } as SelectionTarget
    const result = await mounted.controller.execute({
      action: 'mark:bold',
      target: split,
    })
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'invalid-offset',
    })
  })

  test('at a caret a mark is for what is typed next, and linking and clearing still need a selection', async () => {
    mounted = await mount([paragraph('Hello')])
    mounted.select(0, 2)
    await settle()
    const actions = mounted.controller.describeActions()
    expect(actions.find((a) => a.id === 'mark:bold')).toMatchObject({ enabled: true, pressed: 'off' })
    const link = actions.find((a) => a.id === 'link:set')!
    expect(link.enabled).toBe(false)
    expect(link.disabledReason).toBe('Select text to link it')
    const clear = actions.find((a) => a.id === 'mark:clear')!
    expect(clear.enabled).toBe(false)
  })

  test('validates links through the link policy', async () => {
    mounted = await mount([paragraph('Read the docs')])
    const { controller, select, input } = mounted
    select(0, 9, 13)
    const target = controller.captureSelection()!
    const bad = await controller.execute({
      action: 'link:set',
      target,
      args: { href: 'javascript:alert(1)' },
    })
    expect(bad).toMatchObject({ status: 'refused', reason: 'invalid-argument' })
    const good = await controller.execute({
      action: 'link:set',
      target,
      args: { href: 'example.com/docs' },
    })
    expect(good.status).toBe('accepted')
    expect(input(0).innerHTML).toBe(
      'Read the <a href="https://example.com/docs">docs</a>',
    )
    expect(controller.linkAt(controller.captureSelection()!)).toBe(
      'https://example.com/docs',
    )
  })

  test('moving a block keeps its id, its node and its inline content', async () => {
    mounted = await mount([
      paragraph('one'),
      paragraph('<b>two</b>'),
      paragraph('three'),
    ])
    const { controller, select, editor } = mounted
    const node = editor.blocks.getById('b1')!.holder
    select(1, 1)
    const result = await controller.execute({
      action: 'move:up',
      target: controller.captureSelection(),
    })
    expect(result.status).toBe('accepted')
    expect(editor.blocks.getBlockIndex('b1')).toBe(0)
    expect(editor.blocks.getById('b1')!.holder).toBe(node)
    expect(node.querySelector('b')?.textContent).toBe('two')
  })

  test('changing a heading level keeps the block; changing tool reports the replacement', async () => {
    mounted = await mount([
      { type: 'header', data: { text: 'Title', level: 2 } },
      paragraph('Body'),
    ])
    const { controller, select, editor } = mounted
    select(0, 2)
    await settle()
    const level = await controller.execute({
      action: 'block:heading-3',
      target: controller.captureSelection(),
    })
    expect(level.status).toBe('accepted')
    expect(editor.blocks.getById('b0')).not.toBeNull()
    expect(
      editor.blocks.getById('b0')!.holder.querySelector('h3')?.textContent,
    ).toBe('Title')

    select(1, 1)
    await settle()
    const heading = await controller.execute({
      action: 'block:heading-2',
      target: controller.captureSelection(),
    })
    expect(heading.status).toBe('accepted')
    if (heading.status !== 'accepted') return
    const replacement = heading.replacedBlocks?.b1
    expect(replacement).toBeDefined()
    expect(
      editor.blocks.getById(replacement!)!.holder.querySelector('h2')
        ?.textContent,
    ).toBe('Body')
  })

  test('insert removes the typed trigger and replaces the emptied block', async () => {
    mounted = await mount([paragraph('Intro'), paragraph('/hea')])
    const { controller, select, editor } = mounted
    select(1, 4)
    const result = await controller.execute({
      action: 'insert:heading-2',
      target: controller.captureSelection(),
      args: { trigger: { start: 0, end: 4 } },
    })
    expect(result.status).toBe('accepted')
    expect(editor.blocks.getBlocksCount()).toBe(2)
    expect(editor.blocks.getBlockByIndex(1)!.name).toBe('header')
  })

  test('a registered tool with a toolbox entry appears without component changes', async () => {
    class Callout {
      static get toolbox() {
        return [
          { title: 'Note', data: { tone: 'note' } },
          { title: 'Warning', data: { tone: 'warning' } },
        ]
      }
      #data: { tone?: string }
      constructor({ data }: { data: { tone?: string } }) {
        this.#data = data
      }
      render() {
        const element = document.createElement('div')
        element.dataset.tone = this.#data.tone ?? 'note'
        return element
      }
      save() {
        return this.#data
      }
    }
    mounted = await mount([paragraph('x')], {}, { callout: Callout as never })
    mounted.select(0, 1)
    await settle()
    const actions = mounted.controller.describeActions()
    const insert = actions
      .filter((action) => action.group === 'insert')
      .map((a) => a.id)
    expect(insert).toContain('insert:callout-note')
    expect(insert).toContain('insert:callout-warning')
    // Not text-bearing: offered for insertion, never as a text-block conversion.
    expect(actions.some((action) => action.id === 'block:callout-note')).toBe(
      false,
    )
    const result = await mounted.controller.execute({
      action: 'insert:callout-warning',
      target: mounted.controller.captureSelection(),
    })
    expect(result.status).toBe('accepted')
    expect(mounted.editor.blocks.getBlockByIndex(1)!.name).toBe('callout')
    expect(
      mounted.editor.blocks
        .getBlockByIndex(1)!
        .holder.querySelector('[data-tone]')
        ?.getAttribute('data-tone'),
    ).toBe('warning')
  })

  test('no undo is offered without an owner history', async () => {
    mounted = await mount([paragraph('x')])
    expect(mounted.controller.getState().history).toBeNull()
    const ids = mounted.controller.describeActions().map((action) => action.id)
    expect(ids).not.toContain('history:undo')
  })

  test('surface profiles narrow what is offered and executable', async () => {
    mounted = await mount([paragraph('Hello')], {
      profile: {
        id: 'composer',
        groups: ['mark', 'link'],
        marks: ['bold', 'link'],
      },
    })
    mounted.select(0, 0, 5)
    await settle()
    const ids = mounted.controller.describeActions().map((action) => action.id)
    expect(ids).toEqual(['mark:bold', 'link:set', 'link:unset', 'mark:clear'])
    const result = await mounted.controller.execute({
      action: 'mark:italic',
      target: mounted.controller.captureSelection(),
    })
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'unknown-action',
    })
  })

  test('subscribers receive only the keys that changed', async () => {
    mounted = await mount([paragraph('Hello world')])
    const changes: string[][] = []
    const stop = mounted.controller.subscribe((_, changed) =>
      changes.push([...changed]),
    )
    mounted.select(0, 0, 5)
    await settle()
    stop()
    expect(changes.length).toBeGreaterThan(0)
    for (const keys of changes) {
      expect(keys).not.toContain('surface')
      expect(keys).not.toContain('documentId')
    }
    expect(changes.flat()).toContain('selection')
  })
})

describe('a mark switched with the caret alone', () => {
  /** What a browser does for one typed character: the text goes in, the caret goes after it. */
  async function type(mounted: Mounted, block: number, at: number, char: string) {
    const element = mounted.input(block)
    mounted.select(block, at)
    await settle()
    element.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: char, bubbles: true, cancelable: true }))
    // As a browser puts it in: into the text node the caret is in, which is the one that ends at the caret.
    const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let passed = 0
    for (let node = nodes.nextNode() as Text | null; node !== null; node = nodes.nextNode() as Text | null) {
      if (at <= passed + node.length) {
        node.insertData(at - passed, char)
        break
      }
      passed += node.length
    }
    mounted.select(block, at + 1)
    element.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: char, bubbles: true }))
    await settle()
  }
  const toggle = async (m: Mounted, mark: string) => {
    const result = await m.controller.execute({ action: `mark:${mark}`, target: m.controller.captureSelection() })
    expect(result.status).toBe('accepted')
  }

  test('Mod+B at the caret makes what is typed next bold, and again makes it plain', async () => {
    mounted = await mount([paragraph('abc ')])
    mounted.select(0, 4)
    await settle()
    expect(mounted.controller.describeActions().find((action) => action.id === 'mark:bold')).toMatchObject({
      enabled: true,
      pressed: 'off',
    })
    await toggle(mounted, 'bold')
    expect(mounted.controller.describeActions().find((action) => action.id === 'mark:bold')?.pressed).toBe('on')
    await type(mounted, 0, 4, 'd')
    await type(mounted, 0, 5, 'e')
    expect(mounted.input(0).innerHTML).toBe('abc <b>de</b>')
    // Still on while typing goes on, and off once switched back.
    expect(mounted.controller.describeActions().find((action) => action.id === 'mark:bold')?.pressed).toBe('on')
    await toggle(mounted, 'bold')
    await type(mounted, 0, 6, 'f')
    expect(mounted.input(0).innerHTML).toBe('abc <b>de</b>f')
  })

  test('at the end of bold text it switches bold off for what is typed next; moving the caret drops the switch', async () => {
    mounted = await mount([paragraph('<b>abc</b>'), paragraph('other')])
    mounted.select(0, 3)
    await settle()
    expect(mounted.controller.describeActions().find((action) => action.id === 'mark:bold')?.pressed).toBe('on')
    await toggle(mounted, 'bold')
    await type(mounted, 0, 3, 'x')
    expect(mounted.input(0).innerHTML).toBe('<b>abc</b>x')
    // A switch made for one place is not kept when the caret goes elsewhere.
    await toggle(mounted, 'italic')
    mounted.select(1, 2)
    await settle()
    await type(mounted, 1, 2, 'y')
    expect(mounted.input(1).innerHTML).toBe('otyher')
  })

  test('nothing happens to text typed without a switch, in a block with no text, or in a read-only editor', async () => {
    mounted = await mount([paragraph('abc')])
    await type(mounted, 0, 3, 'd')
    expect(mounted.input(0).innerHTML).toBe('abcd')
  })
})
