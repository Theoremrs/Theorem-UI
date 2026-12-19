// SOURCING: bun:test over useWorkspaceTree rendered with React into happy-dom
// (test/workspace's render, which supplies a QueryClient) against
// test/workspace's fake vault, which counts whole-tree reads and sends events.
import { afterEach, expect, test } from 'bun:test'
import { act, useState } from 'react'
import {
  cleanup,
  fakeWorkspace,
  render,
  waitFor,
} from '../../../test/workspace'
import type { WorkspaceClient } from './types'
import { useWorkspaceTree } from './workspaces'

afterEach(cleanup)

// files-namespace Notes evidence (2026-12-18): a reopened /notes read the
// whole tree three times at one instant. Each view holding the tree followed
// the workspace itself, and each answered the event loop's one resync.
test('one resync reads the tree again once, however many views hold it', async () => {
  const fake = fakeWorkspace({ 'Notes/a.md': 'a', 'Notes/b.md': 'b' })
  let held = 0
  function View({ client }: { client: WorkspaceClient }) {
    if (useWorkspaceTree(client).data) held++
    return null
  }
  await render(
    <>
      <View client={fake.client} />
      <View client={fake.client} />
      <View client={fake.client} />
    </>,
  )
  await waitFor(() => held > 0)
  expect(fake.treeReads()).toBe(1)

  await fake.emit({ type: 'resync' })
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(fake.treeReads()).toBe(2)
})

// Notes reads the tree only while something needs it, and keeps the event
// stream open the whole time (notes-events.ts). What happens in between has to
// reach the cached tree: Export sent the path a note had moved away from.
test('a tree no view holds takes what happens while the stream is open', async () => {
  const fake = fakeWorkspace({ 'Work/a.md': 'a' })
  const stop = fake.client.subscribe(() => {})
  let paths: string[] = []
  function View() {
    paths = (useWorkspaceTree(fake.client).data ?? []).map((e) => e.path)
    return null
  }
  let show = (_: boolean) => {}
  function Switch() {
    const [shown, setShown] = useState(true)
    show = setShown
    return shown ? <View /> : null
  }
  await render(<Switch />)
  await waitFor(() => paths.includes('Work/a.md'))

  await act(async () => show(false))
  await act(() => fake.client.rename('Work/a.md', 'Archive/a.md'))
  await act(async () => show(true))
  await waitFor(() => paths.includes('Archive/a.md'))
  expect(paths).not.toContain('Work/a.md')
  expect(fake.treeReads()).toBe(1)
  stop()
})

test('a change during the first read of the tree is not lost', async () => {
  const fake = fakeWorkspace({ 'Work/a.md': 'a' })
  const { tree } = fake.client
  let land = () => {}
  const landed = new Promise<void>((resolve) => (land = resolve))
  fake.client.tree = async () => {
    const entries = await tree()
    await landed
    return entries
  }
  let paths: string[] = []
  function View() {
    paths = (useWorkspaceTree(fake.client).data ?? []).map((e) => e.path)
    return null
  }
  await render(<View />)
  await act(() => fake.client.rename('Work/a.md', 'Archive/a.md'))
  await act(() => fake.client.rename('Archive/a.md', 'Archive/b.md'))
  land()
  await waitFor(() => paths.includes('Archive/b.md'))
  expect(paths).not.toContain('Work/a.md')
  // Two changes, one more read.
  expect(fake.treeReads()).toBe(2)
})
