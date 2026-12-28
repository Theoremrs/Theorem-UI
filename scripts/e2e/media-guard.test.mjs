// node --test scripts/e2e/media-guard.test.mjs
// Fixtures only: nothing here reaches past 127.0.0.1, and no real key is read.
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  capVerdict,
  classify,
  createGuard,
  keyFigures,
  readKeyFile,
  redactor,
} from './media-guard.mjs'

const GOOD = { limit: 0.5, limit_reset: null, limit_remaining: 0.5, usage: 0 }

test('the cap holds only on a key limited to the approval, never resetting', () => {
  assert.equal(capVerdict(GOOD).ok, true)
  assert.equal(
    capVerdict({ ...GOOD, limit: 0.25, limit_remaining: 0.2 }).ok,
    true,
  )
  for (const [name, data] of [
    ['limit null', { ...GOOD, limit: null }],
    ['limit 1.0', { ...GOOD, limit: 1.0 }],
    ['limit_reset daily', { ...GOOD, limit_reset: 'daily' }],
    ['limit_remaining 0.9', { ...GOOD, limit_remaining: 0.9 }],
    ['limit_remaining missing', { ...GOOD, limit_remaining: undefined }],
    ['limit a string', { ...GOOD, limit: '0.5' }],
    ['no data', undefined],
  ]) {
    const verdict = capVerdict(data)
    assert.equal(verdict.ok, false, name)
    assert.ok(verdict.problems.length > 0, name)
  }
})

test('only the four figures are kept from the key endpoint', () => {
  assert.deepEqual(
    keyFigures({
      ...GOOD,
      usage: 0.01,
      label: 'sk-or-v1-secretsecret',
      hash: 'abc',
    }),
    { limit: 0.5, limit_reset: null, limit_remaining: 0.5, usage: 0.01 },
  )
})

test('the key file is refused unless it is one line only its owner can read', () => {
  const dir = mkdtempSync(join(tmpdir(), 'media-guard-'))
  try {
    assert.throws(
      () => readKeyFile(undefined),
      /OPENROUTER_KEY_FILE is not set/,
    )
    assert.throws(() => readKeyFile(join(dir, 'absent')), /cannot be read/)
    const file = join(dir, 'key')
    writeFileSync(file, 'sk-or-v1-fixturefixturefixture\n')
    chmodSync(file, 0o644)
    assert.throws(() => readKeyFile(file), /readable by others/)
    chmodSync(file, 0o600)
    assert.equal(readKeyFile(file), 'sk-or-v1-fixturefixturefixture')
    writeFileSync(file, 'one\ntwo\n')
    assert.throws(() => readKeyFile(file), /exactly one line/)
    writeFileSync(file, '\n')
    assert.throws(() => readKeyFile(file), /exactly one line/)
    // The message names the file, never what is in it.
    writeFileSync(file, 'sk-or-v1-fixturefixturefixture\nsecond\n')
    assert.throws(
      () => readKeyFile(file),
      (error) => !/fixturefixture/.test(error.message),
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('redaction takes out the key and anything shaped like one', () => {
  const redact = redactor('plain-secret-value')
  assert.equal(redact('a plain-secret-value b'), 'a [redacted] b')
  assert.equal(redact('sk-or-v1-abcdef0123456789'), '[redacted]')
  assert.equal(
    redact('authorization: Bearer abcdefghijklmnop12345'),
    'authorization: [redacted]',
  )
  assert.equal(redact('nothing to hide'), 'nothing to hide')
})

test('a request is told apart by what can be seen of it', () => {
  const chat = JSON.stringify({ model: 'm', messages: [] })
  const image = JSON.stringify({
    model: 'google/gemini-2.5-flash-image',
    modalities: ['image', 'text'],
  })
  assert.equal(classify({ method: 'GET', path: '/api/v1/models' }), 'directory')
  assert.equal(
    classify({ method: 'POST', path: '/api/v1/chat/completions', body: chat }),
    'chat',
  )
  assert.equal(
    classify({ method: 'POST', path: '/api/v1/chat/completions', body: image }),
    'image',
  )
  assert.equal(
    classify({ method: 'POST', path: '/api/v1/images', body: '{}' }),
    'image',
  )
  assert.equal(classify({ method: 'GET', path: '/elsewhere' }), 'other')
})

/** One HTTP request through the guard, as an engine honouring HTTP_PROXY would send it. */
const through = (guardUrl, target, { method = 'POST', body = '' } = {}) =>
  new Promise((done, fail) => {
    const guard = new URL(guardUrl)
    const req = request(
      {
        host: guard.hostname,
        port: guard.port,
        method,
        path: target,
        headers: { host: new URL(target).host },
      },
      (res) => {
        res.resume()
        res.on('end', () => done(res.statusCode))
      },
    )
    req.on('error', fail)
    req.end(body)
  })

test('the guard lets one image request through, refuses a second and any chat past the cap', async () => {
  const upstream = createServer((req, res) => {
    req.resume()
    req.on('end', () => res.writeHead(200).end('{}'))
  })
  await new Promise((done) => upstream.listen(0, '127.0.0.1', done))
  const port = upstream.address().port
  const guard = createGuard({
    allowed: (host, p) => host === '127.0.0.1' && p === port,
    maxChat: 2,
  })
  const url = await guard.listen()
  const at = `http://127.0.0.1:${port}/api/v1/chat/completions`
  const chat = JSON.stringify({ model: 'm' })
  const image = JSON.stringify({ model: 'x', modalities: ['image', 'text'] })
  try {
    assert.equal(
      await through(url, `http://127.0.0.1:${port}/api/v1/models`, {
        method: 'GET',
      }),
      200,
    )
    assert.equal(await through(url, at, { body: image }), 200)
    assert.equal(await through(url, at, { body: image }), 429, 'a second image')
    assert.equal(await through(url, at, { body: chat }), 200)
    assert.equal(await through(url, at, { body: chat }), 200)
    assert.equal(await through(url, at, { body: chat }), 429, 'a third chat')
    assert.equal(
      await through(url, 'http://127.0.0.2:9/api/v1/models', { method: 'GET' }),
      403,
      'another host',
    )
    assert.deepEqual(
      {
        directory: guard.seen.directory,
        chat: guard.seen.chat,
        image: guard.seen.image,
      },
      { directory: 1, chat: 2, image: 1 },
    )
    assert.equal(guard.seen.refused.length, 3)
  } finally {
    await guard.stop()
    upstream.close()
  }
})

test('a tunnel to any target but the one allowed is refused', async () => {
  const guard = createGuard({
    allowed: (host, port) => host === 'openrouter.ai' && port === 443,
  })
  const url = new URL(await guard.listen())
  try {
    const status = await new Promise((done, fail) => {
      const req = request({
        host: url.hostname,
        port: url.port,
        method: 'CONNECT',
        path: 'example.org:443',
      })
      req.on('connect', (res, socket) => {
        socket.destroy()
        done(res.statusCode)
      })
      req.on('error', fail)
      req.end()
    })
    assert.equal(status, 403)
    assert.equal(guard.seen.tunnels, 0)
    assert.equal(guard.seen.refused.length, 1)
  } finally {
    await guard.stop()
  }
})
