// SOURCING: bun:test, installFakeTheorem behind window.fetch (the Documents v2 create and the block
// registration), the native registration fixture, and @theorem/automerge-editorjs to read the page a
// create sent. A new note is written as blocks: built from blocks, imported from Markdown, or copied
// from a page block for block.
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  marksOf,
  outline,
  setMark,
} from '@theorem/automerge-editorjs'
import type { PageDocument, PageRoot } from '@theorem/automerge-editorjs'
import { installFakeTheorem } from '@/stories/fake-theorem'
import registrationJson from '../../../packages/document-engine/fixtures/blocks-registration.json'
import { copyNote, createNote, importNote, titledBlocks } from './notes'
import type { Note } from './notes'

interface Sent {
  title: string
  markdownProjection: string
  page: PageDocument
}

// The SDK sends to this origin; about:blank has none.
const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
beforeAll(() => page.setURL('http://localhost:3000'))
afterAll(() => page.setURL('about:blank'))

let restore: (() => void) | undefined
afterEach(() => {
  restore?.()
  restore = undefined
})

const fromBase64 = (value: string) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0))

function serve(): Sent[] {
  const sent: Sent[] = []
  restore = installFakeTheorem({
    'GET /api/chat/v1/bootstrap': () => ({ csrfToken: 'csrf', tenantId: 't' }),
    'GET /api/documents/v2/blocks': () => registrationJson,
    'POST /api/documents/v2/documents': async (_p, request) => {
      const { body } = (await request.json()) as {
        body: {
          title: string
          markdownProjection: string
          canonical: { bytesBase64: string }
        }
      }
      sent.push({
        title: body.title,
        markdownProjection: body.markdownProjection,
        page: A.load<PageRoot>(fromBase64(body.canonical.bytesBase64)),
      })
      return {
        document: {
          documentId: `doc:${sent.length}`,
          title: body.title,
          revision: { position: 1, contentDigest: 'sha256:1' },
          origin: { kind: 'user_authored' },
        },
      }
    },
  })
  return sent
}

/** The live blocks in reading order, with their depth: what a reader of the page sees. */
function read(page: PageDocument) {
  return outline(page).ordered.map(([id, depth]) => {
    const view = blockView(page, id)
    return {
      id,
      depth,
      kind: view.kind,
      text: view.text,
      attrs: view.attrs,
      unknownPayload: view.unknownPayload,
      marks: marksOf(page, id).map(({ name, value, start, end }) => ({
        name,
        value,
        start,
        end,
      })),
    }
  })
}

const shape = (page: PageDocument) =>
  read(page).map(({ id: _id, ...rest }) => rest)

test('a titled note is a heading and its first line, sent as blocks with no Markdown', async () => {
  const sent = serve()
  const note = await createNote(titledBlocks('Plan', 'First line'))
  expect(note.documentId).toBe('doc:1')
  expect(sent[0]!.title).toBe('Plan')
  expect(sent[0]!.markdownProjection).toBe('')
  expect(shape(sent[0]!.page)).toEqual([
    {
      depth: 0,
      kind: 'heading',
      text: 'Plan',
      attrs: { level: 1 },
      unknownPayload: null,
      marks: [],
    },
    {
      depth: 0,
      kind: 'paragraph',
      text: 'First line',
      attrs: {},
      unknownPayload: null,
      marks: [],
    },
  ])
})

test('a blank note is one empty paragraph, titled Untitled note', async () => {
  const sent = serve()
  await createNote()
  expect(sent[0]!.title).toBe('Untitled note')
  expect(shape(sent[0]!.page)).toEqual([
    {
      depth: 0,
      kind: 'paragraph',
      text: '',
      attrs: {},
      unknownPayload: null,
      marks: [],
    },
  ])
  // A title with nothing under it is the heading alone.
  expect(titledBlocks('Only', '  ')).toEqual([
    { kind: 'heading', text: 'Only', attrs: { level: 1 } },
  ])
})

test('Markdown from elsewhere is imported into blocks once, at the create', async () => {
  const sent = serve()
  await importNote('# Notes\n\nSome **bold** words.\n')
  expect(sent[0]!.title).toBe('Notes')
  expect(shape(sent[0]!.page)).toEqual([
    {
      depth: 0,
      kind: 'heading',
      text: 'Notes',
      attrs: { level: 1 },
      unknownPayload: null,
      marks: [],
    },
    {
      depth: 0,
      kind: 'paragraph',
      text: 'Some bold words.',
      attrs: {},
      unknownPayload: null,
      marks: [{ name: 'bold', value: true, start: 5, end: 9 }],
    },
  ])
})

/** A page note with a marked heading, a nested list item, a link and an unregistered block. */
function sourceNote(): Note {
  const page = A.change(createPage('source'), (doc) => {
    createBlock(
      doc,
      'h',
      { kind: 'heading', text: 'Call  ', attrs: { level: 2 } },
      null,
      { at: 'last' },
    )
    setMark(doc, 'h', 0, 6, 'bold', true, 'after')
    createBlock(
      doc,
      'l',
      { kind: 'list', text: 'parent', attrs: { style: 'unordered' } },
      null,
      { at: 'last' },
    )
    createBlock(doc, 'c', { kind: 'paragraph', text: 'child see docs' }, 'l', {
      at: 'last',
    })
    setMark(doc, 'c', 10, 14, 'link', 'https://example.com', 'none')
    createBlock(
      doc,
      'x',
      { kind: 'vendor.widget', unknownPayload: '{"a":1}' },
      null,
      { at: 'last' },
    )
    createBlock(doc, 'gone', { kind: 'paragraph', text: 'trashed' }, null, {
      at: 'last',
    })
    doc.blocks.gone!.trashedAt = new A.ImmutableString(
      '2026-12-16T00:00:00Z',
    )
  })
  return {
    documentId: 'doc:src',
    title: 'Call',
    markdown: '',
    savedMarkdown: '',
    revision: { position: 1, contentDigest: 'sha256:0' },
    canonical: A.save(page),
    documentKind: 'authored',
    editable: true,
    origin: { kind: 'user_authored' } as Note['origin'],
    retired: false,
  }
}

test('a copy holds the same blocks, marks and nesting under new ids, with no Markdown in between', async () => {
  const sent = serve()
  const source = sourceNote()
  await copyNote(source)
  const original = read(A.load<PageRoot>(source.canonical!))
  const copied = read(sent[0]!.page)
  expect(copied.map(({ id: _id, ...rest }) => rest)).toEqual(
    original.map(({ id: _id, ...rest }) => rest),
  )
  expect(copied.map((block) => block.text)).not.toContain('trashed')
  const ids = new Set(original.map((block) => block.id))
  expect(copied.some((block) => ids.has(block.id))).toBe(false)
  expect(sent[0]!.title).toBe('Call')
  expect(sent[0]!.markdownProjection).toBe('')
})

test('a duplicate names its title block a copy, keeping its marks inside the old text', async () => {
  const sent = serve()
  await copyNote(sourceNote(), ' copy')
  const [title] = read(sent[0]!.page)
  expect(title!.text).toBe('Call copy')
  expect(title!.marks).toEqual([
    { name: 'bold', value: true, start: 0, end: 4 },
  ])
  expect(sent[0]!.title).toBe('Call copy')

  // A page with no text at all gets an Untitled copy line in front.
  const blank = A.change(createPage('blank'), (doc) => {
    createBlock(doc, 'p', { kind: 'paragraph', text: '' }, null, { at: 'last' })
  })
  await copyNote({ ...sourceNote(), canonical: A.save(blank) }, ' copy')
  expect(read(sent[1]!.page).map((block) => block.text)).toEqual([
    'Untitled copy',
    '',
  ])
})

test('a legacy note is not copied block for block', async () => {
  serve()
  const legacy = { ...sourceNote(), canonical: new Uint8Array([1, 2, 3]) }
  await expect(copyNote(legacy)).rejects.toThrow('Only a page note')
})
