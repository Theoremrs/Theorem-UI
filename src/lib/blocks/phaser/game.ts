// SOURCING: phaser@4.2.1 — the one place @theorem/phaser knows what a Phaser
// game is: its namespace, the loader (Phaser reads the DOM as it loads, so a
// page that never draws with it never pays for it), the canvas a game draws
// through, and the teardown that has to happen before a scene is replaced. The
// renderer and the execution adapter are two things a game can be; how one is
// stopped is not either of theirs.
import type * as PhaserLib from 'phaser'

/**
 * Phaser's own module, as far as this layer uses it: the game, its scenes, the
 * events its teardown expects, and which renderer to make.
 */
export interface PhaserNamespace {
  Scene: typeof PhaserLib.Scene
  Game: typeof PhaserLib.Game
  Core: typeof PhaserLib.Core
  Scenes: typeof PhaserLib.Scenes
  AUTO: number
  CANVAS: number
  WEBGL: number
  HEADLESS: number
}

/** Which of Phaser's renderers a host wants: pixels, or none at all. */
export type PhaserKind = 'AUTO' | 'CANVAS' | 'WEBGL' | 'HEADLESS'

/** Phaser's own module, loaded now: it reads the DOM as it loads. */
export async function loadPhaser(): Promise<PhaserNamespace> {
  const loaded = (await import('phaser')) as unknown as PhaserNamespace & {
    default?: PhaserNamespace
  }
  return loaded.default ?? loaded
}

/** The pixels a game draws through, as both adapters need them. */
export interface GameSurface {
  canvas: HTMLCanvasElement
  scale: { resize: (width: number, height: number) => void }
  destroy: () => void
}

/** A game's surface, ready to mount or to take down. */
export const gameSurface = (
  game: PhaserLib.Game,
  Phaser?: PhaserNamespace,
): GameSurface => ({
  canvas: game.canvas,
  scale: { resize: (width, height) => void game.scale.resize(width, height) },
  destroy: () => void destroyGame(game, Phaser),
})

/**
 * Stops a game and everything it started — its loop, its scenes, its canvas and
 * the listeners it added — and says whether it stopped one. A game already
 * being torn down is not a second teardown.
 */
export function destroyGame(
  game: PhaserLib.Game,
  Phaser?: PhaserNamespace,
): boolean {
  const life = game as unknown as {
    pendingDestroy?: boolean
    destroyed?: boolean
    loop?: { destroy: () => void }
  }
  if (life.pendingDestroy || life.destroyed) return false
  // Phaser makes the texture manager's dynamic-texture stamp when it announces
  // SYSTEM_READY, and a headless game boots its plugins in an order that misses
  // that one event; its own teardown then dereferences nothing. Ask for what it
  // expected — a game that has it is unaffected — and only when the namespace
  // it names is at hand.
  const textures = game.textures as unknown as { stamp?: unknown } | undefined
  if (Phaser && textures && !textures.stamp)
    game.events.emit(
      Phaser.Core.Events.SYSTEM_READY,
      game.scene.systemScene,
      game.scene,
    )
  game.destroy(true)
  return true
}
