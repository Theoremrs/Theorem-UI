// SOURCING: bun:test mounting FrameEditor, FrameList and FrameBackground with React into happy-dom (test/blocks/render), with a TanStack QueryClientProvider for the background's image query. NP-CANVAS-04
import { afterEach, expect, test } from 'bun:test'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import type { ReactNode } from 'react'
import {
  buttonNamed,
  cleanup,
  click,
  render,
} from '../../../test/blocks/render'
import type { Theorem } from '@/lib/theorem/client'
import { FrameBackground } from './frame-background'
import { FrameEditor, FrameList } from './frame-editor'

afterEach(() => cleanup())

const frame = (over: Partial<Theorem.SpaceGroup> = {}): Theorem.SpaceGroup => ({
  id: 'g:1',
  rect: { x: 0, y: 0, w: 400, h: 300 },
  label: 'Sources',
  ...over,
})

const typeInto = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

test('the frame editor recolours the frame, sets its background and how it fills', async () => {
  const changes: Theorem.SpaceGroup[] = []
  const { container, rerender } = await render(
    <FrameEditor group={frame()} onChange={(next) => changes.push(next)} />,
  )
  // Without a background there is nothing to fill.
  expect(buttonNamed(container, 'Tile')!.disabled).toBe(true)

  await click(container.querySelector('[aria-label="Red"]')!)
  expect(changes.at(-1)).toMatchObject({ id: 'g:1', color: '1' })

  const input = container.querySelector<HTMLInputElement>(
    '[aria-label="Frame background"]',
  )!
  await typeInto(input, '  Attachments/board.png ')
  await act(async () => {
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
  expect(changes.at(-1)).toMatchObject({
    label: 'Sources',
    background: 'Attachments/board.png',
  })

  await rerender(
    <FrameEditor
      group={frame({ color: '1', background: 'Attachments/board.png' })}
      onChange={(next) => changes.push(next)}
    />,
  )
  // The colour chosen shows as pressed, and a frame fills by cover until told otherwise.
  expect(
    container.querySelector('[aria-label="Red"]')!.getAttribute('aria-pressed'),
  ).toBe('true')
  expect(buttonNamed(container, 'Cover')!.getAttribute('aria-pressed')).toBe(
    'true',
  )
  await click(buttonNamed(container, 'Tile')!)
  expect(changes.at(-1)).toMatchObject({
    color: '1',
    background: 'Attachments/board.png',
    background_style: 'repeat',
  })

  // Choosing the pressed colour again takes the colour away.
  await click(container.querySelector('[aria-label="Red"]')!)
  expect(changes.at(-1)!.color).toBeUndefined()
})

test('the frame list names each frame and jumps to the one chosen', async () => {
  const jumped: string[] = []
  const groups = [frame(), frame({ id: 'g:2', label: undefined, color: '4' })]
  const { container } = await render(
    <FrameList
      groups={groups}
      selected={new Set(['g:2'])}
      onJump={(group) => jumped.push(group.id)}
    />,
  )
  const list = container.querySelector('[aria-label="Frames"]')!
  const rows = [...list.querySelectorAll('button')]
  expect(rows.map((row) => row.textContent)).toEqual(['Sources', 'Group'])
  expect(rows[1]!.getAttribute('aria-current')).toBe('true')
  expect(rows[0]!.hasAttribute('aria-current')).toBe(false)
  await click(rows[0]!)
  expect(jumped).toEqual(['g:1'])
})

const withQueries = (node: ReactNode) => (
  <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>
)

test('a frame draws its background image as JSON Canvas backgroundStyle says', async () => {
  const layer = async (fill: Theorem.SpaceGroup.BackgroundStyle) => {
    await cleanup()
    const { container } = await render(
      withQueries(
        <FrameBackground src="https://example.com/board.png" fill={fill} />,
      ),
    )
    return container.querySelector<HTMLElement>('[data-frame-background]')!
      .style
  }
  const cover = await layer('cover')
  expect(cover.backgroundImage).toContain('https://example.com/board.png')
  expect(cover.backgroundSize).toBe('cover')
  expect(cover.backgroundRepeat).toBe('no-repeat')
  expect((await layer('ratio')).backgroundSize).toBe('contain')
  expect((await layer('repeat')).backgroundRepeat).toBe('repeat')
})
