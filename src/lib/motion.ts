// SOURCING: animejs (spring physics, animate, utils.remove for interrupted exits, WAAPI ease conversion for the CSS tokens)
import { animate, spring, utils, waapi } from 'animejs'
import type { FunctionValue, JSAnimation } from 'animejs'

/**
 * Theorem's motion vocabulary. Whatever arrives springs in with visible
 * overshoot; whatever leaves gets out of the way fast and never bounces.
 * Spring durations are perceived: the motion keeps settling a little past them.
 */
export const springs = {
  /** Press release, icon swaps, the copy checkmark. */
  snap: spring({ bounce: 0.3, duration: 220 }),
  /** Rows, cards, layout moves. */
  settle: spring({ bounce: 0.35, duration: 420 }),
  /** Signature moments: send, artifact open, the welcome. */
  lift: spring({ bounce: 0.45, duration: 550 }),
  /** Heights and other structure that must not overshoot. */
  glide: spring({ bounce: 0, duration: 320 }),
  /**
   * Many things moving to new places at once, such as a graph re-forming:
   * DESIGN.md's structural transition at 220ms, critically damped, so nothing
   * overshoots. About 99% of the way there by 220ms.
   */
  shift: spring({ bounce: 0, duration: 220 }),
}

export type SpringName = keyof typeof springs

/** Leaving: quick and flat. */
export const exit = { ease: 'in(3)', duration: 150 } as const

let cachedReduceQuery: MediaQueryList | null | undefined

function getReduceQuery(): MediaQueryList | undefined {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return undefined
  if (cachedReduceQuery === undefined) {
    try {
      cachedReduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
    } catch {
      cachedReduceQuery = null
    }
  }
  return cachedReduceQuery ?? undefined
}

/** True when the user explicitly disabled decorative motion (`motion: 'off'`, C13-10). */
export const isMotionOff = () =>
  typeof document !== 'undefined' &&
  document.documentElement.dataset.appearanceMotion === 'off'

/** Reduced motion keeps crossfades and drops movement, scale and bounce; 'off' drops decorative motion completely. */
export const prefersReducedMotion = () =>
  isMotionOff() ||
  (getReduceQuery()?.matches ?? true) ||
  (typeof document !== 'undefined' &&
    document.documentElement.dataset.appearanceMotion === 'reduced')

function currentMotionTempo(): number {
  if (typeof document === 'undefined') return 1
  const raw = Number.parseFloat(
    document.documentElement.style.getPropertyValue('--cdf-motion-tempo') || '1',
  )
  return Number.isFinite(raw) && raw > 0 ? raw : 1
}

/**
 * Publishes each spring as `--ease-<name>` (a CSS linear() curve) and
 * `--duration-<name>`, so CSS transitions and Base UI popups spring on the
 * same curves as anime.js. Base UI only waits for animations the browser can
 * see, which a CSS transition is and an anime.js JS-engine tween is not.
 */
export function installMotionTokens(root: HTMLElement, tempo?: number) {
  const scale =
    tempo !== undefined && Number.isFinite(tempo) && tempo > 0
      ? tempo
      : currentMotionTempo()
  for (const [name, curve] of Object.entries(springs)) {
    root.style.setProperty(`--ease-${name}`, waapi.convertEase(curve.ease))
    root.style.setProperty(
      `--duration-${name}`,
      `${Math.round(curve.settlingDuration * scale)}ms`,
    )
  }
  root.style.setProperty(
    '--duration-exit',
    `${Math.round(exit.duration * scale)}ms`,
  )
}

/**
 * Clears the opacity and transform an entrance left inline once it lands, so
 * the stylesheet rules again. anime's cleanInlineStyles restores the inline
 * style from when the animation began instead, which is a hidden starting
 * frame when the animation replaced an earlier one.
 */
const clean = (animation: JSAnimation) => {
  for (const target of animation.targets)
    if (target instanceof HTMLElement || target instanceof SVGElement) {
      target.style.removeProperty('opacity')
      target.style.removeProperty('transform')
    }
}

/*
 * The entrance helpers below land on explicit resting values. A `from`-only
 * tween animates to whatever the element shows now, which is the previous
 * call's starting frame when an effect runs twice.
 */

/**
 * Something new appears: a small scale-and-turn into place on the given
 * spring. Under reduced motion it only fades.
 */
export function popIn(
  target: Element,
  {
    from = 0.5,
    rotate = 0,
    ease = 'snap',
    delay = 0,
  }: { from?: number; rotate?: number; ease?: SpringName; delay?: number } = {},
) {
  if (isMotionOff())
    return animate(target, {
      opacity: 1,
      duration: 0,
      onComplete: clean,
    })
  const tempo = currentMotionTempo()
  if (prefersReducedMotion())
    return animate(target, {
      opacity: [0, 1],
      duration: Math.round(120 * tempo),
      delay,
      onComplete: clean,
    })
  return animate(target, {
    opacity: { from: 0, to: 1, duration: Math.round(120 * tempo), ease: 'out(2)' },
    scale: { from, to: 1 },
    rotate: { from: rotate, to: 0 },
    ease: springs[ease],
    delay,
    onComplete: clean,
  })
}

/**
 * Something steps aside for what replaces it: a quick shrink and fade on the
 * exit curve, leaving no inline styles behind.
 */
export function popOut(target: Element, { to = 0.8 }: { to?: number } = {}) {
  // An entrance still turning would keep writing the transform after this.
  utils.remove(target)
  const tempo = currentMotionTempo()
  return animate(target, {
    // From wherever an interrupted entrance left it.
    opacity: 0,
    ...(prefersReducedMotion() ? {} : { scale: to }),
    ease: exit.ease,
    duration: isMotionOff() ? 0 : Math.round(exit.duration * tempo),
    onComplete: clean,
  })
}

/**
 * Turns `mark` slowly while the pointer rests on `control` and spins it
 * faster for a moment on a press, easing back to the resting pace. When the
 * pointer leaves, the mark rolls on to upright rather than snapping back.
 * Returns the uninstaller. Under reduced motion nothing turns.
 */
export function installSpin(
  mark: Element,
  control: Element,
  { turn = 6000, burst = 4 }: { turn?: number; burst?: number } = {},
) {
  if (prefersReducedMotion()) return () => {}
  let spin: JSAnimation | null = null
  const angle = () => Number(utils.get(mark, 'rotate', false)) || 0
  const start = () => {
    if (spin) return spin
    // Picks up from wherever a wind-down was when the pointer came back.
    utils.remove(mark)
    const from = angle() % 360
    spin = animate(mark, {
      rotate: [from, from + 360],
      duration: turn,
      ease: 'linear',
      loop: true,
    })
    return spin
  }
  const press = () => {
    const running = start()
    const pace = { speed: burst }
    animate(pace, {
      speed: 1,
      duration: 900,
      ease: 'out(2)',
      onRender: () => {
        running.speed = pace.speed
      },
    })
  }
  const leave = () => {
    if (!spin) return
    spin = null
    utils.remove(mark)
    const from = angle()
    const to = Math.ceil(from / 360) * 360
    animate(mark, {
      rotate: [from, to],
      // Leaves at roughly the resting pace, without crawling the last turn.
      duration: utils.clamp(((to - from) / 360) * turn * 0.5, 200, 1200),
      ease: 'out(2)',
      onComplete: clean,
    })
  }
  control.addEventListener('pointerenter', start)
  control.addEventListener('pointerdown', press)
  control.addEventListener('pointerleave', leave)
  return () => {
    control.removeEventListener('pointerenter', start)
    control.removeEventListener('pointerdown', press)
    control.removeEventListener('pointerleave', leave)
    utils.remove(mark)
  }
}

/** Something arrives from below and settles. */
export function riseIn(
  target: Element | Array<Element>,
  {
    y = 12,
    ease = 'settle',
    delay = 0,
  }: {
    y?: number
    ease?: SpringName
    delay?: number | FunctionValue
  } = {},
) {
  if (isMotionOff())
    return animate(target, {
      opacity: 1,
      duration: 0,
      onComplete: clean,
    })
  const tempo = currentMotionTempo()
  if (prefersReducedMotion())
    return animate(target, {
      opacity: [0, 1],
      duration: Math.round(160 * tempo),
      delay,
      onComplete: clean,
    })
  return animate(target, {
    opacity: { from: 0, to: 1, duration: Math.round(160 * tempo), ease: 'out(2)' },
    y: { from: y, to: 0 },
    ease: springs[ease],
    delay,
    onComplete: clean,
  })
}

function isElementMotionOff(el?: Element | null): boolean {
  if (isMotionOff()) return true
  if (typeof document === 'undefined' || !el) return false
  const scope = el.closest('[data-cdf-scope]')
  return scope?.getAttribute('data-appearance-motion') === 'off'
}

function isElementReducedMotion(el?: Element | null): boolean {
  if (isElementMotionOff(el) || prefersReducedMotion()) return true
  if (typeof document === 'undefined' || !el) return false
  const scope = el.closest('[data-cdf-scope]')
  return scope?.getAttribute('data-appearance-motion') === 'reduced'
}

/**
 * C13-10 Sent message opacity entry (120–140 ms, default 130 ms) at final geometry:
 * NO cross-column flight, NO spring overshoot, NO glyph scale. Instant when motion is off.
 */
export function fadeInSentMessage(
  target: HTMLElement,
  options?: { sendMotion?: 'subtle' | 'off' },
) {
  const scopeSendOff =
    target.closest('[data-cdf-scope]')?.getAttribute('data-send-motion') ===
    'off'
  if (
    isElementMotionOff(target) ||
    options?.sendMotion === 'off' ||
    scopeSendOff ||
    (typeof document !== 'undefined' &&
      document.documentElement.dataset.sendMotion === 'off')
  ) {
    return undefined
  }
  const duration = Math.min(
    140,
    Math.max(120, Math.round(130 * currentMotionTempo())),
  )
  return animate(target, {
    opacity: { from: 0, to: 1, duration, ease: 'out(2)' },
    onComplete: clean,
  })
}

/**
 * C13-10 Monotone initial empty-chat -> docked footer transition (<= 220 ms):
 * NO horizontal swing, NO spring overshoot, NO glyph scale. Instant under reduced/off motion.
 */
export function dockComposerMonotone(target: HTMLElement, origin: DOMRect) {
  const scopeSendOff =
    target.closest('[data-cdf-scope]')?.getAttribute('data-send-motion') ===
    'off'
  if (
    isElementReducedMotion(target) ||
    scopeSendOff ||
    (typeof document !== 'undefined' &&
      document.documentElement.dataset.sendMotion === 'off')
  ) {
    return undefined
  }
  const rect = target.getBoundingClientRect()
  const dy = origin.top - rect.top
  if (Math.abs(dy) < 1) return undefined
  const duration = Math.min(220, Math.round(200 * currentMotionTempo()))
  return animate(target, {
    y: { from: dy, to: 0 },
    duration,
    ease: 'out(3)',
    onComplete: clean,
  })
}

/**
 * Moves an element from where something else was to where it now is,
 * translating only, so text never stretches on the way. `fade` brings it up
 * from faint, for something that is new rather than moved.
 */
export function flyFrom(
  target: HTMLElement,
  origin: DOMRect,
  { fade = true, ease = 'lift' }: { fade?: boolean; ease?: SpringName } = {},
) {
  const rect = target.getBoundingClientRect()
  if (prefersReducedMotion())
    return fade ? riseIn(target, { y: 0 }) : undefined
  return animate(target, {
    x: { from: origin.left - rect.left, to: 0 },
    y: { from: origin.top - rect.top, to: 0 },
    ...(fade && {
      opacity: { from: 0.3, to: 1, duration: 200, ease: 'out(2)' },
    }),
    ease: springs[ease],
    onComplete: clean,
  })
}

/**
 * A temporary copy of a surface that springs from one rect to another while
 * the real surface fades in beneath it, then disappears. For moves between
 * places that different owners render, such as a chat card opening as a dock
 * panel.
 */
export function flyGhost(
  from: DOMRect,
  to: HTMLElement,
  { className, ease = 'lift' }: { className: string; ease?: SpringName },
) {
  if (prefersReducedMotion()) {
    animate(to, { opacity: [0, 1], duration: 160, onComplete: clean })
    return
  }
  const target = to.getBoundingClientRect()
  const ghost = document.createElement('div')
  ghost.className = className
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${target.left}px`,
    top: `${target.top}px`,
    width: `${target.width}px`,
    height: `${target.height}px`,
    transformOrigin: '0 0',
    pointerEvents: 'none',
    zIndex: '60',
  })
  document.body.append(ghost)
  animate(to, {
    opacity: { from: 0, to: 1, duration: 260, delay: 120, ease: 'out(2)' },
    onComplete: clean,
  })
  animate(ghost, {
    x: { from: from.left - target.left, to: 0 },
    y: { from: from.top - target.top, to: 0 },
    scaleX: { from: from.width / target.width, to: 1 },
    scaleY: { from: from.height / target.height, to: 1 },
    ease: springs[ease],
  })
  animate(ghost, {
    opacity: { to: 0, duration: 220, delay: 260, ease: 'in(2)' },
    onComplete: () => ghost.remove(),
  })
}

const PRESSABLE = 'button, [role="button"], [data-press]'
const UNPRESSABLE =
  '[data-press="off"], :disabled, [aria-disabled="true"], .dv-tab, .dv-sash'

/**
 * Press and release for every button: in on the way down, a springy
 * overshoot on the way back. The squeeze is a few pixels whatever the size,
 * so an icon button dips more than a full-width row.
 */
export function installPress(root: Document) {
  let pressed: HTMLElement | null = null

  const release = () => {
    const target = pressed
    if (!target) return
    animate(target, {
      scale: 1,
      ease: springs.snap,
      onComplete: () => target.style.removeProperty('transform'),
    })
    pressed = null
  }

  const onDown = (event: PointerEvent) => {
    if (event.button !== 0 || prefersReducedMotion()) return
    const target = (event.target as Element | null)?.closest(PRESSABLE)
    if (!(target instanceof HTMLElement)) return
    if (target.matches(UNPRESSABLE) || target.closest('[data-press="off"]'))
      return
    const { width, height } = target.getBoundingClientRect()
    const squeeze = Math.min(0.08, 4 / Math.max(width, height, 1))
    pressed = target
    animate(target, { scale: 1 - squeeze, duration: 110, ease: 'out(3)' })
  }

  root.addEventListener('pointerdown', onDown, { passive: true })
  root.addEventListener('pointerup', release, { passive: true })
  root.addEventListener('pointercancel', release, { passive: true })
  return () => {
    root.removeEventListener('pointerdown', onDown)
    root.removeEventListener('pointerup', release)
    root.removeEventListener('pointercancel', release)
  }
}

/** Whether the element's animation of this name repeats for ever, from its style; true when the style does not say. */
function loops(target: Element, name: string): boolean {
  const style = getComputedStyle(target)
  const names = style.animationName.split(',').map((one) => one.trim())
  const counts = style.animationIterationCount.split(',').map((one) => one.trim())
  const at = names.indexOf(name)
  if (at < 0 || counts.length === 0 || counts[0] === '') return true
  return counts[at % counts.length] === 'infinite'
}

/**
 * Phase-locks every looping CSS animation to the document timeline's origin,
 * so spinners, pulses and shimmers that share a period move together instead
 * of each starting whenever its element mounted.
 */
export function installBeat(root: Document) {
  const onStart = (event: AnimationEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return
    // Looking up an element's animations costs the time of every animation running in the page, and each of a
    // pasted page's thousand blocks fades in once: only the animations that loop are looked up.
    if (!loops(target, event.animationName)) return
    for (const animation of target.getAnimations()) {
      if (
        animation instanceof CSSAnimation &&
        animation.animationName === event.animationName &&
        animation.effect?.getTiming().iterations === Infinity
      )
        animation.startTime = 0
    }
  }
  root.addEventListener('animationstart', onStart, true)
  return () => root.removeEventListener('animationstart', onStart, true)
}

/**
 * A quick squash and a springy recovery, for a surface that just pushed
 * something out of itself, like the composer on send.
 */
export function kick(target: HTMLElement, squeeze = 0.015) {
  if (prefersReducedMotion()) return
  animate(target, {
    scale: 1 - squeeze,
    duration: 90,
    ease: 'out(3)',
    onComplete: () =>
      animate(target, {
        scale: 1,
        ease: springs.snap,
        onComplete: () => target.style.removeProperty('transform'),
      }),
  })
}

/**
 * Where something was when it set off, for whatever it becomes to fly from:
 * the composer's text for a sent message, a chat card for its artifact panel.
 */
const launches = new Map<string, { rect: DOMRect; at: number }>()

export function recordLaunch(rect: DOMRect, key = 'composer') {
  launches.set(key, { rect, at: performance.now() })
}

/** The launch point, once, if it was recorded a moment ago. */
export function takeLaunch(key = 'composer') {
  const launch = launches.get(key)
  launches.delete(key)
  return launch && performance.now() - launch.at < 1000
    ? launch.rect
    : undefined
}
