/**
 * Real standalone OS-process disk-backed durable store daemon for Live
 * Computation 1.0 acceptance diagnostics (LC-P-03, LC-P-08, LC-P-09).
 *
 * Writes acknowledged state, raw binary assets, cables native closures,
 * settled external effect receipts, and durable reusable catalog components
 * atomically to disk. Designed to be killed with OS `SIGKILL` and respawned
 * with a fresh PID so reopen reads strictly from durable disk storage.
 */
import http from 'node:http'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    dir: { type: 'string' },
    port: { type: 'string', default: '0' },
  },
})

if (!values.dir) {
  console.error('Missing --dir <storeDir>')
  process.exit(1)
}

const storeDir = resolve(values.dir)
const recordsDir = resolve(storeDir, 'records')
const assetsDir = resolve(storeDir, 'assets')
const catalogPath = resolve(storeDir, 'catalog.json')
const effectsPath = resolve(storeDir, 'effects.json')

await mkdir(recordsDir, { recursive: true })
await mkdir(assetsDir, { recursive: true })

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

async function atomicWrite(targetPath, data) {
  const tmp = `${targetPath}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, data)
  await rename(tmp, targetPath)
}

async function readJsonOr(filePath, fallback) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch {
    return fallback
  }
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks)
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(body.length),
  })
  res.end(body)
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const pathname = url.pathname

    if (req.method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, { ok: true, pid: process.pid, storeDir })
    }

    // Durable session/package save & reopen
    if (req.method === 'PUT' && pathname.startsWith('/records/')) {
      const id = decodeURIComponent(pathname.slice('/records/'.length)).replace(/[^a-zA-Z0-9._:-]/g, '_')
      const raw = await readBody(req)
      const parsed = JSON.parse(raw.toString('utf8'))
      const filePath = resolve(recordsDir, `${id}.json`)
      const serialized = Buffer.from(JSON.stringify(parsed, null, 2) + '\n', 'utf8')
      await atomicWrite(filePath, serialized)
      return sendJson(res, 200, {
        acknowledged: true,
        id,
        pid: process.pid,
        sha256: sha256(serialized),
        savedAt: new Date().toISOString(),
      })
    }

    if (req.method === 'GET' && pathname.startsWith('/records/')) {
      const id = decodeURIComponent(pathname.slice('/records/'.length)).replace(/[^a-zA-Z0-9._:-]/g, '_')
      const filePath = resolve(recordsDir, `${id}.json`)
      const raw = await readFile(filePath)
      return sendJson(res, 200, {
        pid: process.pid,
        reopenSource: 'durable-store',
        sha256: sha256(raw),
        data: JSON.parse(raw.toString('utf8')),
      })
    }

    // Binary durable assets (native .blend/parametric source, derived .glb, generated PNGs, cables patches)
    if (req.method === 'PUT' && pathname.startsWith('/assets/')) {
      const id = decodeURIComponent(pathname.slice('/assets/'.length)).replace(/[^a-zA-Z0-9._:-]/g, '_')
      const bytes = await readBody(req)
      const filePath = resolve(assetsDir, `${id}.bin`)
      await atomicWrite(filePath, bytes)
      return sendJson(res, 200, {
        acknowledged: true,
        id,
        pid: process.pid,
        bytesLength: bytes.length,
        sha256: sha256(bytes),
      })
    }

    if (req.method === 'GET' && pathname.startsWith('/assets/')) {
      const id = decodeURIComponent(pathname.slice('/assets/'.length)).replace(/[^a-zA-Z0-9._:-]/g, '_')
      const filePath = resolve(assetsDir, `${id}.bin`)
      const bytes = await readFile(filePath)
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(bytes.length),
        'x-theorem-sha256': sha256(bytes),
        'x-theorem-pid': String(process.pid),
      })
      res.end(bytes)
      return
    }

    // Durable component catalog
    if (req.method === 'GET' && pathname === '/catalog') {
      const catalog = await readJsonOr(catalogPath, { components: [] })
      return sendJson(res, 200, { pid: process.pid, components: catalog.components })
    }

    if (req.method === 'POST' && pathname === '/catalog') {
      const raw = await readBody(req)
      const entry = JSON.parse(raw.toString('utf8'))
      const catalog = await readJsonOr(catalogPath, { components: [] })
      const filtered = catalog.components.filter((c) => c.id !== entry.id)
      filtered.push(entry)
      await atomicWrite(catalogPath, Buffer.from(JSON.stringify({ components: filtered }, null, 2) + '\n', 'utf8'))
      return sendJson(res, 200, { acknowledged: true, pid: process.pid, component: entry })
    }

    // Durable settled external effects ledger
    if (req.method === 'GET' && pathname === '/effects') {
      const effects = await readJsonOr(effectsPath, {
        providerSubmissionIds: [],
        physicalEffectIds: [],
        settled: {},
      })
      return sendJson(res, 200, { pid: process.pid, ...effects })
    }

    if (req.method === 'POST' && pathname === '/effects') {
      const raw = await readBody(req)
      const body = JSON.parse(raw.toString('utf8'))
      const effects = await readJsonOr(effectsPath, {
        providerSubmissionIds: [],
        physicalEffectIds: [],
        settled: {},
      })
      if (body.providerSubmissionId && !effects.providerSubmissionIds.includes(body.providerSubmissionId)) {
        effects.providerSubmissionIds.push(body.providerSubmissionId)
        effects.providerSubmissionIds.sort()
      }
      if (body.physicalEffectId && !effects.physicalEffectIds.includes(body.physicalEffectId)) {
        effects.physicalEffectIds.push(body.physicalEffectId)
        effects.physicalEffectIds.sort()
      }
      if (body.operationId) {
        effects.settled[body.operationId] = body
      }
      await atomicWrite(effectsPath, Buffer.from(JSON.stringify(effects, null, 2) + '\n', 'utf8'))
      return sendJson(res, 200, { acknowledged: true, pid: process.pid, effects })
    }

    return sendJson(res, 404, { error: 'Not found', pathname })
  } catch (error) {
    return sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
  }
})

server.listen(Number(values.port) || 0, '127.0.0.1', () => {
  const addr = server.address()
  console.log(JSON.stringify({ ready: true, pid: process.pid, port: addr.port, storeDir }))
})
