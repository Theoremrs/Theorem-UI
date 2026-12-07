import { afterEach, describe, expect, test } from 'bun:test'
import { useShell } from '@/components/shell/shell-state'
import { cleanup, click, render } from '../../../test/blocks/render'
import { WorkbenchLauncher } from './workbench-launcher'

const initialShell = useShell.getState()

afterEach(async () => {
  await cleanup()
  useShell.setState(initialShell, true)
  localStorage.removeItem('theorem-ui:shell')
})

describe('WorkbenchLauncher', () => {
  test('opens a temporary launcher menu with primary tools and closes immediately on selection', async () => {
    const actions: string[] = []
    let focused = 0
    const { container } = await render(
      <WorkbenchLauncher
        host={{
          act: (action) => {
            actions.push(action)
            return '{}'
          },
        }}
        immersive={false}
        focusInput={() => {
          focused += 1
        }}
      />,
    )

    const trigger = container.querySelector(
      'button[aria-label="Open launcher"]',
    )
    expect(trigger).not.toBeNull()
    expect(
      document.querySelector('[data-slot="workbench-launcher-menu"]'),
    ).toBeNull()

    await click(trigger!)

    const menu = document.querySelector('[data-slot="workbench-launcher-menu"]')
    expect(menu).not.toBeNull()
    const text = menu!.textContent
    expect(text).toContain('Terminal')
    expect(text).toContain('New terminal')
    expect(text).toContain('IDE')
    expect(text).toContain('Gallery')
    expect(text).not.toContain('Theo')
    expect(text).toContain('Changes')
    expect(text).toContain('Side chat')
    expect(text).toContain('Change profile / Attach session')

    const galleryItem = [...menu!.querySelectorAll('[role="menuitem"]')].find(
      (el) => el.textContent.includes('Gallery'),
    )
    expect(galleryItem).toBeDefined()
    await click(galleryItem!)

    expect(actions).toEqual(['cabinet.open'])
    expect(focused).toBeGreaterThanOrEqual(1)
    expect(
      document.querySelector('[data-slot="workbench-launcher-menu"]'),
    ).toBeNull()

    // Selecting Terminal (`shell.open`) and IDE (`ide.open`) after Gallery switches cleanly.
    await click(trigger!)
    const menu2 = document.querySelector('[data-slot="workbench-launcher-menu"]')
    const terminalItem = [...menu2!.querySelectorAll('[role="menuitem"]')].find(
      (el) => el.textContent.includes('Terminal') && !el.textContent.includes('New terminal'),
    )
    expect(terminalItem).toBeDefined()
    await click(terminalItem!)

    await click(trigger!)
    const menu3 = document.querySelector('[data-slot="workbench-launcher-menu"]')
    const ideItem = [...menu3!.querySelectorAll('[role="menuitem"]')].find(
      (el) => el.textContent.includes('IDE'),
    )
    expect(ideItem).toBeDefined()
    await click(ideItem!)

    expect(actions).toEqual(['cabinet.open', 'shell.open', 'ide.open'])
  })

  test('toggles between companion drawer and full immersive workspace', async () => {
    useShell.getState().setWorkbench('side')
    const { container } = await render(
      <WorkbenchLauncher
        host={{ act: () => '{}' }}
        immersive={false}
        focusInput={() => {}}
      />,
    )
    const expand = container.querySelector(
      'button[aria-label="Expand workspace"]',
    )
    expect(expand).not.toBeNull()
    await click(expand!)
    expect(useShell.getState().workbench).toBe('full')
  })

  test('disables unavailable tools with reason when host capabilities are missing and shows Theo in immersive mode', async () => {
    const actions: string[] = []
    const catalog = JSON.stringify([
      {
        action: 'shell.open',
        availability: {
          type: 'unavailable',
          reason: 'This host does not report the "environment" capability.',
        },
      },
      {
        action: 'shell.new',
        availability: {
          type: 'unavailable',
          reason: 'This host does not report the "environment" capability.',
        },
      },
      {
        action: 'ide.open',
        availability: {
          type: 'unavailable',
          reason: 'This host does not report the "files" capability.',
        },
      },
      { action: 'cabinet.open', availability: { type: 'available' } },
      { action: 'theo.focus', availability: { type: 'available' } },
    ])
    const { container } = await render(
      <WorkbenchLauncher
        host={{
          act: (action) => {
            actions.push(action)
            return '{}'
          },
          agent_catalog: () => catalog,
        }}
        immersive
        focusInput={() => {}}
      />,
    )

    const trigger = container.querySelector('button[aria-label="Open launcher"]')
    await click(trigger!)
    const menu = document.querySelector('[data-slot="workbench-launcher-menu"]')
    expect(menu).not.toBeNull()
    expect(menu!.textContent).toContain('Theo')

    const items = [...menu!.querySelectorAll('[role="menuitem"]')]
    const ideItem = items.find((el) => el.textContent.includes('IDE'))
    expect(ideItem?.getAttribute('aria-disabled')).toBe('true')
    expect(ideItem?.textContent).toContain('Unavailable')

    const galleryItem = items.find((el) => el.textContent.includes('Gallery'))
    expect(galleryItem?.getAttribute('aria-disabled')).toBeNull()
  })
})
