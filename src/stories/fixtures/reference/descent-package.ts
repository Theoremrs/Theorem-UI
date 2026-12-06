// SOURCING: the gradient-descent reference construction's own scene
// (`descent-scene.ts`) and the SDK's construction — nothing of the app, the
// chat, the session or a model provider. This is the module an independent
// runner loads to continue the artifact: the definitions it declares, the one
// operation they offer, the artifact revision their calls are kept under, and
// how the scene is drawn where there is no browser.
import { DESCENT_DEFINITION, DESCENT_POINT, descentPlace } from './descent-scene'
import type { PointState } from './descent-scene'

const source = {
  kind: 'document' as const,
  documentId: 'reference-gradient-descent',
  position: '1',
  contentDigest: 'sha256:reference-gradient-descent',
}

const scene = {
  definitions: [DESCENT_DEFINITION],
  source,
  /** Registers the scene's operations: the code a package cannot carry. */
  register: (construction: { define: (operation: typeof descentPlace) => void }) => {
    construction.define(descentPlace)
  },
  drawing: {
    view: 7,
    title: 'Gradient descent on a loss landscape',
    shapes: {
      [DESCENT_POINT]: {
        at: (state: unknown) => (state as PointState),
        radius: 0.14,
        make: () => '#dd7a5c',
      },
    },
  },
}

export default scene
