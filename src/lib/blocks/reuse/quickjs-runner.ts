// SOURCING: Headless QuickJS WebAssembly runner for Gate Reuse (BS-012, BS-013,
// BS-015, BS-016). Executes arbitrary post-freeze JS/TS functions over fresh data
// with zero host realm globals (`new Function` / `eval` / `window` / `document` /
// `WorkspaceRuntime.scm` / model access are completely absent), hard memory,
// call-stack, and deadline caps.
import releaseSync from '@jitl/quickjs-wasmfile-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  Scope,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten-core'
import type { QuickJSHandle, QuickJSWASMModule } from 'quickjs-emscripten-core'
import { transform } from 'sucrase'
import type { LimitKind } from './types'

export const REUSE_DEFAULT_TIMEOUT_MS = 1500
export const REUSE_DEFAULT_MEMORY_LIMIT_BYTES = 32 * 1024 * 1024
export const REUSE_DEFAULT_STACK_LIMIT_BYTES = 512 * 1024

let sharedQuickJsPromise: Promise<QuickJSWASMModule> | null = null

/** `wasmLocation` is where a Vite build serves the .wasm; Bun finds its own. */
export function getReuseQuickJs(
  wasmLocation?: string,
): Promise<QuickJSWASMModule> {
  sharedQuickJsPromise ??= newQuickJSWASMModuleFromVariant(
    wasmLocation ? newVariant(releaseSync, { wasmLocation }) : releaseSync,
  )
  return sharedQuickJsPromise
}

export interface QuickJsExecOptions {
  readonly timeoutMs?: number
  readonly memoryLimitBytes?: number
  readonly maxStackSizeBytes?: number
  readonly wasmLocation?: string
}

export type QuickJsRunResult =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false
      readonly error: string
      readonly limitKind?: LimitKind
    }

function classifyQuickJsError(
  rawMessage: string,
  timeoutMs: number,
): { message: string; limitKind?: LimitKind } {
  const lower = rawMessage.toLowerCase()
  if (rawMessage === 'interrupted' || lower.includes('interrupted')) {
    return {
      message: `QuickJS execution exceeded timeout limit of ${timeoutMs}ms.`,
      limitKind: 'timeout',
    }
  }
  if (lower.includes('out of memory') || lower.includes('memory')) {
    return {
      message: `QuickJS execution exceeded memory limit: ${rawMessage}`,
      limitKind: 'memory',
    }
  }
  if (
    lower.includes('stack overflow') ||
    lower.includes('maximum call stack') ||
    lower.includes('recursion')
  ) {
    return {
      message: `QuickJS execution exceeded call stack / recursion limit: ${rawMessage}`,
      limitKind: 'recursion',
    }
  }
  return { message: rawMessage }
}

function compileModuleFiles(
  files: Readonly<Record<string, string>>,
  entryPoint: string,
):
  | { ok: true; compiledFiles: Record<string, string> }
  | { ok: false; error: string } {
  const entrySource = files[entryPoint]
  if (typeof entrySource !== 'string' || !entrySource.trim()) {
    return {
      ok: false,
      error: `Entry point "${entryPoint}" is missing or empty.`,
    }
  }
  const compiledFiles: Record<string, string> = {}
  for (const [path, source] of Object.entries(files)) {
    if (!/\.(?:[cm]?js|ts|tsx|jsx)$/i.test(path) && path !== entryPoint) {
      continue
    }
    try {
      compiledFiles[path] = transform(source, {
        transforms: ['typescript', 'jsx', 'imports'],
        disableESTransforms: true,
      }).code
    } catch (err: unknown) {
      return {
        ok: false,
        error: `Syntax/transform error in "${path}": ${
          err instanceof Error ? err.message : String(err)
        }`,
      }
    }
  }
  return { ok: true, compiledFiles }
}

/**
 * Builds a self-contained CommonJS module loader inside QuickJS WASM that supports
 * relative `require('./helper')` between submitted project files while exposing
 * ZERO host globals or Node built-ins.
 */
function buildQuickJsLoaderScript(
  compiledFiles: Record<string, string>,
): string {
  const moduleFactories = Object.entries(compiledFiles)
    .map(
      ([filePath, code]) =>
        `${JSON.stringify(filePath)}: function(exports, require, module) {\n${code}\n}`,
    )
    .join(',\n')

  return `(function () {
    "use strict";
    var __modules = {\n${moduleFactories}\n};
    var __cache = Object.create(null);

    function __resolve(fromPath, request) {
      if (!request || typeof request !== "string") return null;
      if (__modules[request]) return request;
      var baseParts = fromPath.split("/");
      baseParts.pop();
      var reqParts = request.split("/");
      for (var i = 0; i < reqParts.length; i++) {
        var seg = reqParts[i];
        if (!seg || seg === ".") continue;
        if (seg === "..") {
          if (baseParts.length > 0) baseParts.pop();
        } else {
          baseParts.push(seg);
        }
      }
      var base = baseParts.join("/");
      var candidates = [base, base + ".js", base + ".ts", base + ".mjs", base + "/index.js", base + "/index.ts"];
      for (var j = 0; j < candidates.length; j++) {
        if (__modules[candidates[j]]) return candidates[j];
      }
      return null;
    }

    function __require(fromPath, request) {
      var resolved = __resolve(fromPath, request);
      if (!resolved) {
        throw new Error('Cannot resolve module "' + request + '" from "' + fromPath + '" (only admitted project files are available).');
      }
      if (__cache[resolved]) return __cache[resolved].exports;
      var mod = { exports: {} };
      __cache[resolved] = mod;
      __modules[resolved](mod.exports, function(nextReq) { return __require(resolved, nextReq); }, mod);
      return mod.exports;
    }

    return {
      invoke: function(rawPayload) {
        var payload = JSON.parse(rawPayload);
        var exported = __require(payload.entryPoint, payload.entryPoint);
        var fn = null;
        if (typeof exported === "function" && (!payload.exportName || payload.exportName === "default")) {
          fn = exported;
        } else if (exported && typeof exported === "object") {
          if (payload.exportName && typeof exported[payload.exportName] === "function") {
            fn = exported[payload.exportName];
          } else if (!payload.exportName && typeof exported.default === "function") {
            fn = exported.default;
          }
        }
        if (typeof fn !== "function") {
          throw new Error('Entry "' + payload.entryPoint + '" does not export callable function "' + String(payload.exportName || "default") + '".');
        }
        return fn(payload.input, payload.settings, payload.state);
      },
      serialize: function(value) {
        var text = JSON.stringify(value);
        return text === undefined ? "null" : text;
      }
    };
  })()`
}

/**
 * Calls one exported function in a fresh QuickJS context with no host globals.
 * An async export is awaited inside the sandbox: a rejection, or a promise
 * nothing left in the sandbox can settle, is a failure.
 */
export async function executeQuickJsFunction(input: {
  readonly files: Readonly<Record<string, string>>
  readonly entryPoint: string
  readonly exportName: string
  readonly arg: unknown
  readonly settings?: Readonly<Record<string, unknown>>
  readonly state?: unknown
  readonly options?: QuickJsExecOptions
}): Promise<QuickJsRunResult> {
  const compiled = compileModuleFiles(input.files, input.entryPoint)
  if (!compiled.ok) {
    return { ok: false, error: compiled.error }
  }
  const timeoutMs = input.options?.timeoutMs ?? REUSE_DEFAULT_TIMEOUT_MS
  const quickjs = await getReuseQuickJs(input.options?.wasmLocation)
  const runtime = quickjs.newRuntime({
    memoryLimitBytes:
      input.options?.memoryLimitBytes ?? REUSE_DEFAULT_MEMORY_LIMIT_BYTES,
    maxStackSizeBytes:
      input.options?.maxStackSizeBytes ?? REUSE_DEFAULT_STACK_LIMIT_BYTES,
    interruptHandler: shouldInterruptAfterDeadline(Date.now() + timeoutMs),
  })
  const context = runtime.newContext()
  const scope = new Scope()
  const failed = (handle: QuickJSHandle): QuickJsRunResult => {
    const dumped = context.dump(handle) as { message?: string } | string | null
    const classified = classifyQuickJsError(
      typeof dumped === 'object' && dumped?.message
        ? dumped.message
        : String(dumped),
      timeoutMs,
    )
    return {
      ok: false,
      error: classified.message,
      ...(classified.limitKind ? { limitKind: classified.limitKind } : {}),
    }
  }
  try {
    const loader = context.evalCode(
      buildQuickJsLoaderScript(compiled.compiledFiles),
      input.entryPoint,
    )
    if (loader.error) return failed(scope.manage(loader.error))
    const api = scope.manage(loader.value)
    const payload = scope.manage(
      context.newString(
        JSON.stringify({
          entryPoint: input.entryPoint,
          exportName: input.exportName,
          input: input.arg,
          settings: input.settings ?? {},
          state: input.state ?? null,
        }),
      ),
    )
    const called = context.callFunction(
      scope.manage(context.getProp(api, 'invoke')),
      api,
      payload,
    )
    if (called.error) return failed(scope.manage(called.error))
    const returned = scope.manage(called.value)
    let state = context.getPromiseState(returned)
    while (state.type === 'pending') {
      const jobs = runtime.executePendingJobs()
      if (jobs.error) return failed(scope.manage(jobs.error))
      state = context.getPromiseState(returned)
      if (jobs.value === 0 && state.type === 'pending')
        return {
          ok: false,
          error: 'The function returned a promise that never settles.',
        }
    }
    if (state.type === 'rejected') return failed(scope.manage(state.error))
    const value =
      state.value === returned ? returned : scope.manage(state.value)
    const text = context.callFunction(
      scope.manage(context.getProp(api, 'serialize')),
      api,
      value,
    )
    if (text.error) return failed(scope.manage(text.error))
    return {
      ok: true,
      value: JSON.parse(context.getString(scope.manage(text.value))) as unknown,
    }
  } catch (err: unknown) {
    const classified = classifyQuickJsError(
      err instanceof Error ? err.message : String(err),
      timeoutMs,
    )
    return {
      ok: false,
      error: classified.message,
      ...(classified.limitKind ? { limitKind: classified.limitKind } : {}),
    }
  } finally {
    scope.dispose()
    context.dispose()
    runtime.dispose()
  }
}
