// Sliced views of a page: durable CRDT-grounded section and block slices (`PageSliceSpec`) over `PageSession`,
// exercising same-session edits, rename + remount with duplicate headings, split/Enter + reload from saved
// bytes, and concurrent Automerge replicas without losing edits or retargeting/trashing neighboring blocks.
import { afterEach, describe, expect, test } from 'bun:test'
import EditorJS from '@editorjs/editorjs'
import { readFileSync } from 'node:fs'
import { mountPage } from '../src/binding.ts'
import type { EditorFactory, PageBinding } from '../src/binding.ts'
import { blockView, createPage, loadPage, outline } from '../src/page.ts'
import { PageSession } from '../src/session.ts'
import { sectionBlocks, subtreeBlocks } from '../src/slice.ts'

const bytes = new Uint8Array(
  readFileSync(new URL('./fixtures/rust-page.am', import.meta.url)),
)

const bindings: PageBinding[] = []
afterEach(() => {
  while (bindings.length > 0) bindings.pop()?.destroy()
  document.body.innerHTML = ''
})

const contentOf = (holder: HTMLElement, id: string) =>
  holder.querySelector<HTMLElement>(
    `.ce-block[data-id="${id}"] [contenteditable="true"]`,
  )

const shownIds = (holder: HTMLElement): string[] =>
  [...holder.querySelectorAll<HTMLElement>('.ce-block[data-id]')].map(
    (el) => el.dataset.id!,
  )

function seedDuplicateHeadings(): PageSession {
  const session = new PageSession(createPage('seed'))
  session.createBlock(
    'intro',
    { kind: 'paragraph', text: 'Before sections' },
    null,
    { at: 'last' },
  )
  session.createBlock(
    'h-setup-1',
    { kind: 'heading', text: 'Setup', attrs: { level: 2 } },
    null,
    { at: 'last' },
  )
  session.createBlock(
    'p-setup-1',
    { kind: 'paragraph', text: 'First setup body' },
    null,
    { at: 'last' },
  )
  session.createBlock(
    'h-setup-2',
    { kind: 'heading', text: 'Setup', attrs: { level: 2 } },
    null,
    { at: 'last' },
  )
  session.createBlock(
    'p-setup-2',
    { kind: 'paragraph', text: 'Second setup body' },
    null,
    { at: 'last' },
  )
  session.createBlock(
    'h-usage',
    { kind: 'heading', text: 'Usage', attrs: { level: 2 } },
    null,
    { at: 'last' },
  )
  session.createBlock(
    'p-usage',
    { kind: 'paragraph', text: 'Usage body' },
    null,
    { at: 'last' },
  )
  return session
}

describe('sliced page views — same-session and reload durability', () => {
  test('renders only the slice, edits original block IDs, and never trashes blocks outside the slice', async () => {
    const session = new PageSession(loadPage(bytes, 'person'))
    const allBefore = outline(session.doc).ordered.map(([id]) => id)
    expect(allBefore.length).toBeGreaterThan(2)

    const holder = document.createElement('div')
    document.body.append(holder)
    const binding = await mountPage({
      session,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      slice: { kind: 'block', blockId: 'b' },
    })
    bindings.push(binding)

    // 'b' and its child 'c' are in `subtreeBlocks`; 'a', 'h', 'u' are outside it.
    expect(shownIds(holder)).toEqual(['b', 'c'])
    expect(subtreeBlocks(session.doc, 'b')).toEqual(['b', 'c'])

    const el = contentOf(holder, 'b')!
    el.innerHTML = 'edited in slice'
    binding.flush()

    expect(blockView(session.doc, 'b').text).toBe('edited in slice')
    expect(outline(session.doc).ordered.map(([id]) => id)).toEqual(allBefore)
    for (const id of allBefore) {
      expect(blockView(session.doc, id).trashed).toBe(false)
    }
  })

  test('rename + remount with a duplicate heading keeps targeting the bound headingBlockId and never retargets the duplicate', async () => {
    const session = seedDuplicateHeadings()

    // First mount: target `h-setup-1` while duplicate `h-setup-2` ("Setup") also exists.
    const holder1 = document.createElement('div')
    document.body.append(holder1)
    const mount1 = await mountPage({
      session,
      holder: holder1,
      EditorJS: EditorJS as unknown as EditorFactory,
      slice: { kind: 'section', headingBlockId: 'h-setup-1' },
    })
    bindings.push(mount1)

    expect(shownIds(holder1)).toEqual(['h-setup-1', 'p-setup-1'])

    // Rename `h-setup-1` ("Setup" -> "Installation") AND also test renaming TO a duplicate ("Usage").
    contentOf(holder1, 'h-setup-1')!.innerHTML = 'Usage'
    contentOf(holder1, 'p-setup-1')!.innerHTML = 'Updated first setup'
    mount1.flush()
    mount1.destroy()
    bindings.pop()
    holder1.remove()

    expect(blockView(session.doc, 'h-setup-1').text).toBe('Usage')
    expect(blockView(session.doc, 'h-setup-2').text).toBe('Setup')
    expect(blockView(session.doc, 'p-setup-2').text).toBe('Second setup body')
    expect(blockView(session.doc, 'h-usage').text).toBe('Usage')

    // Remount in same session AND reload from saved bytes into a fresh session:
    // neither mount retargets `h-setup-2` ("Setup") or `h-usage` ("Usage").
    const holder2 = document.createElement('div')
    document.body.append(holder2)
    const mount2 = await mountPage({
      session,
      holder: holder2,
      EditorJS: EditorJS as unknown as EditorFactory,
      slice: { kind: 'section', headingBlockId: 'h-setup-1' },
    })
    bindings.push(mount2)
    expect(shownIds(holder2)).toEqual(['h-setup-1', 'p-setup-1'])
    expect(contentOf(holder2, 'h-setup-1')?.textContent).toBe('Usage')
    expect(contentOf(holder2, 'p-setup-1')?.textContent).toBe(
      'Updated first setup',
    )

    const reloaded = new PageSession(loadPage(session.save(), 'reloaded-actor'))
    const holder3 = document.createElement('div')
    document.body.append(holder3)
    const mount3 = await mountPage({
      session: reloaded,
      holder: holder3,
      EditorJS: EditorJS as unknown as EditorFactory,
      slice: { kind: 'section', headingBlockId: 'h-setup-1' },
    })
    bindings.push(mount3)
    expect(shownIds(holder3)).toEqual(['h-setup-1', 'p-setup-1'])
    expect(blockView(reloaded.doc, 'p-setup-2').text).toBe('Second setup body')
    expect(blockView(reloaded.doc, 'p-usage').text).toBe('Usage body')
  })

  test('split / block insertion in a section slice survives full reload without any mount-local Set', async () => {
    const session = seedDuplicateHeadings()
    const holder = document.createElement('div')
    document.body.append(holder)
    const sliced = await mountPage({
      session,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      slice: { kind: 'section', headingBlockId: 'h-setup-1' },
    })
    bindings.push(sliced)

    // Simulate Editor.js splitting `p-setup-1` on Enter into `p-setup-1` ("First") + `p-setup-1-tail` ("setup body").
    contentOf(holder, 'p-setup-1')!.innerHTML = 'First'
    sliced.editor.blocks.insert(
      'paragraph',
      { text: 'setup body + line 2' },
      undefined,
      2,
      false,
      false,
      'p-setup-1-tail',
    )
    sliced.flush()

    expect(sectionBlocks(session.doc, 'h-setup-1')).toEqual([
      'h-setup-1',
      'p-setup-1',
      'p-setup-1-tail',
    ])

    // Save bytes and reload into a brand-new PageSession + brand-new mountPage:
    const saved = session.save()
    sliced.destroy()
    bindings.pop()
    holder.remove()

    const reloaded = new PageSession(loadPage(saved, 'after-reload'))
    const reloadedHolder = document.createElement('div')
    document.body.append(reloadedHolder)
    const reloadedMount = await mountPage({
      session: reloaded,
      holder: reloadedHolder,
      EditorJS: EditorJS as unknown as EditorFactory,
      slice: { kind: 'section', headingBlockId: 'h-setup-1' },
    })
    bindings.push(reloadedMount)

    expect(shownIds(reloadedHolder)).toEqual([
      'h-setup-1',
      'p-setup-1',
      'p-setup-1-tail',
    ])
    expect(contentOf(reloadedHolder, 'p-setup-1')?.textContent).toBe('First')
    expect(contentOf(reloadedHolder, 'p-setup-1-tail')?.textContent).toBe(
      'setup body + line 2',
    )
    // Neighboring sections before and after remain completely intact.
    expect(blockView(reloaded.doc, 'intro').text).toBe('Before sections')
    expect(blockView(reloaded.doc, 'h-setup-2').text).toBe('Setup')
    expect(blockView(reloaded.doc, 'p-setup-2').text).toBe('Second setup body')
    expect(blockView(reloaded.doc, 'p-usage').text).toBe('Usage body')
  })

  test('Enter inside a single-block (#^blockId) slice writes an inline newline on that blockId and survives reload', async () => {
    const session = seedDuplicateHeadings()
    const holder = document.createElement('div')
    document.body.append(holder)
    const sliced = await mountPage({
      session,
      holder,
      EditorJS: EditorJS as unknown as EditorFactory,
      slice: { kind: 'block', blockId: 'p-setup-1' },
    })
    bindings.push(sliced)

    expect(shownIds(holder)).toEqual(['p-setup-1'])
    // Put caret after "First" (offset 5 in "First setup body") and press Enter.
    expect(sliced.setCaret('p-setup-1', 5)).toBe(true)
    const el = contentOf(holder, 'p-setup-1')!
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    el.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    sliced.flush()

    expect(blockView(session.doc, 'p-setup-1').text).toBe(
      'First\n setup body',
    )
    // No unreferenced sibling block was created in the document.
    expect(outline(session.doc).ordered.map(([id]) => id)).toEqual([
      'intro',
      'h-setup-1',
      'p-setup-1',
      'h-setup-2',
      'p-setup-2',
      'h-usage',
      'p-usage',
    ])

    // Reload from saved bytes: the newline and trailing text remain in `p-setup-1`.
    const reloaded = new PageSession(loadPage(session.save(), 'reloaded-block'))
    const reloadedHolder = document.createElement('div')
    document.body.append(reloadedHolder)
    const reloadedMount = await mountPage({
      session: reloaded,
      holder: reloadedHolder,
      EditorJS: EditorJS as unknown as EditorFactory,
      slice: { kind: 'block', blockId: 'p-setup-1' },
    })
    bindings.push(reloadedMount)
    expect(shownIds(reloadedHolder)).toEqual(['p-setup-1'])
    expect(blockView(reloaded.doc, 'p-setup-1').text).toBe(
      'First\n setup body',
    )
  })
})

describe('sliced page views — concurrent Automerge replicas', () => {
  test('concurrent edits between a sliced replica and a full-page replica converge without losing split blocks or neighbors', async () => {
    const baseBytes = seedDuplicateHeadings().save()
    const replicaA = new PageSession(loadPage(baseBytes, 'actor-a'))
    const replicaB = new PageSession(loadPage(baseBytes, 'actor-b'))
    const headsA = replicaA.heads()
    const headsB = replicaB.heads()

    const holderA = document.createElement('div')
    const holderB = document.createElement('div')
    document.body.append(holderA, holderB)

    // Replica A mounts ONLY the `h-setup-1` section slice; Replica B mounts the full page.
    const sliceA = await mountPage({
      session: replicaA,
      holder: holderA,
      EditorJS: EditorJS as unknown as EditorFactory,
      slice: { kind: 'section', headingBlockId: 'h-setup-1' },
    })
    const fullB = await mountPage({
      session: replicaB,
      holder: holderB,
      EditorJS: EditorJS as unknown as EditorFactory,
    })
    bindings.push(sliceA, fullB)

    // Replica A splits/inserts a block inside `h-setup-1` and renames `h-setup-1` -> "Setup (A)".
    contentOf(holderA, 'h-setup-1')!.innerHTML = 'Setup (A)'
    sliceA.editor.blocks.insert(
      'paragraph',
      { text: 'Added on replica A' },
      undefined,
      2,
      false,
      false,
      'p-from-a',
    )
    sliceA.flush()

    // Concurrently (before syncing!), Replica B edits `p-setup-2` (outside A's slice) AND appends to `p-setup-1` (inside A's slice).
    contentOf(holderB, 'p-setup-2')!.innerHTML = 'Edited on replica B'
    contentOf(holderB, 'p-setup-1')!.innerHTML = 'First setup body (B)'
    fullB.flush()

    // Exchange incremental CRDT changes both ways (`exportSince` / `importRemote`).
    const deltaA = replicaA.exportSince(headsA)
    const deltaB = replicaB.exportSince(headsB)
    replicaA.importRemote(deltaB)
    replicaB.importRemote(deltaA)

    // Both replicas converge to the exact same outline, section membership, and block texts.
    expect(outline(replicaA.doc).ordered).toEqual(outline(replicaB.doc).ordered)
    expect(sectionBlocks(replicaA.doc, 'h-setup-1')).toEqual([
      'h-setup-1',
      'p-setup-1',
      'p-from-a',
    ])
    expect(sectionBlocks(replicaB.doc, 'h-setup-1')).toEqual([
      'h-setup-1',
      'p-setup-1',
      'p-from-a',
    ])
    expect(shownIds(holderA)).toEqual(['h-setup-1', 'p-setup-1', 'p-from-a'])
    expect(blockView(replicaA.doc, 'h-setup-1').text).toBe('Setup (A)')
    expect(blockView(replicaB.doc, 'h-setup-1').text).toBe('Setup (A)')
    expect(blockView(replicaA.doc, 'p-setup-1').text).toBe(
      'First setup body (B)',
    )
    expect(blockView(replicaB.doc, 'p-from-a').text).toBe('Added on replica A')
    expect(blockView(replicaA.doc, 'p-setup-2').text).toBe(
      'Edited on replica B',
    )
    expect(blockView(replicaB.doc, 'p-setup-2').text).toBe(
      'Edited on replica B',
    )
  })
})
