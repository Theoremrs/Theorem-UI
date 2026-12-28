import { act } from 'react'
import { afterEach, expect, test } from 'bun:test'
import { cleanup, click, render, waitFor } from '../../../test/blocks/render'
import { Button } from './button'
import { useAllowSettle } from './use-allow-settle'

afterEach(() => {
  cleanup()
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  })
})

function SettleHarness({
  active = true,
  fingerprint = 'fp-1',
  onAllow,
}: {
  active?: boolean
  fingerprint?: string
  onAllow: () => void
}) {
  const { allowButtonProps } = useAllowSettle(active, fingerprint)
  return <Button {...allowButtonProps(onAllow)}>Allow</Button>
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

const pointerDown = (btn: Element) =>
  btn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
const pointerUp = (btn: Element) =>
  btn.dispatchEvent(
    new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
  )
const assistiveClick = (btn: Element) =>
  btn.dispatchEvent(
    new MouseEvent('click', { detail: 0, bubbles: true, cancelable: true }),
  )

/** Sends a key event; returns false when the page cancelled it. */
const key = (
  btn: Element,
  type: 'keydown' | 'keyup',
  name: string,
  repeat = false,
) =>
  btn.dispatchEvent(
    new KeyboardEvent(type, {
      key: name,
      repeat,
      bubbles: true,
      cancelable: true,
    }),
  )

/** As in browsers, Enter clicks on keydown unless that event is cancelled. */
const press = (btn: Element, name: string, repeat = false) => {
  if (key(btn, 'keydown', name, repeat) && name === 'Enter') assistiveClick(btn)
}
/** As in browsers, Space clicks on keyup unless that event is cancelled. */
const release = (btn: Element, name: string) => {
  if (key(btn, 'keyup', name) && name === ' ') assistiveClick(btn)
}

test('useAllowSettle holds Allow with visual aria-disabled styles, re-arms after post-settle hide and bfcache, and blocks held Space/Enter across re-arm', async () => {
  let calls = 0
  const view = await render(<SettleHarness onAllow={() => (calls += 1)} />)
  const btn = view.container.querySelector('button')!

  // Visual disabled styling is present on Button while aria-disabled is true.
  expect(btn.getAttribute('aria-disabled')).toBe('true')
  expect(btn.className).toContain('aria-disabled:opacity-50')
  expect(btn.className).toContain('aria-disabled:cursor-not-allowed')

  // Pressing Space before settle and releasing after settle stays blocked.
  await act(async () => {
    btn.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    release(btn, ' ')
  })
  expect(calls).toBe(0)

  // Held Enter (repeat: true) stays blocked even after settle.
  let repeatPrevented = false
  await act(async () => {
    const ev = new KeyboardEvent('keydown', {
      key: 'Enter',
      repeat: true,
      bubbles: true,
      cancelable: true,
    })
    btn.dispatchEvent(ev)
    repeatPrevented = ev.defaultPrevented
  })
  expect(repeatPrevented).toBe(true)

  // Space pressed while settled, then tab hides and returns (re-arming), stays blocked on release.
  await act(async () => {
    btn.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
      }),
    )
    setVisibility('hidden')
  })
  expect(btn.getAttribute('aria-disabled')).toBe('true')
  await act(async () => {
    setVisibility('visible')
  })
  expect(btn.getAttribute('aria-disabled')).toBe('true')
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    release(btn, ' ')
  })
  expect(calls).toBe(0)

  // bfcache pagehide -> request change during pagehide stays blocked until pageshow + 500 ms.
  await act(async () => {
    window.dispatchEvent(new Event('pagehide'))
  })
  expect(btn.getAttribute('aria-disabled')).toBe('true')
  await view.rerender(
    <SettleHarness fingerprint="fp-2" onAllow={() => (calls += 1)} />,
  )
  await new Promise((resolve) => setTimeout(resolve, 600))
  expect(btn.getAttribute('aria-disabled')).toBe('true')
  await act(async () => {
    window.dispatchEvent(new Event('pageshow'))
  })
  expect(btn.getAttribute('aria-disabled')).toBe('true')
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')

  // Ordinary click once settled works.
  await click(btn)
  expect(calls).toBe(1)
})

test('usePressGuard blocks pointer presses started while blocked or before a change, blocks a Space press from before the wait, and never lets a stale pointer press swallow a later AT/keyboard click', async () => {
  let calls = 0
  const view = await render(
    <SettleHarness fingerprint="p-1" onAllow={() => (calls += 1)} />,
  )
  const btn = view.container.querySelector('button')!

  // Pointer pressed while blocked, released after settle: blocked.
  await act(async () => {
    btn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(0)

  // Pointer pressed while settled on p-1, content swaps to p-2, released after new settle: blocked.
  await act(async () => {
    btn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })
  await view.rerender(
    <SettleHarness fingerprint="p-2" onAllow={() => (calls += 1)} />,
  )
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(0)

  // Space pressed while blocked, released after settle: blocked.
  await view.rerender(
    <SettleHarness fingerprint="p-3" onAllow={() => (calls += 1)} />,
  )
  await act(async () => {
    btn.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        bubbles: true,
        cancelable: true,
      }),
    )
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    release(btn, ' ')
  })
  expect(calls).toBe(0)

  // Stale pointer record (pressed on button, released elsewhere) does not swallow a later AT/keyboard click (detail === 0).
  await view.rerender(
    <SettleHarness fingerprint="p-4" onAllow={() => (calls += 1)} />,
  )
  await act(async () => {
    btn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 0, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(1)

  // Normal pointer click after settle acts once.
  await act(async () => {
    btn.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(2)

  // A detail >= 1 click without a preceding pointerdown (e.g. from a <label>
  // or assistive/voice-control tool) acts once the wait is over.
  await act(async () => {
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(3)

  // Blur ends a held Space press so releasing it afterwards never confirms,
  // while a later fresh press works.
  await act(async () => {
    btn.focus()
    press(btn, ' ')
    btn.blur()
    btn.focus()
    release(btn, ' ')
  })
  expect(calls).toBe(3)
  await act(async () => {
    assistiveClick(btn)
  })
  expect(calls).toBe(4)

  // When action() runs (e.g. via Enter while Space is held on the same settled
  // revision), the held Space press ends so releasing Space does not act again.
  await act(async () => {
    press(btn, ' ')
    press(btn, 'Enter')
    release(btn, 'Enter')
  })
  expect(calls).toBe(5)
  await act(async () => {
    release(btn, ' ')
  })
  expect(calls).toBe(5)

  // Releasing Space ends its record on keyup (even before any click runs) so a
  // stray Space repeat or stray keyup on the same revision is cancelled and
  // never acts a second time.
  await act(async () => {
    expect(key(btn, 'keydown', ' ')).toBe(true)
    expect(key(btn, 'keyup', ' ')).toBe(true)
    expect(key(btn, 'keydown', ' ', true)).toBe(false)
    expect(key(btn, 'keyup', ' ')).toBe(false)
  })
  expect(calls).toBe(5)

  // A normal Space press-and-release acts once and leaves no stray Space record.
  await act(async () => {
    press(btn, ' ')
    release(btn, ' ')
  })
  expect(calls).toBe(6)
  await act(async () => {
    expect(key(btn, 'keydown', ' ', true)).toBe(false)
    expect(key(btn, 'keyup', ' ')).toBe(false)
  })
  expect(calls).toBe(6)
})

test('label clicks and detail >= 1 clicks without pointerdown are blocked during the wait and act once settled', async () => {
  let calls = 0
  function LabeledHarness({ onAllow }: { onAllow: () => void }) {
    const { allowButtonProps } = useAllowSettle(true, 'label-1')
    return (
      <div>
        <label htmlFor="allow-target">Confirm action</label>
        <button id="allow-target" type="button" {...allowButtonProps(onAllow)}>
          Allow
        </button>
      </div>
    )
  }
  const view = await render(<LabeledHarness onAllow={() => (calls += 1)} />)
  const label = view.container.querySelector('label')!
  const btn = view.container.querySelector('button')!

  // During the wait, neither a label click nor a detail: 1 click acts.
  await act(async () => {
    label.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(0)

  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')

  // Once settled, both a label click and a detail: 1 click without pointerdown act.
  await act(async () => {
    label.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(1)
  await act(async () => {
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(2)
})

test('non-primary pointers neither record nor clear a primary press, while normal mouse, touch and pen presses act', async () => {
  let calls = 0
  const view = await render(
    <SettleHarness fingerprint="multi-1" onAllow={() => (calls += 1)} />,
  )
  const btn = view.container.querySelector('button')!
  const pointerDown = (init: {
    pointerType: 'mouse' | 'touch' | 'pen'
    isPrimary: boolean
    button?: number
  }) => {
    const ev = new Event('pointerdown', { bubbles: true, cancelable: true })
    Object.defineProperties(ev, {
      pointerType: { value: init.pointerType },
      isPrimary: { value: init.isPrimary },
      button: { value: init.button ?? 0 },
    })
    btn.dispatchEvent(ev)
  }

  // Primary touch held across the wait is invalidated; a second finger after
  // settle must NOT overwrite it so releasing the first finger is still blocked.
  await act(async () => {
    pointerDown({ pointerType: 'touch', isPrimary: true })
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    pointerDown({ pointerType: 'touch', isPrimary: false })
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(0)

  // A non-primary button (right-click) after settle also must NOT overwrite an
  // invalidated primary pointer press.
  await view.rerender(
    <SettleHarness fingerprint="multi-btn" onAllow={() => (calls += 1)} />,
  )
  await act(async () => {
    pointerDown({ pointerType: 'mouse', isPrimary: true, button: 0 })
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    pointerDown({ pointerType: 'mouse', isPrimary: true, button: 2 })
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(0)

  // Normal settled mouse, touch, and pen presses each act once.
  for (const pointerType of ['mouse', 'touch', 'pen'] as const) {
    await act(async () => {
      pointerDown({ pointerType, isPrimary: true, button: 0 })
      btn.dispatchEvent(
        new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
      )
    })
  }
  expect(calls).toBe(3)

  // A non-primary pointer touching down during a wait must not mark a settled
  // primary press invalid either.
  await view.rerender(
    <SettleHarness fingerprint="multi-2" onAllow={() => (calls += 1)} />,
  )
  await act(async () => {
    pointerDown({ pointerType: 'touch', isPrimary: false })
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(4)
})

test('pointercancel and dragging a primary press off the button clear the stale record without letting a held old press act', async () => {
  let calls = 0
  function DragHarness({
    fingerprint,
    onAllow,
  }: {
    fingerprint: string
    onAllow: () => void
  }) {
    const { allowButtonProps } = useAllowSettle(true, fingerprint)
    return (
      <div>
        <div data-outside="true">Outside</div>
        <label htmlFor="drag-target">Confirm</label>
        <button id="drag-target" type="button" {...allowButtonProps(onAllow)}>
          Allow
        </button>
      </div>
    )
  }
  const view = await render(
    <DragHarness fingerprint="drag-1" onAllow={() => (calls += 1)} />,
  )
  const btn = view.container.querySelector('button')!
  const outside = view.container.querySelector('[data-outside]')!
  const label = view.container.querySelector('label')!

  const dispatchPointer = (
    target: Element,
    type: 'pointerdown' | 'pointerup' | 'pointercancel',
    init: { isPrimary: boolean; button?: number },
  ) => {
    const ev = new Event(type, { bubbles: true, cancelable: true })
    Object.defineProperties(ev, {
      isPrimary: { value: init.isPrimary },
      button: { value: init.button ?? 0 },
    })
    target.dispatchEvent(ev)
  }

  // 1. Primary press during wait, dragged off and released outside the button:
  //    stale record clears so the FIRST settled detail: 1 click (as delivered
  //    by a real browser <label> click or AT tool) acts immediately.
  await act(async () => {
    dispatchPointer(btn, 'pointerdown', { isPrimary: true })
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    dispatchPointer(outside, 'pointerup', { isPrimary: true, button: 0 })
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(1)
  await act(async () => {
    label.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(2)

  // 2. Primary press during wait cancelled by pointercancel: FIRST settled
  //    detail: 1 click without pointerdown acts.
  await view.rerender(
    <DragHarness fingerprint="drag-2" onAllow={() => (calls += 1)} />,
  )
  await act(async () => {
    dispatchPointer(btn, 'pointerdown', { isPrimary: true })
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    dispatchPointer(btn, 'pointercancel', { isPrimary: true })
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(3)

  // 3. Primary press during wait + non-primary finger OR right-button released
  //    outside must NOT clear the held old press; releasing inside still blocks.
  await view.rerender(
    <DragHarness fingerprint="drag-3" onAllow={() => (calls += 1)} />,
  )
  await act(async () => {
    dispatchPointer(btn, 'pointerdown', { isPrimary: true })
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    dispatchPointer(outside, 'pointerup', { isPrimary: false, button: 0 })
    dispatchPointer(outside, 'pointerup', { isPrimary: true, button: 2 })
    dispatchPointer(btn, 'pointerup', { isPrimary: true, button: 0 })
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(3)
})

test('usePressGuard lets a slow Space press act once on release and a blocked key leaves nothing behind for a later assistive click', async () => {
  let calls = 0
  const view = await render(
    <SettleHarness fingerprint="h-1" onAllow={() => (calls += 1)} />,
  )
  const btn = view.container.querySelector('button')!
  const settled = () =>
    waitFor(() => btn.getAttribute('aria-disabled') !== 'true')

  // Clicks, Enter and Space during the wait do nothing.
  await act(async () => {
    assistiveClick(btn)
    press(btn, 'Enter')
    release(btn, 'Enter')
    press(btn, ' ')
    release(btn, ' ')
  })
  await settled()
  expect(calls).toBe(0)
  await act(async () => {
    assistiveClick(btn)
  })
  expect(calls).toBe(1)

  // Space held long enough to repeat, on an unchanged settled request.
  await act(async () => {
    press(btn, ' ')
    press(btn, ' ', true)
    press(btn, ' ', true)
  })
  expect(calls).toBe(1)
  await act(async () => {
    release(btn, ' ')
  })
  expect(calls).toBe(2)

  // The same long press across a change stays blocked, then the next click counts.
  await act(async () => {
    press(btn, ' ')
  })
  await view.rerender(
    <SettleHarness fingerprint="h-2" onAllow={() => (calls += 1)} />,
  )
  await act(async () => {
    press(btn, ' ', true)
  })
  await settled()
  await act(async () => {
    press(btn, ' ', true)
    release(btn, ' ')
  })
  expect(calls).toBe(2)
  await act(async () => {
    assistiveClick(btn)
  })
  expect(calls).toBe(3)

  // Holding Enter acts once, for the first press only.
  await act(async () => {
    press(btn, 'Enter')
    press(btn, 'Enter', true)
    release(btn, 'Enter')
  })
  expect(calls).toBe(4)

  // Space that arrives already held from another control never acts, nor does
  // one whose button lost focus while it was held.
  await act(async () => {
    press(btn, ' ', true)
    release(btn, ' ')
    btn.focus()
    press(btn, ' ')
    btn.blur()
    btn.focus()
    release(btn, ' ')
  })
  expect(calls).toBe(4)
})

test('a pointer press held while the tab is hidden never confirms on return', async () => {
  let calls = 0
  const view = await render(<SettleHarness onAllow={() => (calls += 1)} />)
  const btn = view.container.querySelector('button')!
  const settled = () =>
    waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await settled()
  await act(async () => {
    pointerDown(btn)
    setVisibility('hidden')
  })
  await act(async () => {
    setVisibility('visible')
  })
  await settled()
  await act(async () => {
    pointerUp(btn)
  })
  expect(calls).toBe(0)
  await act(async () => {
    pointerDown(btn)
    pointerUp(btn)
  })
  expect(calls).toBe(1)
})

type Hold = 'pointer' | 'space'
const hold = {
  pointer: { down: pointerDown, up: pointerUp },
  space: {
    down: (btn: Element) => press(btn, ' '),
    up: (btn: Element) => release(btn, ' '),
  },
}
const tap = {
  Enter: (btn: Element) => {
    press(btn, 'Enter')
    release(btn, 'Enter')
  },
  Space: (btn: Element) => {
    press(btn, ' ')
    release(btn, ' ')
  },
  'a pointer press dragged off': pointerDown,
}

for (const [held, second] of [
  ['space', 'Enter'],
  ['space', 'a pointer press dragged off'],
  ['pointer', 'Enter'],
  ['pointer', 'Space'],
] as Array<[Hold, keyof typeof tap]>)
  for (const began of ['before a change', 'during the wait'] as const)
    test(`a ${held} press from ${began} never confirms, even with ${second} in between`, async () => {
      let calls = 0
      const onAllow = () => (calls += 1)
      const view = await render(
        <SettleHarness fingerprint="c-1" onAllow={onAllow} />,
      )
      const btn = view.container.querySelector('button')!
      const settled = () =>
        waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
      if (began === 'before a change') {
        await settled()
        await act(async () => {
          hold[held].down(btn)
        })
        await view.rerender(
          <SettleHarness fingerprint="c-2" onAllow={onAllow} />,
        )
      } else
        await act(async () => {
          hold[held].down(btn)
        })
      await act(async () => {
        tap[second](btn)
      })
      await settled()
      await act(async () => {
        hold[held].up(btn)
      })
      expect(calls).toBe(0)

      // A fresh press of the same kind works at the first try.
      await act(async () => {
        hold[held].down(btn)
        hold[held].up(btn)
      })
      expect(calls).toBe(1)
    })
