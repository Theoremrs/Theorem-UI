// SOURCING: the pure modules beside it. This is the entry of `@theorem/immersive`,
// the App library an immersive publication imports (blocks/app-libraries.ts):
// its narrative, its visitor's scene state, the scene-event envelope and its
// projector, the visitor-work projection and the ending it selects. Each is a
// fold over data with no network, clock or operation.
//
// Deliberately not served: the surface broker (surfaces.ts) and the event
// adapter (host-events.ts) are the host's. They mint handles, map them to real
// threads and branches, and decide what mounts; an App reaches them only
// through `window.theorem.surfaces` and `window.theorem.immersive`.
import { ENDING_TABLE_VERSION } from './ending'
import { IMMERSIVE_EVENTS_SCHEMA } from './events'
import { IMMERSIVE_SCENE_SCHEMA } from './narrative'
import { SCENE_STATE_VERSION } from './scene-state'

export * from './ending'
export * from './events'
export * from './narrative'
export * from './scene-state'
export * from './work-projection'

/**
 * The contract versions this library reads and writes, and the zod it is
 * built against (pinned for the App in app-libraries.ts, held equal by a test).
 */
export const IMMERSIVE_LIBRARY_PIN = Object.freeze({
  events: IMMERSIVE_EVENTS_SCHEMA,
  scene: IMMERSIVE_SCENE_SCHEMA,
  sceneState: SCENE_STATE_VERSION,
  endingTable: ENDING_TABLE_VERSION,
  zod: '4.6.7',
})
