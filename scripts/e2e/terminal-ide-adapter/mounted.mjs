// SOURCING: playwright-core (already the e2e driver, scripts/e2e/lib.mjs) and the Chrome DevTools
// Protocol Accessibility domain through it. lib.mjs's open() is not reused: it logs to stdout,
// which is this adapter's NDJSON protocol channel, and installs process-exit crash handlers.
//
// The mounted /code page, read the way a person's browser has it: module elements and their
// geometry (dom), document.elementFromPoint (hit_test) and Chrome's accessibility tree (a11y).
// Nothing here keeps a model of the page; every answer is read from the page when asked.
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

/**
 * Faults injected into the mounted page for the mutation check (THEOREM_IDE_ADAPTER_FAULT).
 * `duplicate-view` mounts a second element carrying the Editor's view identity whenever the Editor
 * mounts; `wrong-focus` moves focus out of the Editor whenever the Editor takes it.
 */
const FAULT_SCRIPTS = {
  'duplicate-view': () => {
    const dup = () => {
      for (const el of document.querySelectorAll('[data-code-module="editor"]:not([data-fault-clone])')) {
        if (el.parentElement?.querySelector(':scope > [data-fault-clone]')) continue
        const clone = el.cloneNode(true)
        clone.setAttribute('data-fault-clone', '')
        el.after(clone)
      }
    }
    new MutationObserver(dup).observe(document, { childList: true, subtree: true })
  },
  'wrong-focus': () => {
    document.addEventListener(
      'focusin',
      (event) => {
        const target = event.target
        if (target instanceof Element && target.closest('[data-code-module="editor"]')) {
          queueMicrotask(() => {
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
          })
        }
      },
      true,
    )
  },
}

export const FAULTS = Object.keys(FAULT_SCRIPTS)

async function signIn(context, ui, account, timeout) {
  const door = await context.newPage()
  await door.goto(`${ui}/login`, { waitUntil: 'domcontentloaded', timeout })
  await door.getByRole('button', { name: /sign in|continue/i }).first().click()
  await door.locator('input[name="login"]').fill(account)
  // The local development identity provider takes any password; this one is thrown away.
  await door.locator('input[name="password"]').fill(randomBytes(12).toString('hex'))
  await door.getByRole('button', { name: 'Sign-in' }).click()
  await door.getByRole('button', { name: 'Continue' }).click()
  await door.waitForURL((url) => url.href.startsWith(ui) && !url.pathname.startsWith('/login'), { timeout })
  await door.close()
}

/** Reads every mounted Code module from the page. Runs in the page. */
function readMountsInPage() {
  const active = document.activeElement
  const rectOf = (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }
  return [...document.querySelectorAll('[data-code-module]')].map((el) => {
    const rect = rectOf(el)
    const panel = el.querySelector('[data-ratzilla-panel]')
    const input = el.querySelector('textarea[aria-label]')
    const grid = el.querySelector('[data-terminal-grid]')
    const shown =
      rect.width > 0 &&
      rect.height > 0 &&
      (typeof el.checkVisibility !== 'function' || el.checkVisibility()) &&
      !el.closest('[inert]')
    return {
      module: el.getAttribute('data-code-module'),
      instance: el.getAttribute('data-module-instance'),
      workspace_id: el.getAttribute('data-workspace-id'),
      runtime: el.getAttribute('data-workspace-runtime'),
      editor_path: el.getAttribute('data-editor-path'),
      editor_modified: el.getAttribute('data-editor-modified'),
      editor_historical: el.getAttribute('data-editor-historical'),
      panel_kind: panel?.getAttribute('data-ratzilla-panel') ?? null,
      continuity_key: panel?.getAttribute('data-panel-continuity-key') ?? null,
      input_label: input?.getAttribute('aria-label') ?? null,
      rect,
      shown,
      focused: Boolean(active && el.contains(active)),
      rendered_text: grid ? grid.innerText : null,
    }
  })
}

/** Composer, terminal input and focus, from geometry and hit-testing. Runs in the page. */
function readLayoutInPage() {
  const rectOf = (el) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }
  const describe = (el) => {
    if (!el || el === document.body || el === document.documentElement) return 'document-body'
    const composer = el.closest('[aria-label="Message input"]')
    if (composer) return 'composer-input'
    const mod = el.closest('[data-code-module]')
    if (mod) return `code:${mod.getAttribute('data-module-instance') ?? mod.getAttribute('data-code-module')}`
    return (
      el.getAttribute('aria-label') ||
      el.id ||
      el.getAttribute('data-slot') ||
      el.tagName.toLowerCase()
    )
  }
  const composer = document.querySelector('[aria-label="Message input"]')
  const composerRect = rectOf(composer)
  let hit = null
  let hitPoint = null
  if (composerRect && composerRect.width > 0 && composerRect.height > 0) {
    hitPoint = {
      x: composerRect.x + composerRect.width / 2,
      y: composerRect.y + composerRect.height / 2,
    }
    hit = document.elementFromPoint(hitPoint.x, hitPoint.y)
  }
  const terminalGrid = [...document.querySelectorAll('[data-code-module="terminal"] [data-terminal-grid]')].find(
    (el) => el.getBoundingClientRect().width > 0,
  )
  return {
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      device_scale_factor: window.devicePixelRatio,
    },
    focus_target: describe(document.activeElement),
    composer: {
      visible: Boolean(
        composer &&
          composerRect.width > 0 &&
          composerRect.height > 0 &&
          (typeof composer.checkVisibility !== 'function' || composer.checkVisibility()),
      ),
      input_rect: composerRect,
      center_hit_point: hitPoint,
      center_hit_target: hit ? describe(hit) : null,
      draft: composer ? composer.innerText.replace(/\n$/, '') : null,
    },
    terminal_input_rect: rectOf(terminalGrid ?? null),
  }
}

/** The focused node as Chrome's accessibility tree has it (role and computed name). */
async function focusedAccessible(page) {
  const cdp = await page.context().newCDPSession(page)
  try {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    const focused = nodes.filter((n) => (n.properties ?? []).some((p) => p.name === 'focused' && p.value?.value === true))
    const node = focused.at(-1)
    return node ? { role: node.role?.value ?? null, name: node.name?.value ?? null } : null
  } finally {
    await cdp.detach().catch(() => {})
  }
}

export async function connectMounted({ ui, account, stateFile, chrome, fault, timeout = 120_000 }) {
  if (fault && !FAULT_SCRIPTS[fault]) throw new Error(`Unknown THEOREM_IDE_ADAPTER_FAULT "${fault}"; known: ${FAULTS.join(', ')}`)
  const executablePath = chrome || (existsSync(MAC_CHROME) ? MAC_CHROME : undefined)
  const browser = await chromium.launch(executablePath ? { executablePath, headless: true } : { channel: 'chromium' })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    storageState: stateFile && existsSync(stateFile) ? stateFile : undefined,
  })
  const asked = await context.request.get(`${ui}/api/chat/v1/bootstrap`, { timeout })
  if (asked.status() === 401) {
    await signIn(context, ui, account, timeout)
    if (stateFile) await context.storageState({ path: stateFile })
  }
  if (fault) await context.addInitScript(FAULT_SCRIPTS[fault])
  const page = await context.newPage()
  page.setDefaultTimeout(30_000)
  const problems = []
  page.on('pageerror', (error) => problems.push(String(error).slice(0, 300)))
  await page.goto(`${ui}/code`, { waitUntil: 'domcontentloaded', timeout })
  const bound = page.locator('[data-code-module][data-workspace-id]').first()
  await bound.waitFor({ state: 'attached', timeout })
  const workspaceId = await bound.getAttribute('data-workspace-id')
  const session = {
    ui,
    browser,
    context,
    page,
    problems,
    fault: fault || null,
    workspaceId,
    async mounts() {
      return page.evaluate(readMountsInPage)
    },
    async layout() {
      const layout = await page.evaluate(readLayoutInPage)
      layout.focus_accessible = await focusedAccessible(page)
      return layout
    },
    focusedAccessible: () => focusedAccessible(page),
    /**
     * Opens a workspace file the way a person does: a double press on the file's row in the mounted
     * Files panel (a single press only selects the row). The accessible tree item locates the row;
     * the overlay is inert to the pointer, so the press lands on the grid cells beneath it, which is
     * what handles it.
     */
    async openFromFiles(path) {
      await page.getByRole('tab', { name: 'Files', exact: true }).first().click()
      const files = page.locator('[data-code-module="files"]').first()
      const item = files.getByRole('treeitem', { name: path, exact: true }).first()
      await item.waitFor({ state: 'visible', timeout: 30_000 })
      const box = await item.boundingBox()
      if (!box) throw new Error(`The Files row for ${path} has no on-screen box`)
      await page.mouse.dblclick(box.x + Math.min(box.width / 2, 40), box.y + box.height / 2)
      await page
        .locator(`[data-code-module="editor"][data-editor-path=${JSON.stringify(path)}]`)
        .first()
        .waitFor({ state: 'visible', timeout: 30_000 })
    },
    /** A pointer press at the centre of a shown module element carrying this instance. */
    async pressModule(instance) {
      const target = page.locator(`[data-code-module][data-module-instance=${JSON.stringify(instance)}]`).first()
      await target.waitFor({ state: 'visible', timeout: 30_000 })
      const box = await target.boundingBox()
      if (!box) throw new Error(`The ${instance} module has no on-screen box`)
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    },
    async setComposerDraft(text) {
      const composer = page.locator('[aria-label="Message input"]').first()
      await composer.click()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
      await page.keyboard.press('Backspace')
      if (text) await page.keyboard.insertText(text)
    },
    async close() {
      await browser.close().catch(() => {})
    },
  }
  return session
}
