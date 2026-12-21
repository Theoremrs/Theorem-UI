// SOURCING: node:http for the provider, node:zlib for its PNG, node:child_process for the
// engine binary and Vite's own CLI. Nothing here reaches past 127.0.0.1.
//
// A real engine and a real UI of a script's own, with a STAND-IN image provider served by
// the script: nothing made here is evidence of real generation. The engine gets a
// throwaway data directory and an environment holding nothing of yours.
//
//   THEOREM_SERVER=<binary>   defaults to ../demo/rustyred-thg-server-4383547d
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'

/** An image of this script's own: a yellow disc on a green ground. */
function picture(width, height) {
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inside = (x - width / 3) ** 2 + (y - height / 3) ** 2 < 900
      rows.set(
        inside ? [240, 200, 40] : [40, 120, 90],
        y * (width * 3 + 1) + 1 + x * 3,
      )
    }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const framed = Buffer.alloc(body.length + 8)
    framed.writeUInt32BE(data.length, 0)
    body.copy(framed, 4)
    framed.writeUInt32BE(crc32(body), body.length + 4)
    return framed
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** The stand-in provider. `mode` is how it answers the next request. */
export const provider = { mode: 'image', requests: 0, held: [] }
const png = picture(384, 256).toString('base64')
export const answerImage = (response, cost) => {
  response.writeHead(200, { 'content-type': 'application/json' })
  response.end(
    JSON.stringify({
      id: `gen-standin-${provider.requests}`,
      choices: [
        {
          finish_reason: 'stop',
          message: {
            images: [{ image_url: { url: `data:image/png;base64,${png}` } }],
          },
        },
      ],
      ...(cost && { usage: { cost: 0.012 } }),
    }),
  )
}
const listener = createServer((request, response) => {
  request.resume()
  request.on('end', () => {
    // An invoice it never has: a cost the answer omits stays unstated.
    if (request.method !== 'POST') return response.writeHead(404).end()
    provider.requests += 1
    if (provider.mode === 'hold') return provider.held.push(response)
    if (provider.mode === 'drop') return response.socket.destroy()
    if (provider.mode === 'refuse') {
      response.writeHead(200, { 'content-type': 'application/json' })
      return response.end(
        JSON.stringify({
          id: `gen-standin-${provider.requests}`,
          choices: [{ finish_reason: 'content_filter', message: {} }],
          usage: { cost: 0 },
        }),
      )
    }
    answerImage(response, provider.mode !== 'nocost')
  })
})
/**
 * Starts the provider, the engine and the UI, and sets UI_ORIGIN: import media-lib after
 * this. Every line the script prints from here on is labelled. All stop when it exits.
 */
export async function startStack({ name, serverPort, uiPort }) {
  const say = console.log
  console.log = (...words) => say('stand-in provider |', ...words)
  const SERVER_PORT = serverPort
  const UI_PORT = uiPort
  const binary = resolve(
    process.env.THEOREM_SERVER ?? '../demo/rustyred-thg-server-4383547d',
  )
  process.env.UI_ORIGIN = `http://127.0.0.1:${UI_PORT}`
  await new Promise((done) => listener.listen(0, '127.0.0.1', done))

  const home = mkdtempSync(join(tmpdir(), `${name}-`))
  for (const part of ['data', 'home', 'ui-home', 'tmp'])
    mkdirSync(join(home, part))
  const token = `standin-${randomUUID()}`
  const children = []
  const start = (part, command, args, env) => {
    const log = openSync(join(home, `${part}.log`), 'a')
    const child = spawn(command, args, { env, stdio: ['ignore', log, log] })
    children.push(child)
    return child
  }
  let done = false
  process.on('exit', (code) => {
    // Both are throwaways, and neither may still be writing when its data goes.
    for (const child of children) child.kill('SIGKILL')
    // A failed run keeps its server and UI logs.
    if (done && code === 0)
      rmSync(home, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      })
    else say(`stand-in provider | logs kept in ${home}`)
  })
  const answering = async (url) => {
    for (let i = 0; i < 240; i++) {
      if (await fetch(url).catch(() => undefined)) return
      await new Promise((again) => setTimeout(again, 500))
    }
    throw new Error(`nothing answers at ${url}; see ${home}`)
  }

  const serverEnv = {
    PATH: '/usr/bin:/bin',
    HOME: join(home, 'home'),
    TMPDIR: join(home, 'tmp'),
    RUST_LOG: 'warn',
    RUSTY_RED_HOST: '127.0.0.1',
    RUSTY_RED_PORT: String(SERVER_PORT),
    RUSTY_RED_DATA_DIR: join(home, 'data'),
    RUSTY_RED_REQUIRE_AUTH: 'true',
    RUSTY_RED_API_TOKENS: `${token}=tenant:media-standin|tenant:read|tenant:write|graph:read|graph:write|models:invoke`,
    THEOREM_IMAGE_ENDPOINT: `http://127.0.0.1:${listener.address().port}/api/v1/chat/completions`,
    THEOREM_IMAGE_API_KEY: 'test-key',
  }
  const startServer = async () => {
    const server = start('server', binary, [], serverEnv)
    await answering(`http://127.0.0.1:${SERVER_PORT}/`)
    return server
  }
  let server = await startServer()
  start(
    'ui',
    process.execPath,
    [
      'node_modules/vite/bin/vite.js',
      'dev',
      '--host',
      '127.0.0.1',
      '--port',
      String(UI_PORT),
      '--strictPort',
    ],
    {
      PATH: process.env.PATH,
      HOME: join(home, 'ui-home'),
      TMPDIR: join(home, 'tmp'),
      THEOREM_API_URL: `http://127.0.0.1:${SERVER_PORT}`,
      THEOREM_API_TOKEN: token,
    },
  )
  await answering(`${process.env.UI_ORIGIN}/`)

  return {
    /** Kills the engine where it stands, as a crash would; its data stays. */
    killServer: () => server.kill('SIGKILL'),
    async startServer() {
      server = await startServer()
    },
    /** The script reached its end: a clean exit may drop the throwaway data. */
    finished() {
      done = true
    },
  }
}
