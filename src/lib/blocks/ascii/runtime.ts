// SOURCING: pinned textmode.js@0.18.2 (MIT).
// Host Vite/Bun builds import `textmode.js` from node_modules (exact 0.18.2);
// App sandbox builds receive an equivalent `runtime.ts` re-exporting from the
// pinned `textmode-0.18.2.esm.js` closure via `app-library-sources.ts`.
import { textmode as rawTextmode } from 'textmode.js'

export interface TextmodeOptions {
  canvas?: HTMLCanvasElement
  width?: number
  height?: number
  fontSize?: number
  pixelDensity?: number
  overlay?: boolean
  [key: string]: unknown
}

export interface TextmodeTexture {
  conversionMode(mode: string): TextmodeTexture
  characters(ramp: string): TextmodeTexture
  charColorMode(mode: string): TextmodeTexture
  cellColorMode(mode: string): TextmodeTexture
  charColor(r: number, g: number, b: number, a?: number): TextmodeTexture
  cellColor(r: number, g: number, b: number, a?: number): TextmodeTexture
  background(r: number, g: number, b: number, a?: number): TextmodeTexture
  invert(flag: boolean): TextmodeTexture
  flipY(flag: boolean): TextmodeTexture
  dispose(): void
}

export interface Textmodifier {
  readonly grid: {
    readonly cols: number
    readonly rows: number
    readonly cellWidth: number
    readonly cellHeight: number
    readonly offsetX?: number
    readonly offsetY?: number
    readonly width?: number
    readonly height?: number
  }
  readonly fontSize: number
  readonly isDisposed?: boolean
  setup(cb: () => void): void
  draw(cb: () => void): void
  noLoop(): void
  redraw(count?: number): void
  pixelDensity(density?: number): number
  resizeCanvas(width: number, height: number): void
  background(r: number, g: number, b: number, a?: number): void
  clear(): void
  image(tex: TextmodeTexture, w?: number, h?: number): void
  createTexture(source: HTMLCanvasElement): TextmodeTexture
  char(ch: string): void
  charColor(r: number, g: number, b: number, a?: number): void
  cellColor(r: number, g: number, b: number, a?: number): void
  push(): void
  pop(): void
  translate(x: number, y: number): void
  point(): void
  rect(w: number, h: number): void
  destroy(): void
}

export interface TextmodeFactory {
  create(options?: TextmodeOptions): Textmodifier
}

export const textmode: TextmodeFactory = rawTextmode as unknown as TextmodeFactory
