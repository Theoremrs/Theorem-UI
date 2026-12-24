// SOURCING: scripts/e2e/media-stack.mjs: a real engine and a real UI of this script's
// own, on throwaway data, with nothing of yours in their environment. No model and no
// provider is asked for anything here; Studio's programs run in the engine's QuickJS.
//
// Starts both and leaves them up for studio.mjs, or for a person, until interrupted.
//
//   THEOREM_SERVER=<engine binary> node scripts/e2e/studio-stack.mjs
import { startStack } from './media-stack.mjs'

const stack = await startStack({
  name: 'studio',
  serverPort: Number(process.env.STUDIO_SERVER_PORT ?? 8391),
  uiPort: Number(process.env.STUDIO_UI_PORT ?? 3391),
  // Graphene's worker, for studio.mjs's native part. Without it the engine says it has none.
  engine: Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.startsWith('THEOREM_GRAPHENE_')),
  ),
})
console.log(`UI ${process.env.UI_ORIGIN}; logs in ${stack.home}`)
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    stack.finished()
    process.exit(0)
  })
setInterval(() => {}, 1 << 30)
