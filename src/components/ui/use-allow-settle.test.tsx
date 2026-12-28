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
    btn.dispatchEvent(
      new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }),
    )
    btn.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    )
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
    btn.dispatchEvent(
      new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }),
    )
    btn.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    )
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

test('usePressGuard blocks pointer presses started while blocked or before a change, blocks Space click even after a microtask, and never lets a stale pointer press swallow a later AT/keyboard click', async () => {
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

  // Space pressed while blocked, released after settle, then a microtask runs before native click: STILL blocked.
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
    btn.dispatchEvent(
      new KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true }),
    )
  })
  await Promise.resolve()
  await act(async () => {
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 0, bubbles: true, cancelable: true }),
    )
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

  // Blur ends a key press so a later programmatic click works.
  await act(async () => {
    btn.focus()
    btn.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        repeat: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    btn.blur()
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 0, bubbles: true, cancelable: true }),
    )
  })
  expect(calls).toBe(3)
})

test('usePressGuard lets a slow Space press act once on release and a blocked Enter leaves nothing behind for a later assistive click', async () => {
  let calls = 0
  const view = await render(
    <SettleHarness fingerprint="h-1" onAllow={() => (calls += 1)} />,
  )
  const btn = view.container.querySelector('button')!
  const key = (type: 'keydown' | 'keyup', name: string, repeat = false) => {
    const event = new KeyboardEvent(type, {
      key: name,
      repeat,
      bubbles: true,
      cancelable: true,
    })
    btn.dispatchEvent(event)
    return event
  }
  const keyClick = () =>
    btn.dispatchEvent(
      new MouseEvent('click', { detail: 0, bubbles: true, cancelable: true }),
    )

  // Enter pressed and released during the wait; the later click still counts.
  await act(async () => {
    expect(key('keydown', 'Enter').defaultPrevented).toBe(true)
    key('keyup', 'Enter')
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    keyClick()
  })
  expect(calls).toBe(1)

  // Space held long enough to repeat, on an unchanged settled request.
  await act(async () => {
    key('keydown', ' ')
    expect(key('keydown', ' ', true).defaultPrevented).toBe(false)
    expect(key('keydown', ' ', true).defaultPrevented).toBe(false)
    expect(key('keyup', ' ').defaultPrevented).toBe(false)
    keyClick()
  })
  expect(calls).toBe(2)

  // The same long press across a change stays blocked.
  await act(async () => {
    key('keydown', ' ')
  })
  await view.rerender(
    <SettleHarness fingerprint="h-2" onAllow={() => (calls += 1)} />,
  )
  await act(async () => {
    key('keydown', ' ', true)
  })
  await waitFor(() => btn.getAttribute('aria-disabled') !== 'true')
  await act(async () => {
    expect(key('keydown', ' ', true).defaultPrevented).toBe(true)
    expect(key('keyup', ' ').defaultPrevented).toBe(true)
    keyClick()
  })
  expect(calls).toBe(2)

  // Holding Enter acts once, for the first press only.
  await act(async () => {
    expect(key('keydown', 'Enter').defaultPrevented).toBe(false)
    keyClick()
    expect(key('keydown', 'Enter', true).defaultPrevented).toBe(true)
    key('keyup', 'Enter')
  })
  expect(calls).toBe(3)
})
