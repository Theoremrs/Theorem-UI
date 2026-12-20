// SOURCING: the Theorem passthrough (theoremJson), because the vendored SDK has no client for the host's `studio.run.*` and `studio.transformation.*` operations yet; the live stream, capabilities and outcomes are ../environment's. The run's clock is the host's: nothing here computes an orbit.

import { theoremJson } from '@/lib/theorem/passthrough'
import type { Environment, LiveLease } from '../environment/environment'
import { codeOf } from '../environment/result'
import type { Completion } from '../environment/result'
import { createRun } from '../environment/run'
import { reply } from '../port'
import type { Of, OwnerPort } from '../port'
import type {
  HostMessage,
  ResourceRef,
  StudioNews,
  StudioPreview,
  StudioRun,
  StudioRuns,
  StudioTransformations,
} from '../wire'

/** Between two pictures of a run that plays. */
const PICTURE_MS = 66
/** Between two reads of a playing run the live stream would tell us about, so a clock that drifts and a host that is gone are noticed. */
const CHECK_MS = 10_000
/** The same for any shown run while the live stream is not there to tell. */
const LOOK_MS = 2_000

type Source = Pick<
  Environment,
  | 'workspaceId'
  | 'settled'
  | 'availabilityFor'
  | 'headers'
  | 'reopen'
  | 'subscribe'
  | 'acquireLive'
>

export interface StudioRunsOptions {
  /** One host operation; the passthrough unless a test gives its own. */
  call?: (
    path: string,
    body: unknown,
    headers: Record<string, string>,
  ) => Promise<unknown>
  now?: () => number
  pictureMs?: number
  checkMs?: number
  lookMs?: number
}

/** A run that a pane shows. */
interface Shown {
  resource: ResourceRef
  run: string
  /** What the host last said of it, and when that came. */
  heard?: { run: StudioRun; at: number }
  lost: boolean
  reading: boolean
}

/** These leave everything as it is, so nothing is uncertain when no answer comes. */
const READS = [
  'studio.run.read',
  'studio.run.list',
  'studio.transformation.list',
  'studio.transformation.preview',
]

const CHANGES = {
  studioRunControl: 'studio.run.control',
  studioRunBranch: 'studio.run.branch',
  studioTransformationApply: 'studio.transformation.apply',
} as const

const SAVED = {
  studioTransformationList: 'studio.transformation.list',
  studioTransformationSave: 'studio.transformation.save',
  studioTransformationRemove: 'studio.transformation.remove',
} as const

type Live = { run?: unknown; revision?: unknown; ended?: unknown }

/** What `run` has become `ms` after the host said it, left to itself. */
export function goneOn(run: StudioRun, ms: number): StudioRun {
  const steps = Math.floor((Math.max(0, ms) * run.stepsPerSecond) / 1000)
  return run.playing && steps > 0 ? { ...run, step: run.step + steps } : run
}

/**
 * The Studio's runs, which the workspace host keeps: every program connected to it shows the same
 * ones. A pane that shows a run is told what becomes of it until it leaves. Between two words from the
 * host the steps of a playing run are counted on from the last one.
 */
export function createStudioRunsPort(
  env: Source,
  options: StudioRunsOptions = {},
): OwnerPort<Of<'studio'>> {
  const call =
    options.call ??
    ((path, body, headers) =>
      theoremJson<unknown>(path, { method: 'POST', body, headers }))
  const now = options.now ?? (() => performance.now())
  const send = createRun(env)
  const shown = new Map<string, Shown>()
  let listener: ((message: HostMessage) => void) | undefined
  let lease: LiveLease | undefined
  let pictures: ReturnType<typeof setInterval> | undefined
  let look: ReturnType<typeof setTimeout> | undefined

  function ask<T>(
    requestId: string,
    operation: string,
    body: unknown,
  ): Promise<Completion<T>> {
    const path = `/api/environment/v1/workspaces/${encodeURIComponent(env.workspaceId)}/operations/${operation}`
    const once = () => {
      const { workspaceId, ...headers } = env.headers(requestId)
      void workspaceId
      return call(path, body, headers) as Promise<T>
    }
    return send(
      requestId,
      operation,
      !READS.includes(operation),
      async () => {
        try {
          return await once()
        } catch (error) {
          // The host knows the workspace once it was opened there. Nothing was done yet.
          if (codeOf(error) !== 'workspace_not_open') throw error
          await env.reopen()
          return once()
        }
      },
      { advertised: true },
    )
  }

  const tell = (row: Shown, news: StudioNews) =>
    listener?.({ type: 'studioRun', resource: row.resource, news })

  const plays = (row: Shown) => !row.lost && row.heard?.run.playing === true

  function hear(row: Shown, run: StudioRun) {
    const before = row.heard?.run
    const same =
      !row.lost && before?.revision === run.revision && before.step === run.step
    row.heard = { run, at: now() }
    row.lost = false
    if (same) return
    // Ended and made again in between: to the pane it would be an older state of the run it knows.
    if (before && run.revision < before.revision) tell(row, { kind: 'ended' })
    tell(row, { kind: 'now', run })
  }

  async function read(row: Shown) {
    // A run that is still being opened may not be there yet.
    if (row.reading || !row.heard) return
    row.reading = true
    const answer = await ask<{ run: StudioRun }>(
      crypto.randomUUID(),
      'studio.run.read',
      { run: row.run },
    )
    row.reading = false
    const key = JSON.stringify(row.resource)
    if (shown.get(key) !== row) return
    if (answer.outcome === 'accepted') {
      hear(row, answer.value.run)
    } else if (answer.outcome === 'refused' && answer.code === 'run_missing') {
      shown.delete(key)
      tell(row, { kind: 'ended' })
    } else if (!row.lost) {
      row.lost = true
      tell(row, { kind: 'lost', reason: answer.reason })
    }
    keepUp()
  }

  function readAll() {
    for (const row of [...shown.values()]) void read(row)
  }

  /** Everything that runs by itself runs only while a pane shows a run. */
  function keepUp() {
    const rows = [...shown.values()]
    if (rows.length > 0 && !lease) {
      lease = env.acquireLive()
      lease.on('studio.run' as never, (event: { data: unknown }) => {
        const { run, revision } = event.data as Live
        for (const row of [...shown.values()]) {
          const known = row.heard?.run.revision
          if (row.run === run && (revision === undefined || revision !== known))
            void read(row)
        }
      })
      lease.onReconnected(readAll)
    } else if (rows.length === 0 && lease) {
      lease.release()
      lease = undefined
    }

    if (rows.some(plays)) {
      pictures ??= setInterval(() => {
        for (const row of shown.values())
          if (plays(row) && row.heard)
            tell(row, {
              kind: 'now',
              run: goneOn(row.heard.run, now() - row.heard.at),
            })
      }, options.pictureMs ?? PICTURE_MS)
    } else {
      clearInterval(pictures)
      pictures = undefined
    }

    clearTimeout(look)
    const told = lease?.state === 'open' && !rows.some((row) => row.lost)
    const wait = told
      ? rows.some(plays) && (options.checkMs ?? CHECK_MS)
      : rows.length > 0 && (options.lookMs ?? LOOK_MS)
    look = wait ? setTimeout(readAll, wait) : undefined
  }

  /** What an answer says of a run goes to every pane that shows it. */
  function spread(run: StudioRun) {
    for (const row of [...shown.values()])
      if (row.run === run.id && row.heard) hear(row, run)
    keepUp()
  }

  const run = ({ run: value }: { run: StudioRun }) => ({
    value: { type: 'studioRun', ...value } as const,
  })
  const runs = (value: StudioRuns) => ({
    value: { type: 'studioRuns', ...value } as const,
  })

  const saved = (value: StudioTransformations) => ({
    value: { type: 'studioTransformations', ...value } as const,
  })

  return {
    async perform(effect, requestId) {
      const key = JSON.stringify(effect.resource)
      switch (effect.kind) {
        case 'studioRunOpen': {
          const row: Shown = {
            resource: effect.resource,
            run: effect.payload.run,
            lost: false,
            reading: false,
          }
          // It is there before the answer, so that leaving meanwhile is heard.
          shown.set(key, row)
          const answer = await ask<{ run: StudioRun }>(
            requestId,
            'studio.run.open',
            effect.payload,
          )
          if (shown.get(key) === row) {
            if (answer.outcome === 'accepted')
              row.heard = { run: answer.value.run, at: now() }
            else shown.delete(key)
          }
          keepUp()
          return reply(answer, run)
        }
        case 'studioRunLeave':
          shown.delete(key)
          keepUp()
          return { outcome: 'accepted' }
        case 'studioRunControl':
        case 'studioRunBranch':
        case 'studioTransformationApply': {
          const answer = await ask<{ run: StudioRun }>(
            requestId,
            CHANGES[effect.kind],
            effect.payload,
          )
          if (answer.outcome === 'accepted') spread(answer.value.run)
          else if (answer.outcome !== 'refused') readAll()
          return reply(answer, run)
        }
        case 'studioRunList':
          return reply(
            await ask<StudioRuns>(requestId, 'studio.run.list', {}),
            runs,
          )
        case 'studioRunEnd': {
          const answer = await ask<StudioRuns>(
            requestId,
            'studio.run.end',
            effect.payload,
          )
          readAll()
          return reply(answer, runs)
        }
        case 'studioTransformationList':
        case 'studioTransformationSave':
        case 'studioTransformationRemove':
          return reply(
            await ask<StudioTransformations>(
              requestId,
              SAVED[effect.kind],
              effect.payload,
            ),
            saved,
          )
        case 'studioTransformationPreview':
          return reply(
            await ask<StudioPreview>(
              requestId,
              'studio.transformation.preview',
              effect.payload,
            ),
            (value) => ({
              value: { type: 'studioPreview', ...value } as const,
            }),
          )
      }
    },
    subscribe(next) {
      listener = next
      const off = env.subscribe((event) => {
        // The stream came or went, or the host had lost the workspace.
        if (event.type === 'live' || event.type === 'reopened') readAll()
      })
      return () => {
        off()
        listener = undefined
        shown.clear()
        keepUp()
      }
    },
  }
}
