// SOURCING: bun:test over the real ProceduralPlayCanvasRenderer.prototype.pickAt, called on a stand-in that holds only the fields pickAt reads (no WebGL device in the test DOM). The PlayCanvas provider and the textmode ASCII renderer it routes to are the stand-in's recorded calls.
import { expect, test } from 'bun:test'
import { ProceduralPlayCanvasRenderer } from './playcanvas-renderer'

type Routed = { to: 'shaded' | 'ascii'; x: number; y: number; token?: string }

function standIn(presentationMode: string, lastEffectiveMode: string) {
  const routed: Routed[] = []
  const renderer = {
    disposed: false,
    presentationMode,
    lastEffectiveMode,
    playcanvas: {
      pickAt: async (x: number, y: number, binding?: { sourceFrameToken: string }) => {
        routed.push({ to: binding ? 'ascii' : 'shaded', x, y, token: binding?.sourceFrameToken })
        return { status: 'hit', pickedId: 'relief', binding: binding ?? { sourceFrameToken: 'pc-frame:7' } }
      },
    },
    asciiRenderer: {
      isReady: true,
      // Before its first frame the ASCII view's binding names no drawn frame.
      mapDisplayToSource: (x: number, y: number) => ({ sourceX: x * 2, sourceY: y * 2, binding: { sourceFrameToken: 'init' } }),
    },
  }
  return { renderer, routed }
}

const pickAt = ProceduralPlayCanvasRenderer.prototype.pickAt

test('while the ASCII view is not drawn yet, a pick reads the shaded picture the person sees', async () => {
  const { renderer, routed } = standIn('raster-ascii', 'shaded')
  const hit = await pickAt.call(renderer as unknown as ProceduralPlayCanvasRenderer, 10, 20)
  expect(routed).toEqual([{ to: 'shaded', x: 10, y: 20, token: undefined }])
  expect(hit?.binding.sourceFrameToken).toBe('pc-frame:7')
})

test('once the ASCII view is what is shown, a pick goes through its cells', async () => {
  const { renderer, routed } = standIn('raster-ascii', 'raster-ascii')
  await pickAt.call(renderer as unknown as ProceduralPlayCanvasRenderer, 10, 20)
  expect(routed).toEqual([{ to: 'ascii', x: 20, y: 40, token: 'init' }])
})
