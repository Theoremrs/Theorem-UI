// SOURCING: the platform's MessageChannel and postMessage. A block runs in an
// iframe of its own origin (plan D9); the page hands it one MessagePort and
// serves its bridge over that port and nothing else.
import { frameWrites, serveBridge } from './bridge'
import type { BridgeHost } from './bridge'
import { CellContext } from './sandbox/cell'
import type { CellModule, Display } from './sandbox/cell'
import {
  CONNECT_MESSAGE,
  READY_MESSAGE,
  call,
  rpcOver,
  serve,
} from './sandbox/protocol'
import type { Rpc, RunOutcome, SandboxMethods } from './sandbox/protocol'

/** Something that runs one block with the values it reads. */
export interface CellExecutor {
  run: (inputs: Record<string, unknown>) => Promise<RunOutcome>
  dispose: () => void
}

/**
 * What a block frame may do: everything a page can, on an origin of its own.
 * It may reach the network, submit forms, open windows, download, and ask
 * for the camera or microphone like any page; what it does not get is this
 * site's origin (allow-same-origin), so it is never signed in as the person.
 */
export const BLOCK_SANDBOX = [
  'allow-scripts',
  'allow-forms',
  'allow-modals',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-downloads',
  'allow-pointer-lock',
  'allow-presentation',
  'allow-orientation-lock',
  'allow-top-navigation-by-user-activation',
].join(' ')

/** The browser features a block frame may ask the person for (its `allow`). */
export const BLOCK_ALLOW = [
  'accelerometer',
  'autoplay',
  'camera',
  'clipboard-read',
  'clipboard-write',
  'display-capture',
  'encrypted-media',
  'fullscreen',
  'geolocation',
  'gyroscope',
  'magnetometer',
  'microphone',
  'midi',
  'picture-in-picture',
  'screen-wake-lock',
  'web-share',
  'xr-spatial-tracking',
].join('; ')

/**
 * What a frame the person limited gets instead: scripts, and nothing else. A
 * sandboxed module runs so, reaching only the hosts and files they allowed.
 */
export const LIMITED_SANDBOX = 'allow-scripts'

/**
 * What the hidden frame of an App check gets: an origin of its own, scripts,
 * and forms (a frame without them never sees a submit event). Nobody sees it,
 * so it opens no window or dialog, downloads nothing, moves the page nowhere,
 * and asks for no device.
 */
export const CHECK_SANDBOX = 'allow-scripts allow-forms'

/** Gives `frame` what an App check may do, and keeps the person's focus out of it. */
export function sealFrame(frame: HTMLIFrameElement): void {
  frame.setAttribute('sandbox', CHECK_SANDBOX)
  // An App may make a sound as it starts, which is not a problem to report.
  frame.allow = 'autoplay'
  frame.referrerPolicy = 'no-referrer'
  frame.inert = true
}

/** Gives `frame` what a block frame may do, or only scripts where the person limited it. */
export function openFrame(frame: HTMLIFrameElement, limited = false): void {
  frame.setAttribute('sandbox', limited ? LIMITED_SANDBOX : BLOCK_SANDBOX)
  if (!limited) frame.allow = BLOCK_ALLOW
  frame.referrerPolicy = 'no-referrer'
}

/**
 * The page's end of a block frame. Only the frame's own window may ask for
 * the port, and only once: a frame that loads anything else afterwards (its
 * code navigated it) is cut off rather than handed a second bridge.
 */
export class FrameConnection {
  private readonly writes: ReturnType<typeof frameWrites>
  private port: MessagePort | undefined
  private rpc: Rpc | null = null
  private stopBridge: (() => void) | null = null
  private loads = 0
  private closed = false
  private resolveConnected: (rpc: Rpc) => void = () => {}
  private rejectConnected: (error: Error) => void = () => {}
  readonly connected: Promise<Rpc>

  constructor(
    private readonly frame: HTMLIFrameElement,
    private readonly host: BridgeHost,
    private readonly onLost: () => void = () => {},
  ) {
    this.writes = frameWrites(host.state)
    this.connected = new Promise((resolve, reject) => {
      this.resolveConnected = resolve
      this.rejectConnected = reject
    })
    // A rejection nobody awaited yet is not an error to report.
    this.connected.catch(() => {})
    window.addEventListener('message', this.onMessage)
    frame.addEventListener('load', this.onLoad)
  }

  private onMessage = (event: MessageEvent) => {
    if (event.source !== this.frame.contentWindow || this.closed) return
    if ((event.data as { type?: unknown } | null)?.type !== READY_MESSAGE)
      return
    if (this.rpc) {
      this.lose('The block document asked to connect twice')
      return
    }
    const channel = new MessageChannel()
    this.port = channel.port1
    this.rpc = rpcOver(this.port)
    this.stopBridge = serveBridge(this.rpc, this.host, this.writes)
    // The frame's origin is opaque, so no narrower target origin exists; the
    // port goes to this frame's window only.
    this.frame.contentWindow?.postMessage({ type: CONNECT_MESSAGE }, '*', [
      channel.port2,
    ])
    this.resolveConnected(this.rpc)
  }

  private onLoad = () => {
    this.loads++
    if (this.loads > 1) this.lose('The block document navigated away')
  }

  private lose(reason: string) {
    if (this.closed) return
    this.close(false)
    this.rejectConnected(new Error(reason))
    this.onLost()
  }

  run = async (inputs: Record<string, unknown>): Promise<RunOutcome> => {
    const rpc = await this.connected
    return call<SandboxMethods, 'cell.run'>(rpc, 'cell.run', {
      runId: Date.now(),
      inputs,
    })
  }

  dispose = () => this.close(true)

  private drainWrites(
    port: MessagePort,
    receive: NonNullable<MessagePort['onmessage']>,
  ) {
    // A live peer's reply (even method-not-found) follows its earlier
    // messages on this FIFO port. A removed frame cannot reply, so also
    // end after a quiet interval, measured from activity, not disposal.
    const marker = 'closing-frame'
    const probe = setTimeout(() => {
      port.postMessage({
        jsonrpc: '2.0',
        method: 'frame.state_generation',
        params: {},
        id: marker,
      })
    }, 50)
    let quiet: ReturnType<typeof setTimeout>
    const finish = () => {
      clearTimeout(probe)
      clearTimeout(quiet)
      port.onmessage = null
      this.writes.stopDrain()
      void this.writes.finished().then(() => setTimeout(() => port.close(), 0))
    }
    const restart = () => {
      clearTimeout(quiet)
      quiet = setTimeout(finish, 50)
    }
    // Start counting after the current synchronous teardown has returned.
    quiet = setTimeout(restart, 0)
    port.onmessage = (event: MessageEvent) => {
      const data = event.data as { method?: unknown; id?: unknown } | null
      if (data?.id === marker && data.method === undefined) return finish()
      if (data?.method === 'state.set' || data?.method === 'state.delete')
        receive.call(port, event)
      restart()
    }
  }

  private close(drain: boolean) {
    if (this.closed) return
    this.closed = true
    window.removeEventListener('message', this.onMessage)
    this.frame.removeEventListener('load', this.onLoad)
    const port = this.port
    this.port = undefined
    if (port) {
      const receive = port.onmessage
      if (drain && receive && this.writes.startDrain()) {
        this.drainWrites(port, receive)
      } else {
        port.onmessage = null
        port.close()
      }
    }
    this.stopBridge?.()
    this.rpc?.rejectAllPendingRequests('The block frame closed')
  }
}

/**
 * Runs a compiled cell in this realm over a real MessageChannel, through the
 * same bridge a frame gets. Tests use it where there is no block listener to
 * load a frame from; it is not a sandbox.
 */
export function inProcessExecutor(
  module: CellModule,
  host: BridgeHost,
  display: Display = { show: () => {}, clear: () => {} },
): CellExecutor {
  const channel = new MessageChannel()
  const page = rpcOver(channel.port1)
  const stopBridge = serveBridge(page, host)
  const sandbox = rpcOver(channel.port2)
  const context = new CellContext(sandbox, display)
  serve<SandboxMethods, 'cell.run'>(sandbox, 'cell.run', ({ inputs }) =>
    context.run(module, inputs),
  )
  serve<SandboxMethods, 'state.changed'>(
    sandbox,
    'state.changed',
    async ({ name, value }) => {
      await context.changed(name, value)
      return null
    },
  )
  return {
    run: (inputs) =>
      call<SandboxMethods, 'cell.run'>(page, 'cell.run', {
        runId: Date.now(),
        inputs,
      }),
    dispose: () => {
      stopBridge()
      channel.port1.close()
      channel.port2.close()
    },
  }
}
