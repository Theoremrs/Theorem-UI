// SOURCING: @automerge/automerge 3.5.0-nteract.1 (change, save, load, saveSince,
// loadIncremental, getHeads, clone) through @theorem/automerge-editorjs's page
// writers (createPage, createBlock, editText, setMark, outline, blockView), the
// operations a theorem.page document hands between the browser, the server and
// Rust. The workload is `loro-bench.ts`'s, block for block: the same seeded
// generator, the same kinds and attrs, the same text and the same mark runs, so
// the two files measure the same *work* in the legacy and the candidate format
// (TR-NC-015). Loro's measurement names map onto Automerge's as follows:
//
//   snapshot export  -> A.save
//   snapshot import  -> A.load
//   update encode    -> A.saveSince(peer, heads before the edit)
//   update merge     -> A.loadIncremental on a replica holding the base
//
// Run with: bun scripts/perf/automerge-bench.ts [--json <path>] [--sizes 100,1000,10000]
import os from 'node:os'
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  editText,
  outline,
  setMark,
  type PageDocument,
  type PageRoot,
} from '@theorem/automerge-editorjs'

/** Block kinds, in the order the registry's roster declares authored blocks (as loro-bench). */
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

/** mulberry32, identical to loro-bench's, so both formats get identical text. */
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

function filler(rand: () => number, chars: number): string {
  let text = ''
  while (text.length < chars) {
    text += (text ? ' ' : '') + WORDS[Math.floor(rand() * WORDS.length)]
  }
  return text
}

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

/** loro-bench's mark runs, in the same order and draws. Expansion follows the registry's text style (bold/italic after; code and link none). */
function markRuns(
  draft: PageRoot,
  id: string,
  body: string,
  rand: () => number,
): void {
  const mark = (start: number, length: number, key: string, value: string | true) => {
    if (start + length > body.length) return
    setMark(draft, id, start, start + length, key, value, key === 'link' || key === 'code' ? 'none' : 'after')
  }
  const at = Math.floor(rand() * Math.max(1, Math.floor(body.length / 4)))
  mark(at, 8, 'bold', true)
  mark(at + 10, 6, 'italic', true)
  mark(at + 18, 4, 'underline', true)
  mark(at + 24, 5, 'code', true)
  mark(0, 3, 'link', 'https://theoremharness.com')
  if (body.length > 120) mark(30, 4, 'highlight', true)
}

/** Stable, ordered block ids so every run writes identical bytes. */
const blockId = (index: number) => `b${index.toString().padStart(6, '0')}`

/**
 * A page of `blocks` blocks: one founding change, then one change per block, as
 * loro-bench commits once per block. The actor is fixed so the bytes repeat.
 */
function buildDocument(blocks: number, seed = 1): PageDocument {
  const rand = mulberry32(seed)
  let doc = createPage('bench-1')
  for (let index = 0; index < blocks; index++) {
    const kind = KINDS[index % KINDS.length]!
    const id = blockId(index)
    const attrs: Record<string, unknown> = {}
    if (kind === 'checklist') attrs.checked = [true, false, false]
    if (kind === 'code') attrs.language = 'rust'
    const body = textFor(kind, rand)
    doc = A.change(doc, (draft) => {
      createBlock(draft, id, { kind, text: body, attrs }, null, { at: 'last' })
      markRuns(draft, id, body, rand)
    })
  }
  return doc
}

const textOf = (doc: PageDocument, id: string) => String(doc.blocks[id]!.richText)

type Sample = { median: number; min: number; max: number; runs: number }

const round = (value: number) => Math.round(value * 100) / 100

function measure(runs: number, action: () => void): Sample {
  action()
  const took: number[] = []
  for (let run = 0; run < runs; run++) {
    const started = performance.now()
    action()
    took.push(performance.now() - started)
  }
  return sampleOf(took, runs)
}

function sampleOf(took: number[], runs: number): Sample {
  took.sort((a, b) => a - b)
  return {
    median: round(took[Math.floor(took.length / 2)]!),
    min: round(took[0]!),
    max: round(took[took.length - 1]!),
    runs,
  }
}

const kib = (bytes: number) => Math.round((bytes / 1024) * 10) / 10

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

function runSize(blocks: number): SizeReport {
  const runs = blocks >= 10000 ? 3 : blocks >= 1000 ? 5 : 9
  const builds = blocks >= 10000 ? 1 : blocks >= 1000 ? 3 : 5

  let doc = createPage('bench-1')
  const buildMs = measure(builds, () => {
    doc = buildDocument(blocks)
  })
  doc = buildDocument(blocks)
  const order = outline(doc).ordered.map(([id]) => id)
  if (order.length !== blocks)
    failure(`${blocks} blocks generated, ${order.length} found`)
  const snapshot = A.save(doc)

  const snapshotExportMs = measure(runs, () => {
    // A.save caches nothing across calls on a fresh clone, so the clone is the honest export.
    A.save(A.clone(doc))
  })

  const snapshotImportMs = measure(runs, () => {
    A.load(snapshot)
  })

  // Reading the page as the UI does: the outline, then every block's kind, attrs and text.
  const readOutlineMs = measure(Math.max(1, Math.floor(runs / 2)), () => {
    const loaded = A.load<PageDocument>(snapshot) as PageDocument
    for (const [id] of outline(loaded).ordered) blockView(loaded, id)
  })

  const edited = order[0]!
  const untouched = order[order.length - 1]!
  const editSamples: number[] = []
  const encodeSamples: number[] = []
  const mergeSamples: number[] = []
  const updates: Uint8Array[] = []
  for (let run = 0; run < runs; run++) {
    let peer = A.load<PageDocument>(snapshot, { actor: '0b' }) as PageDocument
    const base = A.getHeads(peer)
    const started = performance.now()
    peer = A.change(peer, (draft) => editText(draft, edited, 0, 0, 'Edited. '))
    editSamples.push(performance.now() - started)
    const encoding = performance.now()
    const encoded = A.saveSince(peer, base)
    encodeSamples.push(performance.now() - encoding)
    updates.push(encoded)
    let merged = A.load<PageDocument>(snapshot) as PageDocument
    const merging = performance.now()
    merged = A.loadIncremental(merged, encoded)
    mergeSamples.push(performance.now() - merging)
    if (textOf(merged, edited) !== textOf(peer, edited))
      failure('an imported update did not reproduce the edit')
  }

  const concurrentMergeMs = measure(Math.max(1, Math.floor(runs / 2)), () => {
    let first = A.load<PageDocument>(snapshot, { actor: '02' }) as PageDocument
    let second = A.load<PageDocument>(snapshot, { actor: '03' }) as PageDocument
    const firstBase = A.getHeads(first)
    const secondBase = A.getHeads(second)
    first = A.change(first, (draft) => editText(draft, edited, 0, 0, 'First. '))
    second = A.change(second, (draft) =>
      editText(draft, untouched, 0, 0, 'Second. '),
    )
    const firstUpdate = A.saveSince(first, firstBase)
    const secondUpdate = A.saveSince(second, secondBase)
    let reader = A.load<PageDocument>(snapshot) as PageDocument
    reader = A.loadIncremental(reader, firstUpdate)
    reader = A.loadIncremental(reader, secondUpdate)
    if (
      !textOf(reader, edited).startsWith('First. ') ||
      !textOf(reader, untouched).startsWith('Second. ')
    )
      failure('concurrent edits to two blocks did not both survive')
  })

  return {
    blocks,
    buildMs,
    snapshotExportMs,
    snapshotKiB: kib(snapshot.length),
    snapshotImportMs,
    readOutlineMs,
    editMs: sampleOf(editSamples, runs),
    updateEncodeMs: sampleOf(encodeSamples, runs),
    updateBytes: updates[0]!.length,
    updateMergeMs: sampleOf(mergeSamples, runs),
    concurrentMergeMs,
    rssMiB: round(process.memoryUsage().rss / 1024 / 1024),
  }
}

async function installedVersion(): Promise<string> {
  const manifest = (await Bun.file(
    new URL('../../node_modules/@automerge/automerge/package.json', import.meta.url),
  ).json()) as { version: string }
  return manifest.version
}

async function main(): Promise<void> {
  const flag = (name: string) => {
    const at = process.argv.indexOf(name)
    return at >= 0 ? process.argv[at + 1] : undefined
  }
  const jsonAt = flag('--json')
  const sizes = (flag('--sizes') ?? '100,1000,10000')
    .split(',')
    .map((size) => Number.parseInt(size, 10))

  const coldStartMs = (() => {
    const started = performance.now()
    A.init()
    return round(performance.now() - started)
  })()

  // The same warmup procedure as loro-bench: build, then read, three passes.
  const warmupSnapshot = A.save(buildDocument(200))
  for (let pass = 0; pass < 3; pass++) {
    const loaded = A.load<PageDocument>(warmupSnapshot) as PageDocument
    for (const [id] of outline(loaded).ordered) textOf(loaded, id)
  }

  const version = await installedVersion()
  const reports: SizeReport[] = []
  for (const blocks of sizes) {
    console.log(`measuring ${blocks} blocks…`)
    reports.push(runSize(blocks))
  }

  const result = {
    measuredAt: new Date().toISOString(),
    automerge: version,
    bun: Bun.version,
    platform: `${process.platform} ${process.arch} ${os.release()}`,
    cpu: os.cpus()[0]?.model ?? 'unknown',
    memoryGiB: round(os.totalmem() / 1024 / 1024 / 1024),
    coldStartMs,
    workload: {
      kinds: KINDS,
      seed: 1,
      actor: 'bench-1',
      changePerBlock: true,
      mirrors: 'scripts/perf/loro-bench.ts',
    },
    sizes: reports,
  }

  console.log(
    [
      '',
      `@automerge/automerge ${version} · bun ${Bun.version} · ${result.platform} · ${result.cpu}`,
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
