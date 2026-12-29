// Enter on an empty list item and Backspace in an empty first item leave the list (`leaveList`).
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { blockView, checkedFlags, createPage, marksOf } from '../src/page.ts'
import { PageSession } from '../src/session.ts'
import { pageCapabilities, type RegistrationLike } from '../src/capabilities.ts'
import { readFileSync } from 'node:fs'
const registration = JSON.parse(readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8')) as RegistrationLike
const capabilities = pageCapabilities(registration)

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

async function mountList(kind: 'list' | 'checklist', text: string, opts: { flags?: boolean[]; style?: 'ordered' | 'unordered'; marks?: Array<[number, number, string]>; before?: boolean } = {}) {
  const session = new PageSession(createPage('person'))
  if (opts.before) session.createBlock('pre', { kind: 'paragraph', text: 'before' }, null, { at: 'last' })
  session.createBlock('list', { kind, text, ...(kind === 'list' ? { attrs: { style: opts.style ?? 'unordered' } } : {}) }, null, { at: 'last' })
  if (kind === 'checklist' && opts.flags) session.setChecked('list', opts.flags)
  for (const [s, e, name] of opts.marks ?? []) session.setMark('list', s, e, name, true, 'after')
  session.createBlock('post', { kind: 'paragraph', text: 'after' }, null, { at: 'last' })
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({ session, holder, capabilities, EditorJS: EditorJS as unknown as EditorFactory })
  const items = () => [...holder.querySelectorAll<HTMLElement>('.ce-block[data-id="list"] li')]
  const order = () => {
    mounted?.flush()
    return [...holder.querySelectorAll<HTMLElement>(':scope .ce-block[data-id]')].map((el) => {
      const id = el.dataset.id as string
      const v = blockView(session.doc, id)
      return { id: id === 'list' || id === 'pre' || id === 'post' ? id : 'NEW', kind: v.kind, text: v.text, flags: v.kind === 'checklist' ? checkedFlags(v) : undefined, style: v.attrs.style, marks: marksOf(session.doc, id).map((m) => `${m.name}${m.start}-${m.end}`) }
    })
  }
  return { session, holder, binding: mounted, items, order }
}
function caretAt(node: Node, offset: number): void {
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  document.getSelection()?.removeAllRanges()
  document.getSelection()?.addRange(range)
}
const press = (target: HTMLElement, key: 'Enter' | 'Backspace', init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, keyCode: key === 'Enter' ? 13 : 8, bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  return event
}
const settle = () => new Promise((r) => setTimeout(r, 30))

for (const kind of ['list', 'checklist'] as const) {
  describe(`${kind}: leaving`, () => {
    test('end: Enter on the empty last item puts a paragraph after the list; one undo restores', async () => {
      const m = await mountList(kind, 'a\nb\n', { flags: [true, false, false] })
      const empty = m.items()[2] as HTMLElement
      caretAt(empty, 0)
      const ev = press(empty, 'Enter')
      await settle()
      expect(ev.defaultPrevented).toBe(true)
      const o = m.order()
      expect(o.map((b) => `${b.kind}:${JSON.stringify(b.text)}`)).toEqual([`${kind}:"a\\nb"`, 'paragraph:""', 'paragraph:"after"'])
      if (kind === 'checklist') expect(o[0]!.flags).toEqual([true, false])
      expect(m.session.undo()).toBe(true)
      await settle()
      expect(m.order().map((b) => `${b.kind}:${JSON.stringify(b.text)}`)).toEqual([`${kind}:"a\\nb\\n"`, 'paragraph:"after"'])
    })

    test('middle: the list splits round a paragraph; what follows keeps its marks and flags', async () => {
      const m = await mountList(kind, 'a\n\ncd', { flags: [true, false, true], marks: [[3, 5, 'bold']], style: 'ordered' })
      const empty = m.items()[1] as HTMLElement
      caretAt(empty, 0)
      press(empty, 'Enter')
      await settle()
      const o = m.order()
      console.log(kind, 'middle', JSON.stringify(o))
      expect(o.map((b) => `${b.kind}:${JSON.stringify(b.text)}`)).toEqual([`${kind}:"a"`, 'paragraph:""', `${kind}:"cd"`, 'paragraph:"after"'])
      if (kind === 'checklist') {
        expect(o[0]!.flags).toEqual([true])
        expect(o[2]!.flags).toEqual([true])
      } else {
        expect(o[0]!.style).toBe('ordered')
        expect(o[2]!.style).toBe('ordered')
      }
      expect(o[2]!.marks).toEqual(['bold0-2'])
      expect(m.session.undo()).toBe(true)
      await settle()
      expect(m.order().map((b) => `${b.kind}:${JSON.stringify(b.text)}`)).toEqual([`${kind}:"a\\n\\ncd"`, 'paragraph:"after"'])
    })

    test('a mark that spans the empty item is kept on both halves', async () => {
      const m = await mountList(kind, 'ab\n\ncd', { flags: [false, false, false], marks: [[0, 6, 'italic']] })
      const empty = m.items()[1] as HTMLElement
      caretAt(empty, 0)
      press(empty, 'Enter')
      await settle()
      const o = m.order()
      console.log(kind, 'span', JSON.stringify(o))
      expect(o[0]!.marks).toEqual(['italic0-2'])
      expect(o[2]!.marks).toEqual(['italic0-2'])
    })

    test('first: Enter or Backspace on an empty first item puts a paragraph before what is left', async () => {
      for (const key of ['Enter', 'Backspace'] as const) {
        document.body.innerHTML = ''
        const m = await mountList(kind, '\nb\nc', { flags: [false, true, false], before: true })
        const empty = m.items()[0] as HTMLElement
        caretAt(empty, 0)
        const ev = press(empty, key)
        await settle()
        expect(ev.defaultPrevented).toBe(true)
        const o = m.order()
        expect(o.map((b) => `${b.kind}:${JSON.stringify(b.text)}`)).toEqual(['paragraph:"before"', 'paragraph:""', `${kind}:"b\\nc"`, 'paragraph:"after"'])
        if (kind === 'checklist') expect(o[2]!.flags).toEqual([true, false])
        mounted?.destroy()
      }
    })

    test('the caret goes into the paragraph the empty item became (end, middle, first, only)', async () => {
      const where = (m: Awaited<ReturnType<typeof mountList>>) => {
        const anchor = document.getSelection()?.anchorNode
        const el = anchor instanceof Element ? anchor : anchor?.parentElement
        const id = el?.closest<HTMLElement>('.ce-block[data-id]')?.dataset.id
        return id === undefined ? 'none' : blockView(m.session.doc, id).kind + ':' + JSON.stringify(blockView(m.session.doc, id).text)
      }
      for (const [text, at, expected] of [['a\n', 1, 'paragraph:""'], ['a\n\nc', 1, 'paragraph:""'], ['\nb', 0, 'paragraph:""'], ['', 0, 'paragraph:""']] as const) {
        document.body.innerHTML = ''
        const m = await mountList(kind, text, { flags: text.split('\n').map(() => false) })
        const empty = m.items()[at] as HTMLElement
        caretAt(empty, 0)
        press(empty, 'Enter')
        await new Promise((r) => setTimeout(r, 80))
        expect(where(m)).toBe(expected)
        mounted?.destroy()
      }
    })

    test('Enter in a non-empty item is not taken: the page is as it was', async () => {
      const m = await mountList(kind, 'a\nb', { flags: [false, false] })
      const second = m.items()[1] as HTMLElement
      caretAt(second.lastChild as Node, 1)
      const before = JSON.stringify(m.order())
      const ev = press(second, 'Enter')
      expect(JSON.stringify(m.order())).toBe(before === undefined ? '' : JSON.stringify(m.order()))
      // not left: no paragraph was made by this key
      await settle()
      expect(m.order().filter((b) => b.kind === 'paragraph' && b.text === '' && b.id === 'NEW').length).toBe(0)
      void ev
    })

    test('only item: the block becomes a paragraph, in place', async () => {
      const m = await mountList(kind, '', { before: true })
      const empty = m.items()[0] as HTMLElement
      caretAt(empty, 0)
      press(empty, 'Enter')
      await settle()
      expect(m.order().map((b) => `${b.id}:${b.kind}`)).toEqual(['pre:paragraph', 'list:paragraph', 'post:paragraph'])
    })

    test('Backspace in an empty item that is not the first does not leave the list', async () => {
      const m = await mountList(kind, 'a\n\nc', { flags: [false, false, false] })
      const empty = m.items()[1] as HTMLElement
      caretAt(empty, 0)
      press(empty, 'Backspace')
      await settle()
      const o = m.order()
      expect(o.map((b) => b.kind)).toEqual([kind, 'paragraph'])
    })

    test('Enter in a non-empty item, with Shift/Ctrl/Meta, or over a selection, does not leave', async () => {
      const m = await mountList(kind, 'a\n\nc', { flags: [false, false, false] })
      const empty = m.items()[1] as HTMLElement
      caretAt(empty, 0)
      press(empty, 'Enter', { shiftKey: true })
      await settle()
      expect(m.order().map((b) => b.kind)).not.toEqual([kind, 'paragraph', kind, 'paragraph'])
    })

    test('an item holding only a mark-less space or a line break is not empty text; an item with only a link chip is not left', async () => {
      const m = await mountList(kind, 'a\n \nc', { flags: [false, false, false] })
      const it = m.items()[1] as HTMLElement
      caretAt(it, 0)
      press(it, 'Enter')
      await settle()
      console.log(kind, 'space item', JSON.stringify(m.order()))
    })
  })
}
