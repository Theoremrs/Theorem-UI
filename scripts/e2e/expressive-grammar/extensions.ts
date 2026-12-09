/**
 * The Instrument's extension seam (EPG D6). Each entry runs once on a freshly
 * built world, before its first tick, through the world's own install, prepare
 * and activate owners. An agent makes a live extension durable by patching
 * this module with `patch_app`; the App's construction stays in its source.
 */
import type { ProceduralWorld } from '@theorem/procedural'

export const EXTENSIONS: ReadonlyArray<(world: ProceduralWorld) => void> = []
