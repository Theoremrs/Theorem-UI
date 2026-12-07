import type {
  ChildViewRequest,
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
import type { CaretHandoff } from './children.ts'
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
  /**
   * Draw each block's children as a scoped view of the same session.
   *
   * Opt-in: a host that presents a tree asks for it (the Notes editor does),
   * and a host whose documents do not nest is not handed editors it never
   * wanted. A child view is not a second document -- same session, same undo
   * stack, same outbox -- and it is created only for a block the model says has
   * children.
   */
  readonly children?: boolean
  /**
   * Own Tab/Shift+Tab as indent/outdent of the focused block.
   *
   * Off by default: a host that has its own structural keys keeps them.
   */
  readonly indent?: boolean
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
  // One caret hand-off per mount, shared by every level under it: a structural
  // move that takes the caret out of one scope puts it back in whichever scope
  // holds the block now.
  return mountScoped(options, { block: null, caret: 0 })
}

/**
 * One level of a mount.
 *
 * A child level is opened by recursing here with the same options and the same
 * hand-off: same session (one document, one undo stack, one outbox), same
 * registry-derived tools, same identity rules. Only the scope changes.
 */
async function mountScoped(
  options: MountOptions,
  handoff: CaretHandoff,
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
  const holder = resolveHolder(options.holder)
  const childView =
    options.children === true
      ? ({ block, holder: childHolder }: ChildViewRequest) =>
          mountScoped(
            {
              ...options,
              holder: childHolder,
              scope: block,
              autofocus: false,
              children: true,
            },
            handoff,
          )
      : undefined
  const bridge = new Bridge({
    editor,
    session: options.session,
    slot,
    nativeTools: options.nativeTools,
    adaptedTools: options.adaptedTools,
    scope: options.scope,
    identity: options.identity,
    onConflict: options.onConflict,
    holder,
    childView,
    handoff,
    indent: options.indent,
  })
  if (options.hydrate !== false) bridge.hydrate()
  return bridge
}

/**
 * The element a holder names, when it was given as a selector.
 *
 * Editor.js accepts both; the binding needs the element itself to read the keys
 * it owns before Editor.js does. A selector that names nothing leaves the
 * binding without that hook rather than mounting nothing -- Editor.js reports the
 * missing holder itself, with its own message.
 */
function resolveHolder(holder: HTMLElement | string): HTMLElement | undefined {
  if (typeof holder !== 'string') return holder
  return globalThis.document?.querySelector<HTMLElement>(holder) ?? undefined
}
