import { afterEach, expect, jest, test } from 'bun:test'
import { StandbySwapController } from '@/components/blocks/standby-swap-controller'
import { EDIT_SETTLE_MS, watchFrameInteractions } from './interactions'
import { keepPlace } from './place'
import { call, rpcOver } from './protocol'
import type { FrameInteractionState, PageMethods, Rpc } from './protocol'
import { holdRestoreWrites } from './restore-writes'

const byPerson = () => true

afterEach(() => {
  jest.useRealTimers()
  document.body.innerHTML = ''
})

test('editing turns on for trusted field edits and off EDIT_SETTLE_MS (3000 ms) after the last one', () => {
  jest.useFakeTimers()
  expect(EDIT_SETTLE_MS).toBe(3000)
  document.body.innerHTML =
    '<input id="q"><textarea id="t"></textarea><select id="s"><option>a</option><option>b</option></select><div id="d"></div>'
  const states: Array<FrameInteractionState> = []
  let writing = false
  const stop = watchFrameInteractions(document, window, (s) => states.push(s), {
    byPerson,
    isWriting: () => writing,
  })
  try {
    // Plain non-editable element is ignored.
    document
      .getElementById('d')!
      .dispatchEvent(new Event('input', { bubbles: true }))
    expect(states).toEqual([])

    // Events while restore writes are ignored.
    writing = true
    document
      .getElementById('q')!
      .dispatchEvent(new Event('input', { bubbles: true }))
    writing = false
    expect(states).toEqual([])

    // Field edit turns editing on once and resets the single 3000 ms timer.
    document
      .getElementById('q')!
      .dispatchEvent(new Event('input', { bubbles: true }))
    expect(states).toEqual([{ kind: 'editing', active: true }])

    jest.advanceTimersByTime(2000)
    document
      .getElementById('t')!
      .dispatchEvent(new Event('input', { bubbles: true }))
    jest.advanceTimersByTime(2000)
    document
      .getElementById('s')!
      .dispatchEvent(new Event('change', { bubbles: true }))
    expect(states).toEqual([{ kind: 'editing', active: true }])

    jest.advanceTimersByTime(2999)
    expect(states).toEqual([{ kind: 'editing', active: true }])

    jest.advanceTimersByTime(1)
    expect(states).toEqual([
      { kind: 'editing', active: true },
      { kind: 'editing', active: false },
    ])
  } finally {
    stop()
  }
})

test('untrusted input, change, pointer and composition events emit nothing; trusted ones still do', () => {
  jest.useFakeTimers()
  document.body.innerHTML = '<input id="q">'
  const states: Array<FrameInteractionState> = []
  let trusted = false
  const stop = watchFrameInteractions(document, window, (s) => states.push(s), {
    byPerson: () => trusted,
  })
  try {
    // Untrusted events emit nothing (even with default isTrusted in browsers).
    document
      .getElementById('q')!
      .dispatchEvent(new Event('input', { bubbles: true }))
    document
      .getElementById('q')!
      .dispatchEvent(new Event('change', { bubbles: true }))
    document.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    document.dispatchEvent(
      new PointerEvent('pointerdown', { pointerId: 7, bubbles: true }),
    )
    expect(states).toEqual([])

    // Trusted events start pointer and composition.
    trusted = true
    document.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    document.dispatchEvent(
      new PointerEvent('pointerdown', { pointerId: 7, bubbles: true }),
    )
    expect(states).toEqual([
      { kind: 'composition', active: true },
      { kind: 'pointer', active: true },
    ])

    // Untrusted end events must not prematurely clear active trusted state.
    trusted = false
    document.dispatchEvent(new Event('compositionend', { bubbles: true }))
    window.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 7, bubbles: true }),
    )
    window.dispatchEvent(
      new PointerEvent('pointercancel', { pointerId: 7, bubbles: true }),
    )
    document.dispatchEvent(
      new PointerEvent('lostpointercapture', { pointerId: 7, bubbles: true }),
    )
    expect(states).toEqual([
      { kind: 'composition', active: true },
      { kind: 'pointer', active: true },
    ])

    // Trusted end events clear them cleanly.
    trusted = true
    document.dispatchEvent(new Event('compositionend', { bubbles: true }))
    window.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 7, bubbles: true }),
    )
    expect(states).toEqual([
      { kind: 'composition', active: true },
      { kind: 'pointer', active: true },
      { kind: 'composition', active: false },
      { kind: 'pointer', active: false },
    ])
  } finally {
    stop()
  }
})

test('default isTrusted check ignores synthetic compositionstart and pointerdown so swaps are not frozen', () => {
  jest.useFakeTimers()
  const states: Array<FrameInteractionState> = []
  let promoted = 1
  const controller = new StandbySwapController<string>({
    isVisible: () => true,
    isHidden: () => false,
    onPromote: (next) => {
      promoted = next.revision ?? promoted
    },
  })
  const s1 = controller.beginCandidate(
    { src: 'v1', revision: 1, handle: 'v1', dispose: () => {} },
    { initialActive: true },
  )!
  controller.markConnected(s1.slotId)
  controller.markLayoutReady(s1.slotId)

  const stop = watchFrameInteractions(document, window, (s) => {
    states.push(s)
    controller.setIframeInteraction(s1.slotId, s)
  })
  try {
    document.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    document.dispatchEvent(
      new PointerEvent('pointerdown', { pointerId: 7, bubbles: true }),
    )
    expect(states).toEqual([])

    const s2 = controller.beginCandidate({
      src: 'v2',
      revision: 2,
      handle: 'v2',
      dispose: () => {},
    })!
    controller.markConnected(s2.slotId)
    controller.markLayoutReady(s2.slotId)
    expect(promoted).toBe(2)
  } finally {
    stop()
    controller.dispose()
  }
})

test('contenteditable areas and retargeted open shadow root fields hold the swap while plain divs do not', () => {
  jest.useFakeTimers()
  document.body.innerHTML =
    '<div id="plain">plain</div><div id="ed" contenteditable="true"><p id="p">hello</p></div><div id="host"></div>'
  const host = document.getElementById('host')!
  const shadow = host.attachShadow({ mode: 'open' })
  const inner = document.createElement('input')
  inner.id = 'inner'
  shadow.appendChild(inner)

  const states: Array<FrameInteractionState> = []
  const stop = watchFrameInteractions(document, window, (s) => states.push(s), {
    byPerson,
  })
  try {
    // Plain non-editable div emits nothing.
    document
      .getElementById('plain')!
      .dispatchEvent(new Event('input', { bubbles: true }))
    expect(states).toEqual([])

    // contenteditable root and child both activate editing.
    document
      .getElementById('p')!
      .dispatchEvent(new Event('input', { bubbles: true }))
    expect(states).toEqual([{ kind: 'editing', active: true }])
    jest.advanceTimersByTime(EDIT_SETTLE_MS)
    expect(states).toEqual([
      { kind: 'editing', active: true },
      { kind: 'editing', active: false },
    ])

    // Open Shadow DOM input retargeted to #host at document capture still activates editing via composedPath()[0].
    const retargeted = new Event('input', { bubbles: true, composed: true })
    Object.defineProperty(retargeted, 'composedPath', {
      value: () => [inner, shadow, host, document.body, document, window],
    })
    host.dispatchEvent(retargeted)
    expect(states.at(-1)).toEqual({ kind: 'editing', active: true })
    jest.advanceTimersByTime(EDIT_SETTLE_MS)
    expect(states.at(-1)).toEqual({ kind: 'editing', active: false })
  } finally {
    stop()
  }
})

test('window blur and hidden visibility clear pointer and composition but do NOT clear editing', () => {
  jest.useFakeTimers()
  document.body.innerHTML = '<input id="q">'
  const states: Array<FrameInteractionState> = []
  const stop = watchFrameInteractions(document, window, (s) => states.push(s), {
    byPerson,
  })
  try {
    document.dispatchEvent(new Event('compositionstart', { bubbles: true }))
    document
      .getElementById('q')!
      .dispatchEvent(new Event('input', { bubbles: true }))
    expect(states).toEqual([
      { kind: 'composition', active: true },
      { kind: 'editing', active: true },
    ])

    window.dispatchEvent(new Event('blur'))
    expect(states).toEqual([
      { kind: 'composition', active: true },
      { kind: 'editing', active: true },
      { kind: 'composition', active: false },
    ])

    Object.defineProperty(document, 'hidden', {
      value: true,
      configurable: true,
    })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(states.filter((s) => s.kind === 'editing')).toEqual([
      { kind: 'editing', active: true },
    ])

    jest.advanceTimersByTime(EDIT_SETTLE_MS)
    expect(states.at(-1)).toEqual({ kind: 'editing', active: false })
  } finally {
    Object.defineProperty(document, 'hidden', {
      value: false,
      configurable: true,
    })
    stop()
  }
})

test('events from place.restore are ignored while typing right after restore triggers editing', async () => {
  jest.useFakeTimers()
  document.body.innerHTML = '<input id="q">'
  const place = keepPlace(document, byPerson)
  const states: Array<FrameInteractionState> = []
  const stop = watchFrameInteractions(document, window, (s) => states.push(s), {
    byPerson,
    isWriting: place.writing,
  })
  try {
    await place.restore({
      fields: [
        { keys: ['id:q'], kind: 'input:text', changed: true, value: 'saved' },
      ],
    })
    expect(states).toEqual([])

    const input = document.getElementById('q') as HTMLInputElement
    input.value = 'saved more'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(states).toEqual([{ kind: 'editing', active: true }])
  } finally {
    stop()
  }
})

test('delayed saves of 300, 1000 and 2500 ms across text, slider, checkbox and list finish once on old revision and swap cleanly without duplicate writes', async () => {
  jest.useFakeTimers()
  type Control = 'text' | 'range' | 'checkbox' | 'select'
  for (const delayMs of [300, 1000, 2500]) {
    for (const kind of [
      'text',
      'range',
      'checkbox',
      'select',
    ] as Array<Control>) {
      const html =
        kind === 'text'
          ? '<input id="f" type="text">'
          : kind === 'range'
            ? '<input id="f" type="range" min="0" max="100" value="10">'
            : kind === 'checkbox'
              ? '<input id="f" type="checkbox">'
              : '<select id="f"><option value="a">A</option><option value="b">B</option></select>'

      const writes: Array<{ rev: number; value: string }> = []
      const makeFrame = (rev: number) => {
        document.body.innerHTML = html
        const place = keepPlace(document, byPerson)
        const rpc: Rpc = rpcOver({
          postMessage: (msg) => {
            const req = msg as {
              method: string
              params?: { value?: string }
            }
            if (req.method === 'state.set') {
              writes.push({ rev, value: String(req.params?.value) })
            }
          },
          onmessage: null,
        })
        holdRestoreWrites(rpc, place.restoring)
        let saveTimer: ReturnType<typeof setTimeout> | undefined
        let disposed = false
        const field = document.getElementById('f') as
          HTMLInputElement | HTMLSelectElement
        const currentValue = () =>
          kind === 'checkbox'
            ? String((field as HTMLInputElement).checked)
            : field.value
        const scheduleSave = () => {
          clearTimeout(saveTimer)
          const value = currentValue()
          saveTimer = setTimeout(() => {
            if (disposed) return
            void call<PageMethods, 'state.set'>(rpc, 'state.set', {
              name: 'app',
              key: 'val',
              value,
            })
          }, delayMs)
        }
        field.addEventListener('input', scheduleSave)
        field.addEventListener('change', scheduleSave)
        return {
          field,
          place,
          currentValue,
          dispose: () => {
            disposed = true
            clearTimeout(saveTimer)
          },
        }
      }

      const v1 = makeFrame(1)
      let v2: ReturnType<typeof makeFrame> | undefined
      let promotedTo = 1
      const controller = new StandbySwapController<{ rev: number }>({
        isVisible: () => true,
        isHidden: () => false,
        onPromote: (next) => {
          promotedTo = next.revision ?? promotedTo
        },
      })
      const s1 = controller.beginCandidate(
        {
          src: 'v1',
          revision: 1,
          handle: { rev: 1 },
          dispose: v1.dispose,
        },
        { initialActive: true },
      )!
      controller.markConnected(s1.slotId)
      controller.markLayoutReady(s1.slotId)

      const stopV1 = watchFrameInteractions(
        document,
        window,
        (state) => controller.setIframeInteraction(s1.slotId, state),
        { byPerson, isWriting: v1.place.writing },
      )
      try {
        // Person edits the control in v1.
        if (kind === 'text') {
          ;(v1.field as HTMLInputElement).value = 'invoice 7'
          v1.field.dispatchEvent(new Event('input', { bubbles: true }))
        } else if (kind === 'range') {
          ;(v1.field as HTMLInputElement).value = '75'
          v1.field.dispatchEvent(new Event('input', { bubbles: true }))
        } else if (kind === 'checkbox') {
          ;(v1.field as HTMLInputElement).checked = true
          v1.field.dispatchEvent(new Event('change', { bubbles: true }))
        } else {
          ;(v1.field as HTMLSelectElement).value = 'b'
          v1.field.dispatchEvent(new Event('change', { bubbles: true }))
        }

        // Patch v2 lands halfway through the App's delayed save.
        jest.advanceTimersByTime(Math.floor(delayMs / 2))
        const s2 = controller.beginCandidate({
          src: 'v2',
          revision: 2,
          handle: { rev: 2 },
          dispose: () => v2?.dispose(),
          verifyReady: async () => {
            const carried = v1.place.read()
            stopV1()
            v2 = makeFrame(2)
            await v2.place.restore(carried)
            return { ok: true }
          },
        })!
        controller.markConnected(s2.slotId)
        controller.markLayoutReady(s2.slotId)

        // Still on v1 while editing settles.
        expect(promotedTo).toBe(1)

        // Advance past the App's delay: v1 saves once while still alive.
        jest.advanceTimersByTime(delayMs)
        expect(writes).toEqual([
          {
            rev: 1,
            value:
              kind === 'text'
                ? 'invoice 7'
                : kind === 'range'
                  ? '75'
                  : kind === 'checkbox'
                    ? 'true'
                    : 'b',
          },
        ])

        // Advance past the 3000 ms edit settle: v2 swaps in and shows the value.
        jest.advanceTimersByTime(EDIT_SETTLE_MS)
        await Promise.resolve()
        await Promise.resolve()
        expect(promotedTo).toBe(2)
        expect(v2?.currentValue()).toBe(writes[0]!.value)

        // Advance past v2's delayed save + restore hold: v2 must NOT save a second time.
        jest.advanceTimersByTime(delayMs + 2000)
        await Promise.resolve()
        expect(writes).toHaveLength(1)
        expect(writes[0]!.rev).toBe(1)
      } finally {
        stopV1()
        controller.dispose()
      }
    }
  }
})

test('continuous typing for 20 s defers swap while patches every 4 s supersede, swapping once to the newest 3 s after the last key', async () => {
  jest.useFakeTimers()
  document.body.innerHTML = '<input id="q">'
  const input = document.getElementById('q') as HTMLInputElement
  const promotions: Array<number> = []
  const disposed: Array<number> = []

  const controller = new StandbySwapController<{ rev: number }>({
    isVisible: () => true,
    isHidden: () => false,
    onPromote: (next) => {
      if (next.revision !== undefined) promotions.push(next.revision)
    },
  })
  const s1 = controller.beginCandidate(
    {
      src: 'v1',
      revision: 1,
      handle: { rev: 1 },
      dispose: () => disposed.push(1),
    },
    { initialActive: true },
  )!
  controller.markConnected(s1.slotId)
  controller.markLayoutReady(s1.slotId)
  expect(promotions).toEqual([1])

  const stop = watchFrameInteractions(
    document,
    window,
    (state) => controller.setIframeInteraction(s1.slotId, state),
    { byPerson },
  )
  try {
    let nextRev = 2
    // Type every 1000 ms for 20 seconds; new patch arrives every 4 seconds.
    for (let sec = 0; sec <= 20; sec++) {
      input.value = `t=${sec}`
      input.dispatchEvent(new Event('input', { bubbles: true }))
      if (sec > 0 && sec % 4 === 0) {
        const rev = nextRev++
        const slot = controller.beginCandidate({
          src: `v${rev}`,
          revision: rev,
          handle: { rev },
          dispose: () => disposed.push(rev),
        })!
        controller.markConnected(slot.slotId)
        controller.markLayoutReady(slot.slotId)
      }
      expect(promotions).toEqual([1])
      if (sec < 20) jest.advanceTimersByTime(1000)
    }
    // Patches 2, 3, 4, 5 were superseded while typing; rev 6 is standing by.
    expect(disposed).toEqual([2, 3, 4, 5])
    expect(controller.standby?.revision).toBe(6)

    // Still no swap 2999 ms after last key.
    jest.advanceTimersByTime(2999)
    expect(promotions).toEqual([1])

    // Exactly 3000 ms after last key: one swap straight to newest revision (6).
    jest.advanceTimersByTime(1)
    await Promise.resolve()
    expect(promotions).toEqual([1, 6])
    expect(controller.active?.revision).toBe(6)
  } finally {
    stop()
    controller.dispose()
  }
})

test('a key pressed between the last read and swap reruns hand-over once editing settles', async () => {
  jest.useFakeTimers()
  document.body.innerHTML = '<input id="q">'
  const input = document.getElementById('q') as HTMLInputElement
  let verifyCalls = 0
  let releaseFirstVerify!: () => void
  const carriedValues: Array<string> = []
  let promoted = 1

  const controller = new StandbySwapController<{ rev: number }>({
    isVisible: () => true,
    isHidden: () => false,
    onPromote: (next) => {
      promoted = next.revision ?? promoted
    },
  })
  const s1 = controller.beginCandidate(
    {
      src: 'v1',
      revision: 1,
      handle: { rev: 1 },
      dispose: () => {},
    },
    { initialActive: true },
  )!
  controller.markConnected(s1.slotId)
  controller.markLayoutReady(s1.slotId)

  const stop = watchFrameInteractions(
    document,
    window,
    (state) => controller.setIframeInteraction(s1.slotId, state),
    { byPerson },
  )
  try {
    input.value = 'first'
    const s2 = controller.beginCandidate({
      src: 'v2',
      revision: 2,
      handle: { rev: 2 },
      dispose: () => {},
      verifyReady: async () => {
        verifyCalls++
        const snapshot = input.value
        if (verifyCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstVerify = resolve
          })
        }
        carriedValues.push(snapshot)
        return { ok: true }
      },
    })!
    controller.markConnected(s2.slotId)
    controller.markLayoutReady(s2.slotId)
    expect(verifyCalls).toBe(1)

    // Person presses a key while async verifyReady is in flight.
    input.value = 'first + more'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    releaseFirstVerify()
    await Promise.resolve()
    await Promise.resolve()

    // Swap must NOT happen yet; editing is active.
    expect(promoted).toBe(1)

    // After 3000 ms settle, verifyReady runs a second time with the newer value.
    jest.advanceTimersByTime(EDIT_SETTLE_MS)
    await Promise.resolve()
    await Promise.resolve()
    expect(verifyCalls).toBe(2)
    expect(carriedValues).toEqual(['first', 'first + more'])
    expect(promoted).toBe(2)
  } finally {
    stop()
    controller.dispose()
  }
})

test('a failing new revision leaves the old revision in place with its text', async () => {
  jest.useFakeTimers()
  document.body.innerHTML = '<input id="q">'
  const input = document.getElementById('q') as HTMLInputElement
  input.value = 'keep me'
  const failures: Array<string> = []

  const controller = new StandbySwapController<{ rev: number }>({
    isVisible: () => true,
    isHidden: () => false,
    onPromote: () => {},
    onStandbyFailed: (failure) => failures.push(failure.reason),
  })
  const s1 = controller.beginCandidate(
    { src: 'v1', revision: 1, handle: { rev: 1 }, dispose: () => {} },
    { initialActive: true },
  )!
  controller.markConnected(s1.slotId)
  controller.markLayoutReady(s1.slotId)

  const s2 = controller.beginCandidate({
    src: 'v2',
    revision: 2,
    handle: { rev: 2 },
    dispose: () => {},
  })!
  controller.markConnected(s2.slotId)
  controller.reportError(s2.slotId, { message: 'broken script' })

  expect(failures).toHaveLength(1)
  expect(controller.active?.revision).toBe(1)
  expect(controller.standby).toBeUndefined()
  expect(input.value).toBe('keep me')
  controller.dispose()
})
