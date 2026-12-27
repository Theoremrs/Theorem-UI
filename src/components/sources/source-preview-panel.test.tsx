import { afterEach, expect, test } from 'bun:test'
import { buttonNamed, cleanup, click, render } from '../../../test/blocks/render'
import type { SourcePreviewResponse } from '@/lib/theorem/memory'
import { SourcePreviewPanel } from './source-preview-panel'

afterEach(cleanup)

const preview = {
  previewId: 'preview:1',
  adapter: 'claude-code',
  preset: 'coding_history',
  processingLocation: 'local',
  storageLocation: 'local',
  approxCounts: { sessions: 3, messages: 9 },
  dateCoverage: {},
  overlaps: [],
  sensitiveWarnings: [],
  mixedContentWarnings: [{ itemRef: 's-recipes', reason: 'No code in it', suggestedExclusion: true }],
  mixedContentCheck: {
    looked: true,
    judged: 1,
    notJudged: 2,
    byLocalModel: false,
    couldNotCheck: 'The model on this computer could not check these sessions.',
  },
  samples: [
    { nativeId: 's-recipes', summary: 'Soup recipes', redacted: true },
    { nativeId: 's-parser', summary: 'Parser fix', redacted: true },
  ],
  capabilities: { liveSync: false },
  destinations: [],
  partitions: [],
} as unknown as SourcePreviewResponse

async function shown(excluded = new Set<string>()) {
  const toggled: string[] = []
  const { container } = await render(
    <SourcePreviewPanel
      preview={preview}
      label="Claude Code sessions"
      excludedItems={excluded}
      onToggleExclude={(ref) => toggled.push(ref)}
      keepUpToDate={false}
      onKeepUpToDateChange={() => {}}
      onConnect={() => {}}
      connecting={false}
      onCancel={() => {}}
    />,
  )
  return { container, toggled }
}

test('any listed session can be left out, checked or not, once each', async () => {
  const { container, toggled } = await shown()
  await click(container.querySelector('[aria-label="Leave out Parser fix"]')!)
  expect(toggled).toEqual(['s-parser'])
  // A marked one is offered once, by name, with the reason it was marked.
  expect(container.querySelectorAll('[aria-label="Leave out Soup recipes"]')).toHaveLength(1)
  expect(container.textContent).toContain('No code in it')
  expect(buttonNamed(container, 'Connect source')).toBeDefined()
})

test('it says what it could not check and how many sessions are not listed', async () => {
  const { container } = await shown()
  expect(container.textContent).toContain('The model on this computer could not check these sessions.')
  expect(container.textContent).toContain('1 session is not listed')
})
