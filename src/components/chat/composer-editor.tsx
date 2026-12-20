// SOURCING: the Document Engine composer input (./composer-engine) loaded on
// mount through ./composer-engine-loader (`loadOnceUntilFailure`), and the
// composer event protocol re-exported from ./composer-events.
//
// Imported on mount, never at module load: Editor.js's UMD and Automerge's WASM
// reach for the DOM as they are evaluated, and the shell is also rendered on
// the server (the /login route).
import { createElement, useEffect, useState } from 'react'
import type { ComponentType } from 'react'
import { cn } from '@/lib/utils'
import { loadOnceUntilFailure } from './composer-engine-loader'
import type { ComposerEngineProps } from './composer-engine'

export {
  COMPOSER_INSERT,
  COMPOSER_PASTE,
  insertInComposer,
  pasteInComposer,
} from './composer-events'

export type ComposerEditorProps = ComposerEngineProps

let cachedEngine: ComponentType<ComposerEditorProps> | undefined

const loadEngine = loadOnceUntilFailure(() =>
  import('./composer-engine').then((module) => {
    const component =
      module.ComposerEngine as ComponentType<ComposerEditorProps>
    cachedEngine = component
    return component
  }),
)

function useComposerEngine():
  | ComponentType<ComposerEditorProps>
  | 'failed'
  | undefined {
  const [Engine, setEngine] = useState<
    ComponentType<ComposerEditorProps> | 'failed' | undefined
  >(() => cachedEngine)

  useEffect(() => {
    if (Engine !== undefined) return
    let alive = true
    loadEngine().then(
      (component) => {
        if (alive) setEngine(() => component)
      },
      (error: unknown) => {
        console.error('composer: the message input bundle failed to load', error)
        if (alive) setEngine('failed')
      },
    )
    return () => {
      alive = false
    }
  }, [Engine])

  return Engine
}

/**
 * The input of an assistant-ui composer as an Editor.js page-draft editor:
 * what is typed formats as it is typed, and the composer's text is the draft's
 * block-by-block Markdown projection. Rendered inside `ComposerPrimitive.Root`
 * in place of `ComposerPrimitive.Input`.
 */
export function ComposerEditor(props: ComposerEditorProps) {
  const Engine = useComposerEngine()
  if (Engine === undefined) return null
  if (Engine === 'failed') {
    return (
      <div
        className={cn('theorem-note note-engine theorem-composer', props.className)}
      >
        <p role="alert" className="px-1 text-xs text-error-ink">
          The message input failed to open.
        </p>
      </div>
    )
  }
  return createElement(Engine, props)
}
