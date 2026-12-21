#!/usr/bin/env bun
// AT-NC-10 / TR-NC-011: cross-runtime Automerge wire and mark-cost conformance between Rust
// `automerge = "=0.12.0"` (the `theorem-doc-session` page and its admission) and the pinned JS build
// `@automerge/automerge` 3.5.0-nteract.1.
//
//   PAGE_WIRE_BIN=<Theorem>/rustyredcore_THG/target/debug/examples/page_wire \
//     bun packages/automerge-editorjs/scripts/wire-check.ts [--out report.json]
//
// Build the binary with `cargo build --locked -p theorem-doc-session --example page_wire` in
// `rustyredcore_THG`. Every check runs the real Rust decoder and the real `PageDoc::admit`; nothing is
// faked. A missing binary is a failure, not a skip.

import * as A from '@automerge/automerge'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { orderKeyBetween } from '../src/fractional.ts'
import type { PageDocument } from '../src/page.ts'
import { blockView, loadPage, summary } from '../src/page.ts'
import { PageSession } from '../src/session.ts'
import { pageCapabilities, type RegistrationLike } from '../src/capabilities.ts'

const bin = process.env.PAGE_WIRE_BIN
const outIndex = process.argv.indexOf('--out')
const reportPath = outIndex > 0 ? process.argv[outIndex + 1] : undefined

interface Result {
  id: string
  claim: string
  ok: boolean
  detail?: unknown
}
const results: Result[] = []
const check = (id: string, claim: string, ok: boolean, detail?: unknown) => {
  results.push({ id, claim, ok, ...(ok ? {} : { detail }) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id}: ${claim}`)
  if (!ok) console.log('     ', JSON.stringify(detail).slice(0, 2000))
}

function rust(args: string[]): unknown {
  if (bin === undefined) throw new Error('PAGE_WIRE_BIN is not set')
  const run = spawnSync(bin, args, { encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`page_wire ${args[0]} exited ${run.status}: ${run.stderr}`)
  return run.stdout.trim() === '' ? undefined : JSON.parse(run.stdout)
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const dir = mkdtempSync(join(tmpdir(), 'page-wire-'))
let batchCount = 0

/** Write JS batches and let the Rust page admit them, in order, on top of `base`. */
function admit(base: Uint8Array, batches: Uint8Array[]): { ok: boolean; code?: string; summary?: unknown; page?: Uint8Array } {
  const basePath = join(dir, `base-${batchCount}.am`)
  const outPath = join(dir, `out-${batchCount}.am`)
  writeFileSync(basePath, base)
  const paths = batches.map((bytes, index) => {
    const path = join(dir, `batch-${batchCount}-${index}.am`)
    writeFileSync(path, bytes)
    return path
  })
  batchCount += 1
  const answer = rust(['admit', basePath, outPath, ...paths]) as {
    ok: boolean
    code?: string
    summary?: unknown
  }
  return answer.ok ? { ...answer, page: new Uint8Array(readFileSync(outPath)) } : answer
}

if (bin === undefined) {
  check('setup', 'PAGE_WIRE_BIN names the built page_wire example', false, 'unset')
} else {
  // 1. Rust -> JS: the page Rust wrote decodes to the same state in JS.
  rust(['emit', dir])
  const rustBytes = new Uint8Array(readFileSync(join(dir, 'page.am')))
  const rustSummary = JSON.parse(readFileSync(join(dir, 'page.json'), 'utf8'))
  const fromRust = loadPage(rustBytes, 'js-reader')
  check(
    'rust-to-js.decode',
    'a page Rust wrote (nested block, heading Int attr, unknown kind, emoji + combining text, bold and link marks, a merged concurrent move) decodes in JS to the identical summary',
    same(summary(fromRust), rustSummary),
    { js: summary(fromRust), rust: rustSummary },
  )

  // 2. Fractional order keys are byte-identical across runtimes.
  const cases = JSON.parse(readFileSync(join(dir, 'keys.json'), 'utf8')) as Array<{
    lower: string | null
    upper: string | null
    key: string
  }>
  const mismatched = cases.filter(
    (c) => orderKeyBetween(c.lower ?? undefined, c.upper ?? undefined) !== c.key,
  )
  check(
    'order-keys.identical',
    `the JS fractional index produces the Rust page's key for all ${cases.length} neighbour pairs (append, prepend, repeated insert after and before one block)`,
    mismatched.length === 0 && cases.length > 0,
    mismatched.slice(0, 5),
  )

  // 3. JS -> Rust: edits made in JS are decoded and admitted by the Rust page, with the same result.
  const js = new PageSession(loadPage(rustBytes, 'js-peer'))
  const start = js.heads()
  const b = blockView(js.doc, 'b').text
  const family = b.indexOf('👨')
  js.insertText('b', family, '👍')
  js.deleteText('b', 0, 1)
  js.insertText('b', 0, 'H')
  js.createBlock('j1', { kind: 'paragraph', text: 'nested from JS ✓' }, 'c', { at: 'last' })
  js.createBlock('j2', { kind: 'heading', text: 'JS heading', attrs: { level: 3 } }, null, { at: 'first' })
  js.setMark('j1', 0, 6, 'italic', true, 'after')
  js.setMark('j2', 0, 2, 'link', 'https://example.test/js', 'none')
  js.moveBlock('a', null, { at: 'after', block: 'h' })
  js.trashBlock('u')
  const forward = admit(rustBytes, [js.exportSince(start)])
  check(
    'js-to-rust.admit',
    'JS edits (emoji next to a ZWJ sequence, delete, nested create, heading with Int level, italic and link marks, move, trash) are admitted by PageDoc::admit',
    forward.ok,
    forward,
  )
  check(
    'js-to-rust.decode',
    'the Rust page holds exactly the state JS holds after admitting the JS batch',
    forward.ok && same(forward.summary, summary(js.doc)),
    { rust: forward.summary, js: summary(js.doc) },
  )
  if (forward.page !== undefined) {
    check(
      'round-trip.decode',
      'the page Rust saved after admission decodes in JS to the same state',
      same(summary(loadPage(forward.page, 'js-again')), summary(js.doc)),
    )
  }

  // 3b. Kind conversions, attribute writes, restore, undo and redo, written by the JS session's operations.
  const caps = pageCapabilities(
    JSON.parse(
      readFileSync(new URL('../../../src/lib/pages/registry/blocks-registration.json', import.meta.url), 'utf8'),
    ) as RegistrationLike,
  )
  const conv = new PageSession(loadPage(rustBytes, 'js-convert'))
  const convStart = conv.heads()
  conv.changeKind('a', 'heading', caps, { level: 3 })
  conv.setAttrs('a', { level: 4 }, caps)
  conv.changeKind('b', 'code', caps) // literal: clears the bold mark
  conv.changeKind('c', 'quote', caps)
  conv.trashBlock('h')
  conv.restoreBlock('h') // trash and restore share one open undo group
  conv.undo() // reverts that group: restore -> parked, trash -> visible again
  conv.undo() // the quote conversion, back to paragraph
  conv.redo() // quote again
  conv.undo()
  conv.redo()
  const converted = admit(rustBytes, [conv.exportSince(convStart)])
  check(
    'js-to-rust.convert',
    'JS kind conversions (paragraph -> heading with level, -> code clearing marks, -> quote), an attribute write, restore, undo and redo are admitted by PageDoc::admit to the state JS holds',
    converted.ok && same(converted.summary, summary(conv.doc)),
    { rust: converted, js: summary(conv.doc) },
  )

  // 3c. A composer's operations: a Markdown shortcut as one batch, split and join (a heading's level, a
  // checklist's ticks, marks, children moved up), a refused batch rolled back, and undo and redo through text
  // an undo put back.
  {
    const comp = new PageSession(loadPage(rustBytes, 'js-composer'))
    const compStart = comp.heads()
    comp.insertText('a', 0, '# ')
    comp.closeGroup()
    comp.batch('markdown heading', (tx) => {
      tx.deleteText('a', 0, 2)
      tx.changeKind('a', 'heading', caps, { level: 1 })
    })
    comp.undo() // the shortcut
    comp.undo() // the typing, through the characters the first undo put back
    comp.redo()
    comp.redo()
    comp.splitBlock('b', blockView(comp.doc, 'b').text.indexOf('world'), 's1', caps, {
      kind: 'heading',
      attrs: { level: 2 },
    })
    comp.createBlock('todo', { kind: 'checklist', text: 'one\ntwo\nthree' }, null, { at: 'last' })
    comp.setChecked('todo', [true, false, true])
    comp.splitBlock('todo', 'one\n'.length, 'todo2', caps, { kind: 'checklist' })
    comp.joinBlocks('todo2', 'todo', caps)
    comp.joinBlocks('b', 'h', caps) // b's child c moves to b's place
    comp.undo()
    comp.redo()
    let refused = false
    try {
      comp.batch('refused', (tx) => {
        tx.insertText('h', 0, 'x ')
        tx.changeKind('h', 'paragraph', caps, { level: 'not a level' })
      })
    } catch {
      refused = true
    }
    const composed = admit(rustBytes, [comp.exportSince(compStart)])
    check(
      'js-to-rust.composer',
      'JS composer operations (a batched Markdown shortcut undone and redone through restored text, split to a heading with an Int level, checklist split and join keeping ticks, a join moving children up, a refused batch rolled back) are admitted by PageDoc::admit to the state JS holds',
      refused && composed.ok && same(composed.summary, summary(comp.doc)),
      { refused, rust: composed, js: summary(comp.doc) },
    )
  }

  // 4. Concurrent moves from two JS peers, merged in JS, admitted in Rust.
  const p1 = new PageSession(loadPage(rustBytes, 'js-one'))
  const p2 = new PageSession(loadPage(rustBytes, 'js-two'))
  const base = p1.heads()
  p1.moveBlock('h', null, { at: 'last' })
  p1.insertText('h', 0, 'One ')
  p2.moveBlock('h', 'b', { at: 'first' })
  p2.insertText('h', 5, ' two')
  p1.importRemote(p2.exportSince(base))
  p2.importRemote(p1.exportSince(base))
  const concurrent = admit(rustBytes, [p1.exportSince(base)])
  check(
    'concurrent-moves.converge',
    'two JS peers that move and type into the same block converge, and the Rust page admits the merged history to the same state',
    same(summary(p1.doc), summary(p2.doc)) &&
      concurrent.ok &&
      same(concurrent.summary, summary(p1.doc)),
    { p1: summary(p1.doc), p2: summary(p2.doc), rust: concurrent },
  )

  // 5. Refusals: JS batches the Rust admission must refuse, each with its typed code.
  const refusal = (
    id: string,
    claim: string,
    expected: string,
    edit: (d: Record<string, any>) => void,
  ) => {
    const doc = loadPage(rustBytes, 'js-bad')
    const heads = A.getHeads(doc)
    const next = A.change(doc, (d) => edit(d as unknown as Record<string, any>))
    const answer = admit(rustBytes, [A.saveSince(next, heads)])
    check(id, claim, !answer.ok && answer.code === expected, answer)
  }
  refusal('refuse.hard-delete', 'a JS batch that deletes a block is refused as block_removed', 'block_removed', (d) => {
    delete d.blocks.c
  })
  refusal('refuse.alias', 'a JS batch that writes legacyAliases is refused as legacy_alias', 'legacy_alias', (d) => {
    d.legacyAliases['1@99'] = new A.ImmutableString('b')
  })
  refusal('refuse.text-replaced', 'a JS batch that replaces a block\'s text object is refused', 'immutable_block_key', (d) => {
    d.blocks.b.richText = 'replaced'
  })
  refusal('refuse.text-register', 'a JS kind written as collaborative Text instead of a scalar is refused as malformed_value', 'malformed_value', (d) => {
    d.blocks.a.kind = 'heading'
  })
  refusal('refuse.unregistered', 'a JS block of an unregistered kind with no payload is refused', 'unregistered_kind', (d) => {
    d.blocks.zz = {
      kind: new A.ImmutableString('not-a-kind'),
      parentId: null,
      orderKey: new A.ImmutableString('90'),
      trashedAt: null,
      richText: '',
      attrs: {},
    }
  })
  {
    // A page JS created on its own is unrelated history: never mergeable into this one.
    const foreign = A.change(A.init<Record<string, any>>(), (d) => {
      d.format = new A.ImmutableString('theorem.page')
      d.blocks = {}
    })
    const answer = admit(rustBytes, [A.save(foreign)])
    check(
      'refuse.foreign-history',
      'a JS batch rooted in another page\'s history is refused as foreign_history',
      !answer.ok && answer.code === 'foreign_history',
      answer,
    )
  }

  // 6. Mark write cost (span-write-cost): 200 sequential mark edits stay bounded, and Rust admits them.
  {
    const marker = new PageSession(loadPage(rustBytes, 'js-marks'))
    const heads = marker.heads()
    const len = blockView(marker.doc, 'b').text.length
    const sizes: number[] = []
    const times: number[] = []
    let previous = marker.heads()
    for (let i = 0; i < 200; i += 1) {
      const start = i % (len - 2)
      const startedAt = performance.now()
      marker.setMark('b', start, start + 2, i % 2 === 0 ? 'italic' : 'underline', i % 3 === 0 ? null : true, 'after')
      times.push(performance.now() - startedAt)
      sizes.push(marker.exportSince(previous).length)
      previous = marker.heads()
    }
    const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length
    const firstSize = mean(sizes.slice(0, 50))
    const lastSize = mean(sizes.slice(-50))
    const firstTime = mean(times.slice(0, 50))
    const lastTime = mean(times.slice(-50))
    const bounded = lastSize <= firstSize * 1.5 && lastTime <= firstTime * 3 + 2
    check(
      'mark-cost.bounded',
      `200 sequential mark edits: change size first50=${firstSize.toFixed(1)}B last50=${lastSize.toFixed(1)}B, edit time first50=${firstTime.toFixed(2)}ms last50=${lastTime.toFixed(2)}ms (bound: size x1.5, time x3+2ms)`,
      bounded,
      { firstSize, lastSize, firstTime, lastTime },
    )
    const marks = admit(rustBytes, [marker.exportSince(heads)])
    check(
      'mark-cost.admitted',
      'the Rust page admits the 200 mark edits and reads the same marks',
      marks.ok && same(marks.summary, summary(marker.doc)),
      marks.ok ? { rust: marks.summary, js: summary(marker.doc) } : marks,
    )
  }
}

const failed = results.filter((result) => !result.ok)
const report = {
  check: 'AT-NC-10',
  rust: 'automerge =0.12.0 (theorem-doc-session page_wire)',
  js: `@automerge/automerge ${JSON.parse(readFileSync(require.resolve('@automerge/automerge/package.json'), 'utf8')).version}`,
  passed: results.length - failed.length,
  failed: failed.length,
  results,
}
if (reportPath !== undefined) writeFileSync(reportPath, JSON.stringify(report, null, 2))
console.log(`${report.passed} passed, ${report.failed} failed`)
process.exit(failed.length === 0 && results.length > 1 ? 0 : 1)

export type { PageDocument }
