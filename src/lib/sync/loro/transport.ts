// SOURCING: pre-Pages sync fixtures. Only this adapter knows how to
// interpret an old snapshot; the application uses document-transport.
import { createDocumentTransport as transport } from '../document-transport'
import type { DocumentTransportOptions as Options } from '../document-transport'
import { snapshotCursor } from './session'

export {
  codedError,
  problemCode,
  type DocumentRoutes,
  type DocumentTransport,
} from '../document-transport'

export type DocumentTransportOptions = Omit<Options, 'cursorOf'> &
  Partial<Pick<Options, 'cursorOf'>>

export function createDocumentTransport(options: DocumentTransportOptions) {
  return transport({ ...options, cursorOf: options.cursorOf ?? snapshotCursor })
}
