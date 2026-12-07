// SOURCING: pinned cables-gl/cables@8b26a411f43405e5f7a5b205eee07f599baaaf27 +
// cables-gl/cables_dev@388aec4ed2dcda7981282e7b3d79afe691fd6b81 (MIT).
// Host Vite/Bun builds resolve `@theorem/cables-runtime-closure` to
// `packages/cables-runtime/dist/cables-core.mjs`. Generated Apps bundle the
// exact same pinned runtime source offline via `app-library-sources.ts`.
export {
  default,
  CABLES,
  Op,
  Patch,
} from '@theorem/cables-runtime-closure'
export type {
  CablesGlobal,
  CablesLink,
  CablesPort,
  SerializedCablesPatch,
} from '@theorem/cables-runtime-closure'
