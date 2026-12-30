// SOURCING: the Document Engine composer input (./composer-engine) loaded on
// mount through ./composer-engine-loader (`loadOnceUntilFailure`), and the
// composer event protocol re-exported from ./composer-events.
//
// Imported on mount, never at module load: Editor.js's UMD and Automerge's WASM
// reach for the DOM as they are evaluated, and the shell is also rendered on
// the server (the /login route).
import { createElement } from 'react'
import type { ComponentType } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { loadOnceUntilFailure, useLoaded } from './composer-engine-loader'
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

/**
 * The input of an assistant-ui composer as an Editor.js page-draft editor:
 * what is typed formats as it is typed, and the composer's text is the draft's
 * block-by-block Markdown projection. Rendered inside `ComposerPrimitive.Root`
 * in place of `ComposerPrimitive.Input`.
 */
export function ComposerEditor(props: ComposerEditorProps) {
  const { loaded, retry } = useLoaded(loadEngine, cachedEngine, (error) =>
    console.error('composer: the message input bundle failed to load', error),
  )
  if (loaded.status === 'loading') return null
  if (loaded.status === 'failed') {
    return (
      <div
        className={cn(
          'theorem-note note-engine theorem-composer',
          props.className,
        )}
      >
        <p role="alert" className="px-1 text-xs text-error-ink">
          The message input failed to open.{' '}
          <Button
            type="button"
            variant="link"
            size="xs"
            className="h-auto px-0 underline"
            onClick={retry}
          >
            Try again
          </Button>
        </p>
      </div>
    )
  }
  return createElement(loaded.value, props)
}
