// SOURCING: none: a canvas the Stage keeps the right size, and a mapping for a
// picture that has a shape of its own. A canvas has two sizes: the CSS pixels it
// takes up, and the device pixels behind them. Writing the second by hand in
// every App is how pictures come out soft on a retina screen or stretched on a
// wide one, so the Stage's measured box and the page's device pixel ratio
// (dpr, from presentation.changed) are applied here, once, as one uniform
// scale: a circle of the picture stays a circle whatever shape the stage is
// (plan D6, AP-06).
import { useLayoutEffect, useRef } from 'react'
import type { CanvasHTMLAttributes } from 'react'
import { useStageSize } from './stage'
import type { StageSize } from './stage'

export interface StageCanvasProps extends Omit<
  CanvasHTMLAttributes<HTMLCanvasElement>,
  'width' | 'height'
> {
  /**
   * Draws the picture, in CSS pixels of the stage's box: the context already
   * maps one CSS pixel to one CSS pixel on both axes, so nothing drawn is
   * stretched, and it is drawn at device resolution. Called after each commit,
   * and never while the stage is hidden: an App that animates drives its own
   * loop on its own canvas, with `useStageSize` for the same box, ratio and
   * visibility.
   */
  paint: (context: CanvasRenderingContext2D, size: StageSize) => void
}

/** A canvas that fills its Stage at device resolution. */
export function StageCanvas({ paint, ...rest }: StageCanvasProps) {
  const size = useStageSize()
  const canvas = useRef<HTMLCanvasElement>(null)
  // Every commit: the App's state drew something, or the stage changed shape.
  useLayoutEffect(() => {
    const element = canvas.current
    if (!element) return
    const width = Math.max(1, Math.round(size.width * size.dpr))
    const height = Math.max(1, Math.round(size.height * size.dpr))
    // Sizing clears the picture, so size it only when it changed.
    if (element.width !== width) element.width = width
    if (element.height !== height) element.height = height
    // Nobody can see it: keep the frame for the App rather than draw into it.
    if (!size.visible || !size.width || !size.height) return
    const context = element.getContext('2d')
    if (!context) return
    // One device pixel per CSS pixel on both axes: the App's own transform is
    // the only one left to apply.
    context.setTransform(size.dpr, 0, 0, size.dpr, 0, 0)
    paint(context, size)
  })
  return <canvas ref={canvas} {...rest} />
}

/**
 * Where a picture of its own shape is drawn in a stage that is another shape:
 * one scale for both axes, centred, so what it draws is never stretched.
 * `ctx.translate(x, y)` then `ctx.scale(scale, scale)`, then the picture's own
 * units.
 */
export function fitPicture(
  picture: { width: number; height: number },
  room: { width: number; height: number },
): { scale: number; x: number; y: number } {
  const scale = Math.min(
    room.width / Math.max(1, picture.width),
    room.height / Math.max(1, picture.height),
  )
  return {
    scale,
    x: (room.width - picture.width * scale) / 2,
    y: (room.height - picture.height * scale) / 2,
  }
}
