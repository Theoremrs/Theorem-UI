// SOURCING: scripts/e2e/media-stack.mjs: a real engine and a real UI of this script's
// own, on throwaway data, with nothing of yours in their environment. No model and no
// provider is asked for anything here; Studio's programs run in the engine's QuickJS.
//
// Starts both and leaves them up for studio.mjs, or for a person, until interrupted.
//
//   THEOREM_SERVER=<engine binary> node scripts/e2e/studio-stack.mjs
//
// The engine gets a copy of THEOREM_GRAPHENE_WORKER, so studio.mjs's away part can take
// the worker away without touching the one named. SIGUSR2 starts the engine again on the
// same data with the graphics hardware refused, and once more with it allowed.
import { constants, copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startStack } from './media-stack.mjs'

const worker = process.env.THEOREM_GRAPHENE_WORKER
const own = worker && join(mkdtempSync(join(tmpdir(), 'studio-worker-')), 'theorem-graphite-worker')
if (own) copyFileSync(worker, own, constants.COPYFILE_FICLONE)

const stack = await startStack({
  name: 'studio',
  serverPort: Number(process.env.STUDIO_SERVER_PORT ?? 8391),
  uiPort: Number(process.env.STUDIO_UI_PORT ?? 3391),
  // Graphene's worker, for studio.mjs's native part. Without it the engine says it has none.
  engine: {
    ...Object.fromEntries(
      Object.entries(process.env).filter(([key]) => key.startsWith('THEOREM_GRAPHENE_')),
    ),
    ...(own && { THEOREM_GRAPHENE_WORKER: own }),
  },
})
// What the away part needs: whom to signal, and which worker is this stack's to move.
if (process.env.STUDIO_STACK_FILE)
  writeFileSync(process.env.STUDIO_STACK_FILE, JSON.stringify({ pid: process.pid, worker: own }))
console.log(`UI ${process.env.UI_ORIGIN}; logs in ${stack.home}`)
let refused = process.env.THEOREM_GRAPHENE_DISABLE_GPU === '1'
process.on('SIGUSR2', async () => {
  refused = !refused
  stack.killServer()
  // The port is free once the process is gone.
  await new Promise((gone) => setTimeout(gone, 1500))
  await stack.startServer({ THEOREM_GRAPHENE_DISABLE_GPU: refused ? '1' : '' })
  console.log(`engine started again; graphics hardware ${refused ? 'refused' : 'allowed'}`)
})
if (own) process.on('exit', () => rmSync(join(own, '..'), { recursive: true, force: true }))
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => {
    stack.finished()
    process.exit(0)
  })
setInterval(() => {}, 1 << 30)
