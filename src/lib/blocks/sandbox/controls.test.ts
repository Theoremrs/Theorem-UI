import { expect, spyOn, test } from 'bun:test'
import { actOnControl, registerControl } from './controls'

/** A slider whose shown value follows on the next frame drawn, as React's does. */
function slider() {
  let value = 0
  let shown = 0
  const stop = registerControl({
    name: 'level',
    label: 'Level',
    kind: 'number',
    min: 0,
    max: 100,
    read: () => shown,
    set: (next) => {
      value = next as number
      requestAnimationFrame(() => (shown = value))
    },
  })
  return { stop, set: () => value }
}

test('a control is read back once it has been drawn', async () => {
  const { stop } = slider()
  expect(await actOnControl({ name: 'level', action: 'set', value: 7 })).toMatchObject({ value: 7 })
  stop()
})

test('S17: a view out of sight, which is drawn no frames, still answers', async () => {
  const frames = spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 0)
  const { stop, set } = slider()
  try {
    const answered = await Promise.race([
      actOnControl({ name: 'level', action: 'set', value: 7 }),
      Bun.sleep(1500).then(() => 'no answer'),
    ])
    expect(answered).toMatchObject({ name: 'level' })
    expect(set()).toBe(7)
  } finally {
    stop()
    frames.mockRestore()
  }
})
