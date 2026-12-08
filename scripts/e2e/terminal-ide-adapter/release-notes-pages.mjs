// SOURCING: node:http only — the loopback release-notes source the live dependency watch fetches
// (prepared-intelligence and Gate B integrated journeys). Unlike a fixed page table, each page is read
// from PAGES_DIR/<name>.json on every request, so a journey changes a source the way an outside
// publisher does: by writing that file, with no UI, agent or owner call involved. Every request is
// appended to PAGES_DIR/requests.ndjson so a journey can read back which fetches the owner made.
//
//   PAGES_DIR=<dir> PORT=8487 node scripts/e2e/terminal-ide-adapter/release-notes-pages.mjs
//
// A page file is {"title": "...", "body": "..."}; a missing file answers 404.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

const DIR = process.env.PAGES_DIR
if (!DIR) {
  console.error('Set PAGES_DIR to the directory holding the page files.')
  process.exit(1)
}
mkdirSync(DIR, { recursive: true })

// The three release notes the earlier journeys used, written only when absent.
const SEED = {
  a: ['serde 2.0 released', 'serde 2.0 removes the derive feature flag and renames the rename_all attribute to case. Code using derive must migrate.'],
  b: ['serde 1.0.221', 'serde 1.0.221 fixes a typo in the documentation. Nothing else changes.'],
  c: ['serde_json 1.0.140', 'serde_json 1.0.140 adds a to_writer_pretty helper. Existing APIs are unchanged.'],
}
for (const [name, [title, body]] of Object.entries(SEED)) {
  const file = path.join(DIR, `${name}.json`)
  if (!existsSync(file)) writeFileSync(file, `${JSON.stringify({ title, body })}\n`)
}

const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

createServer((req, res) => {
  const name = (req.url ?? '').replace(/^\//, '').split('?')[0]
  let page = null
  if (/^[a-z0-9-]+$/.test(name)) {
    try {
      page = JSON.parse(readFileSync(path.join(DIR, `${name}.json`), 'utf8'))
    } catch {}
  }
  appendFileSync(path.join(DIR, 'requests.ndjson'), `${JSON.stringify({ at_ms: Date.now(), method: req.method, url: req.url, status: page ? 200 : 404 })}\n`)
  if (!page) {
    res.writeHead(404)
    res.end()
    return
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(`<!doctype html><html><head><title>${escape(page.title)}</title></head><body><h1>${escape(page.title)}</h1><p>${escape(page.body)}</p></body></html>`)
}).listen(Number(process.env.PORT ?? 8487), '127.0.0.1', () => console.log('pages ready'))
