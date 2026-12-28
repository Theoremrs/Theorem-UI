import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act } from 'react'
import { buttonNamed, cleanup, render } from '../../../test/blocks/render'
import { addControl, makeInterface } from '@/lib/studio/interface'
import { createSession } from '@/lib/studio/session'
import { interfaceStore } from '@/lib/studio/store'
import { DesignTools } from './design-tools'

beforeEach(() => localStorage.clear())
afterEach(async () => {
  await cleanup()
  localStorage.clear()
})

test('NumberRow ignores Enter during IME composition and blurs on normal Enter', async () => {
  const held = addControl(
    makeInterface('Sizing', { record: 'program-draft:a', content: 'program:sha256:a' }, []),
    {
      label: 'Count',
      kind: 'number',
      limits: { min: 0, max: 10, step: 1 },
      target: { kind: 'runTweak', nodeId: 'quick', field: 'count' },
    },
  )
  const session = createSession('design-tools-ime', { held }, interfaceStore())
  const { container } = await render(
    <DesignTools held={held} session={session} chosen="count-layer" onChoose={() => {}} />,
  )

  const smallestLabel = [...container.querySelectorAll('label')].find(
    (label) => label.textContent === 'Smallest',
  )
  expect(smallestLabel).toBeDefined()
  const input = container.querySelector<HTMLInputElement>(
    `#${CSS.escape(smallestLabel!.htmlFor)}`,
  )
  expect(input).not.toBeNull()

  await act(async () => {
    input!.focus()
    input!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  expect(document.activeElement === input).toBe(true)

  await act(async () => {
    input!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        keyCode: 229,
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  expect(document.activeElement === input).toBe(true)

  await act(async () => {
    input!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  expect(document.activeElement === input).toBe(false)
})

test('DesignTools layer order buttons meet 44px coarse-pointer target size', async () => {
  const held = addControl(
    makeInterface('Sizing', { record: 'program-draft:a', content: 'program:sha256:a' }, []),
    {
      label: 'Count',
      kind: 'number',
      limits: { min: 0, max: 10, step: 1 },
      target: { kind: 'runTweak', nodeId: 'quick', field: 'count' },
    },
  )
  const session = createSession('design-tools-touch', { held }, interfaceStore())
  const { container } = await render(
    <DesignTools held={held} session={session} chosen="count-layer" onChoose={() => {}} />,
  )

  const up = buttonNamed(container, 'Up')
  const down = buttonNamed(container, 'Down')
  expect(up).toBeDefined()
  expect(down).toBeDefined()
  expect(up!.className).toContain('pointer-coarse:min-h-11')
  expect(down!.className).toContain('pointer-coarse:min-h-11')
})
