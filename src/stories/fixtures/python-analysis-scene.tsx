// SOURCING: the presentation work's full-bleed surface (`@/lib/blocks/ui`) and
// the SDK's computation binding through this fixture's own artifact
// (`python-analysis.ts`). What is new here is the DISPLAY of a Python result: a
// figure the job saved, read back by reference and drawn as the whole stage, with
// the numbers it answered beside it — shown only while the result still binds
// what the model shows. A step of the run moves the model on, and the stage says
// so rather than drawing numbers about a model that no longer exists.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Dock, DockRow } from '@/lib/blocks/ui'
import { modelView } from '@/lib/blocks/sdk/adapters/contract'
import { Science } from '@/lib/blocks/sdk/science'
import type { AnalysisReceipt } from '@/lib/blocks/sdk/science'
import { appCompute } from '@/lib/theorem/app-compute'
import type { AppCompute } from '@/lib/theorem/app-compute'
import {
  PythonArtifact,
  RECEIPT_PARAM,
  analysisOf,
  bindingLine,
  environmentLine,
  receiptLink,
  receiptOf,
} from './python-analysis'
import type { AnalysisReading } from './python-analysis'
import type { RunningDescent } from './reference/descent-scene'

const STAGE_LABEL =
  'A scientific Python result: a figure, and the numbers it answered'

export interface PythonAnalysisSceneProps {
  scene: RunningDescent
  /** Theorem's computations to reach; the page's own by default. */
  compute?: AppCompute
  className?: string
}

/** One number, as the stage prints it: enough places to see it agree. */
const print = (values: ReadonlyArray<number>) =>
  values.map((value) => value.toPrecision(6)).join(', ')

/**
 * The scientific-Python artifact. The figure the job saved is the page; the
 * numbers float over its foot in the dock's own material. Nothing is drawn
 * before a result exists, and nothing is drawn about a model that moved on: the
 * receipt is kept, and what the stage shows is read from it again after every
 * change.
 */
export function PythonAnalysisScene({
  scene,
  compute,
  className,
}: PythonAnalysisSceneProps) {
  const { construction, run, id } = scene
  const view = useMemo(() => modelView(construction), [construction])
  // One interface per page: the analysis is submitted through it, and a result a
  // link carries is reopened through the same one.
  const interfaceOf = useMemo(() => compute ?? appCompute(), [compute])
  const artifact = useMemo(
    () =>
      new PythonArtifact(new Science({ compute: interfaceOf }), {
        compute: interfaceOf,
      }),
    [interfaceOf],
  )
  const [held, setHeld] = useState<AnalysisReceipt | undefined>()
  const [picture, setPicture] = useState<
    { url: string; bytes: number; width: number } | undefined
  >(undefined)
  // A page opened with a result in its address did not make it: what it carries
  // is read once, at the first render, and the stage starts busy because of it.
  const [opening] = useState(() => receiptOf(window.location.search))
  const [busy, setBusy] = useState(() => Boolean(opening))
  const [problem, setProblem] = useState('')
  // Every change the model reports, counted: a step is an intervention, which
  // moves the object's own revision without moving the construction's, so what
  // is counted is the news, not one number that may not have changed.
  const [changes, setChanges] = useState(0)
  useEffect(
    () => construction.subscribe(() => setChanges((seen) => seen + 1)),
    [construction],
  )
  const held_url = useRef<string | undefined>(undefined)
  useEffect(
    () => () => {
      if (held_url.current) URL.revokeObjectURL(held_url.current)
    },
    [],
  )

  /** What the stage may show of the result it was given, read again now. */
  const reading: AnalysisReading | undefined = useMemo(
    () => (held ? analysisOf(held, view) : undefined),
    // `changes` is what makes the re-read happen: the view is the live model.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [held, view, changes],
  )

  /** The figure's own bytes, as a blob the <img> can draw. */
  const draw = useCallback((bytes: Uint8Array, mediaType: string) => {
    if (held_url.current) URL.revokeObjectURL(held_url.current)
    const url = URL.createObjectURL(
      new Blob([bytes as unknown as BlobPart], { type: mediaType }),
    )
    held_url.current = url
    setPicture({ url, bytes: bytes.length, width: 0 })
  }, [])

  const analyse = useCallback(async () => {
    setBusy(true)
    setProblem('')
    try {
      const answer = await artifact.analyse(view, { object: id, run: run.run })
      const receipt = artifact.retained().at(-1)
      if (receipt) setHeld(receipt)
      if (answer.figure) {
        const drawn = await artifact.picture(answer)
        draw(drawn.bytes, drawn.mediaType)
      }
      if (!answer.shown) setProblem(answer.why ?? '')
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(false)
    }
  }, [artifact, draw, id, run, view])

  // A result this page was opened with is read back by its job's id, its figure
  // by reference; nothing is submitted.
  useEffect(() => {
    if (!opening) return
    let live = true
    void artifact
      .reopen(opening, view)
      .then(({ reading: opened, figure }) => {
        if (!live) return
        setHeld(artifact.retained().at(-1) ?? opening)
        if (figure) draw(figure.bytes, figure.mediaType)
        if (!opened.shown) setProblem(opened.why ?? '')
      })
      .catch((error: unknown) => {
        if (live)
          setProblem(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        if (live) setBusy(false)
      })
    return () => {
      live = false
    }
  }, [opening, artifact, draw, view])

  /** One step of the run: the model moves on, and the result stops binding it. */
  const step = useCallback(async () => {
    setProblem('')
    try {
      await run.advance(construction, { id })
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error))
    }
  }, [construction, id, run])

  const shown = reading?.shown === true

  return (
    <div
      data-python-stage=""
      data-python-state={reading?.state ?? 'none'}
      data-python-shown={shown ? 'true' : 'false'}
      role="img"
      aria-label={STAGE_LABEL}
      className={['relative h-full w-full overflow-hidden bg-canvas', className]
        .filter(Boolean)
        .join(' ')}
    >
      {picture && shown ? (
        <img
          data-python-figure=""
          data-python-figure-bytes={picture.bytes}
          src={picture.url}
          alt="The bowl, both gradient-descent paths, and the minimum SciPy found"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-sm text-ink/60">
          {busy
            ? 'Running the analysis on the computation interface…'
            : problem ||
              reading?.why ||
              'No result yet. Run the analysis to check the model with NumPy and SciPy.'}
        </div>
      )}

      <Dock corner="top-start">
        <DockRow>
          <Button
            label={
              busy ? 'Analysing…' : held ? 'Analyse again' : 'Run analysis'
            }
            size="sm"
            variant={held ? undefined : 'primary'}
            control="run-analysis"
            isDisabled={busy}
            data-action="run-analysis"
            onClick={() => void analyse()}
          />
          <Button
            label="Step the model"
            size="sm"
            control="step-model"
            data-action="step-model"
            onClick={() => void step()}
          />
        </DockRow>
      </Dock>

      {reading && (
        <div
          data-python-result=""
          className="absolute bottom-36 left-4 z-10 max-w-[min(40rem,calc(100%-2rem))] rounded-md border border-white/10 bg-black/70 p-3 font-mono text-[11px] leading-relaxed text-white/90 shadow-lg backdrop-blur"
        >
          <div data-python-numbers="" className="space-y-0.5">
            {(reading.comparison ?? []).map((row) => (
              <div key={row.quantity} className="flex gap-2">
                <span
                  aria-hidden
                  className={row.agrees ? 'text-emerald-400' : 'text-rose-400'}
                >
                  {row.agrees ? '✓' : '✗'}
                </span>
                <span className="text-white/55">{row.quantity}</span>
                <span data-python-computed={row.quantity}>
                  {print(row.computed)}
                </span>
                <span className="text-white/40">
                  declared {print(row.declared)}
                </span>
              </div>
            ))}
          </div>
          <div data-python-binding="" className="mt-2 text-white/45">
            {bindingLine(reading.binding)}
          </div>
          {held && (
            <div data-python-environment="" className="text-white/45">
              {environmentLine(held)}
            </div>
          )}
          {held && shown && (
            <a
              data-python-link=""
              className="mt-2 inline-block text-sky-300 underline"
              href={`?${RECEIPT_PARAM}=${receiptLink(held)}`}
              target="_blank"
              rel="noreferrer"
            >
              open this result in a new page
            </a>
          )}
          {(problem || reading.why) && (
            <div data-python-why="" className="mt-1 text-amber-300">
              {reading.why ?? problem}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
