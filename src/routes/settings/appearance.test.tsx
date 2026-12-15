// SOURCING: none — bun:test over Settings, Appearance, rendered into happy-dom through test/blocks/render with the real shell state
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { WORKBENCH_LABEL } from '@/components/workbench/label'
import { AppearanceSettings } from './appearance'
import { cleanup, click, render } from '../../../test/blocks/render'

const initial = useShell.getState()
afterEach(async () => {
  await cleanup()
  useShell.setState(initial, true)
  localStorage.removeItem('theorem-ui:shell')
})

test('Settings, Appearance opens the workbench as a drawer until the person makes it part of the screen, kept on this device', async () => {
  const { container } = await render(<AppearanceSettings />)
  const group = container.querySelector(
    `[aria-label="${WORKBENCH_LABEL} opens as"]`,
  )!
  const choice = (label: string) =>
    [...group.querySelectorAll('button')].find(
      (button) => button.textContent.trim() === label,
    )!
  expect(choice('Drawer').getAttribute('aria-pressed')).toBe('true')
  expect(choice('Part of the screen').getAttribute('aria-pressed')).toBe(
    'false',
  )

  await click(choice('Part of the screen'))
  expect(useShell.getState().workbenchAttachment).toBe('docked')
  expect(choice('Part of the screen').getAttribute('aria-pressed')).toBe('true')
  const saved = JSON.parse(localStorage.getItem('theorem-ui:shell')!)
  expect(saved.state.workbenchAttachment).toBe('docked')

  await click(choice('Drawer'))
  expect(useShell.getState().workbenchAttachment).toBe('drawer')
})

test('Settings, Appearance previews a design change and cancel restores the prior appearance', async () => {
  const { useAppearance } = await import('@/lib/appearance')
  useAppearance.getState().resetOverrides()
  useAppearance.getState().selectPreset('calm')

  const { container } = await render(<AppearanceSettings />)
  expect(useAppearance.getState().appearance.cdfProfile.profileId).toBe(
    'theorem-calm-v12',
  )
  expect(container.querySelector('[aria-label="Design profile"]')).not.toBeNull()

  const startBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Start preview',
  )!
  await click(startBtn)

  // Mutate density during preview, then cancel preview and confirm restoration
  await act(async () => {
    useAppearance.getState().setOverrides({ density: 'compact' })
  })
  expect(useAppearance.getState().appearance.density).toBe('compact')

  const cancelBtn = [...container.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Cancel preview',
  )!
  await click(cancelBtn)
  expect(useAppearance.getState().appearance.density).toBe('comfortable')
  expect(useAppearance.getState().previewBackup).toBeNull()
})
