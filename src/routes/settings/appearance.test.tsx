// SOURCING: none — bun:test over Settings, Appearance, rendered into happy-dom through test/blocks/render with the real shell state
import { afterEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act } from 'react'
import { useShell } from '@/components/shell/shell-state'
import { APPEARANCE_STORAGE_KEY, useAppearance } from '@/lib/appearance'
import { AppearanceSettings } from './appearance'
import {
  buttonNamed,
  cleanup,
  click,
  render,
} from '../../../test/blocks/render'

const initial = useShell.getState()
afterEach(async () => {
  await cleanup()
  useShell.setState(initial, true)
  localStorage.removeItem('theorem-ui:shell')
})

test('Settings, Appearance opens the Workspace as a drawer until the person makes it part of the screen, kept on this device', async () => {
  const { container } = await render(<AppearanceSettings />)
  const group = container.querySelector('[aria-label="Workspace opens as"]')!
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

/** The projection Platinum's Design Lab wrote (see lib/design-projection.test.ts). */
const projectionText = () =>
  readFileSync(
    join(
      import.meta.dir,
      '../../../test/fixtures/design/calm-glass.theorem-ui.json',
    ),
    'utf8',
  )

/** Types into a controlled field the way a keyboard would. */
const type = (element: HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set?.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })

test('Settings, Appearance applies a design pasted from Platinum and lists what the web does not draw', async () => {
  useAppearance.getState().loadSelection({ preset: 'calm', overrides: {} })
  const projection = JSON.parse(projectionText())
  const { container } = await render(<AppearanceSettings />)
  const field = container.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Custom appearance JSON"]',
  )!
  await type(field, projectionText())
  await click(buttonNamed(container, 'Apply custom appearance')!)

  const status = container.querySelector('.appearance-import [role="status"]')
  expect(status?.textContent).toBe(
    `Applied the design "Calm" from Platinum. ${projection.unsupported.length} effects are not drawn on the web; see the list below.`,
  )
  const notes = container.querySelector('[aria-label="Not drawn on the web"]')!
  const items = [...notes.querySelectorAll('li')].map((li) => li.textContent)
  expect(items).toHaveLength(projection.unsupported.length)
  expect(items).toContain(
    'composer: glass Uses material `liquid` instead. refractive glass: web liquid glass is an approximation; no parity with the native backdrop pass is claimed',
  )
  expect(
    items.some((item) => item.startsWith('Every role: spring motion')),
  ).toBe(true)
  expect(
    container.querySelector(
      '[aria-label="Not taken by this version of Theorem UI"]',
    ),
  ).toBeNull()
  const { appearance } = useAppearance.getState()
  expect(appearance.palette).toBe('custom')
  expect(appearance.materials.composer).toBe('liquid')
  useAppearance.getState().loadSelection({ preset: 'calm', overrides: {} })
  localStorage.removeItem(APPEARANCE_STORAGE_KEY)
})

test('Settings, Appearance refuses a Platinum design that fails the readability checks and keeps the current appearance', async () => {
  useAppearance.getState().loadSelection({ preset: 'calm', overrides: {} })
  const projection = JSON.parse(projectionText())
  const light = projection.overrides.customPalette.light
  light.ink = light['surface-neutral']
  const { container } = await render(<AppearanceSettings />)
  const field = container.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Custom appearance JSON"]',
  )!
  await type(field, JSON.stringify(projection))
  await click(buttonNamed(container, 'Apply custom appearance')!)

  const alert = container.querySelector('.appearance-import [role="alert"]')
  expect(alert?.textContent).toMatch(/primary on canvas needs 4.5:1 contrast/)
  expect(
    container.querySelector('[aria-label="Not drawn on the web"]'),
  ).toBeNull()
  expect(useAppearance.getState().appearance.palette).not.toBe('custom')
  localStorage.removeItem(APPEARANCE_STORAGE_KEY)
})
