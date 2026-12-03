/**
 * Real standalone durable snapshot store daemon for P-06 crash/process-loss durability.
 *
 * Runs as an independent OS process (`oldPid`), flushes acknowledged snapshots to
 * disk with `fsync` + atomic `rename`, can be terminated with `SIGKILL`, and restarts
 * as a fresh OS process (`newPid !== oldPid`) serving snapshots strictly from disk.
 */
import http from 'node:http'
import { createHash } from 'node:crypto'
import { mkdir, open, readFile, rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    dir: { type: 'string' },
    port: { type: 'string', default: '0' },
  },
})

if (!values.dir) {
  console.error('Usage: node immersive-1.1-store-daemon.mjs --dir <storeDir> [--port 0]')
  process.exit(2)
}

const storeDir = resolve(values.dir)
await mkdir(storeDir, { recursive: true })

const safeKey = (key) => /^[A-Za-z0-9._:-]+$/.test(key) && !key.includes('..')

function readBody(req) {
  return new Promise((done, reject) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => done(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res, statusCode, payload) {
  const body = Buffer.from(JSON.stringify(payload) + '\n', 'utf8')
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
  })
  res.end(body)
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      })
      res.end()
      return
    }

    const url = new URL(req.url ?? '/', 'http://127.0.0.1')

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, { ok: true, pid: process.pid, storeDir })
      return
    }

    if (req.method === 'POST' && url.pathname === '/snapshots') {
      const raw = await readBody(req)
      const parsed = JSON.parse(raw)
      const storeKey = String(parsed.storeKey ?? `snap-${Date.now()}-${process.pid}`)
      if (!safeKey(storeKey)) {
        sendJson(res, 400, { error: 'invalid storeKey' })
        return
      }
      const record = {
        schema: 'theorem.immersive.durable-snapshot/1',
        storeKey,
        savedAt: new Date().toISOString(),
        savedByPid: process.pid,
        snapshot: parsed.snapshot,
      }
      const bytes = Buffer.from(JSON.stringify(record, null, 2) + '\n', 'utf8')
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      const tmpPath = resolve(storeDir, `${storeKey}.${process.pid}.tmp`)
      const finalPath = resolve(storeDir, `${storeKey}.json`)

      const fh = await open(tmpPath, 'w')
      try {
        await fh.writeFile(bytes)
        await fh.sync()
      } finally {
        await fh.close()
      }
      await rename(tmpPath, finalPath)

      sendJson(res, 200, {
        status: 'acknowledged',
        storeKey,
        stateRevision: parsed.snapshot?.revision ?? '0',
        definitionRevision: parsed.snapshot?.definitionRevision ?? '0',
        pid: process.pid,
        sha256,
        bytes: bytes.length,
        diskPath: finalPath,
      })
      return
    }

    if (req.method === 'GET' && url.pathname.startsWith('/snapshots/')) {
      const storeKey = decodeURIComponent(url.pathname.slice('/snapshots/'.length))
      if (!safeKey(storeKey)) {
        sendJson(res, 400, { error: 'invalid storeKey' })
        return
      }
      const finalPath = resolve(storeDir, `${storeKey}.json`)
      try {
        const raw = await readFile(finalPath, 'utf8')
        const record = JSON.parse(raw)
        sendJson(res, 200, {
          ...record,
          reopenedByPid: process.pid,
          reopenSource: 'durable-store',
        })
      } catch (error) {
        if (error?.code === 'ENOENT') {
          sendJson(res, 404, { error: `Snapshot ${storeKey} not found` })
          return
        }
        throw error
      }
      return
    }

    sendJson(res, 404, { error: 'not found' })
  } catch (error) {
    sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
  }
})

server.listen(Number(values.port) || 0, '127.0.0.1', () => {
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  process.stdout.write(
    JSON.stringify({ ready: true, pid: process.pid, port, storeDir }) + '\n',
  )
})
