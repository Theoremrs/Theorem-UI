import { afterEach, expect, setSystemTime, spyOn, test } from 'bun:test'
import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryObserver,
} from '@tanstack/react-query'
import { theorem } from './client'
import { toolCatalogQuery } from './tools'

const undo: (() => void)[] = []
afterEach(() => {
  for (const step of undo.splice(0).toReversed()) step()
  setSystemTime()
  focusManager.setFocused(undefined)
})

/** The tool list as an open composer reads it, over a host that answers as `host` says. */
async function catalog(host: () => Promise<{ tools: never[] }>) {
  const list = spyOn(theorem().tools, 'list').mockImplementation(host as never)
  const client = new QueryClient()
  client.mount()
  const shown = new QueryObserver(client, { ...toolCatalogQuery, retry: false })
  undo.push(
    () => list.mockRestore(),
    () => client.unmount(),
    shown.subscribe(() => undefined),
  )
  const settle = async () => {
    for (let round = 0; round < 10; round += 1) await Promise.resolve()
    await Bun.sleep(1)
  }
  await settle()
  return {
    asked: () => list.mock.calls.length,
    async returnToTab() {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
      await settle()
    },
    async reconnect() {
      onlineManager.setOnline(false)
      onlineManager.setOnline(true)
      await settle()
    },
  }
}

const MINUTE = 60_000

test('a tool list that failed is not asked for again by each return to the tab or the network, only after five minutes', async () => {
  const start = Date.now()
  const page = await catalog(() => Promise.reject(new Error('away')))
  expect(page.asked()).toBe(1)
  for (let minute = 0; minute < 5; minute += 1) {
    setSystemTime(new Date(start + minute * MINUTE))
    await page.returnToTab()
    await page.reconnect()
  }
  expect(page.asked()).toBe(1)

  setSystemTime(new Date(start + 5 * MINUTE + 1_000))
  await page.returnToTab()
  expect(page.asked()).toBe(2)
  await page.returnToTab()
  await page.reconnect()
  expect(page.asked()).toBe(2)
})

test('a tool list that came is read again after five minutes, as before', async () => {
  const start = Date.now()
  const page = await catalog(() => Promise.resolve({ tools: [] }))
  await page.returnToTab()
  expect(page.asked()).toBe(1)
  setSystemTime(new Date(start + 5 * MINUTE + 1_000))
  await page.returnToTab()
  expect(page.asked()).toBe(2)
})
