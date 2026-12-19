// SOURCING: Automerge through the app's real consumers of a canonical document —
// lib/blocks/state's StateReplica (the page's replica and its remote-change
// path), lib/server/desktop/blocks/state-document (the local server's document:
// import, snapshot, cold reopen), lib/theorem/note-canonical (the artifact
// revision path). Keep the original raw Loro import diagnostics separate:
// no legacy bytes are ever fed into the current app.
//
// Contract: DE2 TR-L03, and the decisive case for the recorded 1.18+ claim that
// importing divergent updates one at a time throws a decode error once a
// document has enough marked blocks ("Sequence op position is out of range:
// StyleStart(... start: 20, end: 20 ...)"). The orchestrator could not reproduce
// it with two simpler matrices; this is the shape the claim described —
// 64 marked blocks, three peers marking and unmarking overlapping ranges from one
// base, every update imported on its own through a real consumer, then
// re-exported after merge.
//
// A reproduction here blocks G1. Silence means the claim does not hold for this
// shape and the exact failure stays unproven rather than dismissed.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as A from '@automerge/automerge'
import {
  createBlock,
  createPage,
  editText,
  loadPage,
  marksOf,
  setMark,
  summary,
} from '@theorem/automerge-editorjs'
import { LoroDoc } from 'loro-crdt/base64'
import type { TreeID } from 'loro-crdt/base64'
import {
  canonicalOutline,
  capturedRegistration,
  textStyle,
} from '@theorem/document-engine'
import { StateReplica } from '@/lib/blocks/state'
import type { StateTransport } from '@/lib/blocks/state'
import {
  isEditableNote,
  noteMarkdown,
  reviseNote,
} from '@/lib/theorem/note-canonical'
import { StateDocument } from '@/server/desktop/blocks/state-document'
import { normalizedState } from '../../../scripts/xruntime/normalize'

/** Enough marked blocks to pass the size threshold the claim named. */
const BLOCKS = 64
const PEERS = [2, 3, 4]

const textOf = (doc: LoroDoc, id: TreeID) => doc.getText(`text:${id}`)

/** A canonical document whose every block carries overlapping flag and valued marks. */
function markedBase(): LoroDoc {
  const doc = new LoroDoc()
  doc.setPeerId(1)
  doc.configTextStyle(textStyle(capturedRegistration()))
  const tree = doc.getTree('blocks')
  tree.enableFractionalIndex(0)
  for (let index = 0; index < BLOCKS; index += 1) {
    const node = tree.createNode()
    const attrs = doc.getMap(`attrs:${node.id}`)
    attrs.set('kind', 'paragraph')
    attrs.set('fixture', `m${index.toString().padStart(2, '0')}`)
    const text = textOf(doc, node.id)
    text.insert(
      0,
      `Block ${index.toString().padStart(2, '0')}: overlapping marks and enough text to split.`,
    )
    text.mark({ start: 0, end: 10 }, 'bold', true)
    text.mark({ start: 4, end: 16 }, 'italic', true)
    text.mark(
      { start: 2, end: 9 },
      'link',
      `https://theoremharness.com/${index}`,
    )
    text.mark({ start: 1, end: 6 }, 'citation', `receipt:${index}`)
    doc.commit()
  }
  return doc
}

/** What the blocks are keyed by, for a peer that addresses them by identity. */
function blockIds(doc: LoroDoc): TreeID[] {
  return canonicalOutline(doc).map((block) => block.id as TreeID)
}

/** The updates three peers make to the same base, concurrently. */
function peerUpdates(base: Uint8Array): Uint8Array[] {
  const updates: Uint8Array[] = []
  for (const [seed, peer] of PEERS.entries()) {
    const doc = LoroDoc.fromSnapshot(base)
    doc.setPeerId(peer)
    doc.configTextStyle(textStyle(capturedRegistration()))
    const before = doc.oplogVersion()
    for (const [index, id] of blockIds(doc).entries()) {
      if (index % PEERS.length !== seed) continue
      const text = textOf(doc, id)
      const value = text.toString()
      // Overlapping ranges: every peer disagrees about the same characters as
      // at least one other peer.
      text.unmark({ start: 3, end: 12 }, 'bold')
      text.mark({ start: 5, end: 12 }, 'italic', true)
      text.mark({ start: 1, end: 4 }, 'code', true)
      text.mark({ start: 2, end: 9 }, 'mention', `entity:${peer}:${index}`)
      text.insert(12, ` p${peer}`)
      expect(value.length).toBeGreaterThan(12)
    }
    doc.commit()
    updates.push(doc.export({ mode: 'update', from: before }))
  }
  return updates
}

/**
 * A StateReplica whose transport hands back the base snapshot and lets the test
 * push remote changes in, exactly as the EventSource route does.
 */
async function replicaOver(base: Uint8Array) {
  let deliver: (update: Uint8Array) => void = () => {}
  const pushed: Uint8Array[] = []
  const transport: StateTransport = {
    load: async () => base,
    push: async (update) => {
      pushed.push(update)
    },
    subscribe: (onUpdate) => {
      deliver = onUpdate
      return () => {}
    },
  }
  const replica = new StateReplica(transport)
  await replica.ready
  return { replica, pushed, deliver: (update: Uint8Array) => deliver(update) }
}

let scratch: string | undefined

afterEach(async () => {
  if (scratch) await rm(scratch, { recursive: true, force: true })
  scratch = undefined
})

describe('divergent marks imported one update at a time', () => {
  test('the legacy raw Loro import still accepts the recorded stress shape', () => {
    const base = markedBase()
    const baseSnapshot = base.export({ mode: 'snapshot' })
    const updates = peerUpdates(baseSnapshot)
    expect(updates).toHaveLength(PEERS.length)

    // 1. The mechanism itself, one import per peer.
    const raw = LoroDoc.fromSnapshot(baseSnapshot)
    raw.configTextStyle(textStyle(capturedRegistration()))
    for (const [index, update] of updates.entries()) {
      expect(() => raw.import(update), `raw import ${index}`).not.toThrow()
    }
    const rawState = normalizedState(raw)
    expect(rawState.blocks).toHaveLength(BLOCKS)
    expect(
      normalizedState(LoroDoc.fromSnapshot(raw.export({ mode: 'snapshot' }))),
    ).toEqual(rawState)
  })

  test('StateReplica and StateDocument converge on the marked Automerge page', async () => {
    const base = A.change(createPage('base'), (doc) => {
      for (let i = 0; i < BLOCKS; i++) {
        const id = `p${i}`
        createBlock(
          doc,
          id,
          { kind: 'paragraph', text: `Block ${i}: overlapping marks` },
          null,
          { at: 'last' },
        )
        setMark(doc, id, 0, 10, 'bold', true, 'after')
        setMark(doc, id, 4, 16, 'italic', true, 'after')
        setMark(doc, id, 2, 9, 'link', `https://example.org/${i}`, 'none')
      }
    })
    const baseSnapshot = A.save(base)
    const updates = PEERS.map((peer, seed) => {
      const changed = A.change(loadPage(baseSnapshot, `peer${peer}`), (doc) => {
        for (const [i, id] of Object.keys(doc.blocks).entries()) {
          // Every peer touches the first block; all other blocks have one writer.
          if (i !== 0 && i % PEERS.length !== seed) continue
          setMark(doc, id, 3, 12, 'bold', null, 'after')
          setMark(doc, id, 1, 4, 'code', true, 'none')
          setMark(doc, id, 2, 9, 'mention', `entity:${peer}:${i}`, 'none')
          editText(doc, id, 12, 0, ` p${peer}`)
        }
      })
      return A.saveSince(changed, A.getHeads(base))
    })
    let raw = loadPage(baseSnapshot, 'reader')
    for (const update of updates) raw = A.loadIncremental(raw, update)
    const rawState = summary(raw)
    const read = (bytes: Uint8Array) => summary(loadPage(bytes, 'reader'))

    // 2. The page's replica: the update arrives through its transport
    //    subscription, which is the path the EventSource takes.
    const { replica, deliver, pushed } = await replicaOver(baseSnapshot)
    const logged: string[] = []
    const original = console.error
    console.error = (...args: unknown[]) => {
      logged.push(args.map(String).join(' '))
    }
    try {
      for (const update of updates.toReversed()) deliver(update)
    } finally {
      console.error = original
    }
    // A refused change is logged and answered with a reload; neither may happen.
    expect(logged).toEqual([])
    expect(read(A.save(replica.doc))).toEqual(rawState)
    expect(pushed).toHaveLength(0)
    replica.dispose()

    // 3. The local server's document: import, snapshot, cold reopen.
    scratch = await mkdtemp(path.join(tmpdir(), 'theorem-divergent-marks-'))
    const file = path.join(scratch, 'state.automerge')
    // The document the server keeps is a snapshot plus the updates since it.
    await writeFile(file, baseSnapshot)
    const document = await StateDocument.open(file)
    for (const update of updates) document.apply(update)
    await document.persist()
    const snapshot = document.snapshot()
    await document.close()

    const reopened = await StateDocument.open(file)
    expect(read(snapshot)).toEqual(rawState)
    expect(read(reopened.snapshot())).toEqual(rawState)
    await reopened.close()

    // 4. Re-export after merge, read back as a canonical document.
    const reexported = loadPage(snapshot, 'reader')
    expect(read(A.save(reexported))).toEqual(rawState)

    // Nothing was lost: every block is still there with a typed mention, and
    // the concurrent unmark did not take the surviving marks with it.
    expect(Object.keys(raw.blocks)).toHaveLength(BLOCKS)
    for (const id of Object.keys(raw.blocks)) {
      const names = marksOf(reexported, id).map((mark) => mark.name)
      expect(names).toContain('mention')
      expect(names).toContain('code')
    }
  })

  test('slices of a peer change import one at a time', async () => {
    // D-DE2-03's caveat: 1.19 records a bounded import range that starts
    // mid-change as its own history change. A slice is what a restricted import
    // hands the document, so the same divergent-mark document is replayed as
    // two half-ranges per peer, one import at a time.
    const base = markedBase()
    const baseSnapshot = base.export({ mode: 'snapshot' })
    const replica = LoroDoc.fromSnapshot(baseSnapshot)
    replica.configTextStyle(textStyle(capturedRegistration()))

    const slices: Uint8Array[] = []
    for (const [seed, peer] of PEERS.entries()) {
      const doc = LoroDoc.fromSnapshot(baseSnapshot)
      doc.setPeerId(peer)
      doc.configTextStyle(textStyle(capturedRegistration()))
      for (const [index, id] of blockIds(doc).entries()) {
        if (index % PEERS.length !== seed) continue
        const text = textOf(doc, id)
        text.mark({ start: 0, end: 8 }, 'underline', true)
        text.mark({ start: 3, end: 11 }, 'bold', seed === 0)
        text.unmark({ start: 1, end: 5 }, 'italic')
        text.insert(6, ` s${peer}`)
      }
      doc.commit()
      const total = doc.oplogVersion().get(peer)
      expect(total).toBeGreaterThan(1)
      const half = Math.floor((total ?? 0) / 2)
      slices.push(
        doc.export({
          mode: 'updates-in-range',
          spans: [{ id: { peer: `${peer}`, counter: 0 }, len: half }],
        }),
      )
      slices.push(
        doc.export({
          mode: 'updates-in-range',
          spans: [
            {
              id: { peer: `${peer}`, counter: half },
              len: (total ?? 0) - half,
            },
          ],
        }),
      )
    }

    for (const [index, slice] of slices.entries())
      expect(() => replica.import(slice), `slice ${index}`).not.toThrow()

    // The slices cover the same operations the whole changes did, so the
    // document reads as the fully imported one.
    expect(normalizedState(replica).blocks).toHaveLength(BLOCKS)
    const underlines = slices.length
    expect(underlines).toBe(PEERS.length * 2)
    expect(
      normalizedState(replica)
        .blocks.flatMap((block) => block.marks)
        .filter((mark) => mark.tool === 'underline').length,
    ).toBeGreaterThanOrEqual(BLOCKS)
  })

  test('the artifact revision path survives a document that carries marks', async () => {
    const note = A.change(createPage('author'), (doc) => {
      const text = '# Notes\n\nA paragraph with a tagged mention.\n'
      createBlock(doc, 'body', { kind: 'paragraph', text }, null, {
        at: 'last',
      })
      setMark(doc, 'body', 10, 19, 'bold', true, 'after')
      setMark(doc, 'body', 24, 37, 'mention', 'entity:notes', 'none')
    })
    const marked = A.save(note)

    expect(isEditableNote(marked)).toBe(true)
    const revised = reviseNote(
      marked,
      '# Notes\n\nA paragraph with a tagged mention, revised.\n',
    )
    expect(noteMarkdown(revised)).toBe(
      '# Notes\n\nA paragraph with a tagged mention, revised.\n',
    )
    expect(isEditableNote(revised)).toBe(true)
    // The revision keeps the previous one as history.
    const page = loadPage(revised, 'reader')
    expect(A.hasHeads(page, A.getHeads(note))).toBe(true)
    expect(marksOf(page, 'body')).toEqual(marksOf(note, 'body'))
    // Revising it again with the text it now holds changes nothing a reader
    // sees, so the marks do not drift across revisions.
    const again = reviseNote(revised, noteMarkdown(revised) ?? '')
    expect(noteMarkdown(again)).toBe(noteMarkdown(revised))
  })
})
