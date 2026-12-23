// SOURCING: node:http and node:net for the proxy, node:fs for the key file. No dependency.
//
// What media-live.mjs needs to spend a bounded amount of someone's money and say so: the
// check of the key's own cap, the redaction every line goes through, and the proxy the
// engine's outbound is sent to. Pure where it can be, so media-guard.test.mjs runs it on
// fixtures and nothing here reaches the network until a script asks it to.
import { connect } from 'node:net'
import { createServer, request as httpRequest } from 'node:http'
import { readFileSync, statSync } from 'node:fs'

/** What the run may spend in all, in dollars: Travis's approval. */
export const CAP_USD = 0.5

/**
 * The key file: one line, readable by its owner alone. Anything else is refused, and the
 * message names the problem, never the key.
 */
export function readKeyFile(path) {
  if (!path) throw new Error('OPENROUTER_KEY_FILE is not set: nothing was read')
  let stat
  try {
    stat = statSync(path)
  } catch {
    throw new Error(
      `OPENROUTER_KEY_FILE ${path} cannot be read: nothing was read`,
    )
  }
  if (!stat.isFile())
    throw new Error(`OPENROUTER_KEY_FILE ${path} is not a file`)
  if ((stat.mode & 0o077) !== 0)
    throw new Error(
      `OPENROUTER_KEY_FILE ${path} is readable by others (mode ${(stat.mode & 0o777).toString(8)}): chmod 600 it`,
    )
  const lines = readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
  if (lines.length !== 1)
    throw new Error(
      `OPENROUTER_KEY_FILE ${path} must hold exactly one line, not ${lines.length}`,
    )
  return lines[0].trim()
}

/**
 * Whether the key's own limit makes the cap real. `data` is the `data` of
 * GET /api/v1/key. The cap holds only when OpenRouter enforces it on the key: a limit that
 * is a number no larger than the approval, that never resets, and has no more left than the
 * approval. Anything else, and the run does not start.
 */
export function capVerdict(data, capUsd = CAP_USD) {
  const problems = []
  const number = (value) => typeof value === 'number' && Number.isFinite(value)
  if (!data || typeof data !== 'object')
    return { ok: false, problems: ['the key endpoint answered no data'] }
  if (!number(data.limit))
    problems.push(`limit is ${JSON.stringify(data.limit)}, not a number`)
  else if (data.limit > capUsd)
    problems.push(`limit ${data.limit} is above the $${capUsd} approved`)
  if (data.limit_reset !== null)
    problems.push(
      `limit_reset is ${JSON.stringify(data.limit_reset)}, not null`,
    )
  if (!number(data.limit_remaining))
    problems.push(
      `limit_remaining is ${JSON.stringify(data.limit_remaining)}, not a number`,
    )
  else if (data.limit_remaining > capUsd)
    problems.push(
      `limit_remaining ${data.limit_remaining} is above the $${capUsd} approved`,
    )
  return { ok: problems.length === 0, problems }
}

/** The four figures worth keeping from the key endpoint, and nothing that names the key. */
export const keyFigures = (data) => ({
  limit: data?.limit ?? null,
  limit_reset: data?.limit_reset ?? null,
  limit_remaining: data?.limit_remaining ?? null,
  usage: data?.usage ?? null,
})

/** GET /api/v1/key with the key. Free. Only the figures leave this function. */
export async function readKey(key, fetcher = fetch) {
  const answer = await fetcher('https://openrouter.ai/api/v1/key', {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(20_000),
  })
  if (!answer.ok) throw new Error(`the key endpoint answered ${answer.status}`)
  const body = await answer.json()
  return body.data
}

/**
 * A function that takes every trace of the secret out of a string: the key itself, and
 * anything shaped like a bearer token or an OpenRouter key, in case an engine echoes a
 * variation.
 */
export function redactor(secret) {
  const patterns = [
    /sk-or-[A-Za-z0-9_-]{8,}/g,
    /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/g,
  ]
  return (text) => {
    let out = String(text)
    if (secret) out = out.split(secret).join('[redacted]')
    for (const pattern of patterns) out = out.replace(pattern, '[redacted]')
    return out
  }
}

/** Which of the engine's outbound requests a request is, from what can be seen of it. */
export function classify({ method, path, body }) {
  if (method === 'GET' && /\/models(\/|\?|$)/.test(path)) return 'directory'
  if (method === 'GET' && /\/(key|generation)(\?|$)/.test(path))
    return 'directory'
  if (method === 'POST' && /\/images(\?|$)/.test(path)) return 'image'
  if (method === 'POST' && /\/chat\/completions(\?|$)/.test(path)) {
    let asked
    try {
      asked = JSON.parse(body || '{}')
    } catch {
      return 'chat'
    }
    const asksPictures =
      JSON.stringify(asked.modalities ?? []).includes('image') ||
      /image/i.test(String(asked.model ?? ''))
    return asksPictures ? 'image' : 'chat'
  }
  return 'other'
}

/**
 * The proxy the engine's outbound goes to. It lets through only the targets `allowed`
 * names, counts what it can see, and refuses past the caps.
 *
 * A plain-HTTP request is seen whole, so it is counted as a directory read, a chat request
 * or an image request. A CONNECT tunnel is TLS: only its target is seen, so it is counted
 * as a tunnel, which carries one request or more. Counting tunnels bounds how often the
 * engine opens a connection, never how many requests ride on one; the engine's own
 * records and the key's usage are the count of what was asked and charged.
 */
export function createGuard({
  allowed,
  maxChat = 8,
  maxImage = 1,
  say = () => {},
}) {
  const seen = {
    directory: 0,
    chat: 0,
    image: 0,
    tunnels: 0,
    other: 0,
    refused: [],
    log: [],
  }
  let phase = 'start'
  const note = (entry) =>
    seen.log.push({ at: new Date().toISOString(), phase, ...entry })
  const refuse = (what, why) => {
    seen.refused.push({ what, why })
    note({ refused: what, why })
    say(`guard refused ${what}: ${why}`)
  }

  const server = createServer((req, res) => {
    let url
    try {
      url = new URL(req.url)
    } catch {
      return res.writeHead(400).end()
    }
    if (!allowed(url.hostname, Number(url.port || 80)))
      return (
        refuse(`${req.method} ${url.host}${url.pathname}`, 'host not allowed'),
        res.writeHead(403).end()
      )
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const kind = classify({
        method: req.method,
        path: url.pathname + url.search,
        body: body.toString('utf8'),
      })
      const over =
        (kind === 'chat' &&
          seen.chat >= maxChat &&
          `more than ${maxChat} chat requests`) ||
        (kind === 'image' &&
          seen.image >= maxImage &&
          `more than ${maxImage} image request`)
      if (over)
        return (
          refuse(`${kind} ${url.host}${url.pathname}`, over),
          res.writeHead(429).end()
        )
      seen[kind] += 1
      note({ kind, host: url.host, path: url.pathname })
      const onward = httpRequest(
        {
          host: url.hostname,
          port: url.port || 80,
          path: url.pathname + url.search,
          method: req.method,
          headers: req.headers,
        },
        (answer) => {
          res.writeHead(answer.statusCode, answer.headers)
          answer.pipe(res)
        },
      )
      onward.on('error', () => res.writeHead(502).end())
      onward.end(body)
    })
  })

  server.on('connect', (req, socket, head) => {
    const [host, port] = req.url.split(':')
    if (!allowed(host, Number(port))) {
      refuse(`CONNECT ${req.url}`, 'host not allowed')
      return socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    }
    if (seen.tunnels >= maxChat + 2) {
      refuse(`CONNECT ${req.url}`, `more than ${maxChat + 2} tunnels`)
      return socket.end('HTTP/1.1 429 Too Many Requests\r\n\r\n')
    }
    seen.tunnels += 1
    const record = { kind: 'tunnel', target: req.url, up: 0, down: 0 }
    note(record)
    const onward = connect(Number(port), host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      onward.write(head)
      onward.pipe(socket)
      socket.pipe(onward)
    })
    socket.on('data', (chunk) => (record.up += chunk.length))
    onward.on('data', (chunk) => (record.down += chunk.length))
    const close = () => {
      socket.destroy()
      onward.destroy()
    }
    onward.on('error', close)
    socket.on('error', close)
  })

  return {
    seen,
    /** Names where the script is, so the log says which step each request belonged to. */
    phase: (name) => {
      phase = name
    },
    listen: () =>
      new Promise((done) =>
        server.listen(0, '127.0.0.1', () =>
          done(`http://127.0.0.1:${server.address().port}`),
        ),
      ),
    stop: () =>
      new Promise((done) => {
        server.close(done)
        server.closeAllConnections()
      }),
  }
}
