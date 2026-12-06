// SOURCING: @milkdown/kit's $prose (a ProseMirror plugin as a Milkdown plugin), composed from this folder's plugins; the editor loads the list with one line
import { $prose } from '@milkdown/kit/utils'
import { search } from './find'
import { foldingPlugin } from './folding'
import { trackViews } from './editor-views'

/** The navigation lane's editor plugins: view tracking, folding, and find and replace. */
export const navigationPlugins = [
  $prose(() => trackViews()),
  $prose(() => foldingPlugin()),
  $prose(() => search()),
]
