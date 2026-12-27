// SOURCING: bun:test over sandbox/place.ts with fields React controls, where a
// value set without its events would be undone by the next render.
import { afterEach, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { keepPlace } from './place'
import type { PlaceView } from './protocol'
import { cleanup, render } from '../../../../test/blocks/render'

afterEach(cleanup)

const held: Record<string, unknown> = {}

function Form({ round }: { round: number }) {
  const [note, setNote] = useState('')
  const [pick, setPick] = useState('one')
  const [wind, setWind] = useState(false)
  Object.assign(held, { note, pick, wind })
  return (
    <form>
      <p>{round}</p>
      <input
        id="note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <select
        id="pick"
        value={pick}
        onChange={(event) => setPick(event.target.value)}
      >
        <option>one</option>
        <option>two</option>
      </select>
      <input
        id="wind"
        type="checkbox"
        checked={wind}
        onChange={(event) => setWind(event.target.checked)}
      />
    </form>
  )
}

test('what is carried into controlled fields is held by React, so a render keeps it', async () => {
  const view = await render(<Form round={1} />)
  const place: PlaceView = {
    fields: [
      { keys: ['id:note'], kind: 'input:text', changed: true, value: 'dunes' },
      {
        keys: ['id:pick'],
        kind: 'select:one',
        changed: true,
        selected: ['two'],
      },
      {
        keys: ['id:wind'],
        kind: 'input:checkbox',
        changed: true,
        checked: true,
      },
    ],
  }

  await act(async () => keepPlace(document).restore(place))
  await view.rerender(<Form round={2} />)

  expect(held).toEqual({ note: 'dunes', pick: 'two', wind: true })
  expect(view.container.querySelector<HTMLInputElement>('#note')!.value).toBe(
    'dunes',
  )
})

test('an uncommitted controlled input updates React on restore and fires native change once on blur without duplicating React onChange', async () => {
  let reactChanges = 0
  function Controlled() {
    const [value, setValue] = useState('')
    return (
      <input
        id="controlled"
        value={value}
        onChange={(event) => {
          reactChanges++
          setValue(event.target.value)
        }}
      />
    )
  }

  const view = await render(<Controlled />)
  const input = view.container.querySelector<HTMLInputElement>('#controlled')!
  const nativeChanges: Array<string> = []
  input.addEventListener('change', () => nativeChanges.push(input.value))

  const tracker = keepPlace(document, () => true)
  await act(async () =>
    tracker.restore({
      fields: [
        {
          keys: ['id:controlled'],
          kind: 'input:text',
          changed: true,
          value: 'invoice 7',
          uncommitted: true,
          focused: true,
        },
      ],
    }),
  )
  tracker.focus()

  expect(input.value).toBe('invoice 7')
  expect(reactChanges).toBe(1)
  expect(nativeChanges).toEqual([])

  await act(async () => {
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    input.blur()
  })

  expect(nativeChanges).toEqual(['invoice 7'])
  expect(reactChanges).toBe(1)
})

test('an unsaved controlled input is silent during hold, fires React onChange once after hold, and preserves selection, scroll and focus', async () => {
  const seen: Array<{ value: string; restoring: boolean }> = []
  const tracker = keepPlace(document, () => true)
  function Controlled() {
    const [value, setValue] = useState('')
    return (
      <input
        id="controlled"
        value={value}
        onChange={(event) => {
          seen.push({
            value: event.target.value,
            restoring: tracker.restoring(),
          })
          setValue(event.target.value)
        }}
      />
    )
  }

  const view = await render(<Controlled />)
  const input = view.container.querySelector<HTMLInputElement>('#controlled')!
  const nativeChanges: Array<string> = []
  input.addEventListener('change', () => nativeChanges.push(input.value))

  await act(async () =>
    tracker.restore(
      {
        fields: [
          {
            keys: ['id:controlled'],
            kind: 'input:text',
            changed: true,
            value: 'invoice 7',
            uncommitted: true,
            unsaved: true,
            focused: true,
            selection: { start: 2, end: 7, direction: 'forward' },
            scroll: { top: 0, left: 12 },
          },
        ],
      },
      undefined,
      undefined,
      true,
    ),
  )
  tracker.focus(true)
  // Person sees carried text at once; React has not heard about it yet during the hold.
  expect(input.value).toBe('invoice 7')
  expect(seen).toEqual([])

  await act(async () => {
    tracker.release()
  })

  expect(seen).toEqual([{ value: 'invoice 7', restoring: false }])
  expect(nativeChanges).toEqual([])
  expect(input.value).toBe('invoice 7')
  expect(document.activeElement).toBe(input)
  expect(input.selectionStart).toBe(2)
  expect(input.selectionEnd).toBe(7)
  expect(input.scrollLeft).toBe(12)
})

test('an unsaved controlled input cleared to empty or matching its first value notifies React once after hold', async () => {
  for (const [first, carried] of [
    ['initial', ''],
    ['', ''],
    ['invoice 7', 'invoice 7'],
  ] as const) {
    await cleanup()
    const seen: Array<{ value: string; restoring: boolean }> = []
    const tracker = keepPlace(document, () => true)
    function Controlled() {
      const [value, setValue] = useState<string>(first)
      return (
        <input
          id="controlled"
          value={value}
          onChange={(event) => {
            seen.push({
              value: event.target.value,
              restoring: tracker.restoring(),
            })
            setValue(event.target.value)
          }}
        />
      )
    }

    const view = await render(<Controlled />)
    const input = view.container.querySelector<HTMLInputElement>('#controlled')!
    await act(async () =>
      tracker.restore(
        {
          fields: [
            {
              keys: ['id:controlled'],
              kind: 'input:text',
              changed: true,
              value: carried,
              uncommitted: true,
              unsaved: true,
            },
          ],
        },
        undefined,
        undefined,
        true,
      ),
    )
    tracker.focus(true)
    expect(seen).toEqual([])

    await act(async () => {
      tracker.release()
    })

    expect(input.value).toBe(carried)
    expect(seen).toEqual([{ value: carried, restoring: false }])
  }
})

test('a controlled input re-rendered during the hold stays painted across frames and saves once after hold', async () => {
  const rafQueue: Array<FrameRequestCallback> = []
  const origRaf = window.requestAnimationFrame
  const origCancel = window.cancelAnimationFrame
  window.requestAnimationFrame = (cb: FrameRequestCallback) => {
    rafQueue.push(cb)
    return rafQueue.length
  }
  window.cancelAnimationFrame = () => {}

  try {
    const seen: Array<string> = []
    const tracker = keepPlace(document, () => true)
    function Controlled({ tick }: { tick: number }) {
      const [value, setValue] = useState('')
      return (
        <div>
          <span>{tick}</span>
          <input
            id="controlled"
            value={value}
            onChange={(event) => {
              seen.push(event.target.value)
              setValue(event.target.value)
            }}
          />
        </div>
      )
    }

    const view = await render(<Controlled tick={0} />)
    const input = view.container.querySelector<HTMLInputElement>('#controlled')!
    await act(async () =>
      tracker.restore(
        {
          fields: [
            {
              keys: ['id:controlled'],
              kind: 'input:text',
              changed: true,
              value: 'invoice 7',
              uncommitted: true,
              unsaved: true,
            },
          ],
        },
        undefined,
        undefined,
        true,
      ),
    )
    tracker.focus(true)

    const sampled: Array<string> = []
    for (let frame = 1; frame <= 3; frame++) {
      // Simulate controlled React re-render resetting DOM value to '' during hold.
      await view.rerender(<Controlled tick={frame} />)
      input.value = ''
      // Run scheduled rAF before paint; value must be back before paint sees it.
      const pending = rafQueue.splice(0)
      for (const cb of pending) cb(frame * 16)
      sampled.push(input.value)
    }

    expect(sampled).toEqual(['invoice 7', 'invoice 7', 'invoice 7'])
    expect(seen).toEqual([])

    await act(async () => {
      tracker.release()
    })

    expect(seen).toEqual(['invoice 7'])
    expect(input.value).toBe('invoice 7')
  } finally {
    window.requestAnimationFrame = origRaf
    window.cancelAnimationFrame = origCancel
  }
})

test('a keydown that re-renders a controlled input during the hold keeps carried text and selection intact', async () => {
  const tracker = keepPlace(document, () => true)
  let rerenderCount = 0
  function Controlled() {
    const [, setKeys] = useState(0)
    const [note, setNote] = useState('')
    rerenderCount++
    return (
      <input
        id="note"
        value={note}
        onKeyDown={() => setKeys((n) => n + 1)}
        onChange={(event) => setNote(event.target.value)}
      />
    )
  }

  const view = await render(<Controlled />)
  const input = view.container.querySelector<HTMLInputElement>('#note')!
  await act(async () =>
    tracker.restore(
      {
        fields: [
          {
            keys: ['id:note'],
            kind: 'input:text',
            changed: true,
            value: 'dunes at dusk now',
            uncommitted: true,
            unsaved: true,
            focused: true,
            selection: { start: 2, end: 7, direction: 'forward' },
          },
        ],
      },
      undefined,
      undefined,
      true,
    ),
  )
  tracker.focus(true)
  const rendersBefore = rerenderCount

  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'X', bubbles: true }),
    )
  })

  expect(rerenderCount).toBeGreaterThan(rendersBefore)
  expect(input.value).toBe('dunes at dusk now')
  expect(input.selectionStart).toBe(2)
  expect(input.selectionEnd).toBe(7)
})
