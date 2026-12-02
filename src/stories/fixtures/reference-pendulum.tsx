// SOURCING: the presentation work's Stage and canvas, its annotation layer
// (`Claim`, `Label`, the anchor store), the SDK's pointer adapter, and — the
// point of this file — the feedback layer the SDK now offers
// (`feedback/grabbable`, `feedback/connection`, `feedback/measure`,
// `feedback/compare`, `feedback/edit`). There is no toolbar: the bob invites a
// hand, the gate measures, a support offers its points, a rod shows its ends, and
// each of those is a projection of an authority that already decides (DR-01).
//
// The scene is full-bleed and runs on its own clock — a pendulum swings — and a
// hand on the bob stops it, because a held bob is a paused world.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Annotation,
  AnnotationLayer,
  Claim,
  Label,
  anchorStore,
  evaluateClaim,
  momentAnchor,
} from '@/lib/blocks/annotate'
import {
  Button,
  Slider,
  Stage,
  StageCanvas,
  useStageSize,
} from '@/lib/blocks/ui'
import type { StageSize } from '@/lib/blocks/ui'
import { modelView, objectAnchor } from '@/lib/blocks/sdk/adapters/contract'
import type {
  Checkpoint,
  ExecutionAdapter,
  Sample,
} from '@/lib/blocks/sdk/adapters/contract'
import {
  comparison,
  connectionPoint,
  editable,
  format,
  grabbable as grabFeedback,
} from '@/lib/blocks/sdk/feedback'
import type {
  ConnectionCandidate,
  GrabFeedback,
  GrabLook,
  Measurement,
} from '@/lib/blocks/sdk/feedback'
import { bindMembers, bindWorld } from '@/lib/blocks/sdk/participation'
import { attachDrag, attachNudge } from '@/lib/blocks/sdk/input'
import type { Keys } from '@/lib/blocks/sdk/input'
import type { SemanticNode } from '@/lib/blocks/sdk/semantics'
import type { Point } from '@/lib/blocks/sdk/mass'
import type { PointerEvent as ReactPointerEvent } from 'react'
import type { ObjectRef } from '@/lib/blocks/sdk/types'
import {
  BOB_PLACE,
  PENDULUM_BOBS,
  PENDULUM_ROD,
  PENDULUM_RODS,
  PENDULUM_WORLD,
  ROD_LENGTH,
  ROD_LONGEST,
  ROD_SHORTEST,
  angleOf,
  freePivots,
  hangArm,
  onArc,
  planOf,
  readyToSwing,
} from './reference/pendulum-scene'
import type { BobState, RunningPendulum } from './reference/pendulum-scene'
import {
  Gate,
  periodInstrument,
  predictedPeriodInstrument,
} from './reference/pendulum-measure'
import { drawPendulum, pendulumMapper } from './reference/pendulum-draw'
import type {
  ArmDraw,
  PendulumView,
  SupportDraw,
} from './reference/pendulum-draw'
import { useProjection, useSceneTokens } from './reference/scene-tokens'

/** How often the world is advanced: one declared step, sixty times a second. */
const FRAME_MS = 1000 / 60

/** What a second of the run is worth: the rate its axis declares. */
const HERTZ = 60

/** How near the bob a press has to be to take it, in metres. */
const GRAB = 0.24

/** How near a rod a press has to be to pick it out, in CSS pixels. */
const ROD_REACH = 14

/** How near a rod's lower end a hand takes its handle, in metres. */
const HANDLE_REACH = 0.22

/** How near a point a carrying hand has to be to land on it, in metres. */
const POINT_REACH = 0.45

/** How many trail points the picture keeps. */
const TRAIL = 90

/** The swing a new arm starts with, and the rod it hangs on. */
const NEW_ARM = { length: 1.2, angle: 0.7 }

const SCENE_LABEL = 'Pendulums hanging from their support'

export interface PendulumSceneProps {
  scene: RunningPendulum
  className?: string
}

/**
 * The pendulum reference experience: a swinging bob a hand can take and let go,
 * a gate that measures the period it crosses, the small-angle prediction beside
 * it, a support that offers a point, a rod that shows its ends, and two swings
 * kept side by side.
 */
export function PendulumScene({ scene, className }: PendulumSceneProps) {
  const { construction } = scene
  const { projection, announcement, revision } = useProjection(
    construction,
    SCENE_LABEL,
  )
  const tokens = useSceneTokens()
  const anchors = useMemo(() => anchorStore(), [])
  const surface = useRef<HTMLDivElement>(null)
  const world = useRef<ExecutionAdapter | null>(null)
  /**
   * Which run the page is showing. A step already in flight when the run was put
   * back must not draw the moment after the one that was restored, so each
   * refresh names the run it belongs to.
   */
  const run = useRef(0)
  const gates = useRef(new Map<string, Gate>())
  const grabs = useRef(new Map<string, GrabFeedback>())
  /** The length a rod edit is showing, before it commits: what the view draws. */
  const gestureLength = useRef<number | undefined>(undefined)

  const [tick, setTick] = useState(0)
  const [latest, setLatest] = useState<Sample | undefined>(undefined)
  const [near, setNear] = useState<string | undefined>(undefined)
  const [holding, setHolding] = useState<GrabLook | undefined>(undefined)
  const [picked, setPicked] = useState<string | undefined>(undefined)
  const [editing, setEditing] = useState<string | undefined>(undefined)
  const [carrying, setCarrying] = useState<Point | undefined>(undefined)
  const [refusal, setRefusal] = useState('')
  const [crossingCount, setCrossingCount] = useState(0)
  const [invitation, setInvitation] = useState<string | undefined>(undefined)
  const [kept, setKept] = useState<Measurement<number> | undefined>(undefined)
  const [measured, setMeasured] = useState<Measurement<number> | undefined>(
    undefined,
  )
  const [predicted, setPredicted] = useState<Measurement<number> | undefined>(
    undefined,
  )
  const [undoWords, setUndoWords] = useState('')
  const [problem, setProblem] = useState('')
  /** Always swinging unless a person stopped it: a pendulum's clock is its own. */
  const [playing, setPlaying] = useState(true)
  const [checkpoint, setCheckpoint] = useState<Checkpoint | null>(null)
  const [lengthPanel, setLengthPanel] = useState(false)

  const objects = construction.objects()
  const arms = useMemo(() => {
    // The construction is one object that moves in place: `revision` is what says
    // it did, and what a memo of its scene has to be recomputed by.
    void revision
    return planOf(construction).arms
  }, [construction, revision])
  /**
   * The arm the scene was built with: the one `scene.id` names. A page that
   * hangs another pendulum still means THAT bob when it says "the bob", so the
   * reference arm is named by identity, never by the order the plan lists.
   */
  const first = arms.find((one) => one.bob.id === scene.id) ?? arms[0]
  const supports = objects.filter(
    (one) => one.definition.id === 'theorem.example/pendulum-support',
  )

  /** Where the run shows each bob now, from its newest observation. */
  const shown = useMemo(() => {
    const places = new Map<string, Point>()
    for (const held of latest?.state.objects ?? []) {
      const state = held.state as Partial<BobState>
      if (state.position) places.set(held.id, state.position)
    }
    return places
  }, [latest])

  /**
   * The picture's own places, for the hit tests the adapters ask for: a drag's
   * hit test must read where the bob is DRAWN, and a ref keeps that out of the
   * effect's dependencies — a bound drag is not rebound sixty times a second.
   */
  const shownRef = useRef(shown)
  useEffect(() => {
    shownRef.current = shown
  }, [shown])

  const bobAt = useCallback(
    (arm: (typeof arms)[number]): Point => {
      const state = construction.object(arm.bob.id)?.state as
        BobState | undefined
      return shown.get(arm.bob.id) ?? state?.position ?? arm.at
    },
    [construction, shown],
  )

  const rodLength = useCallback(
    (rod: string): number =>
      (construction.object(rod)?.state as { length: number } | undefined)
        ?.length ?? 1.6,
    [construction],
  )

  const grabOf = useCallback(
    (bob: ObjectRef): GrabFeedback => {
      const held = grabs.current.get(bob.id)
      if (held) return held
      const made = grabFeedback({
        construction,
        target: bob.id,
        operation: BOB_PLACE,
        invitation: 'Pull and release',
      })
      grabs.current.set(bob.id, made)
      return made
    },
    [construction],
  )

  /** Reads every instrument from the run as it now stands. */
  const read = useCallback(
    (opened: ExecutionAdapter, arm: (typeof arms)[number]) => {
      const site = { run: opened, construction }
      // The instrument watches the scene's first arm: one readout, and the arm
      // the plan lists first is stable for a page's whole life.
      setMeasured(
        periodInstrument({ bob: arm.bob, pivot: arm.at, hertz: HERTZ }).latest(
          site,
        ),
      )
      // The prediction is an instrument over the rod: what L is now, and the
      // formula, with the formula's own assumption on every reading.
      setPredicted(predictedPeriodInstrument(arm.rod).latest(site))
    },
    [construction],
  )

  /** The world moved: the newest moment, and the picture that follows it. */
  const refresh = useCallback(() => {
    const opened = world.current
    if (!opened) return
    const newest = opened.observations().at(-1)
    setLatest(newest)
    if (newest)
      for (const arm of planOf(construction).arms) {
        const held = newest.state.objects.find((one) => one.id === arm.bob.id)
        if (!held) continue
        let gate = gates.current.get(arm.bob.id)
        if (!gate) {
          gate = new Gate({ bob: arm.bob, pivot: arm.at, hertz: HERTZ })
          gates.current.set(arm.bob.id, gate)
        }
        const seen = gate.crossings().at(-1)?.at.index === newest.at.index
        if (seen) continue
        gate.add(newest.at, (held.state as BobState).position)
      }
    setCrossingCount(
      [...gates.current.values()].reduce(
        (sum, gate) => sum + gate.crossings().length,
        0,
      ),
    )
    const arm = planOf(construction).arms[0]
    if (arm) read(opened, arm)
    setTick((count) => count + 1)
  }, [construction, read])

  // The world: opened when the scene has a support and an arm, closed with the
  // page, and opened again for the shape it now has. What tells it that an arm
  // was joined is the scene's own shape (`participation.ts`), never the ids that
  // were here at mount: an agent's acts arrive one at a time, and a rod a person
  // lengthened is a different joint.
  useEffect(() => {
    const bound = bindWorld<ExecutionAdapter>({
      construction,
      shape: PENDULUM_WORLD,
      when: () => readyToSwing(construction),
      open: () => scene.open(),
      close: () => {
        world.current = null
      },
      opened: (opened) => {
        world.current = opened
        gates.current.clear()
        refresh()
      },
      // A world that cannot open is said out loud: a scene that looks alive and
      // is not is worse than one that says why it is still.
      refused: (reason) => setProblem(openProblem(reason)),
    })
    return () => bound.dispose()
  }, [construction, refresh, scene])

  // The scene's own clock. A held bob or a carrying hand pauses it: what is being
  // decided is not also running.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!playing || holding?.held || carrying || editing) return
      const belongs = run.current
      void world.current
        ?.advance('1')
        .then(() => {
          if (run.current === belongs) refresh()
        })
        .catch((error: unknown) => setProblem(String(error)))
    }, FRAME_MS)
    return () => clearInterval(timer)
  }, [carrying, editing, holding, playing, refresh])

  // A change the construction made outside the run is told to the world in order.
  const seen = useRef(new Map<string, string>())
  useEffect(() => {
    const stop = construction.subscribe(() => {
      const opened = world.current
      if (!opened) return
      // Only what this world is bound to: an arm that has just been created is
      // the NEXT world's, and telling this one about it would be a refusal.
      const bound = new Set(
        (opened.observations().at(-1)?.state.objects ?? []).map(
          (one) => one.id,
        ),
      )
      for (const arm of planOf(construction).arms) {
        const instance = construction.object(arm.bob.id)
        if (!instance || !bound.has(arm.bob.id)) continue
        if (seen.current.get(arm.bob.id) === instance.revision) continue
        seen.current.set(arm.bob.id, instance.revision)
        void opened
          .intervene(
            { id: arm.bob.id, definition: instance.definition },
            (instance.state as BobState).position,
          )
          .then(() => refresh())
          .catch((error: unknown) => setProblem(String(error)))
      }
    })
    return stop
  }, [construction, refresh])

  // A press on a bob takes it; the rod it hangs from still says where it may go.
  // A drag is bound per bob the scene's shape names (`participation.ts`), so a
  // bob an agent hung after the page loaded is as takeable as the one it was
  // built with. A rod a person picked out changes what a press on a bob means,
  // and is a dependency of this effect rather than a signature: the bindings are
  // made again when it moves.
  useEffect(() => {
    const element = surface.current?.querySelector<HTMLElement>('canvas')
    if (!element) return
    const bound = bindMembers({
      construction,
      shape: PENDULUM_BOBS,
      bind: ({ object: bob }) => {
        const arm = planOf(construction).arms.find(
          (one) => one.bob.id === bob.id,
        )
        if (!arm) return undefined
        const drag = attachDrag<Point>({
          construction,
          operation: BOB_PLACE,
          target: arm.bob.id,
          surface: element,
          watch: (gesture) => {
            const look = grabOf(arm.bob).watch(gesture)
            setHolding(look)
            setTick((count) => count + 1)
          },
          toArgs: (pointer, where) => {
            const mapper = pendulumMapper(where.box.width, where.box.height)
            const at = mapper.toWorld({
              x: pointer.x - where.box.left,
              y: pointer.y - where.box.top,
            })
            // The rod keeps its length: a drag swings the bob along its arc.
            return onArc(at, arm.at, arm.length)
          },
          grab: (at, state) => {
            const held = state as BobState
            // The bob a press takes is the one the PICTURE shows: the model's
            // state is where it was last let go, and a swinging bob is somewhere
            // else.
            const drawn = shownRef.current.get(arm.bob.id) ?? held.position
            if (Math.hypot(at.x - drawn.x, at.y - drawn.y) > GRAB) return false
            // A picked rod's lower end is ITS handle: the hand that takes it is
            // changing the rod, not swinging the bob it holds.
            if (picked !== arm.rod.id) return true
            const end = onArc(drawn, arm.at, arm.length)
            return Math.hypot(at.x - end.x, at.y - end.y) > HANDLE_REACH
          },
        })
        return () => drag.stop()
      },
    })
    return () => bound.dispose()
  }, [construction, grabOf, picked])

  // A rod a person picked out: dragging its lower end is one construction edit,
  // previewed while the hand moves and committed when it lets go. Every rod is
  // bound by the shape; only the picked one answers a hand, and picking another
  // makes the bindings again.
  useEffect(() => {
    const element = surface.current?.querySelector<HTMLElement>('canvas')
    if (!element || !picked) return
    const bound = bindMembers({
      construction,
      shape: PENDULUM_RODS,
      bind: ({ object: rod }) => {
        if (rod.id !== picked) return undefined
        const arm = planOf(construction).arms.find(
          (one) => one.rod.id === picked,
        )
        if (!arm) return undefined
        // Where the pointer is in the model, kept from `toArgs`: the handle is a
        // place on the picture, and an edit's arguments are a length without one.
        let pointerAt: Point | undefined
        const drag = attachDrag<{ length: number }>({
          construction,
          operation: ROD_LENGTH,
          target: arm.rod.id,
          surface: element,
          watch: (gesture) => {
            const preview = gesture.preview
            // What the edit WOULD make, drawn before it commits: the edit
            // feedback's own preview, read off the transaction rather than
            // guessed.
            if (preview?.accepted)
              gestureLength.current = (
                preview.state as { length: number }
              ).length
            if (gesture.closed) {
              gestureLength.current = undefined
              setEditing(undefined)
              setUndoWords(
                `${format(rodLength(arm.rod.id))} m — Undo the length`,
              )
            } else setEditing(arm.rod.id)
            setTick((count) => count + 1)
          },
          toArgs: (pointer, where) => {
            const mapper = pendulumMapper(where.box.width, where.box.height)
            const at = mapper.toWorld({
              x: pointer.x - where.box.left,
              y: pointer.y - where.box.top,
            })
            pointerAt = at
            const length = Math.hypot(at.x - arm.at.x, at.y - arm.at.y)
            return {
              length: Math.min(ROD_LONGEST, Math.max(ROD_SHORTEST, length)),
            }
          },
          grab: () => {
            // The handle is the rod's lower end, where its bob is: the state a
            // drag is handed is the ROD's, so the bob's place comes from the
            // scene.
            if (!pointerAt) return false
            const state = construction.object(arm.bob.id)?.state as
              BobState | undefined
            const drawn = shownRef.current.get(arm.bob.id) ?? state?.position
            if (!drawn) return false
            const end = onArc(drawn, arm.at, arm.length)
            return (
              Math.hypot(pointerAt.x - end.x, pointerAt.y - end.y) <=
              HANDLE_REACH
            )
          },
        })
        return () => drag.stop()
      },
    })
    return () => bound.dispose()
  }, [construction, picked, rodLength])

  // The arrow keys swing a bob while its node has focus.
  useEffect(() => {
    if (!near) return
    const arm = planOf(construction).arms.find((one) => one.bob.id === near)
    if (!arm) return
    const keys: Keys = attachNudge({
      construction,
      operation: BOB_PLACE,
      target: arm.bob.id,
      step: 0.1,
      coarse: 0.4,
      argsFor: (state) => {
        const held = state as BobState
        const angle = angleOf(held.position, arm.length, arm.at) + 0.1
        return {
          x: arm.at.x + arm.length * Math.sin(angle),
          y: arm.at.y - arm.length * Math.cos(angle),
        }
      },
    })
    return () => keys.stop()
  }, [construction, near])

  // A hand carrying a spare arm over a support: what each point takes, now.
  const offering = useMemo(() => {
    // A point's state moves with the construction, which moves in place.
    void revision
    return connectionPoint({
      construction,
      from: {
        id: `pendulum/arm/${String(arms.length + 1)}/rod`,
        definition: { id: PENDULUM_ROD, version: '1' },
      },
      kind: 'physical-constraint',
      points: () =>
        freePivots(construction).map((one) => ({
          object: one.support,
          port: one.point,
        })),
      name: (point) => `hang/${point.object.id}/${point.port}`,
      accepts: (point) => {
        const taken = freePivots(construction).find(
          (one) =>
            one.support.id === point.object.id && one.point === point.port,
        )?.taken
        return taken
          ? {
              code: 'point-taken',
              message: `${point.port} already holds ${taken.id}`,
            }
          : undefined
      },
    })
  }, [arms.length, construction, revision])

  const attempt = useCallback(async (act: () => Promise<unknown>) => {
    setProblem('')
    try {
      await act()
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }, [])

  /** The arm lands: the acts that make it, and the relationship that joins it. */
  const hang = useCallback(
    (candidate: ConnectionCandidate) =>
      attempt(async () => {
        await hangArm({
          construction,
          id: `pendulum/arm/${String(arms.length + 1)}`,
          support: candidate.point.object,
          point: candidate.point.port,
          length: NEW_ARM.length,
          angle: NEW_ARM.angle,
        })
        setRefusal(candidate.words)
        setTick((count) => count + 1)
      }),
    [arms.length, attempt, construction],
  )

  /** The world back where the scene says it starts: the one rewind a run keeps. */
  const reset = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened) return
        // A checkpoint of the run as it was bound: what a restart returns to.
        setKept(undefined)
        setCheckpoint(null)
        gates.current.clear()
        run.current += 1
        await opened.reset()
        refresh()
      }),
    [attempt, refresh],
  )

  /** Keeps the moment the run stands at, to come back to it. */
  const keep = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened) return
        setCheckpoint(await opened.capture(modelView(construction)))
      }),
    [attempt, construction],
  )

  /** Back to the kept moment, exactly: its index, its time, its digest. */
  const restore = useCallback(
    () =>
      attempt(async () => {
        const opened = world.current
        if (!opened || !checkpoint) return
        // A person going back wants to look at where they went back to.
        setPlaying(false)
        run.current += 1
        gates.current.clear()
        await opened.restore(checkpoint)
        refresh()
      }),
    [attempt, checkpoint, refresh],
  )

  /** A precise length, for a person who would rather type it than drag it. */
  const setLength = useCallback(
    (length: number) =>
      attempt(async () => {
        if (!first) return
        await editable({
          construction,
          operation: ROD_LENGTH,
          target: first.rod.id,
        }).commit({ length })
        setTick((count) => count + 1)
      }),
    [attempt, construction, first],
  )

  /** Another pendulum, on the first point that would take one. */
  const another = useCallback(() => {
    const free = offering.look().open[0]
    if (!free) {
      setRefusal(
        offering.look().points[0]?.refusals[0]?.message ??
          'every point already holds a rod',
      )
      return
    }
    void hang(free)
  }, [hang, offering])

  /** Holds the swing that was measured, so the next one has a baseline. */
  const hold = useCallback(() => {
    if (!measured) return
    setKept(measured)
    setRefusal('')
  }, [measured])

  const prediction = useMemo(
    () =>
      predicted
        ? {
            seconds: predicted.value,
            assumption: predicted.instrument.assumes ?? '',
          }
        : undefined,
    [predicted],
  )

  const difference = useMemo(() => {
    if (!kept || !measured) return undefined
    const compare = comparison<number>()
    compare.hold('left', [kept])
    compare.keep('left')
    compare.hold('right', [measured])
    return compare.look().differences[0]
  }, [kept, measured])

  const paint = useCallback(
    (context: CanvasRenderingContext2D, size: StageSize) => {
      const drawn = world.current?.observations() ?? []
      const armDraws: Array<ArmDraw> = planOf(construction).arms.map((arm) => {
        const bob = bobAt(arm)
        const length =
          editing === arm.rod.id
            ? (gestureLength.current ?? rodLength(arm.rod.id))
            : rodLength(arm.rod.id)
        const gate = gates.current.get(arm.bob.id)
        const trail = drawn
          .map(
            (one) =>
              one.state.objects.find((held) => held.id === arm.bob.id)?.state,
          )
          .filter((one): one is unknown => one !== undefined)
          .map((one) => (one as BobState).position)
          .slice(-TRAIL)
        void gate
        return {
          bobId: arm.bob.id,
          rodId: arm.rod.id,
          bob,
          pivot: arm.at,
          length,
          trail,
          crossings: [],
          held: holding?.held === true && holding.object.id === arm.bob.id,
          selected: picked === arm.rod.id,
          small: Math.abs(angleOf(bob, length, arm.at)) <= 0.09,
        }
      })
      const gateDraws = armDraws.map((arm) => {
        const gate = gates.current.get(arm.bobId)
        return gate ? gate.crossings() : []
      })
      armDraws.forEach((arm, index) => {
        arm.crossings = gateDraws[index] ?? []
      })
      const supportDraws: Array<SupportDraw> = supports.map((support) => {
        const state = support.state as { at: Point; span: number }
        return {
          id: support.id,
          at: state.at,
          span: state.span,
          points: freePivots(construction)
            .filter((one) => one.support.id === support.id)
            .map((one) => ({
              port: one.point,
              at: one.at,
              taken: one.taken !== undefined,
              offered: carrying !== undefined,
            })),
        }
      })
      const ends = picked
        ? (() => {
            const arm = planOf(construction).arms.find(
              (one) => one.rod.id === picked,
            )
            if (!arm) return undefined
            const length =
              editing === arm.rod.id
                ? (gestureLength.current ?? rodLength(arm.rod.id))
                : rodLength(arm.rod.id)
            return { from: arm.at, to: onArc(bobAt(arm), arm.at, length) }
          })()
        : undefined
      const view: PendulumView = {
        supports: supportDraws,
        arms: armDraws,
        ...(carrying && { carrying: { at: carrying, length: NEW_ARM.length } }),
        ...(ends && { ends }),
        tokens,
      }
      drawPendulum(context, size, view, anchors)
    },
    [
      anchors,
      bobAt,
      carrying,
      construction,
      editing,
      holding,
      picked,
      rodLength,
      supports,
      tokens,
    ],
  )

  /** Where a carrying hand is, from a pointer event on the spare. */
  const moveCarrying = (event: ReactPointerEvent<HTMLDivElement>) => {
    const host = event.currentTarget.parentElement?.getBoundingClientRect()
    if (!host) return
    const mapper = pendulumMapper(host.width, host.height)
    setCarrying(
      mapper.toWorld({
        x: event.clientX - host.left,
        y: event.clientY - host.top,
      }),
    )
  }

  const screenOf = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const mapper = pendulumMapper(box.width, box.height)
    return {
      mapper,
      at: mapper.toWorld({
        x: event.clientX - box.left,
        y: event.clientY - box.top,
      }),
    }
  }

  /** Where an offered point is on the stage: the scene's own supports say. */
  const placeOf = useCallback(
    (point: { object: ObjectRef; port: string }): Point | undefined =>
      freePivots(construction).find(
        (one) => one.support.id === point.object.id && one.point === point.port,
      )?.at,
    [construction],
  )
  const landing = carrying
    ? offerAt(offering.look().points, carrying, placeOf)
    : undefined

  return (
    <div
      data-reference="pendulum"
      data-revision={revision}
      data-tick={tick}
      data-sample={latest?.at.stateDigest ?? ''}
      data-objects={objects.length}
      data-arms={String(arms.length)}
      data-length={first ? rodLength(first.rod.id) : 0}
      data-bob={first ? pointText(bobAt(first)) : ''}
      data-bobs={arms
        .map((arm) => `${arm.bob.id}:${pointText(bobAt(arm))}`)
        .join(';')}
      data-phase={holding?.phase ?? (near ? 'invited' : 'idle')}
      data-crossings={String(crossingCount)}
      data-measured={measured ? measured.value.toFixed(3) : ''}
      data-predicted={prediction ? prediction.seconds.toFixed(3) : ''}
      data-assumption={prediction?.assumption ?? ''}
      data-compared={difference?.words ?? ''}
      data-picked={picked ?? ''}
      data-editing={editing ?? ''}
      data-carrying={carrying ? pointText(carrying) : ''}
      data-landing={
        landing
          ? `${landing.point.port}:${landing.ok ? 'open' : 'refused'}`
          : ''
      }
      data-checkpoint={checkpoint?.ref.blob ?? ''}
      data-playing={playing ? 'yes' : 'no'}
      data-refusal={refusal}
      data-undo-words={undoWords}
      data-problem={problem}
      className={className}
      style={{ position: 'relative', width: '100%', height: '100%' }}
    >
      <Stage
        aspect="1 / 1"
        style={{
          width: '100%',
          height: '100%',
          borderRadius: 0,
          background: tokens.background,
        }}
      >
        <div ref={surface} style={{ position: 'absolute', inset: 0 }}>
          <StageCanvas
            data-pendulum-surface=""
            paint={paint}
            onPointerMove={(event) => {
              const { at } = screenOf(event)
              const hit = planOf(construction).arms.find((arm) => {
                const bob = bobAt(arm)
                return Math.hypot(at.x - bob.x, at.y - bob.y) <= GRAB
              })
              const next = hit?.bob.id
              setNear(next)
              const grab = hit ? grabOf(hit.bob) : undefined
              if (grab) {
                grab.invite('pointer')
                setInvitation(grab.invitation)
                setHolding(grab.look())
              } else {
                setInvitation(undefined)
                setHolding(undefined)
              }
            }}
            onPointerLeave={() => {
              setNear(undefined)
              setInvitation(undefined)
              setHolding(undefined)
            }}
            onPointerDown={(event) => {
              const { at, mapper } = screenOf(event)
              const here = planOf(construction).arms
              const onBob = here.find(
                (arm) =>
                  Math.hypot(at.x - bobAt(arm).x, at.y - bobAt(arm).y) <= GRAB,
              )
              const onRod = here.find(
                (arm) =>
                  arm !== onBob &&
                  distanceToRod(at, arm.at, bobAt(arm)) <=
                    ROD_REACH / mapper.scale,
              )
              // A picked rod keeps its ends while a hand takes one of them: this
              // press is the handle's drag, not a new selection.
              const onHandle = here.find((arm) => {
                if (arm.rod.id !== picked) return false
                const end = onArc(bobAt(arm), arm.at, arm.length)
                return Math.hypot(at.x - end.x, at.y - end.y) <= HANDLE_REACH
              })
              if (onHandle || onRod) setPicked(onRod?.rod.id ?? picked)
              else if (!onBob) {
                setPicked(undefined)
                setUndoWords('')
                setEditing(undefined)
              }
            }}
            style={{
              display: 'block',
              width: '100%',
              height: '100%',
              cursor: near ? 'grab' : picked ? 'ns-resize' : 'default',
              touchAction: 'manipulation',
            }}
          />
        </div>

        <AnnotationLayer anchors={anchors}>
          {/* The number, at the moment it was measured to: its own evidence. */}
          {measured && first && (
            <Annotation
              anchor={momentAnchor(measured.at)}
              connector="leader"
              gap={26}
              priority={8}
            >
              <Claim
                prose="Period, measured at the gate"
                verdict={evaluateClaim(
                  periodInstrument({
                    bob: first.bob,
                    pivot: first.at,
                    hertz: HERTZ,
                  }).binding(measured),
                  construction,
                )}
                show={(value) =>
                  `${format(value)} s — ${String(crossingCount)} passes through the gate`
                }
              />
            </Annotation>
          )}
          {/* The formula, beside it, with its assumption in the open. */}
          {prediction && first && (
            <Annotation
              anchor={objectAnchor(first.rod.id)}
              connector="none"
              gap={0}
              priority={5}
            >
              <Label
                name="Predicted 2π√(L/g)"
                values={[`${prediction.seconds.toFixed(2)} s`]}
                detail={prediction.assumption}
                surface="box"
                emphasis="quiet"
                data-prediction=""
              />
            </Annotation>
          )}
          {difference && measured && (
            <Annotation
              anchor={momentAnchor(measured.at)}
              connector="leader"
              gap={64}
              priority={9}
            >
              <Label
                name="Change of swing"
                values={[difference.words]}
                detail="each number keeps its construction revision and its run"
                emphasis="strong"
                data-compared={difference.words}
              />
            </Annotation>
          )}
          {near && !holding?.held && (
            <Annotation
              anchor={objectAnchor(near)}
              connector="leader"
              gap={18}
              priority={10}
            >
              <Label
                name={invitation ?? 'Pull and release'}
                detail="the rod still holds it"
                data-invitation={near}
                // A hint, not a control: the press it invites belongs to the bob,
                // so the words must never stand between the hand and it.
                tabIndex={-1}
                style={{ pointerEvents: 'none' }}
              />
            </Annotation>
          )}
          {carrying && (
            <Annotation
              anchor={objectAnchor(
                offering.look().points[0]?.point.object.id ?? '',
              )}
              connector="leader"
              gap={26}
              priority={11}
            >
              <Label
                name={
                  offering.look().open.length > 0
                    ? 'Release to hang it here'
                    : 'It cannot go here'
                }
                values={offering.look().open.map((one) => one.point.port)}
                detail={
                  offering.look().open.length > 0
                    ? 'a rod takes one point of a support'
                    : (offering.look().points[0]?.refusals[0]?.message ?? '')
                }
                surface="box"
                data-offering=""
              />
            </Annotation>
          )}
        </AnnotationLayer>

        {/* The points a carrying hand may land on: markers, so the page (and a
            person using a screen reader) can name each one. */}
        {carrying &&
          freePivots(construction).map((point) => (
            <PointNode
              key={`${point.support.id}/${point.point}`}
              at={point.at}
              name={point.point}
              taken={point.taken !== undefined}
            />
          ))}

        {projection.objects.map((node) => {
          const bob = arms.find((one) => one.bob.id === node.id)
          if (bob)
            return (
              <BobNode
                key={node.id}
                node={node}
                at={bobAt(bob)}
                onFocus={() => setNear(node.id)}
                onBlur={() => setNear(undefined)}
              />
            )
          const rod = arms.find((one) => one.rod.id === node.id)
          if (rod) {
            // The rod's own node sits halfway down it: what a press picks out,
            // and where a screen reader's focus lands for the length.
            const at = bobAt(rod)
            return (
              <MarkNode
                key={node.id}
                node={node}
                at={{
                  x: (rod.at.x + at.x) / 2,
                  y: (rod.at.y + at.y) / 2,
                }}
                onFocus={() => setNear(undefined)}
              />
            )
          }
          if (supports.some((one) => one.id === node.id))
            return <DomNode key={node.id} node={node} />
          return null
        })}

        {/* The spare arm: an object on the bench, taken by a press. Nothing is
            created until it lands on a point, and an incompatible point says why. */}
        <div
          data-spare=""
          role="button"
          aria-label="Another pendulum: drag it to a point of the support"
          tabIndex={0}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId)
            moveCarrying(event)
            setRefusal('')
          }}
          onPointerMove={(event) => {
            if (carrying) moveCarrying(event)
          }}
          onPointerUp={() => {
            if (!carrying) return
            const candidate = offerAt(offering.look().points, carrying, placeOf)
            setCarrying(undefined)
            if (!candidate) {
              setRefusal('Nothing there takes a rod')
              return
            }
            if (!candidate.ok) {
              setRefusal(candidate.words)
              return
            }
            void hang(candidate)
          }}
          style={{
            position: 'absolute',
            left: 26,
            bottom: 26,
            width: 82,
            height: 82,
            borderRadius: 41,
            background: tokens.background,
            border: `1.5px dashed ${tokens.quiet}`,
            color: tokens.muted,
            display: 'grid',
            placeItems: 'center',
            fontSize: 11,
            lineHeight: 1.2,
            textAlign: 'center',
            cursor: 'grab',
            touchAction: 'none',
            zIndex: 2,
          }}
        >
          another
          <br />
          pendulum
        </div>

        {measured && (
          <div
            data-hold=""
            role="button"
            tabIndex={0}
            onClick={hold}
            style={{
              position: 'absolute',
              right: 24,
              top: 20,
              padding: '6px 10px',
              borderRadius: 999,
              border: `1px solid ${tokens.line}`,
              color: tokens.muted,
              background: tokens.background,
              fontSize: 11,
              cursor: 'pointer',
              zIndex: 2,
            }}
          >
            Hold this swing to compare
          </div>
        )}

        {picked && (
          <div
            data-undo=""
            role="button"
            tabIndex={0}
            onClick={() => {
              void attempt(async () => {
                const edit = editable({
                  construction,
                  operation: ROD_LENGTH,
                  target: picked,
                })
                const undone = edit.undo()
                setUndoWords(undone?.words ?? 'nothing to undo')
                setPicked(undefined)
                setEditing(undefined)
              })
            }}
            style={{
              position: 'absolute',
              right: 24,
              bottom: 26,
              padding: '6px 10px',
              borderRadius: 999,
              border: `1px solid ${tokens.line}`,
              color: tokens.muted,
              background: tokens.background,
              fontSize: 11,
              cursor: 'pointer',
              zIndex: 2,
            }}
          >
            Undo the length
          </div>
        )}

        {/* The discrete commands, kept reachable and small: the scene carries the
            activity, and these are what a person reaches for when they want it
            to hold still, start again, or come back to a moment. */}
        <div
          style={{
            position: 'absolute',
            left: 20,
            top: 16,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-start',
            gap: 8,
            maxWidth: 520,
            zIndex: 3,
          }}
        >
          <div
            data-controls=""
            style={{
              display: 'flex',
              gap: 6,
              alignItems: 'center',
              flexWrap: 'wrap',
            }}
          >
            <Button
              label={playing ? 'Pause' : 'Play'}
              size="sm"
              control="play"
              onClick={() => setPlaying(!playing)}
            />
            <Button
              label="Reset"
              size="sm"
              control="reset"
              onClick={() => void reset()}
            />
            <Button
              label="Checkpoint"
              size="sm"
              control="checkpoint"
              onClick={() => void keep()}
            />
            <Button
              label="Restore"
              size="sm"
              control="restore"
              isDisabled={!checkpoint}
              onClick={() => void restore()}
            />
            <Button
              label="Rod length"
              size="sm"
              control="rod-panel"
              onClick={() => setLengthPanel(!lengthPanel)}
            />
            <Button
              label="Another pendulum"
              size="sm"
              control="add-arm"
              onClick={another}
            />
          </div>
          {lengthPanel && first && (
            <div
              data-slot="dock-panel"
              style={{
                padding: 12,
                borderRadius: 12,
                border: `1px solid ${tokens.line}`,
                background: tokens.background,
                minWidth: 210,
                zIndex: 3,
              }}
            >
              <Slider
                label="Rod length (m)"
                control="rod-length"
                value={rodLength(first.rod.id)}
                min={ROD_SHORTEST}
                max={ROD_LONGEST}
                step={0.05}
                onChange={(length) => void setLength(length)}
              />
            </div>
          )}
        </div>

        {(refusal || undoWords) && (
          <p
            data-said=""
            style={{
              position: 'absolute',
              left: 120,
              bottom: 30,
              margin: 0,
              maxWidth: 420,
              color: tokens.muted,
              fontSize: 11,
            }}
          >
            {refusal || undoWords}
          </p>
        )}
      </Stage>
      <p
        data-reference-live=""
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
        {holding?.announcement ?? announcement}
      </p>
    </div>
  )
}

/** A bob as the projection describes it, drawn where the run shows it. */
function BobNode({
  node,
  at,
  onFocus,
  onBlur,
}: {
  node: SemanticNode
  at: Point
  onFocus: () => void
  onBlur: () => void
}) {
  const size = useStageSize()
  const screen = pendulumMapper(size.width, size.height).toScreen(at)
  return (
    <div
      id={node.focus.domId}
      data-object-id={node.id}
      data-motion={node.motion}
      role={node.role}
      aria-roledescription={node.roleDescription}
      aria-label={node.label}
      aria-valuetext={node.value}
      tabIndex={node.focus.tabIndex}
      onFocus={onFocus}
      onBlur={onBlur}
      style={{
        position: 'absolute',
        left: screen.x - 21,
        top: screen.y - 21,
        width: 42,
        height: 42,
        borderRadius: '50%',
        outline: 'none',
        pointerEvents: 'none',
      }}
    />
  )
}

/** An object that is a place on the picture but not a thing to take (a rod). */
function MarkNode({
  node,
  at,
  onFocus,
}: {
  node: SemanticNode
  at: Point
  onFocus: () => void
}) {
  const size = useStageSize()
  const screen = pendulumMapper(size.width, size.height).toScreen(at)
  return (
    <div
      id={node.focus.domId}
      data-object-id={node.id}
      data-motion={node.motion}
      role={node.role}
      aria-roledescription={node.roleDescription}
      aria-label={node.label}
      aria-valuetext={node.value}
      tabIndex={node.focus.tabIndex}
      onFocus={onFocus}
      style={{
        position: 'absolute',
        left: screen.x - 16,
        top: screen.y - 16,
        width: 32,
        height: 32,
        borderRadius: 16,
        outline: 'none',
        pointerEvents: 'none',
      }}
    />
  )
}

/** One attachment point of a support, while a hand is carrying an arm. */
function PointNode({
  at,
  name,
  taken,
}: {
  at: Point
  name: string
  taken: boolean
}) {
  const size = useStageSize()
  const screen = pendulumMapper(size.width, size.height).toScreen(at)
  return (
    <div
      data-point={name}
      data-taken={taken ? 'yes' : 'no'}
      aria-label={`${name}, ${taken ? 'taken' : 'free'}`}
      style={{
        position: 'absolute',
        left: screen.x - 14,
        top: screen.y - 14,
        width: 28,
        height: 28,
        borderRadius: 14,
        pointerEvents: 'none',
      }}
    />
  )
}

/** An object with no place of its own on the canvas: focus lands on this box. */
function DomNode({ node }: { node: SemanticNode }) {
  return (
    <div
      id={node.focus.domId}
      data-object-id={node.id}
      data-motion={node.motion}
      role={node.role}
      aria-roledescription={node.roleDescription}
      aria-label={node.label}
      aria-valuetext={node.value}
      tabIndex={node.focus.tabIndex}
      style={{
        position: 'absolute',
        left: 16,
        top: 16,
        width: 1,
        height: 1,
        overflow: 'hidden',
        clipPath: 'inset(50%)',
        whiteSpace: 'nowrap',
      }}
    />
  )
}

const pointText = (at: Point) => `${at.x.toFixed(3)},${at.y.toFixed(3)}`

/** What an open failure says: the world's own refusal, or the error it threw. */
const openProblem = (error: unknown): string =>
  `the world did not open: ${error instanceof Error ? error.message : String(error)}`

/** How far a place is from the rod between a pivot and its bob, in metres. */
function distanceToRod(at: Point, pivot: Point, bob: Point): number {
  const dx = bob.x - pivot.x
  const dy = bob.y - pivot.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return Math.hypot(at.x - pivot.x, at.y - pivot.y)
  const t = Math.max(
    0,
    Math.min(
      1,
      ((at.x - pivot.x) * dx + (at.y - pivot.y) * dy) / (length * length),
    ),
  )
  return Math.hypot(at.x - (pivot.x + t * dx), at.y - (pivot.y + t * dy))
}

/** The point a carrying hand would land on, if it is over one. */
function offerAt(
  points: ReadonlyArray<ConnectionCandidate>,
  at: Point,
  placeOf: (point: ConnectionCandidate['point']) => Point | undefined,
): ConnectionCandidate | undefined {
  let nearest: ConnectionCandidate | undefined
  let best = POINT_REACH
  for (const candidate of points) {
    const place = placeOf(candidate.point)
    if (!place) continue
    const away = Math.hypot(at.x - place.x, at.y - place.y)
    if (away <= best) {
      best = away
      nearest = candidate
    }
  }
  return nearest
}
