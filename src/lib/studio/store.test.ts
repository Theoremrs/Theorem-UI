import { afterEach, expect, test } from 'bun:test'
import { backend } from '../../../test/blocks/artifact-backend'
import { designText, editLayer } from './design'
import { addControl, newInterface } from './interface'
import { InterfaceConflict, canvasWork, interfaceDrafts, interfaceStore } from './store'
import { bootstrap } from '@/lib/theorem/client'

const held = () =>
  addControl(newInterface('Print', { record: 'program-draft:a', content: 'program:sha256:a' }), {
    label: 'Increment',
    kind: 'number',
    limits: { min: 0, max: 10, step: 1 },
    initial: 2,
    target: { kind: 'runTweak', nodeId: 'quick', field: 'increment' },
  })

const recolour = (one: ReturnType<typeof held>, content: string) => ({
  ...one,
  design: editLayer(one.design, 'interface-title', { content }),
})

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

test('an interface saved, opened and saved again keeps the design it was given, and its earlier record', async () => {
  const { store } = backend()
  const interfaces = interfaceStore(store)
  const first = held()
  const saved = await interfaces.save('one', first)
  const opened = await interfaces.edit(await interfaces.read(saved.digest))
  expect(designText(opened.design)).toBe(designText(first.design))
  expect(opened).toEqual(first)

  const second = await interfaces.save('one', recolour(opened, 'Print setup'), saved)
  expect(second.revision).not.toBe(saved.revision)
  expect(await interfaces.head('one')).toEqual(second)
  // What names the first record still draws it.
  const before = await interfaces.read(saved.digest)
  expect(before.title).toBe('Print')
  expect(JSON.stringify(before.plan)).not.toContain('Print setup')
  expect((await interfaces.read(second.digest)).parent).toBe(saved.digest)
  // Restoring is a new revision that says what the first one said.
  const restored = await interfaces.save('one', await interfaces.edit(before), second)
  expect(JSON.stringify((await interfaces.read(restored.digest)).plan)).toBe(JSON.stringify(before.plan))
})

test('two people saving from one revision: the second is refused and loses nothing', async () => {
  const { store } = backend()
  const interfaces = interfaceStore(store)
  const base = await interfaces.save('one', held())
  const theirs = await interfaces.save('one', recolour(held(), 'Theirs'), base)
  const refused = await interfaces
    .save('one', recolour(held(), 'Mine'), base)
    .catch((error: unknown) => error)
  expect(refused).toBeInstanceOf(InterfaceConflict)
  expect((refused as InterfaceConflict).current).toEqual(theirs)
  expect(await interfaces.head('one')).toEqual(theirs)
})

test('a save whose answer was lost is found again, not refused as someone else’s', async () => {
  const { store } = backend()
  let lose = false
  const interfaces = interfaceStore({
    ...store,
    putSourceHead: async (update) => {
      const answer = await store.putSourceHead(update)
      if (!lose) return answer
      lose = false
      throw new TypeError('Failed to fetch')
    },
  })
  const base = await interfaces.save('one', held())
  lose = true
  const mine = recolour(held(), 'Mine')
  expect(await interfaces.save('one', mine, base).catch(String)).toContain('Failed to fetch')
  const again = await interfaces.save('one', mine, base)
  expect(again).toEqual((await interfaces.head('one'))!)
  expect(Number(again.revision)).toBe(Number(base.revision) + 1)
})

test('a design a page could not draw is refused before anything is written', async () => {
  const { store, blobs } = backend()
  const gone = { ...held(), artboard: 'not-there' }
  expect(await interfaceStore(store).save('one', gone).catch(String)).toContain('not in the design')
  expect(blobs.size).toBe(0)
})

test('work not saved is kept on the device and read back whole', () => {
  const draft = { held: held(), base: { revision: '3', digest: 'sha256:x' } }
  expect(interfaceDrafts.keep('one', draft)).toBe(true)
  expect(interfaceDrafts.read('one')).toMatchObject(draft)
  interfaceDrafts.drop('one')
  expect(interfaceDrafts.read('one')).toBeUndefined()
  const window_ = sessionStorage.getItem('theorem.studio.window')!
  localStorage.setItem(`theorem.studio.draft.nobody/two/${window_}`, '{"held":{"design":{}}}')
  expect(interfaceDrafts.read('two')).toBeUndefined()

  // Another window's work is its own: it is offered, and neither replaces the other's.
  interfaceDrafts.keep('one', draft)
  sessionStorage.clear()
  expect(interfaceDrafts.read('one')).toBeUndefined()
  interfaceDrafts.keep('one', { held: { ...held(), title: 'Second window' } })
  const [other, ...rest] = interfaceDrafts.others('one')
  expect(rest).toEqual([])
  expect(other).toMatchObject({ owner: window_, held: { title: 'Print' } })
  expect(interfaceDrafts.read('one')!.held.title).toBe('Second window')
})

test('S12: what one person left unsaved is not offered to the next at the same browser', async () => {
  const real = window.fetch
  const { happyDOM } = window as unknown as { happyDOM: { setURL: (url: string) => void } }
  happyDOM.setURL('http://localhost:3000/')
  const as = async (principalId: string) => {
    window.fetch = Object.assign(
      async () =>
        Response.json({
          schema: 'theorem.chat.bootstrap.v1',
          tenantId: 'home',
          principalId,
          csrfToken: principalId,
          projects: { items: [] },
          uploadLimits: { maxCount: 1, maxTotalBytes: 1024 },
        }),
      { preconnect: real.preconnect },
    )
    await bootstrap(true)
  }
  try {
    await as('ada')
    interfaceDrafts.keep('chrome.program', { held: held() })
    canvasWork.keep('chrome.program', '{}')
    expect(interfaceDrafts.read('chrome.program')?.held.title).toBe('Print')
    await as('grace')
    expect(interfaceDrafts.read('chrome.program')).toBeUndefined()
    expect(interfaceDrafts.others('chrome.program')).toEqual([])
    expect(canvasWork.read('chrome.program')).toBeUndefined()
    await as('ada')
    expect(interfaceDrafts.read('chrome.program')?.held.title).toBe('Print')
    expect(canvasWork.read('chrome.program')).toBe('{}')
    // Live 401 revocation resets owner scope back to nobody so ada's drafts are no longer readable.
    window.fetch = Object.assign(
      async () => new Response('Unauthorized', { status: 401 }),
      { preconnect: real.preconnect },
    )
    await bootstrap(true).catch(() => {})
    expect(interfaceDrafts.read('chrome.program')).toBeUndefined()
    expect(canvasWork.read('chrome.program')).toBeUndefined()
  } finally {
    window.fetch = real
    localStorage.clear()
    happyDOM.setURL('about:blank')
  }
})
