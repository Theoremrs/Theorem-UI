// SOURCING: node:http; a proxy in front of the real server that can force a
// failure, which the real server cannot be asked to do. Nothing upstream
// models that.
//
// It invents no successful answer: every request reaches the real
// rustyred-thg-server unless a scenario has asked for the next one like it to
// fail. So its answers cannot drift from the server's, except for the problem
// document it writes, which memory-standin-check.mjs compares with a real one.
// Started by scripts/e2e/stack.mjs with E2E_MEMORY_STANDIN set; nothing under
// src/ knows it exists.
//
// Control routes, on this port only (the UI never proxies them):
//   POST /__standin/fail   {"match":"/reviews","status":503,"code":"…","title":"…",
//                           "detail":"…","times":1,"method":"GET","extra":{…}}
//   POST /__standin/reset  (no failures)
//   GET  /__standin/log
import { randomUUID } from 'node:crypto'
import { createServer, request as forward } from 'node:http'

const PORT = Number(process.env.E2E_MEMORY_STANDIN_PORT ?? 8395)
const UPSTREAM = new URL(process.env.E2E_MEMORY_UPSTREAM ?? 'http://127.0.0.1:8392')

let failures = []
const log = []

const send = (res, status, value, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type, 'x-theorem-standin': 'forced-failure' })
  res.end(JSON.stringify(value))
}

/** The server's problem document (`/problems/{code}`), for a failure it was told to be. */
function refuse(res, { status, code, title, detail, extra }) {
  send(
    res,
    status,
    {
      type: `/problems/${code}`,
      title: title ?? 'The request was refused',
      status,
      code,
      correlationId: `standin_${randomUUID()}`,
      detail: detail ?? title ?? code,
      ...extra,
    },
    'application/problem+json',
  )
}

function forced(method, path) {
  const failure = failures.find(
    (f) => path.includes(f.match) && (!f.method || f.method === method) && f.times > 0,
  )
  if (failure) failure.times -= 1
  return failure
}

async function control(req, res, path) {
  if (path === '/__standin/log') return send(res, 200, { log, failures })
  if (path === '/__standin/reset') {
    failures = []
    return send(res, 200, { ok: true })
  }
  if (path !== '/__standin/fail') return send(res, 404, { title: 'No such control' })
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  failures.push({ times: 1, status: 503, code: 'forced', ...JSON.parse(Buffer.concat(chunks)) })
  send(res, 200, { ok: true })
}

function passThrough(req, res) {
  const upstream = forward(
    {
      hostname: UPSTREAM.hostname,
      port: UPSTREAM.port,
      method: req.method,
      path: req.url,
      headers: req.headers,
    },
    (answer) => {
      res.writeHead(answer.statusCode, answer.headers)
      answer.pipe(res)
    },
  )
  upstream.on('error', (error) =>
    send(res, 502, { title: `The real server did not answer: ${error.message}` }),
  )
  res.on('close', () => upstream.destroy())
  req.pipe(upstream)
}

createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://standin')
  if (pathname.startsWith('/__standin/')) return void control(req, res, pathname)
  log.push({ at: new Date().toISOString(), method: req.method, path: pathname })
  if (log.length > 500) log.shift()
  const failure = forced(req.method, pathname)
  if (failure) return refuse(res, failure)
  passThrough(req, res)
}).listen(PORT, '127.0.0.1', () =>
  console.log(`MEMORY STAND-IN (forced failures) on ${PORT} -> ${UPSTREAM.origin}`),
)
