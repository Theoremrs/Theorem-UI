// SOURCING: @floating-ui/react-dom (the speech bubble kept beside Kit and inside the window); lib/kit (the stage's place and motion, the driver that moves Kit with Rapier physics and squashes it with anime.js, the store's act and liveness); Kit for the sprite; a fixed layer over the whole shell that only Kit itself takes pointer events in, below popups (z-50)
import {
  autoUpdate,
  flip,
  offset,
  shift,
  useFloating,
} from '@floating-ui/react-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { KitDriver, kitDriver, setKitDriver } from '@/lib/kit/driver'
import { playGesture } from '@/lib/kit/operations'
import { KIT_SIZE, changeStage, shownTag, useKitStage } from '@/lib/kit/stage'
import type { PerchName } from '@/lib/kit/stage'
import type { KitTag } from '@/lib/kit/sheet'
import { useKit } from '@/lib/kit/store'
import { prefersReducedMotion } from '@/lib/motion'
import { Kit } from './kit'

/** What Kit does when the person taps it, chosen at random. */
const TAPS: readonly KitTag[] = ['wave', 'pounce', 'celebrate', 'tilt', 'nod']
/** How long Kit waits between strolls of its own, in milliseconds. */
const WANDER_MS = [22_000, 36_000] as const
/** Surfaces Kit strolls along on its own; it stays put in the rail. */
const STROLLS: readonly PerchName[] = ['composer', 'floor']

const pick = <T,>(items: readonly T[]) =>
  items[Math.floor(Math.random() * items.length)] as T

/**
 * Kit loose in the shell: it stands on the composer, sits in its rail slot,
 * or walks the floor of the window. The person can tap it or pick it up and
 * drop it anywhere; the agent moves it through the operations its turns
 * declare. While idle it strolls now and then, and goes back to the composer
 * when it has fallen to the floor.
 */
export function KitStage() {
  const holder = useRef<HTMLDivElement | null>(null)
  const squash = useRef<HTMLDivElement | null>(null)
  const stage = useKitStage()
  const act = useKit((state) => state.act)
  const liveness = useKit((state) => state.liveness)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const element = holder.current
    if (!element) return
    const driver = new KitDriver(
      element,
      () => {
        const { act: current } = useKit.getState()
        playGesture(current.tag === 'sleep' ? 'peek' : pick(TAPS))
      },
      squash.current ?? undefined,
    )
    setKitDriver(driver)
    changeStage({ mounted: true })
    // Inset slightly from the composer's outer squircle corner arc so Kit stays
    // clear of corner controls and floating overlays when mounted in the shell.
    if (
      useKitStage.getState().perch === 'composer' &&
      useKitStage.getState().at > 0.82 &&
      document.querySelector('[data-kit-perch="rail"]')
    ) {
      changeStage({ at: 0.76 })
    }
    return () => {
      setKitDriver(undefined)
      driver.destroy()
      changeStage({ mounted: false, motion: 'still' })
    }
  }, [])

  // Repaint when a gesture or a line runs out.
  const expires = Math.min(
    ...[stage.gesture?.until, stage.speech?.until].filter(
      (until): until is number => until !== undefined && until > now,
    ),
  )
  useEffect(() => {
    if (!Number.isFinite(expires)) return
    const timer = setTimeout(
      () => setNow(Date.now()),
      expires - Date.now() + 16,
    )
    return () => clearTimeout(timer)
  }, [expires])

  // A response coming in: Kit leaves the composer for its rail slot and sits
  // there while the agent works, then goes back to where it stood. Without
  // the rail on screen (collapsed, or a phone layout) it hops where it is.
  const previous = useRef(liveness)
  const returnTo = useRef<{ perch: PerchName; at: number } | undefined>(
    undefined,
  )
  useEffect(() => {
    const was = previous.current
    previous.current = liveness
    const driver = kitDriver()
    if (!driver) return
    const state = useKitStage.getState()
    if (liveness === 'work' && was !== 'work') {
      const rail = document.querySelector('[data-kit-perch="rail"]')
      if (!rail || state.perch === 'rail' || state.motion === 'held') {
        void driver.hop()
        return
      }
      returnTo.current = { perch: state.perch, at: state.at }
      void driver
        .moveTo('rail', 0.5, 'jump')
        .catch(() => (returnTo.current = undefined))
      return
    }
    if (was === 'work' && liveness !== 'work' && returnTo.current) {
      const back = returnTo.current
      returnTo.current = undefined
      // Only if it is still where the response put it: the person or the
      // agent may have moved it since.
      if (state.perch !== 'rail' || state.motion === 'held') return
      const perch = document.querySelector(`[data-kit-perch="${back.perch}"]`)
        ? back.perch
        : 'composer'
      void driver.moveTo(perch, back.at, 'jump').catch(() => false)
    }
  }, [liveness])

  // Strolls of its own while nothing is happening.
  useEffect(() => {
    if (prefersReducedMotion()) return
    let timer: ReturnType<typeof setTimeout>
    // A stroll under way when the stage goes must not schedule another.
    let stopped = false
    const schedule = () => {
      if (stopped) return
      const [least, most] = WANDER_MS
      timer = setTimeout(stroll, least + Math.random() * (most - least))
    }
    const stroll = async () => {
      const state = useKitStage.getState()
      const kit = useKit.getState()
      const driver = kitDriver()
      const quiet =
        driver &&
        document.visibilityState === 'visible' &&
        kit.liveness === 'idle' &&
        kit.act.tag !== 'sleep' &&
        state.motion === 'still' &&
        !(state.gesture && state.gesture.until > Date.now())
      if (
        quiet &&
        state.perch === 'floor' &&
        document.querySelector('[data-kit-perch="composer"]')
      )
        await driver
          .moveTo('composer', 0.68 + Math.random() * 0.14, 'jump')
          .catch(() => false)
      else if (quiet && STROLLS.includes(state.perch) && Math.random() < 0.6) {
        let at =
          state.perch === 'composer'
            ? 0.66 + Math.random() * 0.16
            : 0.12 + Math.random() * 0.76
        if (state.perch !== 'composer' && Math.abs(at - state.at) < 0.15)
          at = state.at > 0.5 ? at - 0.3 : at + 0.3
        await driver.moveTo(state.perch, at, 'walk').catch(() => false)
      }
      schedule()
    }
    schedule()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])

  const shown = shownTag(stage, act, now)
  const saying =
    stage.speech && stage.speech.until > now ? stage.speech.text : undefined

  // The bubble follows Kit every frame while it shows and stays inside the window.
  const { refs, floatingStyles } = useFloating({
    strategy: 'fixed',
    placement: 'top',
    open: saying !== undefined,
    whileElementsMounted: (reference, floating, update) =>
      autoUpdate(reference, floating, update, { animationFrame: true }),
    middleware: [offset(4), flip({ padding: 8 }), shift({ padding: 8 })],
  })
  const hold = useCallback(
    (element: HTMLDivElement | null) => {
      holder.current = element
      refs.setReference(element)
    },
    [refs],
  )
  const float = useCallback(
    (bubble: HTMLDivElement | null) => refs.setFloating(bubble),
    [refs],
  )

  return (
    <div
      aria-label="Kit"
      className="pointer-events-none fixed inset-0 z-[45] overflow-hidden"
    >
      <div
        ref={hold}
        tabIndex={0}
        role="button"
        // The shell's press squeeze clears the transform that places Kit; a tap plays Kit's own gesture instead.
        data-press="off"
        aria-label="Kit, the agent's figure. Press to pet it, or drag it somewhere."
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          playGesture(pick(TAPS))
        }}
        className="pointer-events-auto absolute top-0 left-0 touch-none rounded-sm outline-none select-none focus-visible:outline-2 focus-visible:outline-focus"
        style={{ width: KIT_SIZE, height: KIT_SIZE }}
      >
        <div ref={squash} className="size-full">
          <Kit shown={shown} facing={stage.facing} />
        </div>
      </div>
      {saying && (
        <div
          ref={float}
          role="status"
          aria-live="polite"
          style={floatingStyles}
          className="w-max max-w-56 rounded-md border border-separator bg-(--composer-bg) px-2 py-1 text-xs leading-snug text-ink shadow-sheet"
        >
          {saying}
        </div>
      )}
    </div>
  )
}

/**
 * Kit's home in the rail: an empty slot the stage stands it in, whose bottom
 * is the line its feet rest on.
 */
export function KitPerch({
  name,
  className,
}: {
  name: PerchName
  className?: string
}) {
  return (
    <div
      aria-hidden="true"
      data-kit-perch={name}
      data-kit-edge="bottom"
      className={className}
      style={{ width: KIT_SIZE, height: KIT_SIZE }}
    />
  )
}
