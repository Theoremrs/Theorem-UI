import { describe, expect, test } from 'bun:test'
import type {
  Active,
  ClientRect,
  DroppableContainer,
  UniqueIdentifier,
} from '@dnd-kit/core'
import type { NoteFolder } from '@/lib/theorem/note-folders'
import {
  INTO,
  SECTION,
  collide,
  draggedNote,
  dragNames,
  dropSteps,
  importMarkdownFiles,
  noteRowId,
  readMarkdownFile,
  stepToward,
} from './note-drop'
import { AGENTS_ITEM, START_LAYOUT, noteItem } from './note-sections'

const folder = (collectionId: string, parentId: string | null = null) =>
  ({ collectionId, name: collectionId, parentId }) satisfies NoteFolder

/** A note's loose row, as the panel hands it to a drop. */
const note = (documentId: string) => ({
  id: noteItem(documentId),
  documentId,
})

// Recipes holds Soups; the note doc:filed is in Recipes, doc:both is in Recipes
// and Soups (S4-4: a note holds as many memberships as it was given).
const filed = {
  folders: [folder('coll:recipes'), folder('coll:soups', 'coll:recipes')],
  foldersOf: new Map([
    ['doc:filed', ['coll:recipes']],
    ['doc:both', ['coll:recipes', 'coll:soups']],
  ]),
}

describe('noteRowId', () => {
  test('a loose note is the note, and each folder row is its own row', () => {
    expect(noteRowId('doc:1')).toBe(noteItem('doc:1'))
    expect(noteRowId('doc:1', 'coll:a')).not.toBe(noteRowId('doc:1', 'coll:b'))
    expect(noteRowId('doc:1', 'coll:a')).not.toBe(noteRowId('doc:1'))
  })

  test('the note a row opens is its data, not something decoded from its id', () => {
    expect(draggedNote({ documentId: 'doc:1' })).toBe('doc:1')
    expect(draggedNote({})).toBeUndefined()
    expect(draggedNote(undefined)).toBeUndefined()
    expect(draggedNote('doc:1')).toBeUndefined()
  })

  test('a row in a folder is announced by the note it opens', () => {
    const name = dragNames(START_LAYOUT, filed.folders, [
      { opens: 'doc:filed', title: 'Heron sightings' },
    ])
    expect(name(noteRowId('doc:filed', 'coll:soups'))).toBe(
      'the note Heron sightings',
    )
  })
})

describe('dropSteps', () => {
  test('nothing under the pointer does nothing', () => {
    expect(dropSteps(note('doc:loose'), null, filed)).toEqual([])
  })

  test('a section dropped on another takes its place', () => {
    expect(
      dropSteps({ id: `${SECTION}agents` }, `${SECTION}notes`, filed),
    ).toEqual([{ kind: 'move-section', section: 'agents', to: 'notes' }])
  })

  test('a section dropped on a folder stays where it was', () => {
    expect(
      dropSteps({ id: `${SECTION}agents` }, `${INTO}coll:recipes`, filed),
    ).toEqual([])
  })

  test('a loose note dropped on a folder joins it, adding nothing else', () => {
    expect(dropSteps(note('doc:loose'), `${INTO}coll:soups`, filed)).toEqual([
      { kind: 'member', documentId: 'doc:loose', into: 'coll:soups' },
    ])
  })

  test('a note dropped on a folder it is in stays', () => {
    expect(dropSteps(note('doc:filed'), `${INTO}coll:recipes`, filed)).toEqual(
      [],
    )
    expect(dropSteps(note('doc:both'), `${INTO}coll:soups`, filed)).toEqual([])
  })

  test('a note in another folder joins a second one beside it', () => {
    expect(dropSteps(note('doc:filed'), `${INTO}coll:soups`, filed)).toEqual([
      { kind: 'member', documentId: 'doc:filed', into: 'coll:soups' },
    ])
  })

  test('a folder dropped on another goes inside it', () => {
    expect(
      dropSteps({ id: 'folder:coll:recipes' }, `${INTO}coll:other`, filed),
    ).toEqual([{ kind: 'nest', folderId: 'coll:recipes', into: 'coll:other' }])
  })

  test('a folder dropped on a folder inside it stays', () => {
    expect(
      dropSteps({ id: 'folder:coll:recipes' }, `${INTO}coll:soups`, filed),
    ).toEqual([])
  })

  test('a loose note dropped on a section is placed there', () => {
    expect(dropSteps(note('doc:loose'), `${SECTION}folders`, filed)).toEqual([
      { kind: 'place', item: 'note:doc:loose', section: 'folders' },
    ])
  })

  test('a note in a folder dropped on a section has its filing moved out', () => {
    expect(dropSteps(note('doc:filed'), `${SECTION}folders`, filed)).toEqual([
      { kind: 'unfile', documentId: 'doc:filed' },
      { kind: 'place', item: 'note:doc:filed', section: 'folders' },
    ])
  })

  test('a note in two folders dropped on a section is moved out once', () => {
    expect(dropSteps(note('doc:both'), `${SECTION}notes`, filed)).toEqual([
      { kind: 'unfile', documentId: 'doc:both' },
      { kind: 'place', item: 'note:doc:both', section: 'notes' },
    ])
  })

  test('a folder inside another dropped on a section goes to the top level there', () => {
    expect(
      dropSteps({ id: 'folder:coll:soups' }, `${SECTION}notes`, filed),
    ).toEqual([
      { kind: 'nest', folderId: 'coll:soups', into: null },
      { kind: 'place', item: 'folder:coll:soups', section: 'notes' },
    ])
  })

  test("the agents' folder dropped on a section is placed there", () => {
    expect(dropSteps({ id: 'agents' }, `${SECTION}notes`, filed)).toEqual([
      { kind: 'place', item: 'agents', section: 'notes' },
    ])
  })

  test('something that is no row does nothing', () => {
    expect(dropSteps({ id: 'elsewhere' }, `${SECTION}notes`, filed)).toEqual([])
  })
})

describe('collide', () => {
  const rect = (top: number, height: number): ClientRect => ({
    top,
    height,
    bottom: top + height,
    left: 0,
    width: 200,
    right: 200,
  })
  // Two sections stacked; a folder row inside the first.
  const rects = new Map<UniqueIdentifier, ClientRect>([
    [`${SECTION}folders`, rect(0, 100)],
    [`${INTO}coll:recipes`, rect(20, 20)],
    [`${SECTION}notes`, rect(100, 100)],
  ])
  const container = (id: string): DroppableContainer => ({
    id,
    key: id,
    data: { current: undefined },
    disabled: false,
    node: { current: null },
    rect: { current: rects.get(id) ?? null },
  })
  const hits = (
    dragged: string,
    x: number,
    y: number,
    dragRect = rect(y, 10),
  ) => {
    const active: Active = {
      id: dragged,
      data: { current: undefined },
      rect: { current: { initial: null, translated: null } },
    }
    return collide({
      active,
      collisionRect: dragRect,
      droppableRects: rects,
      droppableContainers: [...rects.keys()].map((id) => container(String(id))),
      pointerCoordinates: { x, y },
    }).map((hit) => hit.id)
  }

  test('a keyboard drag, with no pointer, lands where the dragged row sits', () => {
    // The arrow keys centre the dragged row on the folder row.
    const keyboard = collide({
      active: {
        id: 'note:doc:1',
        data: { current: undefined },
        rect: { current: { initial: null, translated: null } },
      },
      collisionRect: rect(25, 10),
      droppableRects: rects,
      droppableContainers: [...rects.keys()].map((id) => container(String(id))),
      pointerCoordinates: null,
    }).map((hit) => hit.id)
    expect(keyboard).toEqual([`${INTO}coll:recipes`, `${SECTION}folders`])
  })

  test('a note over a folder goes into the folder before the section around it', () => {
    expect(hits('note:doc:1', 10, 30)).toEqual([
      `${INTO}coll:recipes`,
      `${SECTION}folders`,
    ])
  })

  test('the folder comes first even when the section is nearer the pointer', () => {
    // A folder row taller than the short section it overlaps.
    const tall = new Map<UniqueIdentifier, ClientRect>([
      [`${SECTION}folders`, rect(0, 40)],
      [`${INTO}coll:recipes`, rect(0, 400)],
    ])
    const active: Active = {
      id: 'note:doc:1',
      data: { current: undefined },
      rect: { current: { initial: null, translated: null } },
    }
    const ids = collide({
      active,
      collisionRect: rect(10, 10),
      droppableRects: tall,
      droppableContainers: [...tall.keys()].map((id) => container(String(id))),
      pointerCoordinates: { x: 10, y: 10 },
    }).map((hit) => hit.id)
    expect(ids).toEqual([`${INTO}coll:recipes`, `${SECTION}folders`])
  })

  test('a folder over a folder can go inside it', () => {
    expect(hits('folder:coll:soups', 10, 30)[0]).toBe(`${INTO}coll:recipes`)
  })

  test("the agents' folder only goes into a section", () => {
    expect(hits('agents', 10, 30)).toEqual([`${SECTION}folders`])
  })

  test('a section goes to the section nearest its middle, never a folder', () => {
    expect(hits(`${SECTION}notes`, 10, 30, rect(25, 10))[0]).toBe(
      `${SECTION}folders`,
    )
    expect(hits(`${SECTION}notes`, 10, 30, rect(25, 10))).not.toContain(
      `${INTO}coll:recipes`,
    )
  })
})

describe('dragNames', () => {
  const name = dragNames(START_LAYOUT, filed.folders, [
    { opens: 'doc:loose', title: 'Heron sightings' },
  ])

  test('names what is dragged and where it goes as the panel shows them', () => {
    expect(name(`${SECTION}notes`)).toBe('the Notes section')
    expect(name('folder:coll:soups')).toBe('the folder coll:soups')
    expect(name(`${INTO}coll:recipes`)).toBe('the folder coll:recipes')
    expect(name('note:doc:loose')).toBe('the note Heron sightings')
    expect(name(AGENTS_ITEM)).toBe('Agent notes')
  })

  test('something it cannot find is still called something', () => {
    expect(name('note:doc:gone')).toBe('the note')
  })
})

describe('stepToward', () => {
  const box = (top: number, height: number) => ({ top, height })
  // The Folders section with a folder row in it, then the Notes section.
  const places = [
    { id: `${SECTION}folders`, rect: box(0, 100) },
    { id: `${INTO}coll:recipes`, rect: box(20, 20) },
    { id: `${SECTION}notes`, rect: box(100, 100) },
  ]

  test('up moves the dragged row onto the nearest place above its middle', () => {
    expect(stepToward('ArrowUp', box(150, 10), places)).toBe(50 - 155)
  })

  test('pressed again from there, it reaches the folder row', () => {
    expect(stepToward('ArrowUp', box(45, 10), places)).toBe(30 - 50)
  })

  test('down goes the other way, and the end of the list goes nowhere', () => {
    // From the folder row it leaves the Folders section it is in for Notes.
    expect(stepToward('ArrowDown', box(25, 10), places)).toBe(150 - 30)
    expect(stepToward('ArrowDown', box(145, 10), places)).toBeUndefined()
  })

  test('other keys do not move it', () => {
    expect(stepToward('ArrowLeft', box(150, 10), places)).toBeUndefined()
  })
})

describe('dropped Markdown files', () => {
  test('frontmatter stays at the head and is read as properties', () => {
    const file = readMarkdownFile(
      'trip.md',
      '---\ntitle: Lisbon\ntags: [travel]\n---\nBody text.\n',
    )
    expect(file.title).toBe('Lisbon')
    expect(file.properties).toEqual({ title: 'Lisbon', tags: ['travel'] })
    expect(file.markdown).toBe(
      '---\ntitle: Lisbon\ntags: [travel]\n---\n# Lisbon\n\nBody text.\n',
    )
  })

  test('a file with its own heading is kept as written; one with none is named for its file', () => {
    expect(readMarkdownFile('a.md', '# Mine\n\ntext').markdown).toBe(
      '# Mine\n\ntext',
    )
    expect(readMarkdownFile('Loose thought.md', 'text').markdown).toBe(
      '# Loose thought\n\ntext',
    )
  })

  test('three files make three notes, each with its frontmatter', async () => {
    const files = ['a', 'b', 'c'].map(
      (n) => new File([`---\nkind: ${n}\n---\n# ${n}\n`], `${n}.md`),
    )
    const made: string[] = []
    const notes = await importMarkdownFiles(files, async (markdown) => {
      made.push(markdown)
      return made.length
    })
    expect(notes).toEqual([1, 2, 3])
    expect(made.map((m) => m.split('\n')[1])).toEqual([
      'kind: a',
      'kind: b',
      'kind: c',
    ])
  })
})
