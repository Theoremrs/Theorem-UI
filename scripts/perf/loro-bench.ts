// SOURCING: loro-crdt (LoroDoc, LoroTree, LoroText marks, snapshot/update
// export and import) — the operations Theorem's canonical document hands between
// the browser, the server and Rust — and @theorem/document-engine's registry
// projection for the canonical mark configuration. The workload mirrors the
// canonical schema in rustyredcore_THG/crates/theorem-doc-session: a "blocks"
// LoroTree with fractional index (jitter 0), one LoroText "text:{TreeID}" per
// block, a LoroMap "attrs:{TreeID}" naming its kind, and Peritext marks
// configured from the block registry's inline tools.
//
// Run with: bun scripts/perf/loro-bench.ts [--json <path>]
// The workload is seeded, so two runs on the same loro-crdt version measure the
// same bytes; two runs on different versions measure the same *work*.
import os from 'node:os'
import { LoroDoc } from 'loro-crdt/base64'
import type { LoroText } from 'loro-crdt/base64'
import { capturedRegistration, textStyle } from '@theorem/document-engine'

/** The document's Peritext configuration, from the registry's own projection. */
const MARKS = textStyle(capturedRegistration())

/** Block kinds, in the order the registry's roster declares authored blocks. */
const KINDS = [
  'paragraph',
  'heading',
  'list',
  'checklist',
  'quote',
  'code',
] as const
type Kind = (typeof KINDS)[number]

const WORDS = [
  'alpha',
  'beta',
  'gamma',
  'the',
  'registry',
  'declaration',
  'γειά',
  '東京',
  '数据',
  'naïve',
  'café',
  'crème',
  'résumé',
  '🙂',
  '🚀',
  'λ',
]

/** mulberry32: a seeded PRNG, so every run generates identical documents. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Deterministic filler of about `chars` UTF-16 units, with CJK and emoji in it. */
function filler(rand: () => number, chars: number): string {
  let text = ''
  while (text.length < chars) {
    text += (text ? ' ' : '') + WORDS[Math.floor(rand() * WORDS.length)]
  }
  return text
}

/** A block's content in the shape its kind gives it. */
function textFor(kind: Kind, rand: () => number): string {
  const sentences = Math.floor(rand() * 3) + 1
  switch (kind) {
    case 'heading':
      return filler(rand, 20 + Math.floor(rand() * 40))
    case 'list':
      return Array.from({ length: 3 }, () => `- ${filler(rand, 24)}`).join('\n')
    case 'checklist':
      return Array.from({ length: 3 }, () => filler(rand, 24)).join('\n')
    case 'code':
      return `fn main() {\n${Array.from({ length: 3 }, () => `    println!("${filler(rand, 20)}");`).join('\n')}\n}`
    default:
      return Array.from({ length: sentences }, () => filler(rand, 60)).join(
        '\n\n',
      )
  }
}

/** The rich-text runs a Theorem document carries: toggles, a link, a highlight. */
function markRuns(text: LoroText, body: string, rand: () => number): void {
  const mark = (start: number, length: number, key: string, value: unknown) => {
    if (start + length > body.length) return
    text.mark({ start, end: start + length }, key, value)
  }
  const at = Math.floor(rand() * Math.max(1, Math.floor(body.length / 4)))
  mark(at, 8, 'bold', true)
  mark(at + 10, 6, 'italic', true)
  mark(at + 18, 4, 'underline', true)
  mark(at + 24, 5, 'code', true)
  // A valued mark is a string, as theorem-doc-session's MarkValue::Text writes it.
  mark(0, 3, 'link', 'https://theoremharness.com')
  if (body.length > 120) mark(30, 4, 'highlight', true)
}

/**
 * A document of `blocks` blocks in the canonical layout. Peer id is fixed so the
 * oplog (and the bytes measured) are the same on every run.
 */
function buildDocument(blocks: number, seed = 1): LoroDoc {
  const rand = mulberry32(seed)
  const doc = new LoroDoc()
  doc.setPeerId(1)
  doc.configTextStyle({ ...MARKS })
  const tree = doc.getTree('blocks')
  tree.enableFractionalIndex(0)
  const root = tree.createNode()
  for (let index = 0; index < blocks; index++) {
    const kind = KINDS[index % KINDS.length]!
    const node = root.createNode()
    const attrs = doc.getMap(`attrs:${node.id}`)
    attrs.set('kind', kind)
    if (kind === 'checklist') attrs.set('checked', [true, false, false])
    if (kind === 'code') attrs.set('language', 'rust')
    const text = doc.getText(`text:${node.id}`)
    const body = textFor(kind, rand)
    text.insert(0, body)
    markRuns(text, body, rand)
    doc.commit()
  }
  return doc
}

/** The block's text container, by the id its tree node was given. */
const textOf = (doc: LoroDoc, block: string) => doc.getText(`text:${block}`)

function rootBlocks(doc: LoroDoc): string[] {
  const root = doc.getTree('blocks').roots()[0]
  return (root?.children() ?? []).map((node) => node.id as string)
}

type Sample = { median: number; min: number; max: number; runs: number }

/** One warmup, then `runs` timed calls; milliseconds. */
function measure(runs: number, action: () => void): Sample {
  action()
  const took: number[] = []
  for (let run = 0; run < runs; run++) {
    const started = performance.now()
    action()
    took.push(performance.now() - started)
  }
  took.sort((a, b) => a - b)
  return {
    median: took[Math.floor(took.length / 2)]!,
    min: took[0]!,
    max: took[took.length - 1]!,
    runs,
  }
}

const kib = (bytes: number) => Math.round((bytes / 1024) * 10) / 10

const round = (value: number) => Math.round(value * 100) / 100

const failure = (what: string): never => {
  throw new Error(`benchmark invariant broken: ${what}`)
}

type SizeReport = {
  blocks: number
  buildMs: Sample
  snapshotExportMs: Sample
  snapshotKiB: number
  snapshotImportMs: Sample
  readOutlineMs: Sample
  editMs: Sample
  updateEncodeMs: Sample
  updateBytes: number
  updateMergeMs: Sample
  concurrentMergeMs: Sample
  rssMiB: number
}

/** Every measurement for one document size. */
async function runSize(blocks: number): Promise<SizeReport> {
  const runs = blocks >= 10000 ? 3 : blocks >= 1000 ? 5 : 9
  const builds = blocks >= 10000 ? 1 : blocks >= 1000 ? 3 : 5

  let doc = new LoroDoc()
  const buildMs = measure(builds, () => {
    doc = buildDocument(blocks)
  })
  // Keep the last built document; the timed builds are identical by seed.
  doc = buildDocument(blocks)
  const order = rootBlocks(doc)
  if (order.length !== blocks)
    failure(`${blocks} blocks generated, ${order.length} found`)
  const snapshot = doc.export({ mode: 'snapshot' })

  const snapshotExportMs = measure(runs, () => {
    doc.export({ mode: 'snapshot' })
  })

  const snapshotImportMs = measure(runs, () => {
    LoroDoc.fromSnapshot(snapshot)
  })

  // Reading the document as the UI does: every block's kind and text.
  const readOutlineMs = measure(Math.max(1, Math.floor(runs / 2)), () => {
    const loaded = LoroDoc.fromSnapshot(snapshot)
    for (const id of rootBlocks(loaded)) {
      loaded.getMap(`attrs:${id}`).toJSON()
      textOf(loaded, id).toString()
    }
  })

  // One edit and the incremental update it produces, then its merge into a
  // replica that holds the same base — the two operations sync runs per keystroke
  // batch.
  const edited = order[0]!
  const untouched = order[order.length - 1]!
  const editSamples: number[] = []
  const encodeSamples: number[] = []
  const mergeSamples: number[] = []
  // Each run's update, kept so its size is reported with the timings.
  const updates: Uint8Array[] = []
  for (let run = 0; run < runs; run++) {
    const peer = LoroDoc.fromSnapshot(snapshot)
    const base = peer.oplogVersion()
    const text = textOf(peer, edited)
    const started = performance.now()
    text.insert(0, 'Edited. ')
    peer.commit()
    editSamples.push(performance.now() - started)
    const encoding = performance.now()
    const encoded = peer.export({ mode: 'update', from: base })
    encodeSamples.push(performance.now() - encoding)
    updates.push(encoded)
    const merged = LoroDoc.fromSnapshot(snapshot)
    const merging = performance.now()
    merged.import(encoded)
    mergeSamples.push(performance.now() - merging)
    if (textOf(merged, edited).toString() !== text.toString())
      failure('an imported update did not reproduce the edit')
  }
  const sample = (took: number[]): Sample => {
    took.sort((a, b) => a - b)
    return {
      median: round(took[Math.floor(took.length / 2)]!),
      min: round(took[0]!),
      max: round(took[took.length - 1]!),
      runs,
    }
  }

  // Two peers editing different blocks at once: both survive the merge.
  const concurrentMergeMs = measure(Math.max(1, Math.floor(runs / 2)), () => {
    const first = LoroDoc.fromSnapshot(snapshot)
    const second = LoroDoc.fromSnapshot(snapshot)
    first.setPeerId(2)
    second.setPeerId(3)
    const firstBase = first.oplogVersion()
    const secondBase = second.oplogVersion()
    textOf(first, edited).insert(0, 'First. ')
    first.commit()
    textOf(second, untouched).insert(0, 'Second. ')
    second.commit()
    const firstUpdate = first.export({ mode: 'update', from: firstBase })
    const secondUpdate = second.export({ mode: 'update', from: secondBase })
    const reader = LoroDoc.fromSnapshot(snapshot)
    reader.import(firstUpdate)
    reader.import(secondUpdate)
    if (
      !textOf(reader, edited).toString().startsWith('First. ') ||
      !textOf(reader, untouched).toString().startsWith('Second. ')
    )
      failure('concurrent edits to two blocks did not both survive')
  })

  const rssMiB = round(process.memoryUsage().rss / 1024 / 1024)
  return {
    blocks,
    buildMs: {
      median: round(buildMs.median),
      min: round(buildMs.min),
      max: round(buildMs.max),
      runs: buildMs.runs,
    },
    snapshotExportMs: {
      median: round(snapshotExportMs.median),
      min: round(snapshotExportMs.min),
      max: round(snapshotExportMs.max),
      runs,
    },
    snapshotKiB: kib(snapshot.length),
    snapshotImportMs: {
      median: round(snapshotImportMs.median),
      min: round(snapshotImportMs.min),
      max: round(snapshotImportMs.max),
      runs,
    },
    readOutlineMs: {
      median: round(readOutlineMs.median),
      min: round(readOutlineMs.min),
      max: round(readOutlineMs.max),
      runs: readOutlineMs.runs,
    },
    editMs: sample(editSamples),
    updateEncodeMs: sample(encodeSamples),
    updateBytes: updates[0]!.length,
    updateMergeMs: sample(mergeSamples),
    concurrentMergeMs: {
      median: round(concurrentMergeMs.median),
      min: round(concurrentMergeMs.min),
      max: round(concurrentMergeMs.max),
      runs: concurrentMergeMs.runs,
    },
    rssMiB,
  }
}

/** The loro-crdt the run measured, read from the installed package. */
async function installedVersion(): Promise<string> {
  const manifest = (await Bun.file(
    new URL('../../node_modules/loro-crdt/package.json', import.meta.url),
  ).json()) as { version: string }
  return manifest.version
}

async function main(): Promise<void> {
  const jsonAt = (() => {
    const flag = process.argv.indexOf('--json')
    return flag >= 0 ? process.argv[flag + 1] : undefined
  })()

  const coldStartMs = (() => {
    const started = performance.now()
    new LoroDoc()
    return round(performance.now() - started)
  })()

  // Every size is measured in one process, in ascending order. One warmup pass
  // first, so the first size does not absorb wasm and JIT startup instead of
  // reporting its own cost — the same procedure runs for every version measured.
  const warmup = buildDocument(200)
  const warmupSnapshot = warmup.export({ mode: 'snapshot' })
  for (let pass = 0; pass < 3; pass++) {
    const loaded = LoroDoc.fromSnapshot(warmupSnapshot)
    for (const id of rootBlocks(loaded)) textOf(loaded, id).toString()
    loaded.getMap('attrs:none').toJSON()
  }

  const version = await installedVersion()
  const sizes = [100, 1000, 10000]
  const reports: SizeReport[] = []
  for (const blocks of sizes) {
    console.log(`measuring ${blocks} blocks…`)
    reports.push(await runSize(blocks))
  }

  const result = {
    measuredAt: new Date().toISOString(),
    loroCrdt: version,
    bun: Bun.version,
    platform: `${process.platform} ${process.arch} ${os.release()}`,
    cpu: os.cpus()[0]?.model ?? 'unknown',
    memoryGiB: round(os.totalmem() / 1024 / 1024 / 1024),
    coldStartMs,
    workload: {
      textStyle: { ...MARKS },
      kinds: KINDS,
      seed: 1,
      peerId: 1,
      fractionalIndexJitter: 0,
    },
    sizes: reports,
  }

  console.log(
    [
      '',
      `loro-crdt ${version} · bun ${Bun.version} · ${result.platform} · ${result.cpu}`,
      '',
      '| blocks | build | snapshot export | snapshot KiB | snapshot import | read outline | edit | update encode | update B | update merge | concurrent merge | rss MiB |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...reports.map(
        (r) =>
          `| ${r.blocks} | ${r.buildMs.median} | ${r.snapshotExportMs.median} | ${r.snapshotKiB} | ${r.snapshotImportMs.median} | ${r.readOutlineMs.median} | ${r.editMs.median} | ${r.updateEncodeMs.median} | ${r.updateBytes} | ${r.updateMergeMs.median} | ${r.concurrentMergeMs.median} | ${r.rssMiB} |`,
      ),
      '',
      'All times are median milliseconds. Run with --json <path> for full samples.',
    ].join('\n'),
  )

  if (jsonAt) {
    await Bun.write(jsonAt, `${JSON.stringify(result, null, 2)}\n`)
    console.log(`wrote ${jsonAt}`)
  }
}

await main()
