// SOURCING: @automerge/automerge 3.5.0-nteract.1 (change, load, save, clone, loadIncremental, saveSince,
// getBackend().materialize) and @theorem/automerge-editorjs's page writers. A decomposition probe for
// TR-NC-015, not a benchmark of record: it splits automerge-bench.ts's headline numbers into what the
// benchmark's setup pays (fresh loads per sample) and what a person on an open page pays (one change,
// one incremental merge), and times the parts of a load (WASM decode vs JS materialization).
//
// Run with: bun scripts/perf/automerge-probe.ts [--blocks 1000] [--json <path>]
//           bun scripts/perf/automerge-probe.ts --open-paths [--blocks 1000] [--json <path>]
//             (projection-first paint vs load-then-paint, and raw-handle cursor/fold vs the adapter's)
//           bun scripts/perf/automerge-probe.ts --memory-only[-raw] <saved page>
import * as A from '@automerge/automerge'
import {
  blockView,
  createBlock,
  createPage,
  editText,
  DeferredPage,
  editorBlocks,
  loadPage,
  outline,
  PageSession,
  projectPage,
  setMark,
  summary,
  type PageDocument,
  type PageProjection,
  type PageRoot,
} from '@theorem/automerge-editorjs'

const KINDS = ['paragraph', 'heading', 'list', 'checklist', 'quote', 'code'] as const
const WORDS = ['alpha', 'beta', 'gamma', 'the', 'registry', 'declaration', 'γειά', '東京', '数据', 'naïve', 'café', 'crème', 'résumé', '🙂', '🚀', 'λ']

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
  while (text.length < chars) text += (text ? ' ' : '') + WORDS[Math.floor(rand() * WORDS.length)]
  return text
}
function textFor(kind: string, rand: () => number): string {
  const sentences = Math.floor(rand() * 3) + 1
  switch (kind) {
    case 'heading': return filler(rand, 20 + Math.floor(rand() * 40))
    case 'list': return Array.from({ length: 3 }, () => `- ${filler(rand, 24)}`).join('\n')
    case 'checklist': return Array.from({ length: 3 }, () => filler(rand, 24)).join('\n')
    case 'code': return `fn main() {\n${Array.from({ length: 3 }, () => `    println!("${filler(rand, 20)}");`).join('\n')}\n}`
    default: return Array.from({ length: sentences }, () => filler(rand, 60)).join('\n\n')
  }
}
function markRuns(draft: PageRoot, id: string, body: string, rand: () => number, marks: boolean): void {
  const mark = (start: number, length: number, key: string, value: string | true) => {
    if (start + length > body.length) return
    if (marks) setMark(draft, id, start, start + length, key, value, key === 'link' || key === 'code' ? 'none' : 'after')
  }
  const at = Math.floor(rand() * Math.max(1, Math.floor(body.length / 4)))
  mark(at, 8, 'bold', true); mark(at + 10, 6, 'italic', true); mark(at + 18, 4, 'underline', true)
  mark(at + 24, 5, 'code', true); mark(0, 3, 'link', 'https://theoremharness.com')
  if (body.length > 120) mark(30, 4, 'highlight', true)
}
const blockId = (index: number) => `b${index.toString().padStart(6, '0')}`
function spec(index: number, rand: () => number) {
  const kind = KINDS[index % KINDS.length]!
  const attrs: Record<string, unknown> = {}
  if (kind === 'checklist') attrs.checked = [true, false, false]
  if (kind === 'code') attrs.language = 'rust'
  return { kind, attrs, body: textFor(kind, rand) }
}

const ms = (since: number) => Math.round((performance.now() - since) * 100) / 100
function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}
function time(runs: number, action: () => void): number {
  action()
  const took: number[] = []
  for (let i = 0; i < runs; i++) { const t = performance.now(); action(); took.push(ms(t)) }
  return median(took)
}

/** A change on a fresh writable clone of `base`; only the change is timed. */
function timeChange(runs: number, base: PageDocument, fn: (draft: PageRoot) => void): number {
  const took: number[] = []
  for (let i = 0; i <= runs; i++) {
    const copy = A.clone(base) as PageDocument
    const t = performance.now()
    A.change(copy, fn)
    if (i > 0) took.push(ms(t))
  }
  return median(took)
}

/** The bench's build: one A.change per appended block, through createBlock's sibling scan. Per-append ms by position. */
function buildPerChange(blocks: number, marks: boolean, probeAt: number[], useView = false): { doc: PageDocument; appendMs: Record<number, number>; totalMs: number } {
  const rand = mulberry32(1)
  let doc = createPage('bench-1')
  const appendMs: Record<number, number> = {}
  const start = performance.now()
  for (let index = 0; index < blocks; index++) {
    const { kind, attrs, body } = spec(index, rand)
    const t = performance.now()
    const base = doc
    doc = A.change(doc, (draft) => {
      createBlock(draft, blockId(index), { kind, text: body, attrs }, null, { at: 'last' }, useView ? base : undefined)
      markRuns(draft, blockId(index), body, rand, marks)
    })
    if (probeAt.includes(index)) appendMs[index] = ms(t)
  }
  return { doc, appendMs, totalMs: ms(start) }
}

/** One change for the whole page (batched initialization), same blocks and keys. */
function buildOneChange(blocks: number, marks: boolean): { doc: PageDocument; totalMs: number } {
  const rand = mulberry32(1)
  const start = performance.now()
  const doc = A.change(createPage('bench-1'), (draft) => {
    for (let index = 0; index < blocks; index++) {
      const { kind, attrs, body } = spec(index, rand)
      createBlock(draft, blockId(index), { kind, text: body, attrs }, null, { at: 'last' })
      markRuns(draft, blockId(index), body, rand, marks)
    }
  })
  return { doc, totalMs: ms(start) }
}

function main(): void {
  const flag = (name: string) => { const at = process.argv.indexOf(name); return at >= 0 ? process.argv[at + 1] : undefined }
  const blocks = Number.parseInt(flag('--blocks') ?? '1000', 10)
  const jsonAt = flag('--json')
  const report: Record<string, unknown> = { automerge: '3.5.0-nteract.1', bun: Bun.version, blocks }

  // --- 1. Build: where the quadratic time goes.
  const probeAt = [0, Math.floor(blocks / 10), Math.floor(blocks / 2), blocks - 1]
  const perChange = buildPerChange(blocks, true, probeAt)
  report.buildPerChangeMs = perChange.totalMs
  report.appendMsAtIndex = perChange.appendMs
  const doc = perChange.doc
  // The sibling scan alone, read through a change draft vs from the materialized document.
  let draftScanMs = 0
  A.change(A.clone(doc), (draft) => {
    const t = performance.now()
    for (const id of Object.keys(draft.blocks)) { const b = draft.blocks[id]!; void b.parentId; void b.orderKey; void b.trashedAt }
    draftScanMs = ms(t)
  })
  report.siblingScanThroughDraftMs = draftScanMs
  report.siblingScanMaterializedMs = time(9, () => {
    for (const id of Object.keys(doc.blocks)) { const b = doc.blocks[id]!; void b.parentId; void b.orderKey; void b.trashedAt }
  })
  // An append that writes the same record with a precomputed key: the change itself, no scan.
  report.appendWithoutScanMs = timeChange(9, doc, (draft) => { draft.blocks['zz'] = { kind: new A.ImmutableString('paragraph'), parentId: null, orderKey: new A.ImmutableString('FF80'), trashedAt: null, richText: 'x', attrs: {} } as never })
  report.appendThroughCreateBlockMs = timeChange(9, doc, (draft) => createBlock(draft, 'zz', { kind: 'paragraph', text: 'x' }, null, { at: 'last' }))
  // The session's path after the fix: the scan reads the materialized document the change starts on.
  report.appendThroughCreateBlockWithViewMs = timeChange(9, doc, (draft) => createBlock(draft, 'zz', { kind: 'paragraph', text: 'x' }, null, { at: 'last' }, doc))
  if (process.argv.includes('--with-view-build')) {
    const viewed = buildPerChange(blocks, true, probeAt, true)
    report.buildPerChangeWithViewMs = viewed.totalMs
    report.appendWithViewMsAtIndex = viewed.appendMs
    // Same blocks, same keys: the fast path must write the same page.
    if (JSON.stringify(outline(viewed.doc)) !== JSON.stringify(outline(doc))) throw new Error('view build diverged')
  }
  const oneChange = buildOneChange(blocks, true)
  report.buildOneChangeMs = oneChange.totalMs

  // --- 2. Open: WASM decode vs JS materialization, and what the history shape costs.
  const snapshot = A.save(doc)
  const oneChangeSnapshot = A.save(oneChange.doc)
  const plain = buildOneChange(blocks, false).doc
  const plainSnapshot = A.save(plain)
  report.snapshotKiB = { perChange: +(snapshot.length / 1024).toFixed(1), oneChange: +(oneChangeSnapshot.length / 1024).toFixed(1), oneChangeNoMarks: +(plainSnapshot.length / 1024).toFixed(1) }
  const loaded = A.load<PageRoot>(snapshot)
  report.loadMs = {
    perChange: time(5, () => { A.load(snapshot) }),
    perChangeUnchecked: time(5, () => { A.load(snapshot, { unchecked: true } as never) }),
    oneChange: time(5, () => { A.load(oneChangeSnapshot) }),
    oneChangeNoMarks: time(5, () => { A.load(plainSnapshot) }),
  }
  report.materializeOnlyMs = time(5, () => { A.getBackend(loaded).materialize('/') })
  report.cloneOpenDocMs = time(5, () => { A.clone(loaded) })
  report.outlineMs = time(9, () => { outline(loaded) })
  report.outlinePlusBlockViewsMs = time(5, () => { for (const [id] of outline(loaded).ordered) blockView(loaded, id) })

  // --- 3. Edit and merge on an already open page (the user path), vs the bench's load-per-sample.
  const ids = outline(loaded).ordered.map(([id]) => id)
  const first = ids[0]!, last = ids[ids.length - 1]!
  let open = A.load<PageDocument>(snapshot, { actor: '0b' }) as PageDocument
  const editFirst = (() => { const t = performance.now(); open = A.change(open, (d) => editText(d, first, 0, 0, 'E')); return ms(t) })()
  const editLater: number[] = []
  for (let i = 0; i < 9; i++) { const t = performance.now(); open = A.change(open, (d) => editText(d, first, 0, 0, 'E')); editLater.push(ms(t)) }
  report.editMs = { firstAfterLoad: editFirst, subsequentMedian: median(editLater) }
  // Two replicas already open (clones, not loads), each edits one block; the reader is already open too.
  const mergeSamples: number[] = []
  const encodeSamples: number[] = []
  for (let run = 0; run < 7; run++) {
    let a = A.clone(loaded, { actor: '02' }) as PageDocument
    let b = A.clone(loaded, { actor: '03' }) as PageDocument
    let reader = A.clone(loaded) as PageDocument
    const ha = A.getHeads(a), hb = A.getHeads(b)
    a = A.change(a, (d) => editText(d, first, 0, 0, 'First. '))
    b = A.change(b, (d) => editText(d, last, 0, 0, 'Second. '))
    let t = performance.now()
    const ua = A.saveSince(a, ha), ub = A.saveSince(b, hb)
    encodeSamples.push(ms(t))
    t = performance.now()
    reader = A.loadIncremental(reader, ua)
    reader = A.loadIncremental(reader, ub)
    mergeSamples.push(ms(t))
    if (!String(reader.blocks[first]!.richText).startsWith('First. ') || !String(reader.blocks[last]!.richText).startsWith('Second. ')) throw new Error('merge lost an edit')
  }
  report.openPageConcurrentMergeMs = { encodeBoth: median(encodeSamples), mergeBoth: median(mergeSamples) }

  // --- 4. Memory of one open page in a process that did nothing else is measured by --memory-only.
  console.log(JSON.stringify(report, null, 2))
  if (jsonAt) Bun.write(jsonAt, `${JSON.stringify(report, null, 2)}\n`)
}

/*
 * Open paths. The adapter's `pageCursor` and `foldInto` (src/lib/sync/automerge/adapter.ts at 461d0a17) are
 * replicated here verbatim in behaviour, because the adapter imports app modules a script cannot load:
 * pageCursor = getHeads(A.load(bytes)); foldInto = A.load(base) + A.loadIncremental per payload +
 * getMissingDeps, then `fold` saves and `delivery` checks hasHeads and saves since a cursor.
 * The raw alternative works on the document's WASM handle (`A.getBackend`) and never builds the JS tree.
 */
function rawHandle(bytes: Uint8Array) {
  const handle = A.getBackend(A.init<unknown>())
  handle.loadIncremental(bytes)
  return handle
}
const adapterFold = (base: Uint8Array, payloads: Uint8Array[]) => {
  let doc = A.load<unknown>(base)
  for (const bytes of payloads) doc = A.loadIncremental(doc, bytes)
  if (A.getMissingDeps(doc, []).length > 0) throw new Error('pending_dependency')
  return doc
}
const rawFold = (base: Uint8Array, payloads: Uint8Array[]) => {
  const handle = rawHandle(base)
  for (const bytes of payloads) handle.loadIncremental(bytes)
  if (handle.getMissingDeps([]).length > 0) throw new Error('pending_dependency')
  return handle
}
const sameHeads = (a: A.Heads, b: A.Heads) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())

function openPaths(): void {
  const flag = (name: string) => { const at = process.argv.indexOf(name); return at >= 0 ? process.argv[at + 1] : undefined }
  const blocks = Number.parseInt(flag('--blocks') ?? '1000', 10)
  const jsonAt = flag('--json')
  const report: Record<string, unknown> = { automerge: '3.5.0-nteract.1', bun: Bun.version, blocks, mode: 'open-paths' }
  // One change per block, as a page that was typed is (the realistic history shape), built on the fast path.
  const doc = buildPerChange(blocks, true, [], true).doc
  const snapshot = A.save(doc)
  const projection = projectPage(doc)
  const kept = JSON.stringify(projection)
  report.snapshotKiB = +(snapshot.length / 1024).toFixed(1)
  report.projectionJsonKiB = +(kept.length / 1024).toFixed(1)

  // --- Paint: Editor.js data ready, by each path. Both produce the same blocks (checked below).
  report.paintMs = {
    loadThenProject: time(5, () => { editorBlocks(projectPage(loadPage(snapshot, 'reader'))) }),
    fromKeptProjection: time(9, () => { editorBlocks(new DeferredPage(JSON.parse(kept) as PageProjection).projection) }),
  }
  if (JSON.stringify(editorBlocks(JSON.parse(kept) as PageProjection)) !== JSON.stringify(editorBlocks(projectPage(loadPage(snapshot, 'reader'))))) {
    throw new Error('projection paint differs from load paint')
  }
  // Producing a projection on an open page (what a save-time cache or a worker would pay), and hydrating.
  const open = loadPage(snapshot, 'reader')
  report.projectOpenPageMs = time(5, () => { projectPage(open) })
  report.projectOpenPageWithoutMarksMs = time(5, () => { for (const [id] of outline(open).ordered) blockView(open, id) })
  report.hydrateMs = time(5, () => {
    const page = new DeferredPage(projection)
    if (page.hydrate(snapshot, 'person').relation !== 'same') throw new Error('hydration saw another revision')
  })

  // --- Selection anchors on the open page: one A.getCursor per anchor, and resolving it back.
  {
    const ordered = outline(open).ordered.map(([id]) => id)
    const mid = ordered[Math.floor(ordered.length / 2)]!
    const path = ['blocks', mid, 'richText']
    const size = String(open.blocks[mid]!.richText).length
    const samples: number[] = []
    const back: number[] = []
    const cursors: A.Cursor[] = []
    for (let i = 0; i < 200; i++) {
      let t = performance.now()
      const cursor = A.getCursor(open, path, i % size)
      samples.push((performance.now() - t) * 1000)
      cursors.push(cursor)
      t = performance.now()
      A.getCursorPosition(open, path, cursor)
      back.push((performance.now() - t) * 1000)
    }
    const p = (xs: number[], q: number) => +[...xs].sort((a, b) => a - b)[Math.floor(xs.length * q)]!.toFixed(1)
    report.selectionAnchorUs = {
      getCursor: { p50: p(samples, 0.5), p95: p(samples, 0.95) },
      getCursorPosition: { p50: p(back, 0.5), p95: p(back, 0.95) },
      blockTextLength: size,
    }
  }

  // --- One paste through the session (the binding's write path for a paste: one insertText), on the open
  // page: insert, undo and redo, against the bare text edit with no undo bookkeeping. Session level only:
  // the DOM read and Editor.js redraw of a real paste are not in these numbers.
  {
    const mid = outline(open).ordered.map(([id]) => id)[Math.floor(blocks / 2)]!
    const paste: Record<string, unknown> = {}
    for (const chars of [1000, 10000]) {
      const text = 'x'.repeat(chars)
      const bare: number[] = [], insert: number[] = [], undo: number[] = [], redo: number[] = []
      for (let run = 0; run < 3; run++) {
        const fresh = loadPage(snapshot, 'person')
        let t = performance.now()
        A.change(fresh, (d) => editText(d, mid, 0, 0, text))
        bare.push(performance.now() - t)
        const session = new PageSession(loadPage(snapshot, 'person'))
        const before = blockView(session.doc, mid).text
        t = performance.now()
        session.insertText(mid, 0, text)
        session.closeGroup()
        insert.push(performance.now() - t)
        t = performance.now()
        session.undo()
        undo.push(performance.now() - t)
        if (blockView(session.doc, mid).text !== before) throw new Error('paste undo left text behind')
        t = performance.now()
        session.redo()
        redo.push(performance.now() - t)
        if (blockView(session.doc, mid).text !== text + before) throw new Error('paste redo differs')
      }
      const r = (xs: number[]) => Math.round(median(xs) * 100) / 100
      paste[chars] = { bareEditMs: r(bare), insertMs: r(insert), undoMs: r(undo), redoMs: r(redo) }
    }
    // Typing: 300 one-character steps in one undo group (the worst case of per-step undo bookkeeping).
    const typing: number[] = [], typingUndo: number[] = []
    for (let run = 0; run < 3; run++) {
      const session = new PageSession(loadPage(snapshot, 'person'))
      const before = blockView(session.doc, mid).text
      let t = performance.now()
      for (let i = 0; i < 300; i++) session.insertText(mid, i, 'y')
      session.closeGroup()
      typing.push(performance.now() - t)
      t = performance.now()
      session.undo()
      typingUndo.push(performance.now() - t)
      if (blockView(session.doc, mid).text !== before) throw new Error('typing undo left text behind')
    }
    const r = (xs: number[]) => Math.round(median(xs) * 100) / 100
    paste.typed300Steps = { typeMs: r(typing), undoMs: r(typingUndo) }
    report.pasteMs = paste
  }

  // --- Cursor of stored bytes: adapter pageCursor vs raw handle.
  const loadedHeads = A.getHeads(A.load<unknown>(snapshot))
  if (!sameHeads(rawHandle(snapshot).getHeads(), loadedHeads)) throw new Error('raw heads differ')
  report.cursorMs = {
    adapterLoad: time(5, () => { A.getHeads(A.load<unknown>(snapshot)) }),
    rawHandle: time(5, () => { const h = rawHandle(snapshot); h.getHeads(); h.free() }),
  }

  // --- Fold: a stored base plus eight small batches, as the outbox holds them.
  const payloads: Uint8Array[] = []
  let writer = A.load<PageDocument>(snapshot, { actor: '0c' }) as PageDocument
  const ids = outline(writer).ordered.map(([id]) => id)
  for (let i = 0; i < 8; i++) {
    const heads = A.getHeads(writer)
    writer = A.change(writer, (d) => editText(d, ids[(i * 97) % ids.length]!, 0, 0, `edit ${i} `))
    payloads.push(A.saveSince(writer, heads))
  }
  const viaAdapter = adapterFold(snapshot, payloads)
  const viaRaw = rawFold(snapshot, payloads)
  const adapterSaved = A.save(viaAdapter)
  const rawSaved = viaRaw.save()
  if (!sameHeads(viaRaw.getHeads(), A.getHeads(viaAdapter))) throw new Error('raw fold heads differ')
  const rawReread = loadPage(rawSaved, 'check')
  if (JSON.stringify(summary(rawReread)) !== JSON.stringify(summary(loadPage(adapterSaved, 'check')))) throw new Error('raw fold content differs')
  report.foldCorrectness = { sameHeads: true, sameSummary: true, identicalSavedBytes: Buffer.compare(Buffer.from(adapterSaved), Buffer.from(rawSaved)) === 0 }
  // `delivery`: everything after a cursor the server holds (the base's heads).
  const cursorHeads = A.getHeads(A.load<unknown>(snapshot))
  const adapterSince = A.saveSince(viaAdapter, cursorHeads)
  const rawSince = viaRaw.saveSince(cursorHeads)
  report.deliveryIdenticalBytes = Buffer.compare(Buffer.from(adapterSince), Buffer.from(rawSince)) === 0
  report.foldMs = {
    adapterFoldAndSave: time(5, () => { A.save(adapterFold(snapshot, payloads)) }),
    rawFoldAndSave: time(5, () => { const h = rawFold(snapshot, payloads); h.save(); h.free() }),
    adapterDelivery: time(5, () => { const d = adapterFold(snapshot, payloads); if (!A.hasHeads(d, cursorHeads)) throw new Error('behind'); A.saveSince(d, cursorHeads) }),
    rawDelivery: time(5, () => {
      const h = rawFold(snapshot, payloads)
      if (cursorHeads.some((head) => h.getChangeByHash(head) === null)) throw new Error('behind')
      h.saveSince(cursorHeads)
      h.free()
    }),
  }
  console.log(JSON.stringify(report, null, 2))
  if (jsonAt) Bun.write(jsonAt, `${JSON.stringify(report, null, 2)}\n`)
}

/** Fresh-process memory: load one saved page and report RSS before/after (the bench's RSS is the whole run's high-water mark). */
async function memoryOnly(path: string): Promise<void> {
  const bytes = new Uint8Array(await Bun.file(path).arrayBuffer())
  Bun.gc(true)
  const before = process.memoryUsage().rss
  const doc = A.load<PageRoot>(bytes)
  for (const [id] of outline(doc).ordered) blockView(doc, id)
  Bun.gc(true)
  const after = process.memoryUsage().rss
  console.log(JSON.stringify({ snapshotKiB: +(bytes.length / 1024).toFixed(1), rssBeforeMiB: +(before / 1048576).toFixed(1), rssAfterMiB: +(after / 1048576).toFixed(1), deltaMiB: +((after - before) / 1048576).toFixed(1) }))
}

/** Fresh-process memory of the raw handle alone (what a cursor or fold holds while it runs). */
async function memoryOnlyRaw(path: string): Promise<void> {
  const bytes = new Uint8Array(await Bun.file(path).arrayBuffer())
  Bun.gc(true)
  const before = process.memoryUsage().rss
  const handle = rawHandle(bytes)
  handle.getHeads()
  Bun.gc(true)
  const after = process.memoryUsage().rss
  console.log(JSON.stringify({ snapshotKiB: +(bytes.length / 1024).toFixed(1), rssBeforeMiB: +(before / 1048576).toFixed(1), rssAfterMiB: +(after / 1048576).toFixed(1), deltaMiB: +((after - before) / 1048576).toFixed(1) }))
}

const memAt = process.argv.indexOf('--memory-only')
const rawAt = process.argv.indexOf('--memory-only-raw')
if (rawAt >= 0) await memoryOnlyRaw(process.argv[rawAt + 1]!)
else if (memAt >= 0) await memoryOnly(process.argv[memAt + 1]!)
else if (process.argv.includes('--open-paths')) openPaths()
else main()
