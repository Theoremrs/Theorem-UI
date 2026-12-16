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
  // The legacy IDE frame coming back: once /code mounts, an iframe loading /theia/ is added beside it.
  // The IDE-061 journey must fail under it (a request under /theia and a frame from it).
  'theia-frame': () => {
    const add = () => {
      if (!document.querySelector('[data-code-module]') || document.querySelector('iframe[data-fault-theia]')) return
      const frame = document.createElement('iframe')
      frame.setAttribute('data-fault-theia', '')
      frame.src = '/theia/index.html'
      document.body.append(frame)
    }
    new MutationObserver(add).observe(document, { childList: true, subtree: true })
  },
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
  // A stack frame that opens the wrong line: a press on the Debug panel's top frame is turned into a press
  // on the frame below it (its caller, at another line), so the Editor reveals the caller's line. The
  // IDE-068 debug journey must fail on its frame-opens-in-the-Editor row alone.
  'debug-frame-wrong-line': () => {
    document.addEventListener(
      'click',
      (event) => {
        const target = event.target instanceof Element ? event.target.closest('[data-debug-frame]') : null
        if (!target || target.hasAttribute('data-fault-redirected')) return
        const frames = [...(target.closest('ul')?.querySelectorAll('[data-debug-frame]') ?? [])]
        const other = frames[frames.indexOf(target) + 1]
        if (!other) return
        event.preventDefault()
        event.stopImmediatePropagation()
        other.setAttribute('data-fault-redirected', '')
        other.click()
        other.removeAttribute('data-fault-redirected')
      },
      true,
    )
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
export function readMountsInPage() {
  const active = document.activeElement
  const rectOf = (el) => {
    const r = el.getBoundingClientRect()
    return { x: r.x, y: r.y, width: r.width, height: r.height }
  }
  return [...document.querySelectorAll('[data-code-module]')].map((el) => {
    const rect = rectOf(el)
    // A module can keep a panel mounted but hidden (the Editor hides its live panel while it shows a file
    // at a revision): what is read is what is shown, so hidden panels, inputs and grids are skipped.
    const visible = (c) => Boolean(c) && !c.closest('[hidden]') && (typeof c.checkVisibility !== 'function' || c.checkVisibility())
    const panels = [...el.querySelectorAll('[data-ratzilla-panel]')]
    const panel = panels.find(visible) ?? null
    const input = [...el.querySelectorAll('textarea[aria-label]')].find(visible) ?? null
    const grid = [...el.querySelectorAll('[data-terminal-grid]')].find(visible) ?? null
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
      hidden_panels: panels.filter((c) => !visible(c)).map((c) => c.getAttribute('data-ratzilla-panel')),
      continuity_key: panel?.getAttribute('data-panel-continuity-key') ?? null,
      input_label: input?.getAttribute('aria-label') ?? null,
      rect,
      shown,
      focused: Boolean(active && el.contains(active)),
      rendered_text: grid ? grid.innerText : null,
      // The module's own text where it draws no terminal grid (a React pane such as a history view).
      module_text: grid ? null : (el.innerText ?? '').slice(0, 4000),
      // Controls inside the module a keypress could write through: text inputs, text areas and editable
      // regions that are neither disabled, read-only nor marked aria-readonly.
      writable_inputs: [...el.querySelectorAll('textarea, input:not([type]), input[type="text"], [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]')]
        .filter((c) => visible(c) && !c.disabled && !c.readOnly && c.getAttribute('aria-readonly') !== 'true' && c.getAttribute('aria-disabled') !== 'true')
        .map((c) => ({ tag: c.tagName.toLowerCase(), label: c.getAttribute('aria-label'), role: c.getAttribute('role') })),
      readonly_marks: [...el.querySelectorAll('[aria-readonly="true"], [readonly], [contenteditable="false"]')].length,
      // A text area's text is its value, which innerText leaves out; each shown one is read with its name
      // and whether it accepts typing.
      text_fields: [...el.querySelectorAll('textarea')]
        .filter((c) => visible(c))
        .map((c) => ({ label: c.getAttribute('aria-label'), read_only: Boolean(c.readOnly || c.disabled), value: (c.value ?? '').slice(0, 4000) })),
    }
  })
}

/** Composer, terminal input and focus, from geometry and hit-testing. Runs in the page. */
export function readLayoutInPage() {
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
  // The shown composer: the shell keeps more than one mounted (a closed sheet's stays, hidden), and a
  // person can only reach the one on screen.
  const composers = [...document.querySelectorAll('[aria-label="Message input"]')]
  const composer =
    composers.find((el) => el.getClientRects().length > 0 && (typeof el.checkVisibility !== 'function' || el.checkVisibility())) ??
    composers[0] ??
    null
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
export async function focusedAccessible(page) {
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

/** The Search Everywhere dialog as the page shows it: query, provider lines, results. Runs in the page. */
export function readSearchInPage() {
  const dialog = document.querySelector('[data-search-everywhere]')
  if (!dialog) return { open: false }
  const input = dialog.querySelector('[role="combobox"]')
  return {
    open: true,
    label: dialog.getAttribute('aria-label'),
    query: input?.value ?? null,
    focused_in_dialog: Boolean(document.activeElement?.closest('[data-search-everywhere]')),
    chord: dialog.querySelector('[data-search-chord]')?.getAttribute('data-search-chord') ?? null,
    notice: dialog.querySelector('[data-search-notice]')?.textContent ?? '',
    providers: [...dialog.querySelectorAll('[data-provider]')].map((el) => ({
      id: el.getAttribute('data-provider'),
      state: el.getAttribute('data-provider-state'),
      role: el.getAttribute('role'),
      text: el.textContent.trim(),
    })),
    results: [...dialog.querySelectorAll('[data-result]')].map((el) => ({
      key: el.getAttribute('data-result'),
      kind: el.getAttribute('data-result-kind'),
      text: el.innerText.trim(),
      highlighted: el.hasAttribute('data-highlighted'),
    })),
  }
}

/**
 * How one mounted Code module's hosted panel is shown, from its semantic overlay (the DOM the panel's
 * own semantic tree renders over the cells): the root node's accessible name and description (which
 * names the current presentation, "Shown as <title> (version <n>)"), the presentation chooser when one
 * is open over the panel (a `picker/` node of role menu, its rows), and the alert and status nodes.
 * Runs in the page.
 */
export function readPresentationInPage(instance) {
  const module = [...document.querySelectorAll('[data-code-module]')].find((el) => el.getAttribute('data-module-instance') === instance)
  if (!module) return { mounted: false }
  // The shown panel's overlay; a module may keep a hidden panel mounted beside what it shows.
  const visible = (c) => Boolean(c) && !c.closest('[hidden]') && (typeof c.checkVisibility !== 'function' || c.checkVisibility())
  const surface = [...module.querySelectorAll('[data-ratzilla-panel]')].find(visible) ?? null
  const overlay = surface?.querySelector('[data-semantic-overlay]') ?? [...module.querySelectorAll('[data-semantic-overlay]')].find(visible) ?? null
  const described = (el) => {
    const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
    const text = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim()
    return text || null
  }
  const nodes = overlay ? [...overlay.querySelectorAll('[data-node]')] : []
  const node = (el) => ({
    id: el.getAttribute('data-node'),
    role: el.getAttribute('role'),
    name: el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 300),
    description: described(el),
    disabled: el.getAttribute('aria-disabled') === 'true',
    selected: el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-current') === 'true',
  })
  const root = nodes.find((el) => el.getAttribute('data-node') === 'workbench') ?? null
  const chooserRoot = nodes.find((el) => el.getAttribute('data-node') === 'picker/picker') ?? null
  const input = [...module.querySelectorAll('textarea[aria-label]')].find(visible) ?? null
  return {
    mounted: true,
    hidden_panels: [...module.querySelectorAll('[data-ratzilla-panel]')].filter((c) => !visible(c)).map((c) => c.getAttribute('data-ratzilla-panel')),
    surface_kind: surface?.getAttribute('data-ratzilla-panel') ?? null,
    overlay: Boolean(overlay),
    root: root ? node(root) : null,
    presentation: root ? (described(root)?.match(/Shown as ([^.]+?) \(version (\d+)\)/) ?? null)?.slice(1, 3) ?? null : null,
    chooser: chooserRoot
      ? {
          open: true,
          ...node(chooserRoot),
          rows: nodes.filter((el) => /^picker\/row-\d+$/.test(el.getAttribute('data-node') ?? '')).map(node),
        }
      : { open: false },
    alerts: nodes.filter((el) => ['alert', 'status'].includes(el.getAttribute('role'))).map(node),
    input_focused: Boolean(input && document.activeElement === input),
    input_label: input?.getAttribute('aria-label') ?? null,
    input_activedescendant: input?.getAttribute('aria-activedescendant') ?? null,
    node_count: nodes.length,
  }
}

/** Chrome's accessibility tree nodes that carry a description, and the focused node. */
export async function describedAccessible(page) {
  const cdp = await page.context().newCDPSession(page)
  try {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    const value = (n, key) => n[key]?.value ?? null
    const focused = nodes.filter((n) => (n.properties ?? []).some((p) => p.name === 'focused' && p.value?.value === true)).at(-1)
    return {
      described: nodes
        .filter((n) => !n.ignored && value(n, 'description'))
        .map((n) => ({ role: value(n, 'role'), name: value(n, 'name'), description: value(n, 'description') })),
      // Each choice list (menu or listbox) with the rows beneath it, as Chrome's tree nests them.
      choosers: nodes
        .filter((n) => !n.ignored && ['menu', 'listbox'].includes(value(n, 'role')))
        .map((n) => {
          const byId = new Map(nodes.map((x) => [x.nodeId, x]))
          const rows = []
          const walk = (ids, depth) => {
            for (const id of ids ?? []) {
              const c = byId.get(id)
              if (!c) continue
              if (['option', 'menuitem'].includes(value(c, 'role'))) rows.push({ role: value(c, 'role'), name: value(c, 'name'), selected: (c.properties ?? []).some((p) => p.name === 'selected' && p.value?.value === true) })
              else if (depth < 3) walk(c.childIds, depth + 1)
            }
          }
          walk(n.childIds, 0)
          return { role: value(n, 'role'), name: value(n, 'name'), rows }
        }),
      focused: focused ? { role: value(focused, 'role'), name: value(focused, 'name') } : null,
    }
  } finally {
    await cdp.detach().catch(() => {})
  }
}

/** Review's prepared evidence and the Diagnostics panel beside it. Runs in the page. */
export function readPreparedEvidenceInPage() {
  const review = document.querySelector('[data-code-module="review"]')
  const section = review?.querySelector('[data-prepared-evidence]') ?? null
  const diagnostics = document.querySelector('[data-code-module="diagnostics"]')
  return {
    review_mounted: Boolean(review),
    section: Boolean(section),
    status: section?.querySelector(':scope > [role="status"], :scope > [role="alert"]')?.textContent ?? null,
    buttons: section ? [...section.querySelectorAll('button')].map((b) => b.textContent.trim()) : [],
    watches: section
      ? [...section.querySelectorAll('[data-watch]')].map((w) => ({
          topic: w.getAttribute('data-watch'),
          status: w.getAttribute('data-watch-status'),
          refused: w.hasAttribute('data-watch-refused'),
          role: w.getAttribute('role'),
          rows: [...w.querySelectorAll('[data-watch-row]')].map((r) => r.getAttribute('data-watch-row')),
          links: [...w.querySelectorAll('a')].map((a) => a.getAttribute('href')),
          receipt_id: w.querySelector('[data-watch-receipt]')?.getAttribute('data-watch-receipt') ?? null,
          receipt: w.querySelector('[data-watch-receipt]')?.textContent ?? null,
          limits: w.querySelector('[data-watch-limits]')?.textContent ?? null,
          ran: w.querySelector('[data-watch-ran]')?.textContent ?? null,
          run_failed: w.querySelector('[data-watch-run-failed]')?.textContent ?? null,
          text: w.innerText,
        }))
      : [],
    diagnostics: diagnostics
      ? { holds_evidence: Boolean(diagnostics.querySelector('[data-prepared-evidence], [data-watch]')), text: diagnostics.innerText }
      : null,
  }
}

/**
 * The mounted Debug panel (theorem.code.debug) as the page shows it: its state, the stopped reason and
 * status line, the form, the notice, the threads, the call stack (name, line, source, which is current),
 * the scopes and the variables. Runs in the page.
 */
export function readDebugInPage() {
  const module = document.querySelector('[data-code-module="debug"]')
  if (!module) return { mounted: false }
  const panel = module.querySelector('[data-debug-state]')
  const field = (name) => {
    const el = module.querySelector(`[data-debug-field=${JSON.stringify(name)}]`)
    if (!el) return null
    return el.type === 'checkbox' ? el.checked : el.value
  }
  const rect = module.getBoundingClientRect()
  return {
    mounted: true,
    instance: module.getAttribute('data-module-instance'),
    workspace_id: module.getAttribute('data-workspace-id'),
    shown: rect.width > 0 && rect.height > 0 && (typeof module.checkVisibility !== 'function' || module.checkVisibility()),
    state: panel?.getAttribute('data-debug-state') ?? null,
    stopped_reason: panel?.getAttribute('data-debug-stopped-reason') ?? null,
    busy: panel?.getAttribute('data-debug-busy') === 'true',
    cwd: panel?.getAttribute('data-debug-cwd') ?? null,
    status: module.querySelector('[data-debug-status]')?.textContent ?? null,
    notice: (() => {
      const el = module.querySelector('[data-debug-notice]')
      return el ? { code: el.getAttribute('data-debug-notice'), text: el.textContent } : null
    })(),
    form: {
      adapter: field('adapter'),
      program: field('program'),
      breakpoints: field('breakpoints'),
      stop_on_entry: field('stopOnEntry'),
    },
    actions: Object.fromEntries(
      [...module.querySelectorAll('[data-debug-action]')].map((b) => [b.getAttribute('data-debug-action'), !b.disabled]),
    ),
    threads: [...module.querySelectorAll('[data-debug-thread]')].map((b) => ({
      id: Number(b.getAttribute('data-debug-thread')),
      name: b.textContent,
      current: b.getAttribute('aria-current') === 'true',
    })),
    frames: [...module.querySelectorAll('[data-debug-frame]')].map((b) => ({
      name: b.getAttribute('data-debug-frame'),
      line: Number(b.getAttribute('data-debug-line')),
      source: b.getAttribute('data-debug-source'),
      current: b.getAttribute('aria-current') === 'true',
      text: b.textContent,
    })),
    scopes: [...module.querySelectorAll('[data-debug-scope]')].map((b) => ({
      name: b.getAttribute('data-debug-scope'),
      pressed: b.getAttribute('aria-pressed') === 'true',
    })),
    variables: [...module.querySelectorAll('[data-debug-variable]')].map((li) => ({
      name: li.getAttribute('data-debug-variable'),
      value: li.getAttribute('data-debug-value'),
      text: li.textContent,
    })),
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
  // Every request the browser context reports from here on: all pages, their frames and workers. The
  // record is the browser's own (Chromium request events), read back by observe.network; nothing here
  // filters or classifies it.
  const requests = []
  const opened = Date.now()
  const record = (request, outcome) => {
    let frameUrl = null
    try {
      frameUrl = request.frame()?.url() ?? null
    } catch {}
    const entry = { at_ms: Date.now() - opened, url: request.url(), method: request.method(), resource_type: request.resourceType(), frame_url: frameUrl, outcome }
    if (outcome === 'failed') entry.failure = request.failure()?.errorText ?? null
    requests.push(entry)
    return entry
  }
  context.on('request', (request) => record(request, 'sent'))
  context.on('requestfailed', (request) => record(request, 'failed'))
  context.on('requestfinished', (request) => {
    const entry = record(request, 'finished')
    request
      .response()
      .then((response) => {
        entry.status = response?.status() ?? null
      })
      .catch(() => {})
  })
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
    requests,
    opened,
    /** The page's frames and the iframe elements in its DOM, now. */
    async frames() {
      const elements = await page.evaluate(() =>
        [...document.querySelectorAll('iframe, frame, object[data], embed[src]')].map((el) => ({
          tag: el.tagName.toLowerCase(),
          src: el.getAttribute('src') ?? el.getAttribute('data'),
          title: el.getAttribute('title'),
        })),
      )
      return { frames: page.frames().map((f) => ({ url: f.url(), name: f.name(), main: f === page.mainFrame() })), elements }
    },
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
      // In the tabbed Code template Files is a tab; in a split arrangement it is already shown.
      const tab = page.getByRole('tab', { name: 'Files', exact: true })
      if (await tab.count()) await tab.first().click()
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
    /**
     * The panel tab group's own controls (pages/puck-config Tabs): the tab bar's Close and Reopen
     * buttons, Split and Maximize. A closed tab's panel unmounts and a reopened one mounts again, so
     * close then reopen moves the view out of the page and back, the way a region move remounts it.
     */
    /**
     * The tab whose panel carries this module, found by the panel's id (`aria-controls`), never by its
     * accessible name: a tab with unsaved work also carries an "Unsaved changes" mark in its name.
     */
    tabOf(instance) {
      const panel = page.locator('[role="tabpanel"]', {
        has: page.locator(`[data-code-module][data-module-instance=${JSON.stringify(instance)}]`),
      })
      return panel.first().getAttribute('id').then((id) => (id ? page.locator(`[role="tab"][aria-controls=${JSON.stringify(id)}]`).first() : null))
    },
    async tabLabel(instance) {
      const tab = await session.tabOf(instance)
      return tab ? (await tab.innerText()).trim() : null
    },
    async closeTab(instance) {
      const tab = await session.tabOf(instance)
      if (!tab) throw new Error(`No tab carries the ${instance} module`)
      const label = (await tab.innerText()).trim()
      // The tab's own Close control sits beside it in the tab bar (pages/puck-config Tabs).
      await tab.locator('xpath=..').getByRole('button', { name: /^Close / }).first().click()
      await page.locator(`[data-code-module][data-module-instance=${JSON.stringify(instance)}]`).waitFor({ state: 'detached', timeout: 30_000 })
      return label
    },
    /**
     * Reopens a closed tab: the tab bar's "Reopen <label>" control where one is offered, else the group's
     * "Open a panel" launcher (pages/puck-config Tabs), whose rows name each slot's kind ("Editor") and
     * mark the open ones "Open"; the row for the closed kind is pressed.
     */
    async reopenTab(label, instance, kind) {
      const module = page.locator(`[data-code-module][data-module-instance=${JSON.stringify(instance)}]`)
      const reopen = page.getByRole('button', { name: `Reopen ${label}`, exact: true })
      if (await reopen.count()) {
        await reopen.first().click()
        await module.waitFor({ state: 'attached', timeout: 30_000 })
        return 'tab bar Reopen'
      }
      const wanted = kind ?? instance.charAt(0).toUpperCase() + instance.slice(1)
      const launchers = page.getByRole('button', { name: 'Open a panel', exact: true })
      for (let i = 0; i < (await launchers.count()); i += 1) {
        await launchers.nth(i).click()
        // The menu opens asynchronously; its rows are read once it is shown.
        await page.locator('[data-slot="workbench-launcher-menu"]').first().waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {})
        const row = page.getByRole('menuitem', { name: new RegExp(`^${wanted}$`) })
        if (await row.first().waitFor({ state: 'visible', timeout: 2_000 }).then(() => true, () => false)) {
          await row.first().click()
          await module.waitFor({ state: 'attached', timeout: 30_000 })
          return `Open a panel: ${wanted}`
        }
        await page.keyboard.press('Escape')
      }
      throw new Error(`Neither a Reopen ${label} control nor a closed ${wanted} row in an Open a panel menu was found`)
    },
    async showTab(instance) {
      const tab = await session.tabOf(instance)
      if (!tab) throw new Error(`No tab carries the ${instance} module`)
      await tab.click()
    },
    /** Presses the tab group's Split control; returns whether the group is split afterwards. */
    async toggleSplit() {
      const control = page.getByRole('button', { name: /^(Split panels side by side|Switch to tabbed view)$/ }).first()
      await control.click()
      return (await control.getAttribute('aria-pressed')) === 'true'
    },
    /** Presses the tab group's Maximize control; returns whether the group is maximized afterwards. */
    async toggleMaximize() {
      const control = page.getByRole('button', { name: /^(Maximize panel|Restore panel size)$/ }).first()
      await control.click()
      return (await control.getAttribute('aria-pressed')) === 'true'
    },
    /**
     * A row of the Terminal's chooser, by its accessible name: pressed where the overlay places it
     * (the overlay is inert to the pointer; the grid beneath takes the press), then Enter.
     */
    async chooseTerminalRow(pattern) {
      const option = page
        .locator('[data-code-module="terminal"]')
        .first()
        .getByRole('option', { name: new RegExp(pattern) })
        .first()
      await option.waitFor({ state: 'attached', timeout: 30_000 })
      const box = await option.boundingBox()
      if (!box) throw new Error(`The Terminal row matching ${pattern} has no on-screen box`)
      await page.mouse.click(box.x + Math.min(box.width / 2, 40), box.y + box.height / 2)
      await page.keyboard.press('Enter')
    },
    /**
     * Makes another of the account's projects the active one, the way choosing it in the sidebar does
     * (the shell store's setProjectId), creating it under `title` when no project has that title.
     * Returns its id, the project that was active before, and whether the modules came to show a runtime
     * other than the one they showed before (waited for up to 30 s, never thrown on: which runtime they
     * bind is for a readback to say).
     */
    async switchProject({ projectId, title }) {
      const runtimes = () =>
        page.evaluate(() => [...document.querySelectorAll('[data-code-module][data-workspace-runtime]')].map((el) => el.getAttribute('data-workspace-runtime')))
      const before = await runtimes()
      const chosen = await page.evaluate(
        async ({ projectId, title }) => {
          const client = await import('/src/lib/theorem/client.ts')
          const shell = await import('/src/components/shell/shell-state.ts')
          const organization = await import('/src/lib/theorem/organization.ts')
          const listed = await client.theorem().chat.projects.list({ limit: 100 })
          // The active project as the shell resolves it: the chosen one, else the account's inbox.
          const previous = shell.useShell.getState().projectId ?? organization.inboxOf(listed.items)?.projectId ?? null
          let id = projectId
          if (!id) {
            id = listed.items.find((p) => p.title === title)?.projectId
            if (!id) {
              const { record } = await client.mutate((headers) => client.theorem().chat.projects.create({ title, ...headers }))
              id = record.projectId
            }
          }
          shell.useShell.getState().setProjectId(id)
          return { id, previous }
        },
        { projectId: projectId ?? null, title: title ?? null },
      )
      const rebound = await page
        .waitForFunction(
          (previous) => {
            const now = [...document.querySelectorAll('[data-code-module][data-workspace-runtime]')].map((el) => el.getAttribute('data-workspace-runtime'))
            return now.length > 0 && now.every((key) => !previous.includes(key))
          },
          before,
          { timeout: 30_000 },
        )
        .then(() => true, () => false)
      return { projectId: chosen.id, previousProjectId: chosen.previous, rebound }
    },
    /** How the module's hosted panel is shown: its semantic overlay (dom) and the accessibility tree (a11y). */
    async presentation(instance) {
      const dom = await page.evaluate(readPresentationInPage, instance)
      return { ...dom, accessible: await describedAccessible(page) }
    },
    /**
     * A file as it was at a revision, revealed in Code through the product's own reveal bus
     * (useFollow.requestReveal with historical: true), the intent Review's "View snapshot" and agents
     * send. Not a person's gesture: no mounted control in /code asks for a Git revision of a file.
     */
    async revealHistorical({ workspaceId, path, revision }) {
      return page.evaluate(
        async ({ workspaceId, path, revision }) => {
          const follow = await import('/src/components/ide/follow.ts')
          const projectId = follow.useFollow.getState().activeProjectId ?? undefined
          const ack = await follow.useFollow.getState().requestReveal({
            kind: 'file',
            workspaceId,
            ...(projectId ? { projectId } : {}),
            path,
            revision,
            historical: true,
            preview: true,
          })
          return ack ?? null
        },
        { workspaceId, path, revision },
      )
    },
    /** Search Everywhere, read from the page. */
    async search() {
      return page.evaluate(readSearchInPage)
    },
    /** Review's prepared evidence, read from the page (the Review tab is shown first when it is a tab). */
    async preparedEvidence() {
      return page.evaluate(readPreparedEvidenceInPage)
    },
    /** Shows the Review module: its tab when /code arranges it as one. */
    async showReview() {
      const review = page.locator('[data-code-module="review"]').first()
      if (!(await review.isVisible().catch(() => false))) {
        const tab = page.getByRole('tab', { name: /^Review/ })
        if (await tab.count()) await tab.first().click()
      }
      await review.waitFor({ state: 'visible', timeout: 30_000 })
    },
    /** Review's source, chosen from its own Review source menu as a person chooses it. */
    async chooseReviewSource(label) {
      const review = page.locator('[data-code-module="review"]').first()
      await review.locator('[aria-label="Review source"]').first().click()
      const item = page.getByRole('menuitemradio', { name: label, exact: true }).or(page.getByRole('menuitem', { name: label, exact: true }))
      await item.first().click()
      await review.locator(`[data-slot="code-review-panel"][data-review-source]`).first().waitFor({ state: 'visible', timeout: 15_000 })
    },
    /** What Review shows now, read from the page: its source, run, loading state and visible text. */
    async reviewShown() {
      return page.evaluate(() => {
        const panel = document.querySelector('[data-code-module="review"] [data-slot="code-review-panel"]')
        if (!panel) return null
        const loading = [...panel.querySelectorAll('[role="status"]')].some((el) => (el.textContent ?? '').includes('Loading review'))
        return {
          source: panel.getAttribute('data-review-source'),
          run: panel.getAttribute('data-review-run'),
          loading,
          commit_offered: Boolean(panel.querySelector('#code-commit-msg')),
          text: (panel.textContent ?? '').slice(0, 6000),
        }
      })
    },
    /** Review's Stage control for one file, pressed; false when Review offers none for it. */
    async stageInReview(filePath) {
      const button = page.locator(`[data-code-module="review"] button[title=${JSON.stringify(`Stage ${filePath}`)}]`).first()
      if (!(await button.count())) return false
      await button.click()
      return true
    },
    /** Review's commit bar: the message typed and Commit staged pressed; false when Review offers no commit. */
    async commitInReview(message) {
      const review = page.locator('[data-code-module="review"]').first()
      const input = review.locator('#code-commit-msg').first()
      if (!(await input.count())) return false
      await input.fill(message)
      const button = review.getByRole('button', { name: /Commit staged/ }).first()
      if (!(await button.isEnabled())) return false
      await button.click()
      await review.getByRole('button', { name: /Committing/ }).first().waitFor({ state: 'detached', timeout: 30_000 }).catch(() => {})
      return true
    },
    /** The rail's Search Everywhere entry, pressed. */
    async openSearchFromRail() {
      await page.getByRole('button', { name: 'Search Everywhere', exact: true }).first().click()
      await page.locator('[data-search-everywhere]').waitFor({ state: 'visible', timeout: 15_000 })
    },
    /** A result of this kind in the open picker (the nth), pressed as a person presses it. */
    async chooseSearchResult(kind, index = 0) {
      const item = page.locator(`[data-search-everywhere] [data-result-kind=${JSON.stringify(kind)}]`).nth(index)
      await item.waitFor({ state: 'visible', timeout: 30_000 })
      const text = (await item.innerText()).trim()
      await item.click()
      return text
    },
    /** Review's Run now for one watch, pressed; false when the control is disabled. */
    async pressRunNow(topicId) {
      const run = page.locator(`[data-code-module="review"] [data-watch=${JSON.stringify(topicId)}] [data-watch-run]`).first()
      await run.waitFor({ state: 'visible', timeout: 30_000 })
      // A disabled control is reported, not waited on: whether the press was possible is the answer.
      if (!(await run.isEnabled())) return false
      await run.click()
      return true
    },
    /**
     * One operation against Theorem's native /graphql as the signed-in person, through the product's own
     * client (lib/theorem/graphql, with lib/theorem/client mutate for a mutation): the owner's answer or
     * its errors, never thrown.
     */
    async graphql(query, variables, { mutation = false } = {}) {
      return page.evaluate(
        async ({ query, variables, mutation }) => {
          const { graphql, GraphQLRequestError } = await import('/src/lib/theorem/graphql.ts')
          const { mutate } = await import('/src/lib/theorem/client.ts')
          try {
            const data = mutation ? await mutate((headers) => graphql(query, variables, headers)) : await graphql(query, variables)
            return { data }
          } catch (error) {
            if (error instanceof GraphQLRequestError) return { errors: error.errors }
            return { errors: [{ message: String(error?.message ?? error) }] }
          }
        },
        { query, variables, mutation },
      )
    },
    /** The Debug panel, read from the page. */
    async debug() {
      return page.evaluate(readDebugInPage)
    },
    /** Shows the Debug module: its tab when /code arranges it as one. */
    async showDebug() {
      const debug = page.locator('[data-code-module="debug"]').first()
      if (!(await debug.isVisible().catch(() => false))) {
        const tab = page.getByRole('tab', { name: /^Debug/ })
        if (await tab.count()) await tab.first().click()
      }
      await debug.waitFor({ state: 'visible', timeout: 30_000 })
    },
    /** Types into the Debug panel's form fields as a person does (select all, then type). */
    async debugConfigure(fields) {
      await session.showDebug()
      const debug = page.locator('[data-code-module="debug"]').first()
      for (const [name, value] of Object.entries(fields)) {
        const el = debug.locator(`[data-debug-field=${JSON.stringify(name)}]`).first()
        if (typeof value === 'boolean') {
          if ((await el.isChecked()) !== value) await el.click()
          continue
        }
        await el.click()
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.press('Backspace')
        await page.keyboard.type(String(value), { delay: 5 })
      }
    },
    /**
     * Presses one of the Debug panel's controls (data-debug-action) and waits until the panel is no longer
     * busy; false when the control is disabled, so whether the press was possible is the answer.
     */
    async debugPress(action, timeout = 60_000) {
      await session.showDebug()
      const debug = page.locator('[data-code-module="debug"]').first()
      const button = debug.locator(`[data-debug-action=${JSON.stringify(action)}]`).first()
      if (!(await button.isEnabled())) return false
      await button.click()
      await debug.locator('[data-debug-busy="false"]').first().waitFor({ state: 'attached', timeout })
      return true
    },
    /** Presses a frame in the Debug panel's call stack (the nth, or the one with this name). */
    async debugPressFrame({ index, name }) {
      await session.showDebug()
      const debug = page.locator('[data-code-module="debug"]').first()
      const frame =
        name !== undefined
          ? debug.locator(`[data-debug-frame=${JSON.stringify(name)}]`).first()
          : debug.locator('[data-debug-frame]').nth(Number(index ?? 0))
      await frame.waitFor({ state: 'visible', timeout: 30_000 })
      const text = (await frame.innerText()).trim()
      await frame.click()
      return text
    },
    /**
     * One request to Theorem from the signed-in page, the way the product's own clients send one: same
     * origin, the session cookie, and for a write the CSRF token from the session bootstrap and an
     * idempotency key. The answer's status and body, never thrown.
     */
    async signedInFetch(method, path, body, extraHeaders = {}) {
      return page.evaluate(
        async ({ method, path, body, extraHeaders }) => {
          const headers = { Accept: 'application/json', ...extraHeaders }
          if (method !== 'GET') {
            const boot = await (await fetch('/api/chat/v1/bootstrap', { headers: { Accept: 'application/json' } })).json()
            headers['X-CSRF-Token'] = boot.csrfToken
            headers['Idempotency-Key'] = crypto.randomUUID()
          }
          if (body !== undefined) headers['Content-Type'] = 'application/json'
          const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
          const text = await res.text()
          let parsed = null
          try {
            parsed = text ? JSON.parse(text) : null
          } catch {
            parsed = { raw: text.slice(0, 2000) }
          }
          return { status: res.status, ok: res.ok, body: parsed }
        },
        { method, path, body, extraHeaders },
      )
    },
    async location() {
      return page.evaluate(() => ({
        href: window.location.href,
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
        history_length: window.history.length,
        // Code modules mounted on the page now: none once the person has left /code.
        code_modules: document.querySelectorAll('[data-code-module]').length,
      }))
    },
    async navigate(target) {
      await page.goto(new URL(target, ui).href, { waitUntil: 'domcontentloaded', timeout })
      await page.locator('[data-code-module][data-workspace-id]').first().waitFor({ state: 'attached', timeout })
    },
    async setComposerDraft(text) {
      const composer = page.locator('[aria-label="Message input"]').filter({ visible: true }).first()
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
