// SOURCING: hand-rolled. A Content-Security-Policy is a header string; a block
// document carries one directive (plan D9): only the app may frame it. What
// the block itself loads and reaches is its own business.
import { contentSecurityPolicy } from '#/lib/blocks/document'

/** A block document's policy: framed by the app's origin and nothing else. */
export const framePolicy = (appOrigin: string) =>
  contentSecurityPolicy({ 'frame-ancestors': appOrigin })

export interface OutputFramePolicyOptions {
  /** Optional explicit catalog origin allowed for pinned ES module libraries. */
  libraryOrigin?: string
  /** Optional explicit connect origins; defaults to `'none'` (no arbitrary fetch). */
  connectOrigins?: ReadonlyArray<string>
}

/**
 * Isolated CSP for the credential-free `@nteract/output-frame` bootstrap route.
 * Enforces an opaque sandbox (`sandbox allow-scripts` without
 * `allow-same-origin`), denies outbound network by default (`connect-src 'none'`),
 * restricts framing to Theorem's own `appOrigin`, and permits inline bootstrap
 * plus `blob:` module/worker URLs created by the frame runtime.
 */
export function outputFramePolicy(
  appOrigin: string,
  options: OutputFramePolicyOptions = {},
): string {
  const scriptSrc = [
    "'unsafe-inline'",
    "'wasm-unsafe-eval'",
    'blob:',
    ...(options.libraryOrigin ? [options.libraryOrigin] : []),
  ].join(' ')
  const connectSrc = options.connectOrigins?.length
    ? options.connectOrigins.join(' ')
    : "'none'"
  return contentSecurityPolicy({
    sandbox: 'allow-scripts',
    'default-src': "'none'",
    'script-src': scriptSrc,
    'style-src': "'unsafe-inline'",
    'connect-src': connectSrc,
    'img-src': 'data: blob:',
    'media-src': 'data: blob:',
    'font-src': 'data:',
    'worker-src': 'blob:',
    'object-src': "'none'",
    'frame-src': "'none'",
    'base-uri': "'none'",
    'form-action': "'none'",
    'frame-ancestors': appOrigin,
  })
}
