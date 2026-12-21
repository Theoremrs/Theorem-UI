// SOURCING: Isolated QuickJS WebAssembly execution for untrusted Customize bundle
// pure-function dry runs and contract evaluation (SPEC-THEOREM-BLOCK-SYSTEM-1.0 §2.2(4)).
// Uses quickjs-emscripten-core + sucrase (same audited WASM sandbox as formulas/engine.ts):
// zero host realm globals (no window, document, fetch, localStorage, or constructor escape),
// bounded WASM linear memory (32 MiB), bounded call stack (512 KiB), and hard deadline interrupt.
import { shouldInterruptAfterDeadline } from 'quickjs-emscripten-core'
import type { QuickJSWASMModule } from 'quickjs-emscripten-core'
import { transform } from 'sucrase'
import type { CustomizeArtifactBundle } from './contracts'
import type { ScopedReviewProjection } from './review-bridge'

export const BUNDLE_EVAL_DEFAULT_DEADLINE_MS = 1500
const BUNDLE_EVAL_MEMORY_LIMIT_BYTES = 32 * 1024 * 1024
const BUNDLE_EVAL_STACK_LIMIT_BYTES = 512 * 1024

export type PureBundleEvalResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: string }

export interface PureBundleEvalTask {
  readonly bundle: CustomizeArtifactBundle
  readonly projection: ScopedReviewProjection
  readonly settings: Readonly<Record<string, unknown>>
  readonly timeoutMs?: number
}

export function runQuickJsBundleExport(
  quickjs: QuickJSWASMModule,
  task: PureBundleEvalTask,
): PureBundleEvalResult {
  const { bundle, projection, settings } = task
  const timeoutMs = task.timeoutMs ?? BUNDLE_EVAL_DEFAULT_DEADLINE_MS
  const source = bundle.files[bundle.entryPoint] ?? ''
  if (!source.trim()) {
    return { ok: false, error: `Entry point "${bundle.entryPoint}" is empty.` }
  }
  const exportName = bundle.exportFunction ?? 'groupChanges'

  let compiled: string
  try {
    compiled = transform(source, {
      transforms: ['typescript', 'imports'],
      disableESTransforms: true,
    }).code
  } catch (err: unknown) {
    return {
      ok: false,
      error: `Syntax/transform error in "${bundle.entryPoint}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    }
  }

  const runtime = quickjs.newRuntime({
    memoryLimitBytes: BUNDLE_EVAL_MEMORY_LIMIT_BYTES,
    maxStackSizeBytes: BUNDLE_EVAL_STACK_LIMIT_BYTES,
    interruptHandler: shouldInterruptAfterDeadline(Date.now() + timeoutMs),
  })
  const context = runtime.newContext()

  const harnessScript = `(function () {
    "use strict";
    return function __runCustomizePure(rawPayload) {
      var payload = JSON.parse(rawPayload);
      var exports = {};
      var module = { exports: exports };
      (function (exports, module) {
        ${compiled}
      })(exports, module);
      var exported = module.exports || exports;
      var fn = exported[payload.exportName] || exports[payload.exportName] || exported.default || exports.default;
      if (typeof fn !== "function") {
        return JSON.stringify({
          ok: false,
          error: 'Bundle entry "' + payload.entryPoint + '" does not export callable function "' + payload.exportName + '".'
        });
      }
      var value = fn(payload.projection, payload.settings);
      if (value === undefined || value === null) {
        return JSON.stringify({
          ok: false,
          error: 'Exported function "' + payload.exportName + '" returned empty/null output (silent no-op rejected).'
        });
      }
      return JSON.stringify({ ok: true, value: value });
    };
  })()`

  try {
    const evalRunner = context.evalCode(harnessScript, bundle.entryPoint)
    if (evalRunner.error) {
      const errObj = context.dump(evalRunner.error) as { message?: string } | null
      evalRunner.error.dispose()
      const msg = errObj?.message ?? String(errObj)
      return {
        ok: false,
        error:
          msg === 'interrupted'
            ? `Bundle execution timed out after ${timeoutMs}ms.`
            : msg,
      }
    }
    const runnerFn = evalRunner.value
    const payloadStr = context.newString(
      JSON.stringify({
        entryPoint: bundle.entryPoint,
        exportName,
        projection,
        settings,
      }),
    )
    const callRes = context.callFunction(runnerFn, context.undefined, payloadStr)
    runnerFn.dispose()
    payloadStr.dispose()

    if (callRes.error) {
      const errObj = context.dump(callRes.error) as { message?: string } | null
      callRes.error.dispose()
      const msg = errObj?.message ?? String(errObj)
      return {
        ok: false,
        error:
          msg === 'interrupted'
            ? `Bundle execution timed out after ${timeoutMs}ms.`
            : msg,
      }
    }

    const jsonText = context.getString(callRes.value)
    callRes.value.dispose()
    return JSON.parse(jsonText) as PureBundleEvalResult
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    context.dispose()
    runtime.dispose()
  }
}
