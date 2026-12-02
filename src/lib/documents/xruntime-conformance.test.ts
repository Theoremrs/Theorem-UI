// SOURCING: bun:test over the cross-runtime corpora in
// docs/plans/document-engine-v2/fixtures — documents written by Rust loro
// 1.19.1 and by JavaScript loro-crdt 1.19.1, plus the two-process exchange
// transcript — read back through the document engine's canonical reader
// (`@theorem/document-engine`, via scripts/xruntime/normalize) and its registry
// projection for the mark configuration.
//
// Contract: DE2 TR-L03 (and the JS half of TR-L02's cross-runtime leg). Both
// runtimes must agree on what a document *means* — block identities and order,
// attributes, text, mark runs over Unicode scalars, tree parent and parking,
// frontiers — which is what the shared normalized record holds. Serialized bytes
// are not compared: an encoder may re-encode the same history, and 1.18 already
// changed how a delta segments the same marks.
//
// The static corpora are replayed here unconditionally. The live form of the
// exchange is re-running
//   THEOREM_CAPTURE_XRUNTIME=1 bun scripts/xruntime/two-peer-exchange.ts \
//     --theorem <Theorem checkout>
// which starts a real Rust process, exchanges updates with this runtime and
// fails unless the two converge.
import { describe, expect, test } from 'bun:test'
import { LoroDoc } from 'loro-crdt/base64'
import { normalizedState } from '../../../scripts/xruntime/normalize'
import type { NormalizedState } from '../../../scripts/xruntime/normalize'
import { capturedRegistration, textStyle } from '@theorem/document-engine'

const FIXTURES = new URL(
  '../../../docs/plans/document-engine-v2/fixtures/',
  import.meta.url,
)

const bytes = async (relative: string): Promise<Uint8Array> =>
  new Uint8Array(await Bun.file(new URL(relative, FIXTURES)).arrayBuffer())

const json = async <T>(relative: string): Promise<T> =>
  (await Bun.file(new URL(relative, FIXTURES)).json()) as T

const sha256 = (value: Uint8Array): string => {
  const hash = new Bun.CryptoHasher('sha256')
  hash.update(value)
  return hash.digest('hex')
}

/** The mark configuration is per document instance, not part of a snapshot. */
const open = (snapshot: Uint8Array): LoroDoc => {
  const doc = LoroDoc.fromSnapshot(snapshot)
  doc.configTextStyle(textStyle(capturedRegistration()))
  return doc
}

type FileEntry = { file: string; sha256: string; description: string }

type CorpusManifest = {
  schema: string
  runtime: string
  loroVersion: string
  capturedBy: string
  base: FileEntry
  steps: FileEntry[]
  state: FileEntry
}

type CorpusRecord = {
  schema: string
  base: NormalizedState
  steps: Array<{ file: string; state: NormalizedState }>
}

/** Verify a corpus manifest's digests, then hand back its files. */
async function loadCorpus(dir: string): Promise<{
  manifest: CorpusManifest
  record: CorpusRecord
  base: Uint8Array
  updates: Uint8Array[]
}> {
  const manifest = await json<CorpusManifest>(`${dir}/manifest.json`)
  expect(manifest.schema).toBe('theorem-document-engine/xruntime-corpus/v1')
  const base = await bytes(`${dir}/${manifest.base.file}`)
  expect({ file: manifest.base.file, sha256: sha256(base) }).toEqual({
    file: manifest.base.file,
    sha256: manifest.base.sha256,
  })
  const updates: Uint8Array[] = []
  for (const entry of manifest.steps) {
    const update = await bytes(`${dir}/${entry.file}`)
    expect({ file: entry.file, sha256: sha256(update) }).toEqual({
      file: entry.file,
      sha256: entry.sha256,
    })
    updates.push(update)
  }
  const record = await json<CorpusRecord>(`${dir}/${manifest.state.file}`)
  expect(record.schema).toBe('theorem-document-engine/xruntime-corpus-state/v1')
  expect(record.steps.map((step) => step.file)).toEqual(
    manifest.steps.map((step) => step.file),
  )
  return { manifest, record, base, updates }
}

describe('documents the other runtime wrote', () => {
  test('the Rust corpus replays here to the state Rust recorded', async () => {
    const { manifest, record, base, updates } = await loadCorpus(
      'xruntime-1.19.1/rust',
    )
    expect(manifest.runtime).toBe('rust')
    expect(manifest.loroVersion).toBe('1.19.1')

    const doc = open(base)
    expect(normalizedState(doc)).toEqual(record.base)

    for (const [index, update] of updates.entries()) {
      doc.import(update)
      expect(normalizedState(doc)).toEqual(record.steps[index]!.state)
      // A redelivered update changes nothing: neither state nor causal position.
      const before = doc.oplogVersion()
      doc.import(update)
      expect(doc.oplogVersion().compare(before)).toBe(0)
    }

    // A re-export of the replayed history still reads as the same document.
    const reopened = open(doc.export({ mode: 'snapshot' }))
    expect(normalizedState(reopened)).toEqual(normalizedState(doc))
  })
})

describe('the two-process exchange', () => {
  type ExchangeManifest = {
    schema: string
    base: FileEntry
    rustUpdate: FileEntry
    javascriptUpdate: FileEntry
    state: FileEntry
  }
  type ExchangeRecord = {
    rust: NormalizedState
    javascript: NormalizedState
    merged: NormalizedState
  }

  const load = async () => {
    const manifest = await json<ExchangeManifest>(
      'xruntime-1.19.1/exchange/manifest.json',
    )
    expect(manifest.schema).toBe('theorem-document-engine/xruntime-exchange/v1')
    const base = await bytes(`xruntime-1.19.1/exchange/${manifest.base.file}`)
    const rustUpdate = await bytes(
      `xruntime-1.19.1/exchange/${manifest.rustUpdate.file}`,
    )
    const jsUpdate = await bytes(
      `xruntime-1.19.1/exchange/${manifest.javascriptUpdate.file}`,
    )
    for (const [entry, value] of [
      [manifest.base, base],
      [manifest.rustUpdate, rustUpdate],
      [manifest.javascriptUpdate, jsUpdate],
    ] as const)
      expect({ file: entry.file, sha256: sha256(value) }).toEqual({
        file: entry.file,
        sha256: entry.sha256,
      })
    const record = await json<ExchangeRecord>(
      `xruntime-1.19.1/exchange/${manifest.state.file}`,
    )
    return { base, rustUpdate, jsUpdate, record }
  }

  test('each peer update alone reproduces that peer as this runtime reads it', async () => {
    const { base, rustUpdate, jsUpdate, record } = await load()
    const fromRust = open(base)
    fromRust.import(rustUpdate)
    expect(normalizedState(fromRust)).toEqual(record.rust)

    const fromJs = open(base)
    fromJs.import(jsUpdate)
    expect(normalizedState(fromJs)).toEqual(record.javascript)
  })

  test('both updates converge on the state the Rust peer recorded', async () => {
    const { base, rustUpdate, jsUpdate, record } = await load()
    for (const order of [
      [rustUpdate, jsUpdate],
      [jsUpdate, rustUpdate],
    ]) {
      const doc = open(base)
      for (const update of order) doc.import(update)
      expect(normalizedState(doc)).toEqual(record.merged)
      // Identity and content, stated separately so a normalizer bug cannot hide
      // a lost block behind a shape that agrees with itself.
      expect(doc.getTree('blocks').nodes().length).toBe(
        record.merged.tree.length,
      )
      const frontier = doc.frontiers()
      expect(
        Object.fromEntries(frontier.map((f) => [`${f.peer}`, f.counter])),
      ).toEqual(record.merged.frontiers)
    }
  })
})

describe('the old Rust corpus', () => {
  // TR-L02 across runtimes in the other direction: the canonical snapshot Rust
  // loro 1.13.9 wrote, replayed here under 1.19.1 against the Editor.js
  // projection that same writer read back at capture time.
  type BlockData = {
    id: string
    kind: string
    data: { text?: string; level?: number; language?: string }
    marks?: Array<{
      start: number
      end: number
      tool: string
      value: { mark: 'flag' } | { mark: 'text'; value: string }
    }>
  }
  type CompatManifest = {
    schema: string
    loroVersion: string
    snapshot: FileEntry
    updates: FileEntry[]
    state: FileEntry
  }
  type CompatState = {
    blocks: BlockData[]
    tree: Array<{ id: string; parent: string | null; trash: boolean }>
    frontiers: Record<string, number>
  }
  type CompatRecord = {
    snapshot: CompatState
    steps: Array<{ file: string; state: CompatState }>
  }

  /** A UTF-8 byte offset as a Unicode scalar index, both on character boundaries. */
  const scalarOfByte = (text: string, byte: number): number => {
    const encoder = new TextEncoder()
    let encoded = 0
    let scalars = 0
    for (const character of text) {
      if (encoded >= byte) break
      encoded += encoder.encode(character).length
      scalars += 1
    }
    return scalars
  }

  /** The marks each Unicode scalar carries, from the Rust projection's offsets. */
  const marksPerScalar = (text: string, block: BlockData) => {
    const marks: Array<Set<string>> = Array.from(
      { length: Array.from(text).length },
      () => new Set<string>(),
    )
    for (const mark of block.marks ?? []) {
      const start = scalarOfByte(text, mark.start)
      const end = scalarOfByte(text, mark.end)
      const value = mark.value.mark === 'flag' ? '' : `=${mark.value.value}`
      for (let index = start; index < end; index += 1)
        marks[index]?.add(`${mark.tool}${value}`)
    }
    return marks.map((set) => Array.from(set).sort())
  }

  test('opens and replays to the identities and marks Rust read back', async () => {
    const manifest = await json<CompatManifest>('compat-1.13.9/manifest.json')
    const record = await json<CompatRecord>(
      `compat-1.13.9/${manifest.state.file}`,
    )
    const snapshot = await bytes(`compat-1.13.9/${manifest.snapshot.file}`)
    expect(sha256(snapshot)).toBe(manifest.snapshot.sha256)

    const check = (state: NormalizedState, expected: CompatState) => {
      expect(state.blocks.map((block) => block.id)).toEqual(
        expected.blocks.map((block) => block.id),
      )
      for (const [index, block] of state.blocks.entries()) {
        const projection = expected.blocks[index]!
        expect(block.attrs.kind).toBe(projection.kind)
        if (projection.data.text !== undefined)
          expect(block.text).toBe(projection.data.text)
        if (projection.data.level !== undefined)
          expect(block.attrs.level).toBe(projection.data.level)
        if (projection.data.language !== undefined)
          expect(block.attrs.language).toBe(projection.data.language)
        const fromRust = marksPerScalar(block.text, projection)
        const fromJs: Array<Array<string>> = []
        const scalars = Array.from(block.text).length
        for (let scalar = 0; scalar < scalars; scalar += 1) {
          const present = block.marks
            .filter((mark) => mark.start <= scalar && scalar < mark.end)
            .map(
              (mark) =>
                `${mark.tool}${mark.value === null ? '' : `=${mark.value}`}`,
            )
            .sort()
          fromJs.push(present)
        }
        expect(fromJs).toEqual(fromRust)
      }
      expect(
        state.tree.map((node) => [node.id, node.parent, node.trash]),
      ).toEqual(expected.tree.map((node) => [node.id, node.parent, node.trash]))
      expect(state.frontiers).toEqual(expected.frontiers)
    }

    const doc = open(snapshot)
    check(normalizedState(doc), record.snapshot)
    for (const [index, entry] of manifest.updates.entries()) {
      const update = await bytes(`compat-1.13.9/${entry.file}`)
      expect(sha256(update)).toBe(entry.sha256)
      doc.import(update)
      expect(record.steps[index]!.file).toBe(entry.file)
      check(normalizedState(doc), record.steps[index]!.state)
    }
  })
})
