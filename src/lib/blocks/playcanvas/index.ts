/**
 * Public entrypoint for `@theorem/playcanvas` — qualified PlayCanvas 2.24.3
 * retained scene engine and provider for Theorem's procedural artifact pipeline.
 */
export const PLAYCANVAS_PIN = Object.freeze({
  version: '2.24.3',
  license: 'MIT',
  upstreamRepository: 'https://github.com/playcanvas/engine',
  packages: {
    playcanvas: '2.24.3',
  },
})

export { PlayCanvasSceneProvider } from './provider'
export type {
  PlayCanvasBackendKind,
  PlayCanvasCameraInput,
  PlayCanvasColor,
  PlayCanvasDeviceCapabilities,
  PlayCanvasFrameReceipt,
  PlayCanvasInstanceBranchInput,
  PlayCanvasLossMode,
  PlayCanvasLossOutcome,
  PlayCanvasMeshBranchInput,
  PlayCanvasPickBinding,
  PlayCanvasPickResult,
  PlayCanvasProviderOptions,
  PlayCanvasResourceSnapshot,
  PlayCanvasSceneInput,
  PlayCanvasVec3,
} from './types'
