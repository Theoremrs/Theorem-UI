// A UI dev server of THIS worktree, started and stopped by the script that needs
// it. The long-running stack on 3102 serves another Delta worktree, so a receipt
// taken against it would be a receipt of somebody else's code: these scripts
// take their own port and wait for it to answer before driving it.
import { spawn } from 'node:child_process'

/** Starts Vite on `port`, and answers a function that stops it. */
export async function startUi(port, extra = {}) {
  const child = spawn(
    process.execPath,
    [
      'node_modules/vite/bin/vite.js',
      'dev',
      '--port',
      String(port),
      '--strictPort',
    ],
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: '0', ...extra },
    },
  )
  let log = ''
  child.stdout.on('data', (chunk) => {
    log += String(chunk)
  })
  child.stderr.on('data', (chunk) => {
    log += String(chunk)
  })
  const url = `http://localhost:${port}`
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    try {
      const answer = await fetch(url, { signal: AbortSignal.timeout(2000) })
      if (answer.ok)
        return { url, stop: () => child.kill('SIGTERM'), log: () => log }
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  child.kill('SIGTERM')
  throw new Error(`the dev server on ${port} did not answer:\n${log}`)
}
