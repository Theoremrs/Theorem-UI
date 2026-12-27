import { afterEach, beforeEach, expect, test } from 'bun:test'
import { useRouterState } from '@tanstack/react-router'
import { buttonNamed, cleanup, click, waitFor } from '../../../test/blocks/render'
import { byLabel, mountWithRouter } from './memory-test-kit'
import { memoryPanel } from './memory-panel'
import { useExplorations } from './exploration-store'
import { useCrmPanelItem, useMemoryNavigate } from './navigation'
import { ASK_ITEM_PREFIX } from '@/components/index/programs'

const clear = () => useExplorations.setState({ byId: {} })

beforeEach(clear)
afterEach(async () => {
  await cleanup()
  clear()
})

const QUESTION = 'Which project changed my mind?'

function Probe() {
  const memory = useMemoryNavigate()
  const href = useRouterState({ select: (state) => state.location.href })
  const item = useCrmPanelItem(ASK_ITEM_PREFIX)
  return (
    <>
      <button type="button" onClick={() => memory.ask(QUESTION)}>
        Ask
      </button>
      <output>{href}</output>
      {item && memoryPanel(`${ASK_ITEM_PREFIX}${item}`, memory.close)}
    </>
  )
}

test('A1b: a question is opened by an opaque id, never written into the URL, and forgotten on close', async () => {
  const { container } = await mountWithRouter(() => <Probe />, '/index')
  await click(buttonNamed(container, 'Ask')!)
  const field = await waitFor(() => byLabel(container, 'Discovery question'))
  expect(field.value).toBe(QUESTION)
  const href = () => decodeURIComponent(container.querySelector('output')!.textContent)
  expect(href()).toContain(ASK_ITEM_PREFIX)
  expect(href()).not.toContain('project')
  expect(Object.values(window.sessionStorage).join()).not.toContain('project')
  expect(Object.values(window.localStorage).join()).not.toContain('project')

  await click(container.querySelector('[aria-label^="Close"]')!)
  await waitFor(() => !byLabel(container, 'Discovery question'))
  expect(useExplorations.getState().byId).toEqual({})
})
