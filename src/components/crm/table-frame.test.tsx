import { afterEach, expect, test } from 'bun:test'
import { Inbox } from 'lucide-react'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import {
  CompactHeaderContext,
  ListTable,
  PageHeader,
  ViewBar,
} from './table-frame'
import type { ListColumn } from './table-frame'

interface Row {
  id: string
  name: string
  state: string
  detail: string
}

const columns: ListColumn<Row>[] = [
  { key: 'name', label: 'Name', icon: Inbox, width: 200, cell: (r) => r.name },
  { key: 'detail', label: 'Detail', icon: Inbox, width: 300, cell: (r) => r.detail },
  { key: 'state', label: 'State', icon: Inbox, width: 120, stays: true, cell: (r) => r.state },
  { key: 'act', label: 'Actions', icon: Inbox, width: 48, pinned: true, cell: () => <button type="button">Go</button> },
]

const rows: Row[] = [{ id: '1', name: 'Codex', state: 'Paused', detail: 'Read last week' }]

const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
const paneOf = (px: number) =>
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => px })

afterEach(async () => {
  await cleanup()
  if (width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', width)
  else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
})

const table = () => (
  <ListTable label="sources" rows={rows} rowId={(r) => r.id} rowLabel={(r) => r.name} columns={columns} />
)
const headers = (root: ParentNode) => [...root.querySelectorAll('thead th')].map((th) => th.textContent)

test('a pane the table fits in shows every column', async () => {
  paneOf(900)
  const { container } = await render(table())
  expect(headers(container)).toEqual(['Name', 'Detail', 'State', 'Actions'])
})

test('a narrow pane keeps the main column, status and action, and the rest goes beneath', async () => {
  paneOf(400)
  const { container } = await render(table())
  expect(headers(container)).toEqual(['Name', 'State', 'Actions'])
  const main = container.querySelector('tbody td')!
  expect(main.textContent).toContain('Codex')
  expect(main.textContent).toContain('Detail: Read last week')
})

test('what a folded column says is labelled on screen, and a long one takes its own line', async () => {
  paneOf(400)
  const { container } = await render(
    <ListTable
      label="sources"
      rows={rows}
      rowId={(r) => r.id}
      rowLabel={(r) => r.name}
      columns={[
        columns[0]!,
        { ...columns[1]!, narrow: 'inline' },
        { ...columns[2]!, stays: false, narrow: 'line' },
        { key: 'none', label: 'Change', icon: Inbox, width: 300, narrow: 'line', cell: () => false },
      ]}
    />,
  )
  const labels = [...container.querySelectorAll('tbody [data-folded-label]')]
  expect(labels.map((l) => l.textContent)).toEqual(['Detail: ', 'State: '])
  expect(labels.every((l) => !l.classList.contains('sr-only'))).toBe(true)
  expect(labels[1]!.parentElement!.className).toContain('basis-full')
  // A column with nothing for this row says nothing at all.
  expect(container.querySelector('tbody td')!.textContent).not.toContain('Change')
})

test('on a phone the view title is the header row: sidebar button, title and one menu', async () => {
  let claims = 0
  let opened = 0
  const view = await render(
    <CompactHeaderContext
      value={{
        onOpenSidebar: () => opened++,
        claim: () => {
          claims++
          return () => claims--
        },
      }}
    >
      <PageHeader icon={<Inbox />} title="People">
        <button type="button">New record</button>
      </PageHeader>
    </CompactHeaderContext>,
  )
  expect(claims).toBe(1)
  const header = view.container.querySelector('header')!
  expect([...header.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual([
    'Open sidebar',
    'People actions',
  ])
  await click(header.querySelector('[aria-label="Open sidebar"]')!)
  expect(opened).toBe(1)
  await click(header.querySelector('[aria-label="People actions"]')!)
  await waitFor(() => [...document.querySelectorAll('button')].find((b) => b.textContent === 'New record'))
  await view.unmount?.()
})

test('on a phone the table\'s own bar is in the title row, not under it', async () => {
  const view = await render(
    <CompactHeaderContext
      value={{ onOpenSidebar: () => undefined, claim: () => () => undefined }}
    >
      <PageHeader icon={<Inbox />} title="Sources">
        <button type="button">Add source</button>
      </PageHeader>
      <ViewBar name="All sources" count="3">
        <button type="button">Search</button>
      </ViewBar>
    </CompactHeaderContext>,
  )
  const header = view.container.querySelector('header')!
  await waitFor(() => header.textContent.includes('Search'))
  expect(header.textContent).toContain('3')
  // The title already names the view.
  expect(view.container.textContent).not.toContain('All sources')
  expect(view.container.querySelectorAll('[data-crm-region="view-bar"]')).toHaveLength(1)
  await view.unmount?.()
})
