/**
 * Once-per-realm initialization and dependency provenance for `@theorem/scenery`.
 *
 * Uses exact pinned `scenerystack@3.0.0` (TR-25 / D-01). Deliberately avoids
 * calling PhET's simulation-global `scenerystack/init` per React mount so
 * multiple Displays coexist cleanly inside one artifact realm.
 */

export const SCENERY_DEPENDENCY_NAME = 'scenerystack' as const
export const SCENERY_DEPENDENCY_VERSION = '3.0.0' as const
export const SCENERY_DEPENDENCY_INTEGRITY =
  'sha512-lQDR1EzfYHmmK0EbR1ZqkQ8ohRO8w4BfDFRJDefqhWSAbIxErR90xbjxNm5EGRaHZ6KD3G62sk0LUH8UhGendQ==' as const

export const SCENERY_MODULE_IDS = {
  scenery: 'scenerystack@3.0.0/scenery',
  axon: 'scenerystack@3.0.0/axon',
  dot: 'scenerystack@3.0.0/dot',
  kite: 'scenerystack@3.0.0/kite',
  tandem: 'scenerystack@3.0.0/tandem',
} as const

export interface SceneryRealmState {
  readonly initializedAt: number
  readonly version: typeof SCENERY_DEPENDENCY_VERSION
  readonly integrity: typeof SCENERY_DEPENDENCY_INTEGRITY
  readonly displaysCreated: number
}

const REALM_KEY = Symbol.for('theorem.scenery.realm.v1')

interface RealmGlobal {
  [REALM_KEY]?: SceneryRealmState
}

/**
 * Ensures SceneryStack's browser realm is initialized at most once per JS realm.
 * Throws explicitly if called without a DOM/browser environment.
 */
export function ensureSceneryRealm(): SceneryRealmState {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    throw new Error(
      '@theorem/scenery requires a browser DOM environment (document/window).',
    )
  }
  const holder = globalThis as unknown as RealmGlobal
  if (!holder[REALM_KEY]) {
    holder[REALM_KEY] = {
      initializedAt: Date.now(),
      version: SCENERY_DEPENDENCY_VERSION,
      integrity: SCENERY_DEPENDENCY_INTEGRITY,
      displaysCreated: 0,
    }
  }
  return holder[REALM_KEY]
}

export function incrementRealmDisplayCount(): number {
  const state = ensureSceneryRealm()
  const holder = globalThis as unknown as {
    [REALM_KEY]: { displaysCreated: number }
  }
  holder[REALM_KEY].displaysCreated = state.displaysCreated + 1
  return holder[REALM_KEY].displaysCreated
}
