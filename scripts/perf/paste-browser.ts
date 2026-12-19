#!/usr/bin/env bun
// Paste, undo and redo through real Chromium and Editor.js on a 1,000-block page: an ISOLATED browser
// harness. It is not product acceptance: there is no server, no sync adapter or outbox, no auth, and the
// "agent" is a second PageSession in the tab whose bytes reach the person's session through
// `importRemote` (the path a pull takes). The keyboard is real (Playwright), the paste is a real Ctrl+V
// from the browser clipboard when the clipboard is available (the mode used is recorded).
//
// Prerequisites: Theorem-UI dependencies installed (`@editorjs/editorjs`, `playwright-core`,
// `@automerge/automerge` 3.5.0-nteract.1) and a Playwright Chromium (~/.cache/ms-playwright/chromium-1248,
// or E2E_CHROMIUM=<binary>). No Rust build, no server, no network beyond 127.0.0.1.
//
//   bun scripts/perf/paste-browser.ts --page <page.automerge> [--reps 3] [--json out.json]

import { readFileSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { blockView, loadPage, outline } from '../../packages/automerge-editorjs/src/index.ts'

const argv = process.argv.slice(2)
const flag = (name: string) => {
  const at = argv.indexOf(name)
  return at >= 0 ? argv[at + 1] : undefined
}
const pagePath = flag('--page')
if (!pagePath) {
  console.error('usage: bun scripts/perf/paste-browser.ts --page <page.automerge> [--reps 3] [--json out.json]')
  process.exit(2)
}
const reps = Number.parseInt(flag('--reps') ?? '3', 10)
const jsonPath = flag('--json')
const pageBytes = new Uint8Array(readFileSync(pagePath))

// Target blocks: paragraphs on one line (so the editable's textContent is the page text), from the middle out.
const reader = loadPage(pageBytes, 'reader')
const ordered = outline(reader).ordered.map(([id]) => id)
const targets = ordered
  .filter((id) => {
    const view = blockView(reader, id)
    return view.kind === 'paragraph' && !view.text.includes('\n') && view.text.length > 0
  })
  .sort((a, b) => Math.abs(ordered.indexOf(a) - ordered.length / 2) - Math.abs(ordered.indexOf(b) - ordered.length / 2))

const built = await Bun.build({
  entrypoints: [new URL('./paste-browser/entry.ts', import.meta.url).pathname],
  target: 'browser',
  // As the Pages E2E: the fork's `webpack` entry carries its wasm inline.
  conditions: ['webpack'],
  format: 'esm',
})
if (!built.success) throw new Error(`bundle failed: ${built.logs.join('\n')}`)
const bundle = await built.outputs[0]!.text()
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/harness.js') return new Response(bundle, { headers: { 'content-type': 'text/javascript' } })
    if (path === '/page.am') return new Response(pageBytes)
    return new Response(
      '<!doctype html><meta charset="utf-8"><title>paste</title><body><div id="editor"></div><script type="module" src="/harness.js"></script></body>',
      { headers: { 'content-type': 'text/html' } },
    )
  },
})

// Paste texts: one line, no trailing or doubled space (contenteditable would turn those into nbsp).
const plainText = (units: number) => {
  let text = ''
  for (let i = 0; text.length < units; i++) text += `${i % 2 === 0 ? 'w' : 'x'}${i % 10} `
  return text.slice(0, units - 1) + 'z'
}
const emojiText = (units: number) => {
  let text = ''
  while (text.length < units) text += '🙂 pasted '
  // Cut on a whole character: an emoji is two units.
  text = text.slice(0, units)
  if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1)
  return text.replace(/ $/, 'z')
}

const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {})
const report: Record<string, unknown> = {
  harness: 'isolated-browser (not product acceptance)',
  chromium: browser.version(),
  bun: Bun.version,
  page: pagePath,
  blocks: ordered.length,
  reps,
}
try {
  const context = await browser.newContext()
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url.origin })
  const page = await context.newPage()
  const consoleLines: string[] = []
  page.on('console', (m) => consoleLines.push(`${m.type()}: ${m.text()}`))
  page.on('pageerror', (e) => consoleLines.push(`pageerror: ${e.message}`))
  await page.goto(server.url.href)
  await page.waitForFunction(() => document.body.dataset.ready === 'true' || document.body.dataset.error, null, {
    timeout: 120000,
  })
  const error = await page.evaluate(() => document.body.dataset.error)
  if (error) throw new Error(`harness failed: ${error}`)
  report.mount = await page.evaluate(() => (window as any).__bench.mount)

  let pasteMode: 'clipboard' | 'synthetic' | null = null
  const paste = async (text: string) => {
    if (pasteMode !== 'synthetic') {
      const wrote = await page
        .evaluate((t) => navigator.clipboard.writeText(t).then(() => true, () => false), text)
        .catch(() => false)
      if (wrote) {
        await page.keyboard.press('Control+V')
        pasteMode ??= 'clipboard'
        return
      }
      pasteMode = 'synthetic'
    }
    // Fallback: the paste event Editor.js handles, with the text on its DataTransfer, after a real keydown.
    await page.keyboard.down('Control')
    await page.evaluate((t) => {
      const data = new DataTransfer()
      data.setData('text/plain', t)
      document.activeElement?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, text)
    await page.keyboard.up('Control')
  }
  const bench = <T>(fn: string, ...args: unknown[]) =>
    page.evaluate(([f, a]) => (window as any).__bench[f as string](...(a as unknown[])), [fn, args] as const) as Promise<T>
  const pause = () => page.waitForTimeout(1200) // past the binding's 1 s undo grouping

  let next = 0
  const cycle = async (units: number, kind: 'plain' | 'emoji', peer: boolean) => {
    const id = targets[next++]
    if (id === undefined) throw new Error('out of target blocks')
    const text = kind === 'plain' ? plainText(units) : emojiText(units)
    const orig = await bench<string>('pageText', id)
    await pause()
    if (!(await bench<boolean>('caretAtEnd', id))) throw new Error(`could not focus ${id}`)
    await bench('armKey')
    await paste(text)
    const pasted = await bench<any>('pasted', id, orig + text)
    let afterUndo = orig
    let afterRedo = orig + text
    let peerEdit
    if (peer) {
      peerEdit = await bench<any>('peerEdit', id, orig.length + 4, 'AGENT')
      const expected = orig + text.slice(0, 4) + 'AGENT' + text.slice(4) + 'AGENT'
      if (peerEdit.text !== expected) throw new Error(`peer edit text differs for ${id}`)
      afterUndo = orig + 'AGENTAGENT'
      afterRedo = orig + text + 'AGENTAGENT'
    }
    await bench('armKey')
    await page.keyboard.press('Control+Z')
    const undo = await bench<any>('keyed', id, afterUndo)
    await bench('armKey')
    await page.keyboard.press('Control+Shift+Z')
    const redo = await bench<any>('keyed', id, afterRedo)
    if (!undo.pageMatches || !redo.pageMatches) throw new Error(`page text differs from the editor for ${id}`)
    return { id, units: text.length, kind, peer, pasted, peerEdit: peerEdit && { importAndRedrawMs: peerEdit.importAndRedrawMs, toPaintMs: peerEdit.toPaintMs }, undo, redo }
  }

  // Warm-up: JIT, Editor.js paste path and the session's first writes, on blocks that are not measured.
  const warm = []
  for (const [units, kind, peer] of [[200, 'plain', false], [200, 'emoji', true], [1000, 'plain', false]] as const) {
    warm.push(await cycle(units, kind, peer))
  }
  report.warmup = warm.map((w) => ({ units: w.units, kind: w.kind, peer: w.peer }))
  const runs = []
  for (const units of [1000, 10000]) {
    for (const kind of ['plain', 'emoji'] as const) {
      for (const peer of [false, true]) {
        for (let rep = 0; rep < reps; rep++) {
          const result = await cycle(units, kind, peer)
          runs.push(result)
          console.log(
            `${units} ${kind} ${peer ? 'peer' : 'solo'} #${rep}: paste dom ${result.pasted.keyToDomMs.toFixed(1)} paint ${result.pasted.keyToPaintMs.toFixed(1)} page ${result.pasted.keyToPageMs.toFixed(1)} | undo session ${result.undo.sessionMs.toFixed(1)} task ${result.undo.keyTaskMs.toFixed(1)} paint ${result.undo.keyToPaintMs.toFixed(1)} | redo session ${result.redo.sessionMs.toFixed(1)} task ${result.redo.keyTaskMs.toFixed(1)} paint ${result.redo.keyToPaintMs.toFixed(1)}`,
          )
        }
      }
    }
  }
  report.pasteMode = pasteMode
  report.runs = runs
  const median = (xs: number[]) => +[...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!.toFixed(1)
  const summary: Record<string, unknown> = {}
  for (const units of [1000, 10000]) {
    for (const kind of ['plain', 'emoji']) {
      for (const peer of [false, true]) {
        const rs = runs.filter((r) => r.units >= units - 1 && r.units <= units && r.kind === kind && r.peer === peer)
        summary[`${units} ${kind} ${peer ? 'peer' : 'solo'}`] = {
          pasteKeyToPaintMs: median(rs.map((r) => r.pasted.keyToPaintMs)),
          pasteKeyToPageMs: median(rs.map((r) => r.pasted.keyToPageMs)),
          sessionInsertMs: median(rs.map((r) => r.pasted.sessionWrites.reduce((s: number, w: any) => s + w.ms, 0))),
          ...(peer ? { peerImportRedrawMs: median(rs.map((r) => r.peerEdit.importAndRedrawMs)) } : {}),
          undoSessionMs: median(rs.map((r) => r.undo.sessionMs)),
          undoKeyTaskMs: median(rs.map((r) => r.undo.keyTaskMs)),
          undoKeyToPaintMs: median(rs.map((r) => r.undo.keyToPaintMs)),
          redoSessionMs: median(rs.map((r) => r.redo.sessionMs)),
          redoKeyTaskMs: median(rs.map((r) => r.redo.keyTaskMs)),
          redoKeyToPaintMs: median(rs.map((r) => r.redo.keyToPaintMs)),
        }
      }
    }
  }
  report.summaryMedianMs = summary
  report.flushStats = await page.evaluate(() => (window as any).__bench.flushStats())
  console.log('flushStats', JSON.stringify(report.flushStats))
  report.console = consoleLines.filter((l) => !l.startsWith('debug'))
  console.log(JSON.stringify(summary, null, 1))
} finally {
  await browser.close()
  server.stop(true)
  if (jsonPath) writeFileSync(jsonPath, JSON.stringify(report, null, 1))
}
