// SOURCING: ./lib (playwright-core sign-in) and node:child_process, over scripts/e2e/memory-standin.mjs.
//
// The one thing the stand-in writes itself is a problem document. This takes a
// real one from the running server and a forced one from the stand-in, and
// fails when they differ in fields or their types. Run with a stack up:
//
//   E2E_DATA_DIR=<the stack's> node scripts/e2e/memory-standin-check.mjs
import { spawn } from 'node:child_process'
import { API, MEMORY_STANDIN, MEMORY_STANDIN_PORT } from './config.mjs'
import { check, finish, open } from './lib.mjs'

const shape = (value) =>
  Object.fromEntries(
    Object.entries(value)
      .map(([key, item]) => [key, typeof item])
      .sort(([a], [b]) => a.localeCompare(b)),
  )

const session = await open('/')
const real = await session.page.evaluate(async () => {
  const response = await fetch('/api/memory/v1/forks/none/compare')
  return {
    status: response.status,
    type: response.headers.get('content-type'),
    body: await response.json(),
  }
})

const standin = spawn(process.execPath, ['scripts/e2e/memory-standin.mjs'], {
  env: {
    ...process.env,
    E2E_MEMORY_STANDIN_PORT: String(MEMORY_STANDIN_PORT),
    E2E_MEMORY_UPSTREAM: API,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  await new Promise((ready, failed) => {
    standin.stdout.once('data', ready)
    standin.once('exit', () => failed(new Error('The stand-in did not start')))
  })
  await fetch(`${MEMORY_STANDIN}/__standin/fail`, {
    method: 'POST',
    body: JSON.stringify({
      match: '/forks/',
      status: real.status,
      code: real.body.code,
    }),
  })
  const response = await fetch(`${MEMORY_STANDIN}/api/memory/v1/forks/none/compare`)
  const body = await response.json()
  check('a forced failure has the status the server gives', response.status === real.status)
  check(
    'and its content type',
    response.headers.get('content-type') === real.type,
    `${response.headers.get('content-type')} vs ${real.type}`,
  )
  check(
    'and the same fields, of the same types',
    JSON.stringify(shape(body)) === JSON.stringify(shape(real.body)),
    `${JSON.stringify(shape(body))} vs ${JSON.stringify(shape(real.body))}`,
  )
  check('and names its kind the same way', body.type === real.body.type, `${body.type} vs ${real.body.type}`)
} finally {
  standin.kill()
}
await finish(session)
