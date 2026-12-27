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

  const tracker = keepPlace(document)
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
    input.blur()
  })

  expect(nativeChanges).toEqual(['invoice 7'])
  expect(reactChanges).toBe(1)
})
