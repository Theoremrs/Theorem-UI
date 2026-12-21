// SOURCING: Headless QuickJS WebAssembly runner for Gate Reuse (BS-012, BS-013,
// BS-015, BS-016). Executes arbitrary post-freeze JS/TS functions over fresh data
// with zero host realm globals (`new Function` / `eval` / `window` / `document` /
// `WorkspaceRuntime.scm` / model access are completely absent), hard memory,
// call-stack, and deadline caps.
import releaseSync from '@jitl/quickjs-wasmfile-release-sync'
import {
  newQuickJSWASMModuleFromVariant,
  shouldInterruptAfterDeadline,
} from 'quickjs-emscripten-core'
import type { QuickJSWASMModule } from 'quickjs-emscripten-core'
import { transform } from 'sucrase'
import type { LimitKind } from './types'

export const REUSE_DEFAULT_TIMEOUT_MS = 1500
export const REUSE_DEFAULT_MEMORY_LIMIT_BYTES = 32 * 1024 * 1024
export const REUSE_DEFAULT_STACK_LIMIT_BYTES = 512 * 1024

let sharedQuickJsPromise: Promise<QuickJSWASMModule> | null = null

export function getReuseQuickJs(): Promise<QuickJSWASMModule> {
  sharedQuickJsPromise ??= newQuickJSWASMModuleFromVariant(releaseSync)
  return sharedQuickJsPromise
}

export interface QuickJsExecOptions {
  readonly timeoutMs?: number
  readonly memoryLimitBytes?: number
  readonly maxStackSizeBytes?: number
}

export type QuickJsRunResult =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false
      readonly error: string
      readonly limitKind?: LimitKind
    }

export interface QuickJsInspectExportsResult {
  readonly ok: boolean
  readonly exports: ReadonlyArray<string>
  readonly callableExports: ReadonlyArray<string>
  readonly error?: string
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
): { ok: true; compiledFiles: Record<string, string> } | { ok: false; error: string } {
  const entrySource = files[entryPoint]
  if (typeof entrySource !== 'string' || !entrySource.trim()) {
    return { ok: false, error: `Entry point "${entryPoint}" is missing or empty.` }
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
function buildQuickJsLoaderScript(compiledFiles: Record<string, string>): string {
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
      inspect: function(entryPoint) {
        var exported = __require(entryPoint, entryPoint);
        var keys = [];
        var callables = [];
        if (typeof exported === "function") {
          keys.push("default");
          callables.push("default");
        } else if (exported && typeof exported === "object") {
          var ownKeys = Object.keys(exported);
          for (var i = 0; i < ownKeys.length; i++) {
            var k = ownKeys[i];
            if (k === "__esModule") continue;
            keys.push(k);
            if (typeof exported[k] === "function") callables.push(k);
          }
        }
        return JSON.stringify({ ok: true, exports: keys, callableExports: callables });
      },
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
          return JSON.stringify({
            ok: false,
            error: 'Entry "' + payload.entryPoint + '" does not export callable function "' + String(payload.exportName || "default") + '".'
          });
        }
        var result = fn(payload.input, payload.settings, payload.state);
        return JSON.stringify({ ok: true, value: result === undefined ? null : result });
      }
    };
  })()`
}

/**
 * Loads `files` at `entryPoint` inside a fresh QuickJS WASM sandbox and returns the
 * actual runtime exports and verified callable function names (never trusting metadata).
 */
export async function inspectQuickJsModuleExports(
  files: Readonly<Record<string, string>>,
  entryPoint: string,
  options: QuickJsExecOptions = {},
): Promise<QuickJsInspectExportsResult> {
  const compiled = compileModuleFiles(files, entryPoint)
  if (!compiled.ok) {
    return { ok: false, exports: [], callableExports: [], error: compiled.error }
  }
  const timeoutMs = options.timeoutMs ?? REUSE_DEFAULT_TIMEOUT_MS
  const quickjs = await getReuseQuickJs()
  const runtime = quickjs.newRuntime({
    memoryLimitBytes: options.memoryLimitBytes ?? REUSE_DEFAULT_MEMORY_LIMIT_BYTES,
    maxStackSizeBytes: options.maxStackSizeBytes ?? REUSE_DEFAULT_STACK_LIMIT_BYTES,
    interruptHandler: shouldInterruptAfterDeadline(Date.now() + timeoutMs),
  })
  const context = runtime.newContext()
  try {
    const loader = context.evalCode(
      buildQuickJsLoaderScript(compiled.compiledFiles),
      entryPoint,
    )
    if (loader.error) {
      const errObj = context.dump(loader.error) as { message?: string } | null
      loader.error.dispose()
      const classified = classifyQuickJsError(
        errObj?.message ?? String(errObj),
        timeoutMs,
      )
      return {
        ok: false,
        exports: [],
        callableExports: [],
        error: classified.message,
        ...(classified.limitKind ? { limitKind: classified.limitKind } : {}),
      }
    }
    const apiHandle = loader.value
    const inspectHandle = context.getProp(apiHandle, 'inspect')
    const entryArg = context.newString(entryPoint)
    const callRes = context.callFunction(inspectHandle, apiHandle, entryArg)
    entryArg.dispose()
    inspectHandle.dispose()
    apiHandle.dispose()

    if (callRes.error) {
      const errObj = context.dump(callRes.error) as { message?: string } | null
      callRes.error.dispose()
      const classified = classifyQuickJsError(
        errObj?.message ?? String(errObj),
        timeoutMs,
      )
      return {
        ok: false,
        exports: [],
        callableExports: [],
        error: classified.message,
        ...(classified.limitKind ? { limitKind: classified.limitKind } : {}),
      }
    }
    const rawJson = context.getString(callRes.value)
    callRes.value.dispose()
    return JSON.parse(rawJson) as QuickJsInspectExportsResult
  } catch (err: unknown) {
    const classified = classifyQuickJsError(
      err instanceof Error ? err.message : String(err),
      timeoutMs,
    )
    return {
      ok: false,
      exports: [],
      callableExports: [],
      error: classified.message,
      ...(classified.limitKind ? { limitKind: classified.limitKind } : {}),
    }
  } finally {
    context.dispose()
    runtime.dispose()
  }
}

/**
 * Executes a single exported JS/TS function headlessly inside QuickJS WASM.
 * Pure, deterministic, isolated, and completely independent of Review, DOM, or LLMs.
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
  const quickjs = await getReuseQuickJs()
  const runtime = quickjs.newRuntime({
    memoryLimitBytes:
      input.options?.memoryLimitBytes ?? REUSE_DEFAULT_MEMORY_LIMIT_BYTES,
    maxStackSizeBytes:
      input.options?.maxStackSizeBytes ?? REUSE_DEFAULT_STACK_LIMIT_BYTES,
    interruptHandler: shouldInterruptAfterDeadline(Date.now() + timeoutMs),
  })
  const context = runtime.newContext()
  try {
    const loader = context.evalCode(
      buildQuickJsLoaderScript(compiled.compiledFiles),
      input.entryPoint,
    )
    if (loader.error) {
      const errObj = context.dump(loader.error) as { message?: string } | null
      loader.error.dispose()
      const classified = classifyQuickJsError(
        errObj?.message ?? String(errObj),
        timeoutMs,
      )
      return {
        ok: false,
        error: classified.message,
        ...(classified.limitKind ? { limitKind: classified.limitKind } : {}),
      }
    }
    const apiHandle = loader.value
    const invokeHandle = context.getProp(apiHandle, 'invoke')
    const payloadStr = context.newString(
      JSON.stringify({
        entryPoint: input.entryPoint,
        exportName: input.exportName,
        input: input.arg,
        settings: input.settings ?? {},
        state: input.state ?? null,
      }),
    )
    const callRes = context.callFunction(invokeHandle, apiHandle, payloadStr)
    payloadStr.dispose()
    invokeHandle.dispose()
    apiHandle.dispose()

    if (callRes.error) {
      const errObj = context.dump(callRes.error) as { message?: string } | null
      callRes.error.dispose()
      const classified = classifyQuickJsError(
        errObj?.message ?? String(errObj),
        timeoutMs,
      )
      return {
        ok: false,
        error: classified.message,
        ...(classified.limitKind ? { limitKind: classified.limitKind } : {}),
      }
    }
    const rawJson = context.getString(callRes.value)
    callRes.value.dispose()
    return JSON.parse(rawJson) as QuickJsRunResult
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
    context.dispose()
    runtime.dispose()
  }
}
