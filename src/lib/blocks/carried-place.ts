// SOURCING: zod over the frame bridge's JSON-RPC (sandbox/protocol.ts). The
// page relays the person's place from the frame a revision replaces to the new
// one (sandbox/place.ts): it checks its shape and size, and reads nothing else.
import { z } from 'zod'
import type { FrameConnection } from './executor'
import {
  MAX_PLACE,
  MAX_PLACE_FIELDS,
  MAX_PLACE_VALUE,
  call,
} from './sandbox/protocol'
import type { PlaceView, SandboxMethods } from './sandbox/protocol'

/** How long one question to a frame may take before the swap goes on without it. */
const PLACE_TIMEOUT_MS = 500
/**
 * How long, in all, a new frame is given to render what the person had filled
 * in. It is restored before the swap or not at all.
 */
const RESTORE_MS = 2000

const text = z.string().max(MAX_PLACE_VALUE)
const at = z.object({ top: z.number(), left: z.number() })
const placeSchema = z.object({
  fields: z
    .array(
      z.object({
        keys: z.array(z.string().max(1024)).max(3),
        kind: z.string().max(32),
        changed: z.boolean(),
        value: text.optional(),
        checked: z.boolean().optional(),
        selected: z.array(text).max(1000).optional(),
        focused: z.boolean().optional(),
        text: z.string().max(1024).optional(),
        uncommitted: z.boolean().optional(),
        selection: z
          .object({
            start: z.number(),
            end: z.number(),
            direction: z.enum(['forward', 'backward', 'none']),
          })
          .optional(),
        scroll: at.optional(),
      }),
    )
    .max(MAX_PLACE_FIELDS),
  focus: z
    .object({ id: z.string().max(1024), tag: z.string().max(64) })
    .optional(),
  scroll: at.optional(),
})

async function ask<
  TMethod extends
    'frame.read_place' | 'frame.restore_place' | 'frame.focus_place',
>(
  connection: FrameConnection,
  method: TMethod,
  params: SandboxMethods[TMethod]['params'],
  timeout = PLACE_TIMEOUT_MS,
  stop?: () => boolean,
): Promise<SandboxMethods[TMethod]['result'] | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let expired = false
  try {
    return await Promise.race([
      connection.connected.then((rpc) =>
        expired || stop?.()
          ? undefined
          : call<SandboxMethods, TMethod>(rpc, method, params),
      ),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          expired = true
          resolve(undefined)
        }, timeout)
      }),
    ])
  } catch {
    // A frame with an older bridge, or one that has gone, has no place to give.
    return undefined
  } finally {
    expired = true
    clearTimeout(timer)
  }
}

export async function readPlace(
  connection: FrameConnection,
  stop?: () => boolean,
): Promise<PlaceView | undefined> {
  const reply = await ask(
    connection,
    'frame.read_place',
    {},
    PLACE_TIMEOUT_MS,
    stop,
  )
  const place = placeSchema.safeParse(reply)
  return place.success && JSON.stringify(place.data).length <= MAX_PLACE
    ? place.data
    : undefined
}

/**
 * Writes the old frame's place into the new one. It is read again after each
 * write, so what the person typed meanwhile goes too; `before` is the place as
 * the App's own handoff saw it.
 */
export async function carryPlace(
  from: FrameConnection,
  to: FrameConnection,
  before?: PlaceView,
  stop?: () => boolean,
): Promise<void> {
  let given: string | undefined
  const deadline = Date.now() + RESTORE_MS
  for (let round = 0; round < 3; round++) {
    if (stop?.()) return
    const place = await readPlace(from, stop)
    if (!place || stop?.()) return
    const next = JSON.stringify(place)
    if (next === given) return
    given = next
    const within = Math.max(0, deadline - Date.now())
    await ask(
      to,
      'frame.restore_place',
      { place, before, within },
      within + PLACE_TIMEOUT_MS,
      stop,
    )
  }
}

export function focusPlace(connection: FrameConnection): void {
  void ask(connection, 'frame.focus_place', {})
}
