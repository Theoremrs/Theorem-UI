// SOURCING: phaser@4.2.1 — @theorem/phaser, an optional sibling App library
// exposing the Phaser renderer adapter, the Phaser game execution adapter, and
// the shared game-lifecycle helpers (TR-11/12/13). Completely decoupled from
// `three`.
export { destroyGame, gameSurface, loadPhaser } from './game'
export type { GameSurface, PhaserKind, PhaserNamespace } from './game'
export {
  PHASER_CAPABILITIES,
  PHASER_ENGINE,
  phaserDisc,
  phaserMass,
  phaserRenderer,
  phaserShape,
} from './renderer'
export type { PhaserDrawable, PhaserShape } from './renderer'
export {
  PHASER_GAME_CAPABILITIES,
  PHASER_GAME_CODEC,
  PHASER_GAME_DOMAIN,
  PHASER_GAME_ENGINE,
  PHASER_GAME_LIMITS,
  PHASER_GAME_STATE_SCHEMA,
  phaserExecution,
  phaserGameAxis,
} from './execution'
export type {
  GameBinding,
  GameEntry,
  GameRules,
  GameSnapshot,
  PhaserRun,
} from './execution'
