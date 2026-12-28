// SOURCING: Dedicated Web Worker running QuickJS WASM off the main UI thread
// so a hostile or infinite-looping candidate variant can never stall host keyboard recovery.
import releaseSync from '@jitl/quickjs-wasmfile-release-sync'
import wasmLocation from '@jitl/quickjs-wasmfile-release-sync/wasm?url'
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
} from 'quickjs-emscripten-core'
import { rpcOver, serve } from '../blocks/sandbox/protocol'
import { runQuickJsBundleExport } from './quickjs-sandbox'
import type {
  PureBundleEvalResult,
  PureBundleEvalTask,
} from './quickjs-sandbox'

export interface CustomizeEvalWorkerMethods {
  'customize.evalPure': {
    params: { task: PureBundleEvalTask }
    result: PureBundleEvalResult
  }
}

const quickjs = newQuickJSWASMModuleFromVariant(
  newVariant(releaseSync, { wasmLocation }),
)

serve<CustomizeEvalWorkerMethods, 'customize.evalPure'>(
  rpcOver(self),
  'customize.evalPure',
  async ({ task }) => runQuickJsBundleExport(await quickjs, task),
)
