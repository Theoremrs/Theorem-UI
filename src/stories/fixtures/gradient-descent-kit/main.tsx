// SOURCING: @theorem/ui (Astryx in Theorem's theme) and @theorem/annotate, on
// the loss model and mapping of the supplied `why-gradient-descent-zig-zags.html`.
// The 2026-11-30 contract's §10 exemplar: the loss landscape *is* the page.
//
// What it is not: the article. No header, no centred max-width wrapper, no
// separate controls column, no square plot, no notes section under the fold.
// The Stage fills the frame's own rectangle; two buttons and one panel float
// over the bowl; the paragraphs that explained the picture are five notes
// anchored to the things they are about, and the long explanation stays one
// press away in the panel, reachable by keyboard.
//
// The opening run is the zig-zag preset (η 1.6: steep error × −0.6, flat × 0.8),
// because the supplied default (η 0.35: 0.65 and 0.956, both positive) never
// alternates and does not demonstrate the title.
//
// Instrumentation for the contract's browser checks is written on the frame's
// root as `data-gd-*` (step, loss, paints, boot id, mode). Nothing on the page
// reads it.
import { createRoot } from 'react-dom/client'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import {
  Button,
  Dock,
  DockRow,
  SegmentedControl,
  SegmentedControlItem,
  Slider,
  Stage,
  StageCanvas,
  Theme,
  ToggleButton,
  useStageSize,
} from '@theorem/ui'
import {
  Annotation,
  AnnotationLayer,
  KeepClear,
  Label,
  Note,
  anchorStore,
} from '@theorem/annotate'
import type { AnchorStore } from '@theorem/annotate'
import type { StageSize } from '@theorem/ui'
import type { Path, Preset, Settings } from './model'
import {
  AXES,
  PRESETS,
  advance,
  along,
  bowl,
  classify,
  formatLoss,
  gradAt,
  here,
  mapper,
  multipliers,
  presetOf,
  start,
  steepFlips,
} from './model'
import { drawChart, drawSurface, readTokens } from './draw'
import './look.css'

/** Steps a second at the opening rate: fast enough to see the flip, slow enough to follow. */
const STEP_MS = 150

/** The frame's bridge, as an App sees it. */
interface Bridge {
  dossier?: {
    ask: (text: string, context: Record<string, unknown>) => Promise<void>
  }
  artifacts?: {
    /** The revision this App runs, as a source the host knows. */
    source: () => Promise<Record<string, unknown>>
  }
}
const bridge = () => (globalThis as { theorem?: Bridge }).theorem

/** What a question asked here says about where the person is (AP-09). */
function contextFor(
  index: number,
  path: Path,
  settings: Settings,
): Record<string, unknown> {
  const b = bowl(settings.kappa)
  const at = here(path)
  const from = path.points[index - 1]
  const to = path.points[index]
  const steepFrom = from ? along(from, AXES.steep) : 0
  const steepTo = to ? along(to, AXES.steep) : 0
  const m = multipliers(settings)
  return {
    artifact: 'gradient-descent',
    what: 'A quadratic bowl, plain gradient descent or with momentum, drawn as a contour map.',
    settings: { ...settings },
    run: {
      step: path.step,
      loss: path.losses[path.step] ?? 0,
      weights: [at[0], at[1]],
      gradient: gradAt(at, b),
      done: path.done,
    },
    selection: {
      schema: 'theorem.gradient-descent.selection',
      version: '1',
      label: `step ${index}`,
      value: {
        step: index,
        from,
        to,
        // Crossing the valley is a sign change of the error along the steep
        // axis, not of anything in world x.
        crossed: Math.sign(steepFrom) !== Math.sign(steepTo),
        steepRatio: steepFrom === 0 ? null : steepTo / steepFrom,
      },
    },
    observation: {
      multipliers: {
        steep: m.steep,
        flat: m.flat,
        rho: m.rho,
        momentum: m.momentum,
      },
      steepFlips: steepFlips(path),
      verdict: classify(path, settings).label,
    },
    visibleAnnotations: [
      'minimum',
      'start',
      'current',
      'steep',
      'flat',
      'segment',
    ],
  }
}

/** The frame's own numbers, for the browser checks; nothing on the page reads them. */
function publish(fields: Record<string, string | number | undefined>) {
  const root = document.documentElement
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) delete root.dataset[name]
    else root.dataset[name] = String(value)
  }
}

function Scene() {
  const stage = useStageSize()
  const [settings, setSettings] = useState<Settings>(PRESETS[0]!.settings)
  // Nothing moves until the person asks it to, where the system says motion is
  // not welcome (AP-12).
  const [playing, setPlaying] = useState(
    () => !matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [selection, setSelection] = useState<number | null>(null)
  const [chart, setChart] = useState(false)
  const [asked, setAsked] = useState<{ context: string } | null>(null)
  // The run is React state: a step replaces it, so the commit that draws it is
  // the same one that says where it has got to.
  const [path, setPath] = useState<Path>(() =>
    start(PRESETS[0]!.settings.kappa),
  )
  const [anchors] = useState<AnchorStore>(() => anchorStore())
  /** Bumped when the page changes its colours, so the picture is drawn again. */
  const [, setInk] = useState(0)
  const tokens = useRef(readTokens())
  /** This frame's own identity, made once: a reload makes another. */
  const boot = useRef('')
  // The picture is drawn when something changed or a step was taken, and never
  // while nobody can see it: a hidden frame spends no frames (AP-15).
  const paints = useRef(0)

  const restart = useCallback((next: Settings) => {
    setPath(start(next.kappa))
    setSelection(null)
    setAsked(null)
    setPlaying(true)
  }, [])

  const change = (next: Partial<Settings>) => {
    const merged = { ...settings, ...next }
    setSettings(merged)
    restart(merged)
  }

  const take = (preset: Preset) => {
    setSettings(preset.settings)
    restart(preset.settings)
  }

  // A step at a time, and only while the run is going and the stage is in front
  // of someone. Paused, finished or hidden, nothing is scheduled at all.
  useEffect(() => {
    if (!playing || path.done || !stage.visible) return
    const timer = globalThis.setInterval(() => {
      // `advance` moves the run it is given; the copy is what makes React
      // commit, and the interval is cleared when the run ends.
      setPath((current) => {
        advance(current, settings)
        return current.done ? current : { ...current }
      })
    }, STEP_MS)
    return () => globalThis.clearInterval(timer)
  }, [playing, settings, stage.visible, path.done])

  const verdict = classify(path, settings)
  const m = multipliers(settings)
  const at = here(path)
  const loss = path.losses[path.step] ?? 0

  // What the frame is, where it is, and where the run has reached: the browser
  // checks read this instead of scraping the picture.
  // The page's colours are the picture's, so a change of them draws it again:
  // the theme arrives as a stylesheet the host rewrites, and a frame that draws
  // in place gets an event for the same change.
  useEffect(() => {
    const again = () => {
      // Only a colour that actually changed is worth a commit: the head is
      // watched, and a re-render must not be what keeps it firing.
      const next = readTokens()
      if (JSON.stringify(next) === JSON.stringify(tokens.current)) return
      tokens.current = next
      setInk((was) => was + 1)
    }
    const watching =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(again)
    watching?.observe(document.head, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    })
    window.addEventListener('theorem:theme', again)
    return () => {
      watching?.disconnect()
      window.removeEventListener('theorem:theme', again)
    }
  }, [])

  useEffect(() => {
    if (!boot.current) boot.current = Math.random().toString(36).slice(2)
    tokens.current = readTokens()
    publish({
      gdBoot: boot.current,
      gdStep: path.step,
      gdLoss: loss,
      gdW: `${at[0].toFixed(4)},${at[1].toFixed(4)}`,
      gdState: path.done ? 'done' : playing ? 'running' : 'paused',
      gdSelection: selection ?? undefined,
      gdEta: settings.eta,
      gdKappa: settings.kappa,
      gdBeta: settings.beta,
      gdRho: m.rho,
      gdVerdict: verdict.label,
    })
  })

  useEffect(() => {
    publish({ gdMode: 'mounted' })
    // Which revision is running, as the host knows it: what a browser check
    // records as the thing on screen, apart from any build receipt.
    void bridge()
      ?.artifacts?.source()
      .then((source) => publish({ gdSource: JSON.stringify(source) }))
      .catch(() => undefined)
    return () => publish({ gdMode: 'detached' })
  }, [])

  const paint = useCallback(
    (context: CanvasRenderingContext2D, size: StageSize) => {
      paints.current += 1
      // The page's colours now, not when the last event fired.
      tokens.current = readTokens()
      const map = mapper(size.width, size.height)
      const [ox, oy] = map.toScreen([0, 0])
      const [ux, uy] = map.toScreen([1, 0])
      const [vx, vy] = map.toScreen([0, 1])
      publish({
        gdPaints: paints.current,
        // What the picture was drawn with, measured through the mapping it
        // draws with: two CSS pixels per world unit on each axis, or a circle
        // of the bowl would be an ellipse (AP-06).
        gdScaleX: Math.hypot(ux - ox, uy - oy).toFixed(4),
        gdScaleY: Math.hypot(vx - ox, vy - oy).toFixed(4),
      })
      drawSurface(
        context,
        size,
        { settings, path, selection, tokens: tokens.current },
        anchors,
      )
    },
    [settings, selection, anchors, path],
  )

  // A press on the picture picks the iterate nearest it, in the same mapping
  // the picture was drawn with.
  const pick = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const map = mapper(box.width, box.height)
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    let best = -1
    let distance = 18
    path.points.forEach((point, index) => {
      const [px, py] = map.toScreen(point)
      const d = Math.hypot(px - x, py - y)
      if (d < distance) {
        distance = d
        best = index
      }
    })
    setSelection(best < 0 ? null : best)
    setAsked(null)
    if (best >= 0) setPlaying(false)
  }

  // The step in hand: the one picked, or the one the run stands on.
  const inHand = selection ?? path.step
  const from = path.points[inHand - 1]
  const to = path.points[inHand]
  const crossed =
    from !== undefined &&
    to !== undefined &&
    Math.sign(along(from, AXES.steep)) !== Math.sign(along(to, AXES.steep))
  const preset = presetOf(settings)
  const narrow = stage.width > 0 && stage.width < 560

  const ask = async () => {
    if (selection === null) return
    const context = contextFor(selection, path, settings)
    const text = `At step ${selection} on the steep axis: what happened here, and is this the zig-zag?`
    // The question goes with the state and the selection the person is looking
    // at; the page records which revision of this App asked it.
    await bridge()?.dossier?.ask(text, context)
    setAsked({ context: JSON.stringify(context) })
  }

  const panel = (
    <>
      <SegmentedControl
        label="Run"
        value={preset?.name ?? 'custom'}
        control="preset"
        onChange={(value) => {
          const chosen = PRESETS.find((each) => each.name === value)
          if (chosen) take(chosen)
        }}
      >
        {PRESETS.map((each) => (
          <SegmentedControlItem
            key={each.name}
            value={each.name}
            label={each.label}
          />
        ))}
      </SegmentedControl>
      <Slider
        label="Learning rate"
        control="eta"
        value={settings.eta}
        min={0.02}
        max={2.4}
        step={0.01}
        formatValue={(value) => value.toFixed(2)}
        onChange={(eta) => change({ eta })}
      />
      <Slider
        label="Condition number"
        control="kappa"
        value={settings.kappa}
        min={1}
        max={40}
        step={0.5}
        formatValue={(value) => value.toFixed(1)}
        onChange={(kappa) => change({ kappa })}
      />
      <Slider
        label="Momentum"
        control="beta"
        value={settings.beta}
        min={0}
        max={0.95}
        step={0.01}
        formatValue={(value) => value.toFixed(2)}
        onChange={(beta) => change({ beta })}
      />
      <DockRow>
        <Button
          label="Back a step"
          variant="ghost"
          size="sm"
          control="back"
          onClick={() => {
            setPlaying(false)
            setSelection((was) => Math.max(0, (was ?? path.step) - 1))
          }}
        />
        <Button
          label="On a step"
          variant="ghost"
          size="sm"
          control="forward"
          onClick={() => {
            setPlaying(false)
            const next = { ...path }
            advance(next, settings)
            setPath(next)
            setSelection(next.step)
          }}
        />
      </DockRow>
      <dl className="gd-readout" aria-label="The run now">
        <div>
          <dt>step</dt>
          <dd data-readout="step">{path.step}</dd>
        </div>
        <div>
          <dt>loss</dt>
          <dd data-readout="loss">{formatLoss(loss)}</dd>
        </div>
        <div>
          <dt>{m.momentum ? '\u03c1 (matrix)' : '\u03c1 (\u03b2 = 0)'}</dt>
          <dd data-readout="rho">{m.rho.toFixed(3)}</dd>
        </div>
        <div>
          <dt>steep × flat</dt>
          <dd data-readout="multipliers">
            {m.steep.toFixed(3)} × {m.flat.toFixed(3)}
          </dd>
        </div>
      </dl>
      <p className="gd-verdict" data-tone={verdict.tone} data-readout="verdict">
        {verdict.label}
      </p>
      <div className="gd-outline" role="group" aria-label="What this shows">
        <p>
          <b>The setup.</b> Near a minimum any smooth loss looks like L(w) = ½
          wᵀAw. The matrix A is the curvature: its eigenvectors are the bowl’s
          axes and its eigenvalues say how steep each one is. Here they are 1
          and 1/κ.
        </p>
        <p>
          <b>The step.</b> w ← w − η∇L(w), and since ∇L = Aw the error along
          axis i is multiplied by 1 − ηλᵢ every step. That one number is the
          story: the steep axis needs a small η, the flat one needs a large one.
        </p>
        <p>
          <b>{m.momentum ? 'The momentum.' : 'The zig-zag.'}</b>{' '}
          {m.momentum
            ? 'With momentum v \u2190 \u03b2v + \u2207L and w \u2190 w \u2212 \u03b7v, the error follows e(t+1) = (1 \u2212 \u03b7\u03bb + \u03b2)e(t) \u2212 \u03b2e(t\u22121). The factor shown is the update matrix’s own, not plain gradient descent’s.'
            : 'A multiplier between 0 and \u22121 means the error keeps its size but changes side every step: the path crosses the valley over and over instead of running along it.'}
        </p>
      </div>
    </>
  )

  return (
    <>
      <StageCanvas
        paint={paint}
        onPointerDown={pick}
        className="gd-picture"
        role="img"
        aria-label="Contour map of a quadratic loss, with the path gradient descent has taken across it. Select a point to ask about that step."
      />
      <AnnotationLayer anchors={anchors} className="gd-notes">
        {chart && (
          <KeepClear className="gd-inset">
            <LossInset path={path} />
          </KeepClear>
        )}
        <Annotation
          anchor="steep"
          subject="none"
          connector="leader"
          gap={26}
          priority={4}
        >
          <Label name="Steep axis" values={['\u03bb 1']} emphasis="quiet" />
        </Annotation>
        <Annotation
          anchor="flat"
          subject="none"
          connector="leader"
          gap={26}
          priority={3}
        >
          <Label
            name="Flat axis"
            values={[`\u03bb ${(1 / settings.kappa).toFixed(3)}`]}
            emphasis="quiet"
          />
        </Annotation>
        <Annotation
          anchor="minimum"
          subject="point"
          connector="line"
          gap={18}
          priority={6}
        >
          <Label
            name="The minimum"
            values={['L 0']}
            detail="Where the bowl bottoms out. Nothing to learn here; the path only passes near it."
          />
        </Annotation>
        {!narrow && (
          <Annotation
            anchor="start"
            subject="circle"
            connector="leader"
            gap={24}
            priority={8}
          >
            <Label
              name="Start"
              values={[`L ${formatLoss(path.losses[0] ?? 0)}`]}
              detail="One fixed starting point, so two runs can be compared."
            />
          </Annotation>
        )}
        <Annotation
          anchor="current"
          subject="circle"
          connector="leader"
          gap={30}
          priority={20}
        >
          <Label
            name={`Step ${path.step}`}
            values={[`L ${formatLoss(loss)}`]}
            emphasis="strong"
            detail={
              m.momentum
                ? 'The arrow is the negative gradient; with momentum on, the step taken is not that arrow.'
                : 'The arrow is the negative gradient, and the direction this step takes.'
            }
            onClick={() => setSelection(path.step)}
          />
        </Annotation>
        {selection !== null && selection > 0 && from && to && (
          <Annotation
            anchor="segment"
            subject="rect"
            connector="leader"
            gap={34}
            priority={30}
          >
            <Note
              title={
                crossed
                  ? 'This step crossed the valley'
                  : 'This step stayed on one side'
              }
              detail={`step ${selection}, in the \u03b7 ${settings.eta.toFixed(2)} run`}
              showDetail
              onClose={() => setSelection(null)}
            >
              <p data-readout="segment">
                The steep-axis error went from{' '}
                {along(from, AXES.steep).toFixed(3)} to{' '}
                {along(to, AXES.steep).toFixed(3)}.
              </p>
              <Button
                label={asked ? 'Asked about this step' : 'Ask about this step'}
                variant="secondary"
                size="sm"
                control="ask"
                onClick={() => void ask()}
              />
              {asked && (
                <p className="gd-asked" data-asked-context={asked.context}>
                  Asked, with this step, its selection and the run’s settings.
                </p>
              )}
            </Note>
          </Annotation>
        )}
      </AnnotationLayer>
      <Dock panel={panel} panelLabel="Parameters" corner="bottom-start">
        <Button
          label={playing ? 'Pause' : 'Play'}
          variant="primary"
          size="sm"
          control="play"
          onClick={() => {
            if (path.done) restart(settings)
            else setPlaying((was) => !was)
          }}
        />
        <Button
          label="Reset"
          variant="ghost"
          size="sm"
          control="reset"
          onClick={() => restart(settings)}
        />
        <ToggleButton
          label="Loss chart"
          size="sm"
          isPressed={chart}
          control="chart"
          onPressedChange={setChart}
        />
      </Dock>
    </>
  )
}

/** The loss at each step, as an inset the person asks for: a detail view, not the page. */
function LossInset({ path }: { path: Path }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const box = element.getBoundingClientRect()
    const dpr = globalThis.devicePixelRatio || 1
    element.width = Math.max(1, Math.round(box.width * dpr))
    element.height = Math.max(1, Math.round(box.height * dpr))
    const context = element.getContext('2d')
    if (!context) return
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawChart(
      context,
      { width: box.width, height: box.height },
      {
        path,
        tokens: readTokens(),
      },
    )
  })
  return (
    <div className="gd-chart">
      <canvas
        ref={canvas}
        aria-label="Loss at each iteration, on a logarithmic vertical axis."
      />
    </div>
  )
}

function GradientDescent() {
  return (
    <Stage aspect="16 / 9" narrowAspect="3 / 4" className="gd">
      <Scene />
    </Stage>
  )
}

createRoot(document.getElementById('root')!).render(
  <Theme>
    <GradientDescent />
  </Theme>,
)
