// SOURCING: the presentation work's Stage, its annotation layer and its Dock; the
// SDK's construction acts plus the two that join and take away a relationship
// (`construction-ops.ts`); and the two Phaser adapters — a game runtime playing
// the trust rule on its own clock (`adapters/phaser-execution.ts`) and a Phaser
// scene drawing the model the run keeps (`adapters/phaser.ts`). What this file
// adds is the LOOP a person or an agent plays: pick a participant, see what it
// handed out and got back, change the rule it plays by or the hand that pays it,
// and watch the next encounters differ because of that change — then save the
// run, replace the scene and continue it.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Annotation,
  AnnotationLayer,
  Label,
  anchorStore,
} from '@/lib/blocks/annotate'
import { Button, Dock, Stage } from '@/lib/blocks/ui'
import { modelView, objectAnchor } from '@/lib/blocks/sdk/adapters/contract'
import type { Checkpoint } from '@/lib/blocks/sdk/adapters/contract'
import type { PhaserRun } from '@/lib/blocks/sdk/adapters/phaser-execution'
import { phaserExecution } from '@/lib/blocks/sdk/adapters/phaser-execution'
import { phaserRenderer, phaserShape } from '@/lib/blocks/sdk/adapters/phaser'
import {
  CONSTRUCTION_ACTS,
  CONSTRUCTION_DISCONNECT,
} from '@/lib/blocks/sdk/construction-ops'
import type { Receipt } from '@/lib/blocks/sdk/operations'
import {
  PARTICIPANT,
  PARTICIPANT_STRATEGY,
  STRATEGIES,
  chainOf,
  participantBinding,
  participantRef,
  participantRules,
  seatPlace,
  startTrustChain,
} from './reference/trust-rule'
import type {
  ParticipantState,
  Strategy,
  TrustChain,
} from './reference/trust-rule'
import { useProjection, useSceneTokens } from './reference/scene-tokens'

/** How tall the network is drawn, in metres: a 3 m ring, with room around it. */
const FRAME = 12

/** The ink a participant is drawn in. */
const INK = 0xf59e0b

/** How a participant is drawn: at its seat, on the ring. */
const participantShape = phaserShape({
  at: (state) => seatPlace((state as ParticipantState).seat),
  radius: 0.55,
  color: INK,
})

const SCENE_LABEL =
  'A chain of trust: each participant is paid by the one before it'

const definition = { id: PARTICIPANT, version: '1' }

/** The rounds the page keeps the digests of, for comparing one run with another. */
const KEEP_ROUNDS = 64

/** One participant as the page reads it: the model's rule, the run's last round. */
export interface Reading {
  id: string
  seat: number
  strategy: Strategy
  /** The participant whose hand pays it, or `null` when the pool does. */
  payer: string | null
  entrusted: number
  received: number
  gain: number
}

/** What the page reads out of the construction: who plays by what, and who pays. */
export const readingsOf = (chain: TrustChain): Array<Reading> =>
  chainOf(chain.construction).map((seat) => {
    const state = chain.construction.state(seat.id) as ParticipantState
    return {
      id: seat.id,
      seat: seat.seat,
      strategy: state.strategy,
      payer: seat.from,
      entrusted: state.entrusted,
      received: state.received,
      gain: state.gain,
    }
  })

export interface TrustRuleSceneProps {
  chain?: TrustChain
  className?: string
}

/**
 * The trust rule as the whole workspace: a Phaser scene drawing the network, a
 * Phaser game runtime stepping the rounds, and the controls that change one
 * participant's rule or one link's arrangement.
 */
export function TrustRuleScene({
  chain: given,
  className,
}: TrustRuleSceneProps) {
  const chain = useMemo(() => given ?? startTrustChain(), [given])
  const { construction, seed, periodMs } = chain
  const view = useMemo(() => modelView(construction), [construction])
  const { revision, announcement } = useProjection(construction, SCENE_LABEL)
  const tokens = useSceneTokens()
  const anchors = useMemo(() => anchorStore(), [])
  const surface = useRef<HTMLDivElement>(null)
  const world = useRef<PhaserRun | null>(null)
  const picker = useRef<{
    pick: (x: number, y: number) => { id: string } | undefined
  } | null>(null)
  const [played, setPlayed] = useState<
    Array<{ round: string; digest: string }>
  >([])
  const [round, setRound] = useState('0')
  const [digest, setDigest] = useState('')
  const [seen, setSeen] = useState(0)
  const [selection, setSelection] = useState('participant/a')
  const [repaying, setRepaying] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [problem, setProblem] = useState('')
  const [checkpoint, setCheckpoint] = useState<Checkpoint | null>(null)
  const [resumed, setResumed] = useState('')
  const [entry, setEntry] = useState('')
  const [extracted, setExtracted] = useState('')
  const [compared, setCompared] = useState('')
  const [marks, setMarks] = useState<
    Array<{ id: string; x: number; y: number }>
  >([])
  const [health, setHealth] = useState('live')
  const [recovery, setRecovery] = useState('')

  const drawn = useRef<{
    health: string
    rebuild: (view: unknown) => Promise<unknown>
  } | null>(null)

  const readings = readingsOf(chain)
  const selected = readings.find((one) => one.id === selection)

  /** Keeps the model up with the run, through the model's own dispatch. */
  const keepUp = useCallback(
    async (ids: ReadonlyArray<string>) => {
      for (const id of ids) {
        if (!construction.object(id) || !world.current) continue
        await world.current.commit(construction, participantRef(id))
      }
      setSeen((held) => held + 1)
    },
    [construction],
  )

  // The scene: one Phaser renderer over the model, one game runtime playing the
  // rule. Both are disposed together with the page.
  useEffect(() => {
    const element = surface.current
    if (!element) return
    let disposed = false
    const stops: Array<() => void> = []
    void phaserRenderer({
      shapes: { [PARTICIPANT]: participantShape },
      height: FRAME,
    }).then((renderer) => {
      if (disposed) {
        renderer.dispose()
        return
      }
      renderer.mount(element)
      const fit = () => {
        if (element.clientWidth > 0 && element.clientHeight > 0)
          renderer.resize(element.clientWidth, element.clientHeight)
      }
      fit()
      renderer.present(view)
      picker.current = renderer
      drawn.current = renderer
      // Where the renderer says each participant is: what a press is measured
      // against, and what the page draws a marker at so a run can press it.
      const mark = () => {
        const boxes = readingsOf(chain).map((one) => {
          const anchor = renderer.anchors.get(objectAnchor(one.id))
          return {
            id: one.id,
            x: anchor ? anchor.box.x + anchor.box.width / 2 : -1000,
            y: anchor ? anchor.box.y + anchor.box.height / 2 : -1000,
          }
        })
        setMarks(boxes)
      }
      mark()
      stops.push(renderer.anchors.subscribe(mark))
      const observer = new ResizeObserver(fit)
      observer.observe(element)
      const stop = view.subscribe(() => renderer.present(view))
      stops.push(() => {
        stop()
        observer.disconnect()
        renderer.dispose()
      })
    })
    void phaserExecution({
      model: view,
      run: { id: `run/trust-rule/${seed}` },
      bindings: { [PARTICIPANT]: participantBinding },
      rules: participantRules(construction),
      seed,
      periodMs,
      paused: true,
      onSample: (sample) => {
        setRound(sample.at.time)
        setDigest(sample.at.stateDigest)
        setPlayed((held) => [
          ...held.slice(-KEEP_ROUNDS),
          { round: sample.at.time, digest: sample.at.stateDigest },
        ])
        void keepUp(sample.state.objects.map((one) => one.id))
      },
    }).then((opened) => {
      if (disposed) {
        opened.dispose()
        return
      }
      world.current = opened
      stops.push(() => opened.dispose())
    })
    return () => {
      disposed = true
      picker.current = null
      world.current = null
      for (const stop of stops.splice(0).reverse()) stop()
    }
  }, [chain, construction, keepUp, periodMs, seed, view])

  /** Runs one act, saying what went wrong instead of throwing it at the page. */
  const attempt = useCallback(async (act: () => Promise<Receipt | void>) => {
    setProblem('')
    try {
      const receipt = await act()
      if (receipt) {
        setEntry(`${receipt.operation.name} ${receipt.outcome}`)
        if (receipt.outcome !== 'accepted')
          setProblem(receipt.refusal?.message ?? receipt.outcome)
      }
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }, [])

  /** A press picks who is under it — or, when re-paying, names the new payer. */
  const press = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const box = event.currentTarget.getBoundingClientRect()
      const hit = picker.current?.pick(
        event.clientX - box.left,
        event.clientY - box.top,
      )
      if (!hit) return
      if (!repaying) {
        setSelection(hit.id)
        return
      }
      const from = hit.id
      const to = selection
      setRepaying(false)
      if (from === to) return
      void attempt(async () => {
        const current = chainOf(construction).find((one) => one.id === to)
        if (current?.from === from) return
        const wire = construction
          .connections()
          .find((one) => one.to.object.id === to && one.to.port === 'trust')
        // Replacing a payer is two acts — the old hand goes, the new one
        // arrives — so each is its own revision and its own undo.
        if (wire)
          await construction.dispatch(CONSTRUCTION_DISCONNECT, {
            target: participantRef(wire.from.object.id),
            args: { relationship: wire },
            entry: 'pointer',
          })
        return construction.dispatch(CONSTRUCTION_ACTS.connect, {
          target: participantRef(from),
          args: {
            relationship: {
              kind: 'signal-connection',
              id: `link/${from}/${to}`,
              from: { object: participantRef(from), port: 'hand' },
              to: { object: participantRef(to), port: 'trust' },
            },
          },
          entry: 'pointer',
        })
      })
    },
    [attempt, construction, repaying, selection],
  )

  /** A participant's rule, changed by a person or by an agent: one act either way. */
  const play = useCallback(
    (strategy: Strategy, who: 'person' | 'agent') =>
      attempt(async () => {
        if (!selected) return
        return construction.dispatch(PARTICIPANT_STRATEGY, {
          target: participantRef(selected.id),
          args: { strategy },
          entry: who === 'agent' ? 'agent' : 'pointer',
        })
      }),
    [attempt, construction, selected],
  )

  /** A new participant at the next seat, paid by the one that was last. */
  const add = useCallback(
    () =>
      attempt(async () => {
        const seats = chainOf(construction)
        const seat = seats.length
        const id = `participant/${String.fromCharCode(97 + seat)}`
        const made = await construction.dispatch(CONSTRUCTION_ACTS.create, {
          target: { id, definition },
          args: { seat, strategy: 'guarded' },
          entry: 'pointer',
        })
        const previous = seats.at(-1)?.id
        if (made.outcome !== 'accepted' || !previous) return made
        return construction.dispatch(CONSTRUCTION_ACTS.connect, {
          target: participantRef(previous),
          args: {
            relationship: {
              kind: 'signal-connection',
              id: `link/${previous}/${id}`,
              from: { object: participantRef(previous), port: 'hand' },
              to: { object: participantRef(id), port: 'trust' },
            },
          },
          entry: 'pointer',
        })
      }),
    [attempt, construction],
  )

  const remove = useCallback(
    () =>
      attempt(async () => {
        if (!selected) return
        const gone = await construction.dispatch(CONSTRUCTION_ACTS.delete, {
          target: participantRef(selected.id),
          args: {},
          entry: 'pointer',
        })
        const left = readings.find((one) => one.id !== selected.id)
        if (left) setSelection(left.id)
        return gone
      }),
    [attempt, construction, readings, selected],
  )

  const step = useCallback(
    (count: string) =>
      attempt(async () => {
        const opened = world.current
        if (!opened) return
        await opened.advance(count)
        setPlaying(opened.playing())
      }),
    [attempt],
  )

  /** The engine's own clock: started, it plays; stopped, it stands. */
  const clock = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened) return
        if (opened.playing()) opened.pause()
        else opened.resume()
        setPlaying(opened.playing())
      }),
    [attempt],
  )

  const save = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (opened) setCheckpoint(await opened.capture(view))
      }),
    [attempt, view],
  )

  /** A new scene, a new game, and the saved run resumed in it. */
  const reopen = useCallback(
    () =>
      attempt(async () => {
        if (!checkpoint) return
        const previous = world.current
        previous?.dispose()
        const opened = await phaserExecution({
          model: view,
          run: { id: `run/trust-rule/${seed}` },
          bindings: { [PARTICIPANT]: participantBinding },
          rules: participantRules(construction),
          seed,
          periodMs,
          paused: true,
          onSample: (sample) => {
            setRound(sample.at.time)
            setDigest(sample.at.stateDigest)
            void keepUp(sample.state.objects.map((one) => one.id))
          },
        })
        world.current = opened
        const there = await opened.restore(checkpoint)
        setRound(there.at.time)
        setDigest(there.at.stateDigest)
        setResumed(`${there.at.time}/${there.at.stateDigest.slice(7, 19)}`)
      }),
    [attempt, checkpoint, construction, keepUp, periodMs, seed, view],
  )

  /**
   * The surface, built again: a page can lose its drawing context, and what a
   * person sees then is the scene rebuilt from the model — or the failure the
   * renderer could not get past.
   */
  const rebuild = useCallback(
    () =>
      attempt(async () => {
        const renderer = drawn.current
        if (!renderer) return
        setHealth(String(renderer.health))
        const answer = (await renderer.rebuild(view)) as {
          status: string
          rebuilt: boolean
          reason?: { message: string }
        }
        setRecovery(
          answer.status === 'live'
            ? `live/${answer.rebuilt ? 'rebuilt' : 'standing'}`
            : `failed/${answer.reason?.message ?? 'unknown'}`,
        )
        setHealth('live')
      }),
    [attempt, view],
  )

  /** The arrangement, kept: the selection saved as a definition the scene offers. */
  const reuse = useCallback(
    () =>
      attempt(async () => {
        if (!selected) return
        const id = `assembly/${construction.extracted().length + 1}`
        const receipt = await construction.dispatch(CONSTRUCTION_ACTS.extract, {
          target: participantRef(selected.id),
          args: {
            definition: { id, version: '1' },
            members: [participantRef(selected.id)],
          },
          entry: 'pointer',
        })
        if (receipt.outcome === 'accepted') setExtracted(id)
        return receipt
      }),
    [attempt, construction, selected],
  )

  /**
   * Two runs of the recorded seed over the rules and links the scene holds now:
   * the same rules meet the same draws, round for round. What is compared is two
   * runs, not a run against a digest recorded before the scene was edited — an
   * edited scene is a different experiment, and this says whether the SEED
   * reproduces one.
   */
  const compare = useCallback(
    () =>
      attempt(async () => {
        const rounds = Math.max(1, Number(round))
        const open = (name: string) =>
          phaserExecution({
            model: view,
            run: { id: `run/trust-rule/${seed}/${name}` },
            bindings: { [PARTICIPANT]: participantBinding },
            rules: participantRules(construction),
            seed,
            periodMs,
            paused: true,
          })
        const first = await open('one')
        const second = await open('two')
        try {
          for (let at = 0; at < rounds; at++) await first.advance('1')
          for (let at = 0; at < rounds; at++) await second.advance('1')
          const one = first.observations().at(-1)?.at.stateDigest ?? ''
          const two = second.observations().at(-1)?.at.stateDigest ?? ''
          setCompared(
            one === two
              ? `same at round ${rounds}`
              : `different at round ${rounds}`,
          )
        } finally {
          first.dispose()
          second.dispose()
        }
      }),
    [attempt, construction, periodMs, round, seed, view],
  )

  return (
    <div
      data-reference="trust-rule"
      data-revision={revision}
      data-round={round}
      data-digest={digest}
      data-seed={String(seed)}
      data-participants={String(readings.length)}
      data-selection={selection}
      data-repaying={repaying ? 'yes' : 'no'}
      data-playing={playing ? 'yes' : 'no'}
      data-checkpoint={checkpoint?.ref.blob ?? ''}
      data-resumed={resumed}
      data-entry={entry}
      data-extracted={extracted}
      data-compared={compared}
      data-surface-health={health}
      data-recovery={recovery}
      data-kept={String(seen)}
      data-problem={problem}
      data-readings={JSON.stringify(readings)}
      data-history={JSON.stringify(played)}
      className={className}
      style={{ position: 'relative', width: '100%', height: '100%' }}
    >
      <Stage
        style={{
          width: '100%',
          height: '100%',
          borderRadius: 0,
          background: tokens.background,
        }}
      >
        {/* The renderer appends its canvas here, so a press on the scene is
            this element's: it is the surface the page hit-tests against the
            renderer's own anchors, and the Dock above it keeps its own. */}
        <div
          ref={surface}
          data-trust-rule-surface=""
          onPointerDown={press}
          style={{
            position: 'absolute',
            inset: 0,
            cursor: 'crosshair',
            touchAction: 'manipulation',
          }}
        />
        {marks.map((mark) => (
          <div
            key={`seat-${mark.id}`}
            data-seat={mark.id}
            style={{
              position: 'absolute',
              left: mark.x - 2,
              top: mark.y - 2,
              width: 4,
              height: 4,
              borderRadius: '50%',
              pointerEvents: 'none',
            }}
          />
        ))}
        <AnnotationLayer anchors={anchors}>
          {readings.map((one) => (
            <Annotation
              key={one.id}
              anchor={objectAnchor(one.id)}
              connector={one.id === selection ? 'leader' : 'line'}
              gap={18}
              priority={one.id === selection ? 6 : 2}
            >
              <Label
                name={`${one.id.slice('participant/'.length)}\u00b7${one.strategy}`}
                values={[
                  `${one.entrusted.toFixed(2)}\u2192${one.received.toFixed(2)}`,
                  one.gain >= 0
                    ? `+${one.gain.toFixed(2)}`
                    : one.gain.toFixed(2),
                ]}
                emphasis={one.id === selection ? 'strong' : 'quiet'}
              />
            </Annotation>
          ))}
        </AnnotationLayer>
        <Dock
          corner="top-end"
          panelLabel="Chain"
          panel={
            <div style={{ display: 'grid', gap: 10, minWidth: 260 }}>
              <p style={{ margin: 0, color: tokens.muted, fontSize: 12 }}>
                {readings.length} participants. {selected?.id ?? '\u2014'} hands
                out {selected?.entrusted.toFixed(2) ?? '0'} and is paid{' '}
                {selected?.received.toFixed(2) ?? '0'}{' '}
                {selected?.payer ? `by ${selected.payer}` : 'by the pool'}.
              </p>
              <ul
                data-payers=""
                aria-label="Who pays whom"
                style={{ margin: 0, paddingLeft: 16, fontSize: 12 }}
              >
                {readings.map((one) => (
                  <li
                    key={one.id}
                    data-payer-of={one.id}
                    data-payer={one.payer ?? 'pool'}
                  >
                    {one.id} plays {one.strategy}, paid by{' '}
                    {one.payer ?? 'the pool'}
                  </li>
                ))}
              </ul>
              {extracted && (
                <p data-extracted-note="" style={{ margin: 0, fontSize: 12 }}>
                  Saved as {extracted}: the same arrangement, reusable.
                </p>
              )}
            </div>
          }
        >
          <Button
            label="Add"
            size="sm"
            control="add"
            onClick={() => void add()}
          />
          <Button
            label="Remove"
            size="sm"
            control="remove"
            onClick={() => void remove()}
          />
          <Button
            label={repaying ? `Press the new payer` : 'Re-pay from…'}
            size="sm"
            control="repay"
            {...(repaying && { variant: 'primary' as const })}
            onClick={() => setRepaying((held) => !held)}
          />
          {STRATEGIES.map((strategy) => (
            <Button
              key={strategy}
              label={strategy}
              size="sm"
              control={`play-${strategy}`}
              {...(selected?.strategy === strategy && {
                variant: 'primary' as const,
              })}
              onClick={() => void play(strategy, 'person')}
            />
          ))}
          <Button
            label="Agent: open"
            size="sm"
            control="agent-open"
            onClick={() => void play('open', 'agent')}
          />
          <Button
            label="Step"
            size="sm"
            control="step"
            onClick={() => void step('1')}
          />
          <Button
            label={playing ? 'Pause' : 'Play'}
            size="sm"
            control="clock"
            {...(playing && { variant: 'primary' as const })}
            onClick={() => void clock()}
          />
          <Button
            label="Save"
            size="sm"
            control="save"
            onClick={() => void save()}
          />
          <Button
            label="Reopen"
            size="sm"
            control="reopen"
            onClick={() => void reopen()}
          />
          <Button
            label="Reuse"
            size="sm"
            control="reuse"
            onClick={() => void reuse()}
          />
          <Button
            label="Rebuild"
            size="sm"
            control="rebuild"
            onClick={() => void rebuild()}
          />
          <Button
            label="Compare seeds"
            size="sm"
            control="compare"
            onClick={() => void compare()}
          />
        </Dock>
        <p
          data-trust-rule-readout=""
          style={{
            position: 'absolute',
            left: 12,
            bottom: 12,
            margin: 0,
            color: tokens.muted,
            fontSize: 12,
          }}
        >
          round {round} \u00b7 seed {seed} \u00b7 revision {revision}
          {checkpoint ? ` \u00b7 saved ${checkpoint.ref.bytes} B` : ''}
          {resumed ? ` \u00b7 resumed at ${resumed}` : ''}
          {compared ? ` \u00b7 ${compared}` : ''}
          {entry ? ` \u00b7 ${entry}` : ''}
        </p>
      </Stage>
      <p
        data-trust-rule-live=""
        role="status"
        aria-live="polite"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          margin: -1,
          padding: 0,
          overflow: 'hidden',
          clipPath: 'inset(50%)',
          whiteSpace: 'nowrap',
        }}
      >
        {announcement}
      </p>
    </div>
  )
}
