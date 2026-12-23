// SOURCING: bun:test over block-frame.tsx, with the frame's end of its bridge
// driven as a real page drives it (test/blocks/app-frame.ts).
import { afterEach, expect, test } from 'bun:test'
import { act } from 'react'
import type { BridgeHost } from '@/lib/blocks/bridge'
import { inlineFillHeight } from '@/lib/blocks/presentation'
import { call } from '@/lib/blocks/sandbox/protocol'
import type { PageMethods } from '@/lib/blocks/sandbox/protocol'
import { StateReplica } from '@/lib/blocks/state'
import type { FrameRoom } from './block-frame'
import { BlockFrame } from './block-frame'
import { connectAppFrame } from '../../../test/blocks/app-frame'
import { memoryWorkspace } from '../../../test/blocks/memory-workspace'
import { cleanup, render, waitFor } from '../../../test/blocks/render'

afterEach(cleanup)

/** A bridge the frame may reach: nothing it asks for here needs a server. */
function host(): BridgeHost {
  return {
    client: memoryWorkspace({}),
    state: new StateReplica({
      load: async () => null,
      push: async () => {},
      subscribe: () => () => {},
    }),
    run: async (target) => ({ status: 'not-wired', target, message: '' }),
  }
}

/** The holder's room, with the height this test says the browser gave it. */
function room(height: number) {
  const element = document.createElement('div')
  Object.defineProperty(element, 'clientHeight', {
    value: height,
    configurable: true,
  })
  return element
}

/** The height the frame is given, as it is laid out. */
async function resized(
  container: HTMLElement,
  params: { height: number; fills?: boolean },
) {
  const frame = await connectAppFrame(container)
  await act(() =>
    call<PageMethods, 'frame.resize'>(frame.rpc, 'frame.resize', params),
  )
  return frame
}

const iframeOf = (container: HTMLElement) =>
  container.querySelector('iframe') as HTMLIFrameElement

test('a frame a panel shows fills the room it is given, and its content cannot grow past it (D2)', async () => {
  const held = room(480)
  const presentation: FrameRoom = { mode: 'panel', room: held }
  const { container } = await render(
    <BlockFrame
      src="https://blocks.test/app.html"
      host={host()}
      title="App"
      presentation={presentation}
    />,
  )
  await waitFor(() => iframeOf(container))
  // The page says its content needs far more than the room: the holder's
  // rectangle still decides, so the document scrolls inside its own frame.
  const frame = await resized(container, { height: 5000 })
  expect(iframeOf(container).style.height).toBe('480px')
  await act(() =>
    call<PageMethods, 'frame.resize'>(frame.rpc, 'frame.resize', {
      height: 900,
      fills: true,
    }),
  )
  expect(iframeOf(container).style.height).toBe('480px')
  frame.close()
})

test('an inline App keeps the height it has always had: its content, or the clamp when it fills (D2)', async () => {
  const { container } = await render(
    <BlockFrame
      src="https://blocks.test/app.html"
      host={host()}
      title="App"
      presentation={{ mode: 'inline', room: room(480) }}
    />,
  )
  await waitFor(() => iframeOf(container))
  const frame = await resized(container, { height: 300 })
  expect(iframeOf(container).style.height).toBe('300px')
  await act(() =>
    call<PageMethods, 'frame.resize'>(frame.rpc, 'frame.resize', {
      height: 5000,
      fills: true,
    }),
  )
  expect(iframeOf(container).style.height).toBe(`${inlineFillHeight()}px`)
  frame.close()
})

test('a frame drawn in place still finds the room it is drawn in (D1)', async () => {
  const { container } = await render(
    <div data-presentation-room="" style={{ height: '300px' }}>
      <BlockFrame
        src="https://blocks.test/app.html"
        host={host()}
        title="App"
      />
    </div>,
  )
  // happy-dom does no layout: the room is given the height a browser would.
  const drawn = container.querySelector<HTMLElement>(
    '[data-presentation-room]',
  )!
  Object.defineProperty(drawn, 'clientHeight', {
    value: 620,
    configurable: true,
  })
  await waitFor(() => iframeOf(container))
  const frame = await resized(container, { height: 200, fills: true })
  // The module-level context says `inline`, so the frame keeps the clamp; the
  // room decides only where a surface says the frame fills it.
  expect(iframeOf(container).style.height).toBe(`${inlineFillHeight()}px`)
  frame.close()
})

test('a holder that publishes after the frame has loaded still decides its rectangle (D1)', async () => {
  const bridge = host()
  const held = room(520)
  const { container, rerender } = await render(
    <BlockFrame src="https://blocks.test/app.html" host={bridge} title="App" />,
  )
  await waitFor(() => iframeOf(container))
  const frame = await resized(container, { height: 300 })
  // Drawn in place, with no holder: its own content is its height.
  expect(iframeOf(container).style.height).toBe('300px')
  await rerender(
    <BlockFrame
      src="https://blocks.test/app.html"
      host={bridge}
      title="App"
      presentation={{ mode: 'panel', room: held }}
    />,
  )
  await waitFor(() => iframeOf(container).style.height === '520px')
  frame.close()
})

test('a replacement with no readiness tag takes over only once its document has loaded', async () => {
  const app = (src: string) => (
    <BlockFrame src={src} host={bridge} title="App" doubleBuffer />
  )
  const bridge = host()
  const { container, rerender } = await render(
    app('https://blocks.test/v1.html'),
  )
  const first = await resized(container, { height: 300 })
  const old = iframeOf(container)

  await rerender(app('https://blocks.test/v2.html'))
  const standby = '[data-slot=block-frame-standby] iframe'
  const next = await connectAppFrame(container, standby)
  await act(() =>
    call<PageMethods, 'frame.resize'>(next.rpc, 'frame.resize', {
      height: 300,
    }),
  )
  // Its bridge and layout report first; its scripts may not have run yet.
  const settled = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 400)))
  await settled()
  expect(old.isConnected).toBe(true)

  await act(async () => {
    container.querySelector(standby)!.dispatchEvent(new Event('load'))
  })
  await waitFor(() => !old.isConnected)
  first.close()
  next.close()
})
