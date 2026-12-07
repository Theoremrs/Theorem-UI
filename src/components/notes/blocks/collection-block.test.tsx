// SOURCING: bun:test mounting the collection block in the CRM's router harness (components/crm/test-harness) with window.fetch as the in-memory register fixture (components/crm/fixture), as notes-objects.test.tsx does; a state wrapper stands in for the editor's setAttrs, which replaces a block's settings with the ones it is given. Synthetic records only.
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
} from 'bun:test'
import { useState } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  waitFor,
} from '../../../../test/blocks/render'
import {
  createFixtureServer,
  fixtureFetch,
  FIXTURE_TYPE,
} from '@/components/crm/fixture'
import { mountAt } from '@/components/crm/test-harness'
import type { EmbedRef } from '@/lib/theorem/embeds'
import { CollectionBlock } from './collection-block'

const page = (
  window as unknown as { happyDOM: { setURL: (url: string) => void } }
).happyDOM
// The register's routes are relative, so the page needs an origin.
beforeAll(() => page.setURL('http://localhost:3000/'))
afterAll(() => page.setURL('about:blank'))

let server: ReturnType<typeof createFixtureServer>
const realFetch = window.fetch
beforeEach(() => {
  server = createFixtureServer()
  window.fetch = fixtureFetch(server)
})
afterEach(async () => {
  await cleanup()
  window.fetch = realFetch
})

const PEOPLE: EmbedRef = {
  kind: 'collection',
  id: `class:${FIXTURE_TYPE.person}`,
  block: 'block:people',
  v: 1,
  settings: { view: 'table' },
}

function Block({ start, saved }: { start: EmbedRef; saved: EmbedRef[] }) {
  const [embed, setEmbed] = useState(start)
  return (
    <CollectionBlock
      embed={embed}
      update={(next) => {
        saved.push(next)
        setEmbed(next)
      }}
    />
  )
}

const rename = (id: string, name: string) => {
  server.state.nodes.find((node) => node.id === id)!.properties.name = name
}

test('a pinned block keeps the rows it held; Live shows them as they are now', async () => {
  const saved: EmbedRef[] = []
  const view = await mountAt('/', () => <Block start={PEOPLE} saved={saved} />)
  const block = () => view.container.querySelector('[data-collection-block]')!
  await waitFor(() => block().textContent.includes('Noor'))
  expect(block().querySelector('[data-mode]')!.getAttribute('data-mode')).toBe(
    'live',
  )

  await click(buttonNamed(block(), 'Pinned')!)
  const pinned = saved.at(-1)!.settings!
  expect(pinned.mode).toBe('pinned')
  expect(pinned.view).toBe('table')
  const snapshot = pinned.pinned as {
    at: string
    rows: {
      ref: string
      title: string
      record?: { values: Record<string, unknown> }
    }[]
  }
  expect(Number.isNaN(Date.parse(snapshot.at))).toBe(false)
  const noor = snapshot.rows.find((row) => row.title === 'Noor')!
  expect(noor.ref).toContain('person:noor')
  expect(noor.record!.values.name).toBe('Noor')

  // The object changes after the page was pinned.
  rename('person:noor', 'Noor Haddad')
  await view.client.invalidateQueries()
  await waitFor(() => block().querySelector('time'))
  expect(block().querySelector('time')!.getAttribute('dateTime')).toBe(
    snapshot.at,
  )
  expect(block().textContent).toContain('Noor')
  expect(block().textContent).not.toContain('Noor Haddad')
  // A pinned row is still its object, and its cells edit nothing.
  const row = block().querySelector(`tr[data-object-ref="${noor.ref}"]`)!
  expect(row).toBeTruthy()
  const cells = [
    ...row.querySelectorAll<HTMLButtonElement>('button[aria-label]'),
  ]
  expect(cells.length).toBeGreaterThan(0)
  expect(cells.every((cell) => cell.disabled)).toBe(true)

  await click(buttonNamed(block(), 'Live')!)
  const live = saved.at(-1)!.settings!
  expect(live.mode).toBe('live')
  expect('pinned' in live).toBe(false)
  await waitFor(() => block().textContent.includes('Noor Haddad'))
  expect(block().querySelector('time')).toBeNull()
})

test('a pinned block shows its rows when the scope it was pinned from is gone', async () => {
  const saved: EmbedRef[] = []
  const view = await mountAt('/', () => <Block start={PEOPLE} saved={saved} />)
  const block = () => view.container.querySelector('[data-collection-block]')!
  await waitFor(() => block().textContent.includes('Noor'))
  await click(buttonNamed(block(), 'Pinned')!)
  const pinned = saved.at(-1)!
  await cleanup()

  // The same fence on a page whose collection no longer exists.
  const gone: EmbedRef = {
    ...pinned,
    id: 'collection:removed',
    title: 'People',
  }
  const again = await mountAt('/', () => <Block start={gone} saved={[]} />)
  const shown = () => again.container.querySelector('[data-collection-block]')!
  await waitFor(() => shown().textContent.includes('Noor'))
  expect(shown().textContent).not.toContain('no longer exists')
})
