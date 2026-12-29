// A page of a thousand blocks holds a hundred tables. A key typed in a paragraph made the editor's own state change,
// and every table's view was drawn again: 480 attribute writes on cells a key, 25 ms a key (4.9 s of long tasks for 34
// keys). A view is drawn again only when its own block's slot is new.
import { afterEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { cleanup, render } from '../../../../test/workspace'
import { KindView } from './kind-views'
import type { KindWrites } from './kind-views'
import type { KindSlot } from './kind-tools'

afterEach(cleanup)

const writes: KindWrites = {
  read: () => ({}),
  write: () => ({ status: 'accepted' }) as never,
  replace: () => ({ status: 'accepted' }) as never,
}
const slot = (blockId: string, cells: string[][]): KindSlot => ({
  key: 1,
  element: document.createElement('div'),
  blockId,
  kind: 'table',
  attrs: { rows: cells, with_headings: true },
  readOnly: false,
})

describe('a kind view', () => {
  test('is not drawn again when its parent is, until its own slot changes', async () => {
    const first = slot('t1', [['a', 'b']])
    let bump: () => void = () => {}
    let change: (next: KindSlot) => void = () => {}
    const Parent = () => {
      const [, setN] = useState(0)
      const [current, setCurrent] = useState(first)
      bump = () => setN((n) => n + 1)
      change = setCurrent
      return (
        <KindView slot={current} writes={writes} onWritten={() => undefined} />
      )
    }
    const view = await render(<Parent />)
    // Every write React makes to the view's elements, the way a page's own observer would see them.
    let writtenToCells = 0
    const observer = new MutationObserver((records) => {
      writtenToCells += records.length
    })
    observer.observe(view.container, { subtree: true, attributes: true, childList: true, characterData: true })
    await act(async () => {
      bump()
    })
    await act(async () => {
      bump()
      bump()
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(writtenToCells).toBe(0)
    // Its own block changed: it is drawn again.
    const changed = { ...first, attrs: { rows: [['a', 'c']], with_headings: true } }
    await act(async () => {
      change(changed)
    })
    await new Promise((resolve) => setTimeout(resolve, 20))
    observer.disconnect()
    expect(writtenToCells).toBeGreaterThan(0)
  })
})
