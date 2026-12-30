// Whatever a session writes, its listeners are told, so a host that sends the page whenever it is told never
// leaves an edit behind. The host here is that: on each announcement it takes what the session wrote since the
// last one (`exportSince`) and applies it to a copy of the starting page. After every top-level call, however it
// ended (a batch whose function threw, a listener that threw, wrote or read, a remote import, an undo, a nested
// batch, `as()`), the copy must hold exactly the session's page, heads and all: nothing written and not told.
import { describe, expect, test } from 'bun:test'
import * as A from '@automerge/automerge'
import { createPage, loadPage, summary } from '../src/page.ts'
import { PageSession } from '../src/session.ts'

/** A small deterministic generator, so a failing seed can be replayed. */
function random(seed: number) {
  let state = seed >>> 0 || 1
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return (state >>> 8) % below
  }
}

function setup(seed: number, misbehave: Array<'throwing' | 'reading' | 'writing'>) {
  const pick = random(seed)
  const start = createPage('start')
  const startBytes = A.save(start)
  const session = new PageSession(loadPage(startBytes, 'person'), { now: () => '2026-12-22T00:00:00.000Z' })
  const peer = new PageSession(loadPage(startBytes, 'peer'))
  const copy = new PageSession(loadPage(startBytes, 'copy'))
  let sent = session.heads()
  const told: string[] = []
  const host = () => {
    const bytes = session.exportSince(sent)
    sent = session.heads()
    copy.importRemote(bytes)
  }
  // Listeners of every misbehaviour a host may be given, before the host and after it, by seed.
  const throwing = () => {
    told.push('throwing listener')
    throw new Error('a listener threw')
  }
  const reading = () => {
    void session.doc.blocks
    void session.heads()
  }
  let writing = false
  let wrote = 0
  const writer = () => {
    if (writing) return
    writing = true
    try {
      session.createBlock(`from-listener-${wrote++}`, { kind: 'paragraph', text: 'made by a listener' }, null, { at: 'last' })
    } finally {
      writing = false
    }
  }
  const all = { throwing, reading, writing: writer }
  const extras = misbehave.map((name) => all[name]).filter(() => pick(2) === 0)
  const before = extras.filter(() => pick(2) === 0)
  for (const listener of before) session.onChange(listener)
  session.onChange(host)
  for (const listener of extras.filter((listener) => !before.includes(listener))) session.onChange(listener)
  return { pick, session, peer, copy, told, caughtUp: () => A.getHeads(copy.doc).sort().join() === session.heads().sort().join() }
}

const ids: string[] = []
let made = 0

function inner(pick: (below: number) => number, session: PageSession, depth: number): void {
  const steps = 1 + pick(5)
  for (let step = 0; step < steps; step += 1) {
    const some = ids.length > 0 ? (ids[pick(ids.length)] as string) : null
    switch (pick(9)) {
      case 0:
      case 1: {
        const id = `n${made++}`
        session.createBlock(id, { kind: 'paragraph', text: id }, some !== null && pick(3) === 0 ? some : null, pick(2) === 0 ? { at: 'last' } : { at: 'first' })
        ids.push(id)
        break
      }
      case 2:
        if (some !== null) session.moveBlock(some, null, { at: pick(2) === 0 ? 'first' : 'last' })
        break
      case 3:
        if (some !== null) session.trashBlock(some)
        break
      case 4:
        if (some !== null) session.restoreBlock(some)
        break
      case 5:
        if (some !== null) session.insertText(some, 0, 'x')
        break
      case 6:
        // A read in the middle of a batch.
        void session.doc.blocks
        break
      case 7:
        if (depth < 2) session.batch('nested', (again) => inner(pick, again, depth + 1))
        break
      default:
        // What cannot run inside a batch is refused, and the batch is undone.
        if (pick(2) === 0) session.undo()
        else session.importRemote(new Uint8Array([1]))
    }
  }
}

const GROUPS: Array<[string, Array<'throwing' | 'reading' | 'writing'>]> = [
  ['no listener but the host', []],
  ['listeners that read and write', ['reading', 'writing']],
  ['a listener that throws', ['throwing']],
  ['listeners that throw, read and write', ['throwing', 'reading', 'writing']],
]

describe('what a session writes, its listeners are told', () => {
  for (const [name, misbehave] of GROUPS) {
    for (let seed = 1; seed <= 60; seed += 1) {
      test(`${name}, random mix ${seed}: a host that sends what it is told ends with the session's page`, () => {
        ids.length = 0
        made = 0
        const { pick, session, peer, copy, caughtUp } = setup(seed, misbehave)
        for (let top = 0; top < 14; top += 1) {
          try {
            switch (pick(6)) {
              case 0:
                inner(pick, session, 1)
                break
              case 1:
              case 2:
                session.batch('batch', (inside) => {
                  inner(pick, inside, 0)
                  if (pick(4) === 0) throw new Error('the batch function threw')
                })
                break
              case 3:
                session.as(pick(2) === 0 ? null : 'view', () => session.batch('as', (inside) => inner(pick, inside, 0)))
                break
              case 4: {
                // Another owner's bytes, outside a batch, and then an undo.
                peer.createBlock(`peer${made++}`, { kind: 'paragraph', text: 'peer' }, null, { at: 'last' })
                session.importRemote(peer.exportSince())
                session.undo()
                break
              }
              default:
                session.batch('as in', (inside) => inside.as('view', () => inner(pick, inside, 0)))
            }
          } catch {
            // An error a call raised is the caller's; what it wrote before is still the page's, and told.
          }
          expect(caughtUp()).toBe(true)
        }
        expect(summary(copy.doc)).toEqual(summary(session.doc))
      })
    }
  }
})

describe('listeners', () => {
  test('one that throws does not keep the others from hearing, and its error is still thrown', () => {
    const session = new PageSession(createPage('person'))
    const heard: string[] = []
    session.onChange(() => {
      throw new Error('first listener')
    })
    session.onChange((change) => heard.push([...change.blocks].join()))
    expect(() => session.createBlock('a', { kind: 'paragraph' }, null, { at: 'last' })).toThrow('first listener')
    expect(heard).toEqual(['a'])
    // The next batch is announced too: nothing is left open by the throw.
    expect(() => session.batch('again', (inside) => inside.createBlock('b', { kind: 'paragraph' }, null, { at: 'last' }))).toThrow('first listener')
    expect(heard).toEqual(['a', 'b'])
  })

  test('a batch whose function throws half way announces what it wrote and undid, once', () => {
    const session = new PageSession(createPage('person'))
    const heard: string[][] = []
    session.onChange((change) => heard.push([...change.blocks].sort()))
    expect(() =>
      session.batch('half', (inside) => {
        inside.createBlock('a', { kind: 'paragraph' }, null, { at: 'last' })
        inside.createBlock('b', { kind: 'paragraph' }, null, { at: 'last' })
        throw new Error('half way')
      }),
    ).toThrow('half way')
    expect(heard).toEqual([['a', 'b']])
    expect(session.heads().length).toBeGreaterThan(0)
  })
})

describe('a remote import that draws nothing', () => {
  test('is still announced, so a host that follows the heads moves with it', () => {
    const start = createPage('start')
    const startBytes = A.save(start)
    const session = new PageSession(loadPage(startBytes, 'person'))
    const peer = loadPage(startBytes, 'peer')
    const told: string[] = []
    session.onChange((change) => told.push(change.origin))
    // A change with no operations moves the heads and has no patch to draw.
    const quiet = A.emptyChange(peer, { message: 'nothing' })
    session.importRemote(A.saveSince(quiet, A.getHeads(peer)))
    expect(session.heads()).toEqual(A.getHeads(quiet))
    expect(told).toEqual(['remote'])
  })
})
