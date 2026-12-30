// SOURCING: ./store-repair over `createLocalStore` and `test-storage`'s in-memory databases, one per directory, so a
// replacement is a second database a test can look into. What these cases hold: only a store the engine cannot
// commit to is replaced (never a busy, full or refused one); what it still held comes across, only for its own
// account, and the write that found it goes through; two writers and two tabs repair it once; and what cannot be
// carried over is said, not passed off as kept.
import { describe, expect, test } from 'bun:test'
import { createLocalStore } from '@/lib/workbench/layout/checkpoint'
import { domError, memoryDatabase  } from '@/lib/workbench/layout/test-storage'
import type {MemoryDatabase} from '@/lib/workbench/layout/test-storage';
import { memoryGenerations, repairingStore, storedGenerations  } from './store-repair'
import type {StoreReplaced} from './store-repair';

const LABELS = ['Head', 'Segment'] as const
/** The records a store holds, without the mark that says a copy is whole. */
const held = (database: MemoryDatabase) =>
  [...database.nodes.keys()].filter((id) => id !== 'theorem-store-copy').sort()
const damaged = () =>
  Object.assign(new Error('Prolly tree chunk sha256:ab12 is missing'), {
    code: 'graph_tree_chunk_missing',
  })

function setup(account = 'a1') {
  const databases = new Map<string, MemoryDatabase>()
  const opened: string[] = []
  const database = (directory: string) => {
    let held = databases.get(directory)
    if (!held) databases.set(directory, (held = memoryDatabase()))
    return held
  }
  const replaced: StoreReplaced[] = []
  const generations = memoryGenerations()
  const make = (directory: string) =>
    createLocalStore({
      directory,
      account,
      open: async () => {
        opened.push(directory)
        return database(directory)
      },
    })
  const store = (shared = generations) =>
    repairingStore({
      account,
      directory: (generation) => `dir.${generation}`,
      make,
      generations: shared,
      labels: LABELS,
      onReplaced: (event) => replaced.push(event),
    })
  return { databases, database, opened, replaced, generations, store, make }
}

describe('a store the engine cannot commit to', () => {
  test('is replaced by a copy of what it holds, and the write that found it goes through', async () => {
    const { database, store, generations, replaced } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    await device.write('Segment', 's1', { payload: 'aa' })
    database('dir.0').failWrite = damaged()

    expect(await device.write('Segment', 's2', { payload: 'bb' })).toMatchObject({ outcome: 'accepted' })

    expect(generations.read()).toBe(1)
    expect(held(database('dir.1'))).toEqual(['h1', 's1', 's2'])
    expect(replaced).toEqual([{ from: 0, to: 1, copied: 2, complete: true }])
    // What was set aside is left as it was: never deleted.
    expect(held(database('dir.0'))).toEqual(['h1', 's1'])
    expect(await device.read('s1')).toEqual({ outcome: 'accepted', value: { payload: 'aa' } })
  })

  test('is read from the copy, not the damaged file, from then on', async () => {
    const { database, store } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    await device.write('Head', 'h1', { n: 2 })
    database('dir.0').failRead = new Error('the damaged file must not be read')
    expect(await device.read('h1')).toEqual({ outcome: 'accepted', value: { n: 2 } })
  })

  test('a batch that deletes and upserts is the same batch on the copy', async () => {
    const { database, store } = setup()
    const device = store()
    await device.write('Segment', 's1', { payload: 'aa' })
    database('dir.0').failWrite = damaged()
    await device.writeBatch({ delete: ['s1'], upsert: [{ label: 'Segment', id: 's2', properties: { payload: 'bb' } }] })
    expect(held(database('dir.1'))).toEqual(['s2'])
  })

  test('is not carried over for another account: its records stay out of the copy', async () => {
    const { database, store, make, generations } = setup('a1')
    const other = repairingStore({
      account: 'a2',
      directory: (generation) => `dir.${generation}`,
      make: (directory) => createLocalStore({ directory, account: 'a2', open: async () => database(directory) }),
      generations: memoryGenerations(),
      labels: LABELS,
    })
    void make
    await other.write('Head', 'theirs', { n: 1 })
    const device = store(generations)
    await device.write('Head', 'mine', { n: 1 })
    database('dir.0').failWrite = damaged()
    await device.write('Head', 'mine', { n: 2 })
    expect(held(database('dir.1'))).toEqual(['mine'])
  })

  test('writers that find it together repair it once', async () => {
    const { database, store, replaced, opened } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    const done = await Promise.all([
      device.write('Segment', 's1', { payload: 'a' }),
      device.write('Segment', 's2', { payload: 'b' }),
      device.write('Segment', 's3', { payload: 'c' }),
    ])
    expect(done.map(({ outcome }) => outcome)).toEqual(['accepted', 'accepted', 'accepted'])
    expect(replaced).toHaveLength(1)
    expect(opened.filter((directory) => directory === 'dir.1')).toHaveLength(1)
    expect(held(database('dir.1'))).toEqual(['h1', 's1', 's2', 's3'])
  })

  test('is repaired by another tab: this one moves to the copy when told, and does not repair it again', async () => {
    const { database, store, generations, replaced } = setup()
    const here = store()
    await here.write('Head', 'h1', { n: 1 })
    const elsewhere = store()
    database('dir.0').failWrite = damaged()
    await elsewhere.write('Head', 'h1', { n: 2 })
    expect(generations.read()).toBe(1)
    expect(replaced).toHaveLength(1)
    // This tab's own handle still names the damaged file until the move reaches it; its write meets the failure
    // and finds the copy already there.
    expect(await here.write('Head', 'h2', { n: 3 })).toMatchObject({ outcome: 'accepted' })
    expect(replaced).toHaveLength(1)
    expect(held(database('dir.1'))).toEqual(['h1', 'h2'])
  })

  test('a tab told of the move reads and writes the copy at once, and lets the old file go', async () => {
    const { database, store, generations } = setup()
    const here = store()
    await here.write('Head', 'h1', { n: 1 })
    generations.write(1)
    await database('dir.1').mutate({
      upsertNodes: [{ id: 'h1', labels: ['Head'], properties: { n: 5, accountId: 'a1' } }],
    })
    expect(await here.read('h1')).toEqual({ outcome: 'accepted', value: { n: 5 } })
    expect(database('dir.0').closed).toBe(1)
  })

  test('starts at the generation the device is on, not the first', async () => {
    const { store, generations, opened } = setup()
    generations.write(2)
    await store().read('x')
    expect(opened).toEqual(['dir.2'])
  })

  test('takes the repair in turn with the account’s other tabs', async () => {
    const { database, generations, make } = setup()
    const names: string[] = []
    const device = repairingStore({
      account: 'a1',
      directory: (generation) => `dir.${generation}`,
      make,
      generations,
      labels: LABELS,
      lock: async (name, run) => {
        names.push(name)
        return run()
      },
    })
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    await device.write('Head', 'h1', { n: 2 })
    expect(names).toEqual(['theorem-note-store-repair/a1'])
  })

  test('when the file cannot be read either, is replaced by an empty one, and says so', async () => {
    const { database, store, replaced, generations } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    database('dir.0').failRead = damaged()
    expect(await device.write('Head', 'h2', { n: 2 })).toMatchObject({ outcome: 'accepted' })
    expect(replaced).toEqual([{ from: 0, to: 1, copied: 0, complete: false }])
    expect(generations.read()).toBe(1)
    expect(held(database('dir.1'))).toEqual(['h2'])
  })
})

describe('a store that is only busy, full, denied or failing for another reason', () => {
  const others: Array<[string, unknown]> = [
    ['busy', domError('NoModificationAllowedError', 'another open Access Handle')],
    ['full', domError('QuotaExceededError')],
    ['denied', domError('NotAllowedError')],
    ['unknown', new Error('something else')],
  ]
  for (const [name, error] of others) {
    test(`is never replaced when it is ${name}`, async () => {
      const { database, store, generations, replaced, opened } = setup()
      const device = store()
      await device.write('Head', 'h1', { n: 1 })
      database('dir.0').failWrite = error
      const done = await device.write('Head', 'h1', { n: 2 })
      expect(done.outcome).not.toBe('accepted')
      expect(generations.read()).toBe(0)
      expect(replaced).toEqual([])
      expect(opened).toEqual(['dir.0'])
      // It answers again when it is free, and it is the same file.
      database('dir.0').failWrite = undefined
      expect(await device.write('Head', 'h1', { n: 3 })).toMatchObject({ outcome: 'accepted' })
    })
  }

  test('a copy that cannot be written leaves the damaged store where it is, and the write refused', async () => {
    const { database, store, generations, replaced } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    database('dir.1').failWrite = domError('QuotaExceededError')
    const done = await device.write('Head', 'h1', { n: 2 })
    expect(done.outcome).not.toBe('accepted')
    expect(generations.read()).toBe(0)
    expect(replaced).toEqual([])
  })
})

describe('a copy that is itself cut off, or half made', () => {
  const stamped = (id: string, label: string, properties: Record<string, string | number | boolean>) => ({
    id,
    labels: [label],
    properties: { ...properties, accountId: 'a1' },
  })

  test('a target the engine cannot commit to is set aside too, and the next number is tried', async () => {
    const { database, store, generations, replaced } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    database('dir.1').failWrite = damaged()

    expect(await device.write('Head', 'h2', { n: 2 })).toMatchObject({ outcome: 'accepted' })

    expect(generations.read()).toBe(2)
    expect(replaced).toEqual([{ from: 0, to: 2, copied: 1, complete: true }])
    expect(held(database('dir.2'))).toContain('h1')
    // What was set aside is left as it was.
    expect(held(database('dir.0'))).toEqual(['h1'])
    expect(database('dir.1').nodes.has('h2')).toBe(false)
  })

  test('is tried a bounded number of times, and the pointer stays where it was', async () => {
    const { database, store, generations, opened } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    for (let generation = 1; generation <= 8; generation += 1) database(`dir.${generation}`).failWrite = damaged()

    const done = await device.write('Head', 'h2', { n: 2 })

    expect(done).toMatchObject({ outcome: 'failed', code: 'store_damaged' })
    expect(generations.read()).toBe(0)
    expect(opened.some((directory) => directory === 'dir.6')).toBe(false)
  })

  test('a target that is only full is not skipped: nothing is replaced and the next number is not tried', async () => {
    const { database, store, generations, opened } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    database('dir.1').failWrite = domError('QuotaExceededError')
    expect((await device.write('Head', 'h2', { n: 2 })).outcome).not.toBe('accepted')
    expect(generations.read()).toBe(0)
    expect(opened).not.toContain('dir.2')
  })

  test('a target that holds part of an earlier copy is completed, and what it already holds is not overwritten', async () => {
    const { database, store, generations } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    await device.write('Segment', 's1', { payload: 'old' })
    await device.write('Segment', 's2', { payload: 'two' })
    database('dir.0').failWrite = damaged()
    // A page was killed while it copied: one record is there, and a later write had changed it.
    database('dir.1').nodes.set('s1', stamped('s1', 'Segment', { payload: 'newer' }))

    await device.write('Head', 'h3', { n: 3 })

    expect(generations.read()).toBe(1)
    expect(await device.read('s1')).toEqual({ outcome: 'accepted', value: { payload: 'newer' } })
    expect(await device.read('s2')).toEqual({ outcome: 'accepted', value: { payload: 'two' } })
    expect(await device.read('h1')).toEqual({ outcome: 'accepted', value: { n: 1 } })
  })

  test('a target that a whole copy was made into is taken as it is, not copied over again', async () => {
    const { database, store, generations } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    await device.write('Head', 'h2', { n: 2 })
    database('dir.0').failWrite = damaged()
    // A tab with no pointer to go by repaired, and wrote on: h1 is newer there, and h2 was removed.
    await device.write('Head', 'h3', { n: 3 })
    const copied = database('dir.1')
    copied.nodes.set('h1', stamped('h1', 'Head', { n: 9 }))
    copied.nodes.delete('h2')
    generations.write(0)

    const other = store(memoryGenerations())
    expect(await other.write('Head', 'h4', { n: 4 })).toMatchObject({ outcome: 'accepted' })

    expect(await other.read('h1')).toEqual({ outcome: 'accepted', value: { n: 9 } })
    expect(copied.nodes.has('h2')).toBe(false)
  })
})

/** How many commits a database was asked for, whatever it answered. */
function counting(database: MemoryDatabase): { calls: () => number } {
  const real = database.mutate.bind(database)
  let calls = 0
  database.mutate = (batch) => {
    calls += 1
    return real(batch)
  }
  return { calls: () => calls }
}

describe('a repair that cannot go through', () => {
  test('is not retried by the write that found it, and the damaged store is asked once', async () => {
    const { database, store, generations } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    const asked = counting(database('dir.0'))
    // A target that is busy: nothing can be carried across.
    database('dir.1').failRead = domError('NoModificationAllowedError', 'another open Access Handle')

    expect((await device.write('Head', 'h2', { n: 2 })).outcome).toBe('failed')

    expect(asked.calls()).toBe(1)
    expect(generations.read()).toBe(0)
  })

  test('a damaged file that is only busy to read is not replaced, and is asked once', async () => {
    const { database, store, generations, opened } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    database('dir.0').failRead = domError('NoModificationAllowedError', 'another open Access Handle')
    const asked = counting(database('dir.0'))
    expect((await device.write('Head', 'h2', { n: 2 })).outcome).not.toBe('accepted')
    expect(asked.calls()).toBe(1)
    expect(generations.read()).toBe(0)
    expect(opened).toEqual(['dir.0'])
  })

  test('the mark that says a copy is whole is the last thing written: a target that cannot take it is not used', async () => {
    const { database, store, generations } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    const real = database('dir.1').mutate.bind(database('dir.1'))
    database('dir.1').mutate = (batch) =>
      (batch.upsertNodes ?? []).some((node) => node.id === 'theorem-store-copy')
        ? Promise.reject(domError('QuotaExceededError'))
        : real(batch)
    const asked = counting(database('dir.0'))
    expect((await device.write('Head', 'h2', { n: 2 })).outcome).not.toBe('accepted')
    expect(generations.read()).toBe(0)
    expect(asked.calls()).toBe(1)
  })

  test('a mark that cannot be committed to sets the target aside, like a record that cannot', async () => {
    const { database, store, generations } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    const real = database('dir.1').mutate.bind(database('dir.1'))
    database('dir.1').mutate = (batch) =>
      (batch.upsertNodes ?? []).some((node) => node.id === 'theorem-store-copy') ? Promise.reject(damaged()) : real(batch)
    expect((await device.write('Head', 'h2', { n: 2 })).outcome).toBe('accepted')
    expect(generations.read()).toBe(2)
  })

  test('a target whose contents cannot be read because it is damaged is set aside', async () => {
    const { database, store, generations } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    database('dir.1').failRead = damaged()
    expect((await device.write('Head', 'h2', { n: 2 })).outcome).toBe('accepted')
    expect(generations.read()).toBe(2)
  })

  test('tries each of five numbers once, and never the damaged store itself', async () => {
    const { database, store, opened, generations } = setup()
    const device = store()
    await device.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    for (let generation = 1; generation <= 6; generation += 1) database(`dir.${generation}`).failWrite = damaged()
    const asked = counting(database('dir.0'))
    expect((await device.write('Head', 'h2', { n: 2 })).outcome).toBe('failed')
    for (const directory of ['dir.1', 'dir.2', 'dir.3', 'dir.4', 'dir.5']) expect(opened).toContain(directory)
    expect(opened.filter((directory) => directory === 'dir.0')).toHaveLength(1)
    expect(asked.calls()).toBe(1)
    expect(generations.read()).toBe(0)
  })

  test('a copy that throws is a refused write, not a retry', async () => {
    const { database, make, generations } = setup()
    const asked = counting(database('dir.0'))
    const real = make('dir.0')
    await real.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    const device = repairingStore({
      account: 'a1',
      directory: (generation) => `dir.${generation}`,
      make: (directory) => {
        const made = make(directory)
        return directory === 'dir.0' ? { ...made, scan: () => Promise.reject(new Error('the worker stopped')) } : made
      },
      generations,
      labels: LABELS,
    })
    const before = asked.calls()
    expect((await device.write('Head', 'h2', { n: 2 })).outcome).toBe('failed')
    expect(asked.calls() - before).toBe(1)
    expect(generations.read()).toBe(0)
  })

  test('works with no one listening for a replacement, and is let go with nothing asked of it', async () => {
    const { database, make, generations } = setup()
    const first = repairingStore({ account: 'a1', directory: (g) => `dir.${g}`, make, generations, labels: LABELS })
    await first.write('Head', 'h1', { n: 1 })
    database('dir.0').failWrite = damaged()
    expect(await first.write('Head', 'h2', { n: 2 })).toMatchObject({ outcome: 'accepted' })
    await first.dispose()
    const unused = repairingStore({ account: 'a1', directory: (g) => `dir.${g}`, make, generations, labels: LABELS })
    await unused.dispose()
  })

  test('is told by the account’s pointer alone: a tab that never heard of the move reads it before it repairs', async () => {
    const disk = new Map<string, string>()
    const storage = {
      getItem: (key: string) => disk.get(key) ?? null,
      setItem: (key: string, value: string) => void disk.set(key, value),
    }
    const { database, make, replaced } = setup()
    const tab = () =>
      repairingStore({
        account: 'a1',
        directory: (g) => `dir.${g}`,
        make,
        generations: storedGenerations('a1', storage, undefined),
        labels: LABELS,
        onReplaced: (event) => replaced.push(event),
      })
    const here = tab()
    const there = tab()
    await here.write('Head', 'h1', { n: 1 })
    await there.read('h1')
    database('dir.0').failWrite = damaged()
    await here.write('Head', 'h2', { n: 2 })
    expect(replaced).toHaveLength(1)
    // `there` was not told: its next write fails, finds the pointer ahead, moves, and does not copy again.
    expect(await there.write('Head', 'h3', { n: 3 })).toMatchObject({ outcome: 'accepted' })
    expect(replaced).toHaveLength(1)
    expect(held(database('dir.1'))).toEqual(['h1', 'h2', 'h3'])
  })
})

describe('the generation an account is on', () => {
  const storage = () => {
    const held = new Map<string, string>()
    return {
      held,
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value),
    }
  }
  const events = () => {
    const listeners = new Set<(event: { key: string | null; newValue: string | null }) => void>()
    return {
      listeners,
      addEventListener: (_: 'storage', listener: (event: { key: string | null; newValue: string | null }) => void) =>
        void listeners.add(listener),
      removeEventListener: (_: 'storage', listener: (event: { key: string | null; newValue: string | null }) => void) =>
        void listeners.delete(listener),
      emit: (key: string, newValue: string) => listeners.forEach((listener) => listener({ key, newValue })),
    }
  }

  test('is the first until a repair writes another, and survives a reload', async () => {
    const disk = storage()
    expect(storedGenerations('a1', disk, undefined).read()).toBe(0)
    storedGenerations('a1', disk, undefined).write(3)
    expect(storedGenerations('a1', disk, undefined).read()).toBe(3)
  })

  test('is the first when a kept generation is not a whole number above zero', async () => {
    const disk = storage()
    disk.setItem('theorem-note-store/a1', '1.5')
    expect(storedGenerations('a1', disk, undefined).read()).toBe(0)
    disk.setItem('theorem-note-store/a1', '1')
    expect(storedGenerations('a1', disk, undefined).read()).toBe(1)
  })

  test('is the first, and written to memory only, when the device has no storage at all', async () => {
    const generations = storedGenerations('a1', undefined, undefined)
    expect(generations.read()).toBe(0)
    generations.write(2)
    expect(generations.read()).toBe(2)
  })

  test('is each account’s own', async () => {
    const disk = storage()
    storedGenerations('a1', disk, undefined).write(2)
    expect(storedGenerations('a2', disk, undefined).read()).toBe(0)
  })

  test('is the first when what is kept is not a generation', async () => {
    const disk = storage()
    disk.setItem('theorem-note-store/a1', 'banana')
    expect(storedGenerations('a1', disk, undefined).read()).toBe(0)
    disk.setItem('theorem-note-store/a1', '-4')
    expect(storedGenerations('a1', disk, undefined).read()).toBe(0)
  })

  test('is heard from another tab, for this account only', async () => {
    const disk = storage()
    const bus = events()
    const heard: number[] = []
    const stop = storedGenerations('a1', disk, bus).listen((generation) => heard.push(generation))
    bus.emit('theorem-note-store/a1', '2')
    bus.emit('theorem-note-store/a2', '9')
    bus.emit('something-else', '7')
    expect(heard).toEqual([2])
    stop()
    expect(bus.listeners.size).toBe(0)
  })

  test('is still remembered for this tab when the device keeps nothing', async () => {
    const refusing = {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('full')
      },
    }
    const generations = storedGenerations('a1', refusing, undefined)
    generations.write(1)
    expect(generations.read()).toBe(1)
  })
})
