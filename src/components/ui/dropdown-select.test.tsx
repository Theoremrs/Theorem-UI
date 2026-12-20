import { afterEach, describe, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { cleanup, render } from '../../../test/workspace'
import { DropdownSelect } from './dropdown-select'

afterEach(cleanup)

describe('DropdownSelect (coss comp-373)', () => {
  test('renders selected label with chevron, opens radio menu, and updates value', async () => {
    const changes: string[] = []
    function Harness() {
      const [value, setValue] = useState<'working' | 'staged' | 'branch'>(
        'working',
      )
      return (
        <DropdownSelect
          ariaLabel="Review source"
          value={value}
          onValueChange={(next) => {
            changes.push(next)
            setValue(next)
          }}
          size="xs"
          options={[
            { value: 'working', label: 'Working tree' },
            { value: 'staged', label: 'Staged' },
            { value: 'branch', label: 'Branch' },
          ]}
        />
      )
    }

    const { container } = await render(<Harness />)
    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Review source"]',
    )
    expect(trigger).not.toBeNull()
    expect(trigger?.textContent).toContain('Working tree')
    expect(trigger?.dataset.value).toBe('working')
    expect(trigger?.querySelector('svg')).not.toBeNull()

    await act(async () => {
      trigger!.click()
    })

    const items = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    )
    expect(items.map((el) => el.textContent.trim())).toEqual([
      'Working tree',
      'Staged',
      'Branch',
    ])

    const stagedItem = items.find((el) => el.textContent.trim() === 'Staged')
    expect(stagedItem).toBeDefined()
    await act(async () => {
      stagedItem!.click()
    })

    expect(changes).toEqual(['staged'])
    expect(trigger?.textContent).toContain('Staged')
    expect(trigger?.dataset.value).toBe('staged')
    // One choice ends it: a menu left open lies over the page it was opened from.
    expect(trigger?.getAttribute('aria-expanded')).toBe('false')
  })

  test('renders grouped options with separators and shortcuts', async () => {
    let picked = 'a'
    const { container } = await render(
      <DropdownSelect
        ariaLabel="Grouped picker"
        value="a"
        onValueChange={(next) => {
          picked = next
        }}
        groups={[
          {
            id: 'primary',
            label: 'Primary',
            options: [{ value: 'a', label: 'Alpha', shortcut: '⌘A' }],
          },
          {
            id: 'secondary',
            options: [{ value: 'b', label: 'Beta', shortcut: '⌘B' }],
          },
        ]}
      />,
    )

    const trigger = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Grouped picker"]',
    )!
    await act(async () => {
      trigger.click()
    })

    expect(
      document.body.querySelector('[data-slot="menu-separator"]'),
    ).not.toBeNull()
    expect(document.body.textContent).toContain('Primary')
    expect(document.body.textContent).toContain('⌘B')

    const betaItem = Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
    ).find((el) => el.textContent.includes('Beta'))
    await act(async () => {
      betaItem!.click()
    })
    expect(picked).toBe('b')
  })
})
