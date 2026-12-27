// SOURCING: none. Deterministic browser/host capability probe for spatial 3D & Rerun
// playback (Spec §2, §8 #5, SD-06, AT-10, AT-14). Detects missing WebGL2/WebGPU (such as
// Platinum Servo http(s):// tabs) before booting @rerun-io/web-viewer so hosts fail closed
// cleanly with an explicit capability disclosure and scoped trace fallback.

export type SpatialCapabilityName = 'webgl2' | 'webgl' | 'webgpu'

export type SpatialHostCapabilities = {
  webgl2: boolean
  webgl: boolean
  webgpu: boolean
  /** True when the host can safely boot @rerun-io/web-viewer (requires webgl2 or webgpu). */
  rerunSupported: boolean
  /** Exact list of capabilities unavailable on this host. */
  unsupportedCapabilities: Array<SpatialCapabilityName>
  /** Human-readable explanation when Rerun playback must fall back. */
  reason?: string
  hostSummary: string
}

export type HostProbeEnvironment = {
  /** Override canvas creation for deterministic tests. */
  createCanvas?: () => {
    getContext?: (contextId: string) => unknown
  } | null
  /** Override navigator.gpu presence for deterministic tests. */
  hasWebGpu?: boolean
}

function tryContext(
  canvas: { getContext?: (contextId: string) => unknown } | null,
  contextId: string,
): boolean {
  if (!canvas || typeof canvas.getContext !== 'function') return false
  try {
    return Boolean(canvas.getContext(contextId))
  } catch {
    return false
  }
}

/**
 * Probe host graphics capabilities (`webgl2`, `webgl`, `webgpu`).
 * Deterministic and safe in SSR, Happy DOM, standard browsers, and Servo tabs.
 */
export function probeSpatialHostCapabilities(
  env?: HostProbeEnvironment,
): SpatialHostCapabilities {
  const createCanvas =
    env?.createCanvas ??
    (() =>
      typeof document !== 'undefined' && typeof document.createElement === 'function'
        ? document.createElement('canvas')
        : null)

  let canvas: { getContext?: (contextId: string) => unknown } | null = null
  try {
    canvas = createCanvas()
  } catch {
    canvas = null
  }

  const webgl2 = tryContext(canvas, 'webgl2')
  const webgl = webgl2 || tryContext(canvas, 'webgl') || tryContext(canvas, 'experimental-webgl')
  const webgpu =
    typeof env?.hasWebGpu === 'boolean'
      ? env.hasWebGpu
      : typeof navigator !== 'undefined' &&
        'gpu' in navigator &&
        Boolean((navigator as { gpu?: unknown }).gpu)

  const unsupportedCapabilities: Array<SpatialCapabilityName> = []
  if (!webgl2) unsupportedCapabilities.push('webgl2')
  if (!webgl) unsupportedCapabilities.push('webgl')
  if (!webgpu) unsupportedCapabilities.push('webgpu')

  const rerunSupported = webgl2 || webgpu
  const reason = rerunSupported
    ? undefined
    : `Interactive Rerun viewer requires WebGL2 or WebGPU (unavailable on this host: ${unsupportedCapabilities.join(', ')}). Showing scoped trace table, calibrated stills, residual summary, and source-span selection instead.`

  const hostSummary = rerunSupported
    ? `Supported (${[webgl2 ? 'webgl2' : null, webgpu ? 'webgpu' : null, webgl ? 'webgl' : null].filter(Boolean).join(', ')})`
    : `Fallback mode (unsupported: ${unsupportedCapabilities.join(', ')})`

  return {
    webgl2,
    webgl,
    webgpu,
    rerunSupported,
    unsupportedCapabilities,
    ...(reason ? { reason } : {}),
    hostSummary,
  }
}
