// Blocks the person removes in Editor.js (Backspace, Delete, Cut, a letter typed over a selection of blocks) go, and the
// blocks nested in one of them that they did not remove stay: a parked block takes everything nested in it, so the binding
// hands what is left to the place the removed block held, at its own depth and in order, before it parks the block.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { createPage, blockView, outline } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

let mounted: PageBinding | undefined
afterEach(() => {
  mounted?.destroy()
  mounted = undefined
  document.body.innerHTML = ''
})

function family() {
  const session = new PageSession(createPage('person'))
  const make = (id: string, text: string, parent: string | null = null) =>
    session.createBlock(id, { kind: 'paragraph', text }, parent, { at: 'last' })
  make('A', 'alpha'); make('P', 'parent'); make('C1', 'c1', 'P'); make('C2', 'child two', 'P'); make('C3', 'c3 unselected', 'P'); make('G', 'grand', 'C3'); make('Z', 'zed')
  session.closeGroup()
  return session
}
const shown = (session: PageSession) =>
  outline(session.doc).ordered
    .filter(([id]) => !blockView(session.doc, id).trashed)
    .map(([id, depth]) => `${'  '.repeat(depth)}${blockView(session.doc, id).text}`)

async function removeRows(session: PageSession, ids: string[]) {
  const holder = document.createElement('div')
  document.body.append(holder)
  mounted = await mountPage({ session, holder, EditorJS: EditorJS as unknown as EditorFactory })
  const order = [...holder.querySelectorAll<HTMLElement>('.ce-block')].map((el) => el.dataset.id)
  // Highest row first, so the indexes still name the blocks.
  for (const index of ids.map((id) => order.indexOf(id)).sort((a, b) => b - a)) mounted.editor.blocks.delete(index)
  mounted.flush()
}

describe('blocks removed in the editor', () => {
  test('a selection ending inside a parent leaves the parent’s other children where they were, visible', async () => {
    const session = family()
    await removeRows(session, ['A', 'P', 'C1', 'C2'])
    expect(shown(session)).toEqual(['c3 unselected', '  grand', 'zed'])
    expect(session.undo()).toBe(true)
    expect(shown(session)).toEqual(['alpha', 'parent', '  c1', '  child two', '  c3 unselected', '    grand', 'zed'])
  })

  test('removing only a parent leaves its children, in order, at its own depth', async () => {
    const session = family()
    await removeRows(session, ['P'])
    expect(shown(session)).toEqual(['alpha', 'c1', 'child two', 'c3 unselected', '  grand', 'zed'])
  })

  test('a parent and its grandparent-level sibling removed together leave every unselected block visible once', async () => {
    const session = family()
    await removeRows(session, ['P', 'C3'])
    expect(shown(session)).toEqual(['alpha', 'c1', 'child two', 'grand', 'zed'])
  })
})
