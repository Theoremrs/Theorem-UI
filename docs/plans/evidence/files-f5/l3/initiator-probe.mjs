// SOURCING: playwright-core CDP session. Who asks for the whole Files tree on a route.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { UI } from '../../../../../scripts/e2e/config.mjs'
const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM })
const context = await browser.newContext({ storageState: join(homedir(), '.theorem/e2e/browser-state.json') })
const page = await context.newPage()
const cdp = await context.newCDPSession(page)
await cdp.send('Network.enable')
await cdp.send('Debugger.enable')
await cdp.send('Debugger.setAsyncCallStackDepth', { maxDepth: 32 })
cdp.on('Network.requestWillBeSent', ({ request, initiator }) => {
  if (!request.url.includes('/api/files/v1/entries')) return
  const frames = []
  for (let stack = initiator.stack; stack; stack = stack.parent) {
    for (const f of stack.callFrames) frames.push(`${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}:${f.columnNumber + 1}`)
  }
  console.log('REQUEST', new URL(request.url).search)
  console.log(frames.slice(0, 40).map((f) => '  ' + f).join('\n'))
})
await page.goto(`${UI}${process.env.F5_ROUTE}`)
await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {})
await page.waitForTimeout(2000)
await browser.close()
