// SOURCING: bun:test over the happy-dom render helper every block test uses.
import { afterEach, expect, test } from 'bun:test'
import { useCanvasPrefs } from '@/lib/patch/prefs'
import { settingsSection } from './sections'
import { cleanup, click, render } from '../../../test/blocks/render'
import { CanvasSection } from './canvas-section'

afterEach(() => {
  cleanup()
  useCanvasPrefs.setState({ saveWhatIAdd: false })
})

test('adding to a canvas does not save unless the person turns it on here', async () => {
  const { container } = await render(<CanvasSection />)
  const toggle = container.querySelector('[role="switch"]')!
  expect(toggle.getAttribute('aria-label')).toBe('Save what I add')
  // Off until asked for.
  expect(useCanvasPrefs.getState().saveWhatIAdd).toBe(false)
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  await click(toggle)
  expect(useCanvasPrefs.getState().saveWhatIAdd).toBe(true)
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  await click(toggle)
  expect(useCanvasPrefs.getState().saveWhatIAdd).toBe(false)
})

test('the page is in the settings list', () => {
  expect(settingsSection('/settings/canvas')).toMatchObject({
    group: 'You',
    label: 'Canvas',
  })
})
