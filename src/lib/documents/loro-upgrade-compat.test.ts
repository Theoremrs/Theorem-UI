// SOURCING: bun:test over the captured fixtures in
// docs/plans/document-engine-v2/fixtures/js-1.16.4 — documents loro-crdt 1.16.4
// wrote through the app's own writers — read through the app's own readers:
// lib/theorem/note-canonical, lib/blocks/state's StateReplica and
// lib/server/desktop/blocks/state-document, and @theorem/document-engine's
// canonical outline for the canonical block schema.
//
// Contract: DE2 TR-L02 (JS side). The upgraded loro-crdt must open documents an
// earlier version wrote without changing content, block identities, marks or
// reference payloads. A failure here is the finding; regenerate a capture only
// with a recorded reason.
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import { canonicalOutline } from '@theorem/document-engine'
import type { BlockOutline } from '@theorem/document-engine'
import {
  isEditableNote,
  noteMarkdown,
  reviseNote,
} from '@/lib/theorem/note-canonical'

const FIXTURES = new URL(
  '../../../docs/plans/document-engine-v2/fixtures/js-1.16.4/',
  import.meta.url,
)

const bytes = async (relative: string): Promise<Uint8Array> =>
  new Uint8Array(await Bun.file(new URL(relative, FIXTURES)).arrayBuffer())

const json = async <T>(relative: string): Promise<T> =>
  (await Bun.file(new URL(relative, FIXTURES)).json()) as T

type Manifest = {
  loroCrdt: string
  files: Array<{ path: string; bytes: number; sha256: string }>
}

/** The six incremental updates of the block sequence, in the order they were made. */
const UPDATES = [
  '01-text-insert',
  '02-mark',
  '03-attribute',
  '04-move',
  '05-text-delete',
  '06-unmark',
]

/** What document.editorjs.json says one block is (theorem-doc-session's export). */
type EditorJsBlock = {
  id: string
  type: string
  data: Record<string, unknown>
  marks?: Array<{
    start: number
    end: number
    tool: string
    value: { mark: 'flag' } | { mark: 'text'; value: string }
  }>
}

/** The attributes each character of a block's text carries. */
function attributesByChar(
  outline: BlockOutline,
): Array<Record<string, unknown>> {
  return outline.delta.flatMap((run) =>
    Array.from({ length: run.insert.length }, () => run.attributes ?? {}),
  )
}

/** What a mark's value reads as in a Loro delta, from its Editor.js projection. */
function markValue(mark: NonNullable<EditorJsBlock['marks']>[number]) {
  return mark.value.mark === 'flag' ? true : mark.value.value
}

describe('documents loro-crdt 1.16.4 wrote', () => {
  test('the capture is intact and names the version that wrote it', async () => {
    const manifest = await json<Manifest>('manifest.json')
    expect(manifest.loroCrdt).toBe('1.16.4')
    expect(manifest.files.length).toBeGreaterThan(15)
    for (const file of manifest.files) {
      const captured = await bytes(file.path)
      const hash = new Bun.CryptoHasher('sha256')
      hash.update(captured)
      expect({ path: file.path, bytes: captured.length }).toEqual({
        path: file.path,
        bytes: file.bytes,
      })
      expect({ path: file.path, sha256: hash.digest('hex') }).toEqual({
        path: file.path,
        sha256: file.sha256,
      })
    }
  })

  test('a note opens with its Markdown, and its revision keeps the history', async () => {
    const expected = await json<{ note: string; revised: string }>(
      'note-canonical/expected.json',
    )
    const note = await bytes('note-canonical/note.snapshot.loro')
    expect(isEditableNote(note)).toBe(true)
    expect(noteMarkdown(note)).toBe(expected.note)

    const revised = await bytes('note-canonical/note.revised.snapshot.loro')
    expect(noteMarkdown(revised)).toBe(expected.revised)
    // The revision is the same document plus the edit, not a new one.
    expect(
      LoroDoc.fromSnapshot(revised)
        .oplogVersion()
        .compare(LoroDoc.fromSnapshot(note).oplogVersion()),
    ).toBe(1)
    // Revising it again with the same text changes nothing a reader sees.
    expect(noteMarkdown(reviseNote(revised, expected.revised))).toBe(
      expected.revised,
    )
  })

  test('the workspace state document reads back, from its updates and its file', async () => {
    const expected = await json<Record<string, unknown>>(
      'workspace-state/expected.json',
    )
    const manifest = await json<Manifest>('manifest.json')
    const updates = manifest.files
      .map((file) => file.path)
      .filter((file) => file.startsWith('workspace-state/updates/'))
      .sort()
    expect(updates.length).toBeGreaterThan(0)

    // What the local server's document holds after applying each POST.
    const replayed = new LoroDoc()
    for (const update of updates) replayed.import(await bytes(update))
    expect(replayed.toJSON()).toEqual(expected)

    // What it holds on disk, and what a starting replica loads.
    expect(
      LoroDoc.fromSnapshot(
        await bytes('workspace-state/state.snapshot.loro'),
      ).toJSON(),
    ).toEqual(expected)
  })

  test('the block sequence replays onto its base as the same document', async () => {
    const expected = await json<BlockOutline[]>(
      'block-sequence/expected-outline.json',
    )
    const base = await bytes('block-sequence/base.snapshot.loro')

    // Replaying an incremental update runs on the configuration its writer had:
    // doc-session enables Loro's fractional index with jitter 0 on every open.
    // The mode itself travels in the snapshot, so the outline below reads the
    // same with or without the call.
    const replayed = LoroDoc.fromSnapshot(base)
    replayed.getTree('blocks').enableFractionalIndex(0)
    for (const step of UPDATES)
      replayed.import(await bytes(`block-sequence/updates/${step}.bin`))

    // The final snapshot the same writer exported, read without replaying.
    const final = LoroDoc.fromSnapshot(
      await bytes('block-sequence/final.snapshot.loro'),
    )

    const outline = canonicalOutline(replayed)
    expect(outline).toEqual(expected)
    expect(canonicalOutline(final)).toEqual(expected)
    // Block identity is the durable identity: same ids, same order.
    expect(outline.map((block) => block.id)).toEqual(
      expected.map((block) => block.id),
    )
    // Two edits from two peers over those bytes still merge.
    const first = LoroDoc.fromSnapshot(base)
    first.getTree('blocks').enableFractionalIndex(0)
    const second = LoroDoc.fromSnapshot(base)
    second.getTree('blocks').enableFractionalIndex(0)
    for (const step of UPDATES) {
      const update = await bytes(`block-sequence/updates/${step}.bin`)
      first.import(update)
      second.import(update)
    }
    first.setPeerId(2)
    second.setPeerId(3)
    first.getText(`text:${expected[2]!.id}`).insert(0, 'First. ')
    first.commit()
    second.getText(`text:${expected[3]!.id}`).insert(0, 'Second. ')
    second.commit()
    const fromFirst = first.export({ mode: 'update' })
    const fromSecond = second.export({ mode: 'update' })
    first.import(fromSecond)
    second.import(fromFirst)
    expect(canonicalOutline(first)).toEqual(canonicalOutline(second))
    expect(canonicalOutline(first).map((block) => block.text)).toEqual(
      expected.map((block, index) =>
        index === 2
          ? `First. ${block.text}`
          : index === 3
            ? `Second. ${block.text}`
            : block.text,
      ),
    )
  })

  test('a canonical snapshot Rust wrote reads with its identities, kinds, text and marks', async () => {
    // theorem-doc-session's committed fixture, written by Rust loro 1.13.9: the
    // Editor.js projection beside it is what Rust read back out of those bytes.
    const projection = await json<{ blocks: EditorJsBlock[] }>(
      'rust-doc-session/document.editorjs.json',
    )
    const outline = canonicalOutline(
      LoroDoc.fromSnapshot(await bytes('rust-doc-session/document.loro')),
    )

    expect(outline.map((block) => block.id)).toEqual(
      projection.blocks.map((block) => block.id),
    )
    expect(outline.map((block) => block.attrs.kind)).toEqual(
      projection.blocks.map((block) => block.type),
    )

    for (const [index, block] of projection.blocks.entries()) {
      const read = outline[index]!
      if (typeof block.data.text === 'string')
        expect(read.text).toBe(block.data.text)
      for (const mark of block.marks ?? []) {
        // Ranges are byte offsets over clean text; every marked block here is
        // ASCII, so the Loro delta's code-point offsets are the same numbers.
        expect(block.data.text ?? read.text).toMatch(/^[\x20-\x7e\n]*$/)
        const attributes = attributesByChar(read)
        for (let at = mark.start; at < mark.end; at++)
          expect({ at, value: attributes[at]?.[mark.tool] }).toEqual({
            at,
            value: markValue(mark),
          })
      }
    }
  })
})
