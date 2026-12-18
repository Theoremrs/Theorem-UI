// SOURCING: bun:test over useWorkspaceTree rendered with React into happy-dom
// (test/workspace's render, which supplies a QueryClient) against
// test/workspace's fake vault, which counts whole-tree reads and sends events.
import { afterEach, expect, test } from 'bun:test'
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
