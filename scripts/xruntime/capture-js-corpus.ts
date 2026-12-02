// SOURCING: loro-crdt 1.19.1 written through the canonical block schema
// (@theorem/document-engine's registry projection for the mark configuration and
// its canonical outline to read back) — the same layout theorem-doc-session
// writes, authored on the JavaScript side so the Rust runtime can be shown to
// read it (DE2 TR-L02/TR-L03).
//
//   THEOREM_CAPTURE_XRUNTIME=1 bun scripts/xruntime/capture-js-corpus.ts
//
// The corpus is written once per version, under the directory named for the
// runtime pair, and refused afterwards: a re-capture would replace the bytes the
// Rust replay test compares against, hiding exactly the break the corpus exists
// to find. `THEOREM_CAPTURE_XRUNTIME=overwrite` is the deliberate exception.
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { LoroDoc } from 'loro-crdt/base64'
import type { LoroTree, TreeID } from 'loro-crdt/base64'
import {
  canonicalOutline,
  capturedRegistration,
  textStyle,
} from '@theorem/document-engine'
import { normalizedState } from './normalize'

/** The document's Peritext configuration, from the registry's own projection. */
const MARKS = textStyle(capturedRegistration())

const CORPUS_DIR = 'docs/plans/document-engine-v2/fixtures/xruntime-1.19.1/js'
const MANIFEST_SCHEMA = 'theorem-document-engine/xruntime-corpus/v1'
const CORPUS_SCHEMA = 'theorem-document-engine/xruntime-corpus-state/v1'
/** The peer id the corpus is written under, so the capture is reproducible. */
const PEER = 11

/** One exported step: what a person did, and the update bytes it produced. */
type Step = { file: string; description: string; apply: (doc: LoroDoc) => void }

/** The block carrying `fixture: <name>`, addressed by identity, never by index. */
function block(doc: LoroDoc, fixture: string): TreeID {
  const found = doc
    .getTree('blocks')
    .nodes()
    .map((node) => node.id)
    .find((id) => doc.getMap(`attrs:${id}`).get('fixture') === fixture)
  if (!found) throw new Error(`no block carries fixture=${fixture}`)
  return found
}

/** The text container of a block. */
const textOf = (doc: LoroDoc, id: TreeID) => doc.getText(`text:${id}`)

/** The UTF-16 offset of a character index, clamped to the value's length. */
function at(value: string, characters: number): number {
  let index = 0
  let seen = 0
  for (const character of value) {
    if (seen === characters) break
    index += character.length
    seen += 1
  }
  return index
}

/** The base document this runtime writes, in the canonical block layout. */
function buildBase(): LoroDoc {
  const doc = new LoroDoc()
  doc.setPeerId(PEER)
  doc.configTextStyle({ ...MARKS })
  const tree = doc.getTree('blocks')
  tree.enableFractionalIndex(0)

  const heading = tree.createNode()
  const headingAttrs = doc.getMap(`attrs:${heading.id}`)
  headingAttrs.set('kind', 'heading')
  headingAttrs.set('level', 2)
  headingAttrs.set('fixture', 'b01')
  textOf(doc, heading.id).insert(0, 'Cross-runtime 日本語 🙂')

  const shared = tree.createNode()
  const sharedAttrs = doc.getMap(`attrs:${shared.id}`)
  sharedAttrs.set('kind', 'paragraph')
  sharedAttrs.set('fixture', 'b02')
  const sharedText = textOf(doc, shared.id)
  sharedText.insert(0, 'Shared text with café and 👍🏽 inside.')
  sharedText.mark({ start: 0, end: 6 }, 'bold', true)
  sharedText.mark(
    { start: 7, end: 11 },
    'link',
    'https://theoremharness.com/runtime',
  )

  const edited = tree.createNode()
  const editedAttrs = doc.getMap(`attrs:${edited.id}`)
  editedAttrs.set('kind', 'paragraph')
  editedAttrs.set('fixture', 'b03')
  const editedText = textOf(doc, edited.id)
  editedText.insert(0, 'Edited on both sides, never overwritten.')
  editedText.mark({ start: 7, end: 11 }, 'italic', true)

  const code = tree.createNode()
  const codeAttrs = doc.getMap(`attrs:${code.id}`)
  codeAttrs.set('kind', 'code')
  codeAttrs.set('language', 'rust')
  codeAttrs.set('fixture', 'b04')
  textOf(doc, code.id).insert(0, 'fn main() { println!("日本語"); }')

  const nested = tree.createNode(heading.id)
  const nestedAttrs = doc.getMap(`attrs:${nested.id}`)
  nestedAttrs.set('kind', 'paragraph')
  nestedAttrs.set('fixture', 'b06')
  textOf(doc, nested.id).insert(0, 'Nested under the heading.')

  const parked = tree.createNode()
  const parkedAttrs = doc.getMap(`attrs:${parked.id}`)
  parkedAttrs.set('kind', 'paragraph')
  parkedAttrs.set('fixture', 'b07')
  const parkedText = textOf(doc, parked.id)
  parkedText.insert(0, 'Parked later, restored whole.')
  parkedText.mark({ start: 0, end: 6 }, 'strike', true)

  doc.commit()
  return doc
}

/** Split `id` at a UTF-16 offset, moving the suffix into a new sibling block. */
function splitBlock(doc: LoroDoc, id: TreeID, offset: number): TreeID {
  const tree: LoroTree = doc.getTree('blocks')
  const parent = tree.getNodeByID(id)?.parent()?.id ?? undefined
  const source = textOf(doc, id)
  const value = source.toString()
  const suffix = value.slice(offset)
  const runs =
    canonicalOutline(doc).find((outline) => outline.id === id)?.delta ?? []
  const sibling = tree.createNode(parent)
  doc.getMap(`attrs:${sibling.id}`).set('kind', 'paragraph')
  doc.getMap(`attrs:${sibling.id}`).set('fixture', 'b08')
  const target = textOf(doc, sibling.id)
  target.insert(0, suffix)
  source.delete(offset, value.length - offset)
  let cursor = 0
  for (const run of runs) {
    const end = cursor + run.insert.length
    if (end > offset && run.attributes) {
      const from = Math.max(cursor, offset) - offset
      const to = end - offset
      for (const [key, mark] of Object.entries(run.attributes))
        target.mark({ start: from, end: to }, key, mark)
    }
    cursor = end
  }
  return sibling.id
}

/** Join `sibling` back onto `id`, keeping the appended text's own marks. */
function joinBlock(doc: LoroDoc, id: TreeID, sibling: TreeID): void {
  const tree = doc.getTree('blocks')
  const source = textOf(doc, id)
  const suffix = textOf(doc, sibling).toString()
  const runs =
    canonicalOutline(doc).find((outline) => outline.id === sibling)?.delta ?? []
  const offset = source.toString().length
  source.insert(offset, suffix)
  for (const key of [
    'bold',
    'italic',
    'underline',
    'strike',
    'code',
    'link',
    'highlight',
    'mention',
    'citation',
    'reference',
  ])
    source.unmark({ start: offset, end: offset + suffix.length }, key)
  let cursor = 0
  for (const run of runs) {
    const end = cursor + run.insert.length
    if (run.attributes)
      for (const [key, mark] of Object.entries(run.attributes))
        source.mark({ start: offset + cursor, end: offset + end }, key, mark)
    cursor = end
  }
  tree.delete(sibling)
}

/** The gesture sequence, one exported update each. */
function steps(): Step[] {
  return [
    {
      file: '01-text.bin',
      description:
        'Inserts and deletes inside two blocks at character boundaries.',
      apply: (doc) => {
        const shared = textOf(doc, block(doc, 'b02'))
        const inserted = at(shared.toString(), 7)
        shared.insert(inserted, '大切 ')
        const nested = textOf(doc, block(doc, 'b06'))
        nested.delete(0, 6)
        nested.insert(0, 'Nested')
      },
    },
    {
      file: '02-flag-marks.bin',
      description:
        'Overlapping bold and italic runs, an underline, a code mark and the base bold partly cleared.',
      apply: (doc) => {
        const shared = textOf(doc, block(doc, 'b02'))
        shared.mark({ start: 0, end: 6 }, 'italic', true)
        shared.mark({ start: 3, end: 11 }, 'underline', true)
        shared.unmark({ start: 0, end: 4 }, 'bold')
        textOf(doc, block(doc, 'b06')).mark({ start: 0, end: 6 }, 'code', true)
      },
    },
    {
      file: '03-valued-marks.bin',
      description:
        'Typed reference payloads: a mention, a citation and a second link, each over its own range.',
      apply: (doc) => {
        const edited = textOf(doc, block(doc, 'b03'))
        edited.mark({ start: 0, end: 6 }, 'mention', 'entity:b02')
        edited.mark({ start: 7, end: 10 }, 'citation', 'receipt:7')
        textOf(doc, block(doc, 'b02')).mark(
          { start: 2, end: 6 },
          'link',
          'https://theoremharness.com/second',
        )
      },
    },
    {
      file: '04-tree-move.bin',
      description:
        'A sibling reorder and a reparent, both by stable tree identity.',
      apply: (doc) => {
        const tree = doc.getTree('blocks')
        tree.move(block(doc, 'b04'), block(doc, 'b01'))
        tree.move(block(doc, 'b02'), undefined, 2)
      },
    },
    {
      file: '05-kind-conversion.bin',
      description:
        'Kind conversions: a paragraph becomes a quote and a nested paragraph becomes a heading.',
      apply: (doc) => {
        doc.getMap(`attrs:${block(doc, 'b03')}`).set('kind', 'quote')
        const nested = doc.getMap(`attrs:${block(doc, 'b06')}`)
        nested.set('kind', 'heading')
        nested.set('level', 3)
      },
    },
    {
      file: '06-attributes.bin',
      description:
        'Attribute edits on three blocks, including a language change and a new attribute.',
      apply: (doc) => {
        doc.getMap(`attrs:${block(doc, 'b01')}`).set('level', 3)
        doc.getMap(`attrs:${block(doc, 'b04')}`).set('language', 'typescript')
        doc.getMap(`attrs:${block(doc, 'b02')}`).set('role', 'lead')
      },
    },
    {
      file: '07-split-join.bin',
      description:
        'A split inside an emoji cluster with a highlight over the new sibling, then a join that merges both back.',
      apply: (doc) => {
        const shared = block(doc, 'b02')
        const value = textOf(doc, shared).toString()
        const offset = value.indexOf('👍')
        const sibling = splitBlock(doc, shared, offset)
        textOf(doc, sibling).mark({ start: 0, end: 2 }, 'highlight', true)
        doc.commit()
        joinBlock(doc, shared, sibling)
      },
    },
    {
      file: '08-unicode.bin',
      description: 'Emoji, CJK, combining text and a mark across all of it.',
      apply: (doc) => {
        const shared = textOf(doc, block(doc, 'b02'))
        shared.insert(shared.length, ' 👩‍👩‍👧 日本語 é')
        const value = shared.toString()
        const from = value.indexOf('👩')
        shared.mark({ start: from, end: value.length }, 'bold', true)
      },
    },
    {
      file: '09-trash.bin',
      description:
        'A parked block: it keeps its identity under the theorem.trash root and leaves the document outline.',
      apply: (doc) => {
        const tree = doc.getTree('blocks')
        const trash = tree.createNode()
        doc.getMap(`attrs:${trash.id}`).set('theorem.trash', true)
        tree.move(block(doc, 'b07'), trash.id)
      },
    },
  ]
}

const digest = (bytes: Uint8Array): string => {
  const hash = new Bun.CryptoHasher('sha256')
  hash.update(bytes)
  return hash.digest('hex')
}

async function main() {
  const mode = process.env.THEOREM_CAPTURE_XRUNTIME
  if (mode !== '1' && mode !== 'overwrite') {
    console.error(
      'refusing to capture: set THEOREM_CAPTURE_XRUNTIME=1 (or =overwrite) to write',
    )
    process.exit(74)
  }
  const existing = await readdir(CORPUS_DIR).catch(() => [])
  if (existing.length > 0 && mode !== 'overwrite') {
    console.error(
      `refusing to overwrite ${CORPUS_DIR}: it is a pinned corpus. Set THEOREM_CAPTURE_XRUNTIME=overwrite only with a recorded reason.`,
    )
    process.exit(73)
  }
  await mkdir(path.join(CORPUS_DIR, 'updates'), { recursive: true })

  const base = buildBase()
  const baseSnapshot = base.export({ mode: 'snapshot' })
  await writeFile(path.join(CORPUS_DIR, 'base.snapshot.loro'), baseSnapshot)
  const baseState = normalizedState(LoroDoc.fromSnapshot(baseSnapshot))

  const editor = LoroDoc.fromSnapshot(baseSnapshot)
  editor.setPeerId(PEER + 1)
  // The mark configuration is per document instance, not part of the snapshot.
  editor.configTextStyle({ ...MARKS })
  const recorded: Array<{ file: string; state: unknown }> = []
  const entries: Array<{
    file: string
    sha256: string
    description: string
  }> = []
  for (const step of steps()) {
    const before = editor.oplogVersion()
    step.apply(editor)
    editor.commit()
    const update = editor.export({ mode: 'update', from: before })
    const file = path.join('updates', step.file)
    await writeFile(path.join(CORPUS_DIR, file), update)
    entries.push({
      file,
      sha256: digest(update),
      description: step.description,
    })
    const state = normalizedState(
      LoroDoc.fromSnapshot(editor.export({ mode: 'snapshot' })),
    )
    recorded.push({ file, state })
  }

  const state = { schema: CORPUS_SCHEMA, base: baseState, steps: recorded }
  const stateBytes = Buffer.from(`${JSON.stringify(state, null, 2)}\n`)
  await writeFile(path.join(CORPUS_DIR, 'expected-state.json'), stateBytes)

  const manifest = {
    schema: MANIFEST_SCHEMA,
    runtime: 'javascript',
    loroVersion: '1.19.1',
    runtimeVersion: `loro-crdt 1.19.1 under bun ${Bun.version}`,
    capturedBy:
      'THEOREM_CAPTURE_XRUNTIME=1 bun scripts/xruntime/capture-js-corpus.ts',
    base: {
      file: 'base.snapshot.loro',
      sha256: digest(baseSnapshot),
      description:
        'The base both runtimes write against: a heading, two paragraphs with overlapping flag marks and a valued link, a code block with a language attribute, a nested paragraph and a paragraph parked later, each carrying fixture: bNN.',
    },
    steps: entries,
    state: {
      file: 'expected-state.json',
      sha256: digest(stateBytes),
      description:
        'The normalized state after the base and after each update: document-order blocks with attributes, text and mark runs in Unicode scalars, every tree node with parent and parking marker, and the state frontiers.',
    },
  }
  await writeFile(
    path.join(CORPUS_DIR, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  )
  console.log(`captured ${entries.length + 2} files into ${CORPUS_DIR}`)
}

await main()
