import { afterEach, expect, test } from 'bun:test'
import { Inbox } from 'lucide-react'
import { cleanup, render } from '../../../test/blocks/render'
import { ListTable } from './table-frame'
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
