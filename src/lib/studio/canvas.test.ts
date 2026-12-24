// SOURCING: bun:test. The editor here is a stand-in kept to `mount_portable`'s
// contract at the pin (generation and revision move with the document, apply_shared
// adds a revision, a trap ends it). The editor itself is driven in a browser by
// scripts/e2e/studio.mjs canvas.
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createCanvas } from './canvas'
import type { CanvasHears, CanvasPort, CanvasStatus } from './canvas-frame'
import { editLayer, findLayer, readDesign } from './design'
import { makeInterface } from './interface'
import { createSession } from './session'
import { canvasWork, interfaceStore } from './store'

beforeEach(() => localStorage.clear())
// The drafts these leave would open in the next file's sessions.
afterEach(() => localStorage.clear())

const made = () => makeInterface('Adder', { record: 'program-draft:a', content: 'program:sha256:a' }, [])

function editor() {
  let text = ''
  let on: CanvasHears | undefined
  let status: CanvasStatus = { generation: 0, revision: 0, pageIndex: 0, selection: [], editing: false, zoom: 1 }
  const calls: Array<string> = []
  const count = { opened: 0, closed: 0 }
  const say = (over: Partial<CanvasStatus>) => on!.status((status = { ...status, ...over }))
  const port: CanvasPort = {
    call: async (method, ...args) => {
      calls.push(method)
      await Bun.sleep(1)
      if (method === 'snapshot') return text
      if (method === 'open') { text = String(args[0]); say({ generation: status.generation + 1, revision: 0, selection: [] }) }
      if (method === 'apply_shared') { text = String(args[0]); say({ revision: status.revision + 1 }) }
      if (method === 'follow_selection') say({ selection: JSON.parse(String(args[1])) })
      return undefined
    },
    focus: () => {},
    close: () => { count.closed++ },
  }
  return {
    open: async (hears: CanvasHears) => { on = hears; count.opened++; status = { ...status, generation: 0, revision: 0, selection: [] }; return port },
    calls,
    counts: () => count,
    text: () => text,
    say,
    /** A person draws: a layer changes and the document's revision moves. */
    draw(id: string, set: Record<string, unknown>) {
      text = JSON.stringify(editLayer(readDesign(text), id, set))
      say({ revision: status.revision + 1 })
    },
    /** The editor leaves a document this app cannot read. */
    spoil() {
      text = text.replace('"id":"interface-title"', '"id":"run-layer"')
      say({ revision: status.revision + 1 })
    },
    save: () => on!.save(),
    crash: (reason: string) => on!.gone(reason),
  }
}
const size = (session: ReturnType<typeof createSession>) => findLayer(session.store.getState().held.design, 'interface-title')?.layer.fontSize

async function opened(session = createSession('one', { held: made() }, interfaceStore())) {
  const op = editor()
  const canvas = createCanvas(session, op.open)
  await canvas.begin()
  return { session, op, canvas, state: () => canvas.store.getState() }
}

test('drawing changes nothing until it is applied, and applying is one step to undo', async () => {
  const { session, op, canvas, state } = await opened()
  expect(state()).toMatchObject({ status: 'ready', dirty: false })
  op.draw('interface-title', { fontSize: 20 })
  op.draw('interface-title', { fontSize: 24 })
  expect(state().dirty).toBe(true)
  expect(size(session)).toBe(15)
  expect(await canvas.apply()).toBe(true)
  expect(size(session)).toBe(24)
  expect(state().dirty).toBe(false)
  expect(session.store.getState().past).toHaveLength(1)
  // The undo is the session's, and the canvas follows it with its own view kept.
  session.undo()
  await Bun.sleep(10)
  expect(findLayer(readDesign(op.text()), 'interface-title')?.layer.fontSize).toBe(15)
  expect(op.calls.at(-1)).toBe('apply_shared')
  expect(state().dirty).toBe(false)
})

test('a crash keeps the drawing, and opening again brings it back unapplied', async () => {
  const { session, op, canvas, state } = await opened()
  op.draw('interface-title', { fontSize: 31 })
  await Bun.sleep(760)
  op.crash('unreachable')
  expect(state()).toMatchObject({ status: 'gone', problem: 'unreachable' })
  expect(size(session)).toBe(15)
  await canvas.begin()
  expect(state()).toMatchObject({ status: 'ready', recovered: true, dirty: true })
  expect(await canvas.apply()).toBe(true)
  expect(size(session)).toBe(31)
  expect(canvasWork.read('one')).toBeUndefined()
})

test('a reload brings back what was not applied', async () => {
  const first = await opened()
  first.op.draw('interface-title', { fontSize: 40 })
  await first.canvas.close()
  const { session, state } = await opened()
  expect(state()).toMatchObject({ recovered: true, dirty: true })
  expect(size(session)).toBe(15)
})

test('a change made outside waits when the canvas holds work, and neither is lost unasked', async () => {
  const { session, op, canvas, state } = await opened()
  op.draw('interface-title', { fontSize: 24 })
  session.apply((held) => ({ ...held, design: editLayer(held.design, 'interface-title', { content: 'Sum' }) }))
  await Bun.sleep(5)
  expect(state()).toMatchObject({ behind: true, dirty: true })
  expect(findLayer(readDesign(op.text()), 'interface-title')?.layer).toMatchObject({ content: 'Adder', fontSize: 24 })
  await canvas.takeSession()
  expect(findLayer(readDesign(op.text()), 'interface-title')?.layer).toMatchObject({ content: 'Sum', fontSize: 15 })
  expect(state()).toMatchObject({ behind: false, dirty: false })
})

test('a layer chosen on either side is chosen on the other, and one that is not there is not', async () => {
  const { op, canvas, state } = await opened()
  await canvas.choose(['interface-title', 'gone'])
  expect(state().selection).toEqual(['interface-title'])
  op.say({ selection: ['run-layer'] })
  expect(state().selection).toEqual(['run-layer'])
  // Choosing is not work: there is nothing to apply.
  expect(state().dirty).toBe(false)
})

test('save pressed in the canvas applies; what it draws that cannot be read is refused and kept', async () => {
  const { session, op, state } = await opened()
  op.draw('interface-title', { fontSize: 22 })
  op.save()
  await Bun.sleep(10)
  expect(size(session)).toBe(22)
  op.spoil()
  op.save()
  await Bun.sleep(10)
  expect(state().problem).toContain('share the id "run-layer"')
  expect(size(session)).toBe(22)
  expect(state().dirty).toBe(true)
})

test('S14: twenty openings leave one editor at a time and none at the end', async () => {
  const session = createSession('one', { held: made() }, interfaceStore())
  const op = editor()
  for (let n = 0; n < 20; n++) {
    const canvas = createCanvas(session, op.open)
    await canvas.begin()
    await canvas.close()
  }
  expect(op.counts()).toEqual({ opened: 20, closed: 20 })
  // Nothing of a closed canvas still listens to the session.
  const asked = op.calls.length
  session.apply((held) => ({ ...held, design: editLayer(held.design, 'interface-title', { fontSize: 9 }) }))
  await Bun.sleep(5)
  expect(op.calls).toHaveLength(asked)
})
