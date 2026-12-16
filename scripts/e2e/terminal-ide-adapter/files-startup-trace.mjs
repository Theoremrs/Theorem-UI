#!/usr/bin/env node
/**
 * What opening /code asks the Files owner for (docs/plans/files-namespace/PLAN.md, F1 "Live").
 *
 * Mounts the real /code page in a fresh signed-in browser (mounted.mjs, the IDE adapter's own
 * connector), lets it settle, and reports every request to /api/files/v1 with its query, status and
 * time. Startup must never list the whole workspace: a `GET /entries` without `parent` is a
 * whole-tree read, and the trace exits 1 when it finds one.
 *
 * Positive control: after the /code window it opens Vault mode, whose tree lists the whole
 * workspace, and exits 2 unless the same reading finds that listing. A zero for /code is only
 * reported beside a control that found one.
 *
 *   THEOREM_IDE_UI_ORIGIN=http://localhost:3102 node scripts/e2e/terminal-ide-adapter/files-startup-trace.mjs [out.json]
 *
 * Env: THEOREM_IDE_UI_ACCOUNT (default claude-e2e), THEOREM_IDE_CHROME, FILES_TRACE_SETTLE_MS
 * (default 20000), THEOREM_IDE_UI_MOUNT_TIMEOUT_MS.
 */

import fs from 'node:fs'
import { connectMounted } from './mounted.mjs'

const ui = process.env.THEOREM_IDE_UI_ORIGIN ?? 'http://localhost:3102'
const settle = Number(process.env.FILES_TRACE_SETTLE_MS ?? 20_000)
const out = process.argv[2]

const session = await connectMounted({
  ui,
  account: process.env.THEOREM_IDE_UI_ACCOUNT ?? 'claude-e2e',
  chrome: process.env.THEOREM_IDE_CHROME,
  ...(process.env.THEOREM_IDE_UI_MOUNT_TIMEOUT_MS ? { timeout: Number(process.env.THEOREM_IDE_UI_MOUNT_TIMEOUT_MS) } : {}),
})
const mountedAt = Date.now() - session.opened
await session.page.waitForTimeout(settle)
const mounts = await session.mounts().catch(() => null)
const controlFrom = Date.now() - session.opened
await session.page.goto(new URL('/vault', ui).href, { waitUntil: 'domcontentloaded' })
await session.page.waitForTimeout(Math.min(settle, 15_000))
await session.close()

// One row per Files request, from the browser's own request events: sent, then finished or failed.
const rows = []
const open = new Map()
for (const entry of session.requests) {
  const url = new URL(entry.url)
  const at = url.pathname.indexOf('/api/files/v1/')
  if (at < 0) continue
  const key = `${entry.method} ${entry.url}`
  if (entry.outcome === 'sent') {
    const row = {
      phase: entry.at_ms < controlFrom ? 'code' : 'control',
      method: entry.method,
      route: url.pathname.slice(at + '/api/files/v1'.length),
      query: Object.fromEntries([...url.searchParams].filter(([name]) => name !== 'schema')),
      sent_ms: entry.at_ms,
    }
    rows.push(row)
    open.set(key, [...(open.get(key) ?? []), row])
  } else {
    const row = open.get(key)?.shift()
    if (!row) continue
    row.done_ms = entry.at_ms
    row.took_ms = entry.at_ms - row.sent_ms
    row.status = entry.status ?? null
    if (entry.outcome === 'failed') row.failure = entry.failure
  }
}

const listsAll = (row) => row.method === 'GET' && row.route === '/entries' && !('parent' in row.query)
const wholeTree = rows.filter((row) => row.phase === 'code' && listsAll(row))
const controlFound = rows.filter((row) => row.phase === 'control' && listsAll(row)).length
const report = {
  ui,
  mounted_ms: mountedAt,
  settle_ms: settle,
  modules: Array.isArray(mounts) ? mounts.map((m) => m.module) : null,
  files_requests: rows,
  whole_tree_reads: wholeTree.length,
  control_whole_tree_reads: controlFound,
  page_errors: session.problems,
}
const text = JSON.stringify(report, null, 2)
if (out) fs.writeFileSync(out, text + '\n')
console.log(text)
process.exit(wholeTree.length ? 1 : controlFound ? 0 : 2)
