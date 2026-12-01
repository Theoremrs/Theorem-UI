import type {
  EditorBridge,
  EditorJsLike,
  AdaptedToolRegistration,
  NativeToolRegistration,
} from './bridge.ts'
import {
  buildToolsConfig,
  createToolBindingSlot,
  EditorBridge as Bridge,
} from './bridge.ts'
import type { IdentityOptions } from './identity.ts'
import type { LoroEditorSession } from './session.ts'
import type { AdaptedConflict } from './tools/adapted-tool.ts'
import type { BlockId } from './types.ts'

/** Constructor surface of the Editor.js default export. */
export type EditorJsFactory = new (configuration: unknown) => EditorJsLike

export interface MountOptions {
  readonly session: LoroEditorSession
  readonly holder: HTMLElement | string
  readonly EditorJS: EditorJsFactory
  readonly nativeTools?: readonly NativeToolRegistration[]
  readonly adaptedTools?: readonly AdaptedToolRegistration[]
  readonly scope?: BlockId | null
  readonly identity?: IdentityOptions
  readonly onConflict?: (conflict: AdaptedConflict) => void
  /** Extra Editor.js configuration; `tools`, `holder` and `data` stay owned here. */
  readonly editorConfig?: Readonly<Record<string, unknown>>
  readonly autofocus?: boolean
  /** Skip the initial hydration projection (nested/mount-later flows). */
  readonly hydrate?: boolean
}

/**
 * Mount Editor.js over a session through the bridge.
 *
 * Editor.js is configured with the registry-derived tools and no initial data:
 * the model is the source of truth and hydration inserts blocks from it, so
 * `editor.render()` is never used.
 */
export async function mountEditorJs(
  options: MountOptions,
): Promise<EditorBridge> {
  const slot = createToolBindingSlot()
  const tools = buildToolsConfig(slot, options)
  const editor = new options.EditorJS({
    ...options.editorConfig,
    holder: options.holder,
    tools,
    autofocus: options.autofocus ?? false,
  })
  if (editor.isReady !== undefined) await editor.isReady
  const bridge = new Bridge({
    editor,
    session: options.session,
    slot,
    nativeTools: options.nativeTools,
    adaptedTools: options.adaptedTools,
    scope: options.scope,
    identity: options.identity,
    onConflict: options.onConflict,
  })
  if (options.hydrate !== false) bridge.hydrate()
  return bridge
}
