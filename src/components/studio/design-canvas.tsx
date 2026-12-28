// SOURCING: OP Studio's portable editor in a frame of its own (lib/studio/canvas-frame.ts)
// beside this app's editing session (lib/studio/canvas.ts). It is drawn over the graph,
// which stays mounted under it. The bar is the app's, so leaving, applying and recovering
// do not depend on the editor.
import { useTheme } from 'next-themes'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from 'zustand'
import { Button } from '@/components/ui/button'
import { createCanvas } from '@/lib/studio/canvas'
import type { Canvas, OpenCanvas } from '@/lib/studio/canvas'
import { canvasFiles, canvasStaged } from '@/lib/studio/canvas-files'
import { openCanvasFrame } from '@/lib/studio/canvas-frame'
import type { Session } from '@/lib/studio/session'
import { useCanvasSlot } from '@/lib/studio/slot'

export default function DesignCanvas({
  session,
  title,
  chosen,
  onChoose,
  onClose,
}: {
  session: Session
  title: string
  chosen?: string
  onChoose: (layer: string | undefined) => void
  onClose: () => void
}) {
  const slot = useCanvasSlot((s) => s.slot)
  useEffect(() => {
    if (!slot || !canvasStaged) return
    useCanvasSlot.setState({ covered: true })
    return () => useCanvasSlot.setState({ covered: false })
  }, [slot])
  if (!canvasStaged)
    return (
      <p role="alert" className="px-3 pb-3 text-xs text-ink-muted">
        This build does not have the design canvas. Everything here can still be changed below.
      </p>
    )
  if (!slot) return null
  return createPortal(
    <Editor session={session} title={title} chosen={chosen} onChoose={onChoose} onClose={onClose} />,
    slot,
  )
}

function Editor({
  session,
  title,
  chosen,
  onChoose,
  onClose,
}: {
  session: Session
  title: string
  chosen?: string
  onChoose: (layer: string | undefined) => void
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const [canvas, setCanvas] = useState<Canvas>()
  useEffect(() => {
    const stage = box.current!
    const open: OpenCanvas = async (on, leaving) => {
      const files = await canvasFiles()
      leaving.throwIfAborted()
      return openCanvasFrame(stage, files, on, leaving)
    }
    const made = createCanvas(session, open, () => back.current?.focus())
    setCanvas(made)
    void made.begin()
    return () => void made.close()
  }, [session])
  return (
    <section
      aria-label={`Design canvas for ${title}`}
      data-slot="design-canvas"
      className="absolute inset-0 z-20 flex flex-col bg-background"
    >
      {canvas && <Bar canvas={canvas} back={back} onClose={onClose} chosen={chosen} onChoose={onChoose} />}
      <Stage canvas={canvas} box={box} />
    </section>
  )
}

/** Where the editor's frame is put. One that stopped is still seen, and plainly set aside. */
function Stage({ canvas, box }: { canvas?: Canvas; box: React.RefObject<HTMLDivElement | null> }) {
  const [gone, setGone] = useState(false)
  useEffect(() => canvas?.store.subscribe(({ status }) => setGone(status === 'gone')), [canvas])
  return <div ref={box} inert={gone} className="min-h-0 flex-1 inert:opacity-40 inert:grayscale" />
}

function Bar({
  canvas,
  back,
  chosen,
  onChoose,
  onClose,
}: {
  canvas: Canvas
  back: React.RefObject<HTMLButtonElement | null>
  chosen?: string
  onChoose: (layer: string | undefined) => void
  onClose: () => void
}) {
  const { status, dirty, recovered, behind, problem, kept, selection } = useStore(canvas.store)
  const { resolvedTheme } = useTheme()
  const ready = status === 'ready'
  useEffect(() => {
    if (ready) void canvas.dark(resolvedTheme === 'dark')
  }, [canvas, ready, resolvedTheme])

  // One choice, made on either side. What each side last said is not said back to it.
  const heard = useRef<string>(undefined)
  const first = selection.length === 1 ? selection[0] : undefined
  useEffect(() => {
    if (!ready || first === heard.current) return
    heard.current = first
    if (first) onChoose(first)
  }, [ready, first, onChoose])
  useEffect(() => {
    if (!ready || !chosen || chosen === heard.current) return
    heard.current = chosen
    void canvas.choose([chosen])
  }, [canvas, ready, chosen])

  const says =
    status === 'opening'
      ? 'Opening the canvas…'
      : status === 'gone'
        ? 'The canvas stopped. What you drew is kept.'
        : behind
          ? 'The design was changed outside the canvas.'
          : problem
            ? problem
            : recovered && dirty
              ? 'Your unapplied work is back.'
              : dirty
                ? 'Not applied yet'
                : 'Everything is applied'
  return (
    <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-separator px-3 py-1.5 pe-12">
      <p
        role={status === 'gone' || problem || behind ? 'alert' : 'status'}
        // The editor's own words, for whoever looks into why; they are not a person's to act on.
        data-why={status === 'gone' ? problem : undefined}
        className="min-w-32 flex-1 text-xs text-ink-muted"
      >
        {says}
        {!kept && ' This device could not keep a copy, so apply before you close it.'}
      </p>
      {status === 'gone' ? (
        <Button size="sm" onClick={() => void canvas.begin()}>
          Open it again
        </Button>
      ) : (
        <>
          <Button size="sm" variant="ghost" disabled={!ready} onClick={() => void canvas.fit()}>
            Fit
          </Button>
          {behind && (
            <Button size="sm" variant="ghost" onClick={() => void canvas.takeSession()}>
              Show the other version
            </Button>
          )}
          <Button size="sm" disabled={!ready || !dirty} onClick={() => void canvas.apply()}>
            {behind ? 'Use the canvas’s' : 'Apply'}
          </Button>
        </>
      )}
      <Button ref={back} size="sm" variant="ghost" onClick={onClose}>
        Close canvas
      </Button>
    </div>
  )
}
