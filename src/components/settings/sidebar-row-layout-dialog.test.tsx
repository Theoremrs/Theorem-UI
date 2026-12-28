import { afterEach, describe, expect, test } from 'bun:test'
import { act } from 'react'
import { useSidebarPrefs } from '@/lib/theorem/sidebar-prefs'
import { DEFAULT_SIDEBAR_ROW_LAYOUT } from '@/lib/theorem/thread-row-layout'
import { cleanup, click, render } from '../../../test/blocks/render'
import { SidebarRowLayoutDialog } from './sidebar-row-layout-dialog'

afterEach(async () => {
  await cleanup()
  useSidebarPrefs.getState().resetRowLayout()
})

describe('SidebarRowLayoutDialog ("Sidebar thread rows" customizer)', () => {
  test('renders live 3-band Preview, moves chips across Top / Middle / Bottom / Hidden via keyboard, toggles forms & row height, adds spacers, and resets', async () => {
    let openState = true
    const { container } = await render(
      <SidebarRowLayoutDialog
        open={openState}
        onOpenChange={(next) => {
          openState = next
        }}
      />,
    )

    const dialog = container.querySelector('dialog')
    expect(dialog).not.toBeNull()
    // Modern Web Guidance: native <dialog> carries no redundant role="dialog" or aria-modal
    expect(dialog!.getAttribute('role')).toBeNull()
    expect(dialog!.getAttribute('aria-modal')).toBeNull()
    expect(dialog!.textContent).toContain('Sidebar thread rows')
    expect(dialog!.textContent).toContain(
      'Choose what each thread row shows, and where.',
    )

    // Live preview renders real 3-band composable cards
    expect(
      dialog!.querySelectorAll('[data-slot="thread-row-bands"]').length,
    ).toBeGreaterThanOrEqual(4)

    // + Spacer adds a new spacer to Top lane
    const initialSpacers =
      useSidebarPrefs.getState().rowLayout.top.filter((t) => t.id === 'spacer')
        .length
    const addSpacerBtn = container.querySelector<HTMLButtonElement>(
      '[data-slot="add-row-spacer"]',
    )!
    await click(addSpacerBtn)
    expect(
      useSidebarPrefs.getState().rowLayout.top.filter((t) => t.id === 'spacer')
        .length,
    ).toBe(initialSpacers + 1)

    // Keyboard ArrowUp on "Model" (provider, starts in Bottom) moves it into Middle lane
    const providerChip = container.querySelector<HTMLButtonElement>(
      '[data-layout-key="provider"] button[data-slot="chip-handle"]',
    )!
    await act(async () => {
      providerChip.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
      )
    })
    expect(
      useSidebarPrefs
        .getState()
        .rowLayout.middle.some((t) => t.id === 'provider'),
    ).toBe(true)

    // Toggle Thread title form from One line (truncate) to Wrap to two lines (wrap)
    const titleFormSelect = container.querySelector<HTMLSelectElement>(
      '[data-layout-key="title"] select',
    )!
    await act(async () => {
      titleFormSelect.value = 'wrap'
      titleFormSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(
      useSidebarPrefs
        .getState()
        .rowLayout.middle.find((t) => t.id === 'title')?.form,
    ).toBe('wrap')

    // Switch Row height from "Fit each thread" to "Same height"
    const sameHeightRadio = container.querySelector<HTMLInputElement>(
      'input[type="radio"][value="same"]',
    )!
    await click(sameHeightRadio)
    expect(useSidebarPrefs.getState().rowLayout.keepLines).toEqual([
      'middle',
      'bottom',
    ])

    // Reset restores DEFAULT_SIDEBAR_ROW_LAYOUT
    const resetBtn = container.querySelector<HTMLButtonElement>(
      '[data-slot="reset-row-layout"]',
    )!
    await click(resetBtn)
    expect(useSidebarPrefs.getState().rowLayout).toEqual(
      DEFAULT_SIDEBAR_ROW_LAYOUT,
    )
  })
})
