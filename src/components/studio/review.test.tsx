// SOURCING: bun:test over ReviewBar (src/components/studio/review.tsx) using
// happy-dom and the shared render harness (test/blocks/render.tsx).
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import { backend } from '../../../test/blocks/artifact-backend'
import { buttonNamed, cleanup, click, render } from '../../../test/blocks/render'
import { changesFrom } from '@/lib/studio/compare'
import { editLayer } from '@/lib/studio/design'
import { makeInterface } from '@/lib/studio/interface'
import type { StudioInterface } from '@/lib/studio/interface'
import { createSession } from '@/lib/studio/session'
import type { Review } from '@/lib/studio/session'
import { interfaceStore } from '@/lib/studio/store'
import { ReviewBar } from './review'

afterEach(async () => {
  await cleanup()
  localStorage.clear()
})

function fixture() {
  const baseline = makeInterface(
    'Calculator',
    { record: 'program-draft:a', content: 'program:sha256:a' },
    [
      {
        key: 'input:quick:value',
        nodeId: 'quick',
        label: 'Value',
        kinds: ['number'],
        kind: 'number',
        target: { kind: 'runInput', nodeId: 'quick', field: 'value' },
        initial: 40,
      },
    ],
  )
  const quietHeld: StudioInterface = {
    ...baseline,
    design: editLayer(baseline.design, 'value-label', { fontSize: 12 }),
  }
  const boldHeld: StudioInterface = {
    ...baseline,
    design: editLayer(baseline.design, 'value-label', { content: 'Starting value' }),
  }
  const review: Review = {
    baseline,
    candidates: [
      {
        id: 'quiet',
        name: 'Quiet',
        from: 'theo',
        held: quietHeld,
        changes: changesFrom(baseline, quietHeld),
      },
      {
        id: 'bold',
        name: 'Bold',
        from: 'theo',
        held: boldHeld,
        changes: changesFrom(baseline, boldHeld),
      },
    ],
  }
  const session = createSession('studio-interface:review', { held: baseline }, interfaceStore(backend().store))
  return { baseline, quietHeld, boldHeld, review, session }
}

test('ReviewBar uses SegmentedControl radios with arrow-key navigation and always-visible What changes checkboxes', async () => {
  const { quietHeld, boldHeld, review, session } = fixture()
  const shown: Array<StudioInterface | undefined> = []
  const mounted = await render(
    <ReviewBar review={review} session={session} onShow={(held) => shown.push(held)} />,
  )

  const group = mounted.container.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Version on screen"]')!
  expect(group).not.toBeNull()
  expect(group.getAttribute('data-slot')).toBe('segmented-control')

  const radios = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')]
  expect(radios.map((radio) => radio.textContent.trim())).toEqual(['Original', 'Quiet', 'Bold'])
  for (const radio of radios) {
    expect(radio.tagName).toBe('BUTTON')
    expect(radio.type).toBe('button')
    expect(radio.getAttribute('data-slot')).toBe('segmented-control-item')
  }

  // Last candidate ("Bold") is active initially.
  expect(radios[2]!.getAttribute('aria-checked')).toBe('true')
  expect(radios[2]!.hasAttribute('data-checked')).toBe(true)
  expect(radios[2]!.tabIndex).toBe(0)
  expect(radios[0]!.tabIndex).toBe(-1)
  expect(shown.at(-1)).toBe(boldHeld)

  // ArrowRight wraps from Bold -> Original, then Original -> Quiet.
  radios[2]!.focus()
  await act(async () => {
    radios[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  })
  expect(radios[0]!.getAttribute('aria-checked')).toBe('true')
  expect(radios[0]!.hasAttribute('data-checked')).toBe(true)
  expect(document.activeElement).toBe(radios[0]!)
  expect(shown.at(-1)).toBeUndefined()

  await act(async () => {
    radios[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  })
  expect(radios[1]!.getAttribute('aria-checked')).toBe('true')
  expect(radios[1]!.hasAttribute('data-checked')).toBe(true)
  expect(document.activeElement).toBe(radios[1]!)
  expect(shown.at(-1)).toBe(quietHeld)

  // ArrowLeft moves back from Quiet -> Original.
  await act(async () => {
    radios[1]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  })
  expect(radios[0]!.getAttribute('aria-checked')).toBe('true')
  expect(document.activeElement).toBe(radios[0]!)

  // "What changes" is always visible without a <details>/<summary> accordion.
  expect(mounted.container.querySelector('details')).toBeNull()
  expect(mounted.container.querySelector('summary')).toBeNull()
  expect(mounted.container.textContent).toContain('What changes')

  const checkboxes = [...mounted.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
  expect(checkboxes.length).toBe(2)

  // Selecting a change enters mix mode and enables "Use this mix".
  const control = mounted.container.querySelector<HTMLElement>('[data-slot="checkbox"]')!
  await click(control)
  expect(mounted.container.textContent).toContain('Your mix')
  expect(radios.every((radio) => radio.getAttribute('aria-checked') === 'false')).toBe(true)
  const useMix = buttonNamed(mounted.container, 'Use this mix')
  expect(useMix).toBeDefined()
  expect(useMix!.disabled).toBe(false)
})
