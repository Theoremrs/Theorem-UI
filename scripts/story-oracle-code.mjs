// SOURCING: none — interaction scenarios for the Code composition stories (src/components/code/code-composition-story.tsx), in the shape story-oracle-features.mjs uses: the shared oracle hands over its helpers, Playwright's mouse and keyboard do every press, and the page is only read, through the mounted adapter's own readers (scripts/e2e/terminal-ide-adapter/mounted.mjs: module elements, focus by hit-testing and Chrome's accessibility tree). The claims are IDE-068 and TR-I04-03: one shared runtime across the panels, view identity independent of placement, a draft and a terminal session that survive a move, the composer reachable beside the panels, and a history snapshot with no mutable path whose "current file" reveal lands on the live Editor.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { focusedAccessible, readLayoutInPage, readMountsInPage } from './e2e/terminal-ide-adapter/mounted.mjs'

/**
 * A state's render may differ from its reference by this share of pixels (at the story's pixelmatch threshold).
 * Measured at the pin: clean recaptures differ by at most 15 of 1,296,000 pixels; the panels' content moved
 * down 24px differs by 0.86%, so a 1% budget let that through. 0.1% keeps two orders of margin either way.
 */
const STATE_BUDGET = 0.001

export function scenarios(h) {
  const { renderPath, collage, EVIDENCE, listed } = h
  const storyOf = (page) => {
    const id = new URL(page.url()).pathname.split('/').pop()
    const story = listed().find((s) => s.id === id)
    if (!story) throw new Error(`${id}: not a listed story`)
    return story
  }
  const mounts = (page) => page.evaluate(readMountsInPage)
  const layout = async (page) => ({ ...(await page.evaluate(readLayoutInPage)), focus_accessible: await focusedAccessible(page) })
  const byInstance = (all) => Object.fromEntries(all.map((m) => [m.instance, m]))

  /**
   * One scripted state: its readbacks (module elements, layout, the accessibility tree as Playwright prints it)
   * written beside the collage, and its render diffed against `refs/<story>-<state>@<pin>.png`.
   */
  async function state(page, name) {
    const story = storyOf(page)
    const pin = story.reference.split('@')[1]
    const meta = {
      ...story,
      id: `${story.id}-${name}`,
      reference: `${story.id}-${name}@${pin}`,
      evidenceDir: `${story.evidenceDir}/${name}`,
    }
    await page.waitForTimeout(400)
    const readback = {
      mounts: await mounts(page),
      layout: await layout(page),
      aria: await page.locator('[data-story]').ariaSnapshot(),
    }
    const dir = join(EVIDENCE, meta.evidenceDir)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'readback.json'), `${JSON.stringify(readback, null, 2)}\n`)
    await page.screenshot({ path: renderPath(meta.id), clip: { x: 0, y: 0, ...story.viewport } })
    const diffed = existsSync(join(EVIDENCE, 'refs', meta.reference)) ? await collage(meta) : undefined
    return { ...readback, ratio: diffed?.ratio, matches: diffed ? diffed.ratio <= STATE_BUDGET : false }
  }

  const oneRuntime = (all) => {
    const runtimes = new Set(all.map((m) => m.runtime))
    const workspaces = new Set(all.map((m) => m.workspace_id))
    return runtimes.size === 1 && workspaces.size === 1 && Boolean([...runtimes][0])
  }
  const instances = (all) => all.map((m) => m.instance).sort().join(',')
  /** A terminal attached to a session shows the process and its End process control, never the chooser. */
  const attached = (m) => /End process/.test(m?.rendered_text ?? '') && !/Nothing starts until you choose/.test(m?.rendered_text ?? '')
  const composerReachable = (l) => l.composer.visible && l.composer.center_hit_target === 'composer-input'

  return {
    'code-composition-split': [
      async (page) => {
        const checks = {}
        const initial = await state(page, 'initial')
        checks['initial: four Code modules, four distinct view instances'] = instances(initial.mounts) === 'editor,files,review,terminal'
        checks['initial: every panel reads one workspace runtime (data-workspace-runtime) and one workspace'] = oneRuntime(initial.mounts)
        checks['initial: the composer is reachable beside the panels (hit test)'] = composerReachable(initial.layout)
        checks['initial: render matches its reference'] = initial.matches

        // Open a file the way a person does: a double press on its row in the Files panel.
        const files = page.locator('[data-code-module="files"]')
        const row = files.getByRole('treeitem', { name: 'Cargo.toml', exact: true }).first()
        await row.waitFor({ state: 'visible', timeout: 20_000 })
        const box = await row.boundingBox()
        await page.mouse.dblclick(box.x + Math.min(box.width / 2, 40), box.y + box.height / 2)
        await page.locator('[data-code-module="editor"][data-editor-path="Cargo.toml"]').waitFor({ timeout: 20_000 })
        const opened = await state(page, 'opened')
        checks['opened: the Editor shows Cargo.toml'] = byInstance(opened.mounts).editor?.editor_path === 'Cargo.toml'
        checks['opened: focus moved to the Editor (hit test)'] = opened.layout.focus_target === 'code:editor'
        // The focused textbox is the Editor's input, under its own name or, while it holds the document's
        // text field, under that field's name (semantic-overlay/input.ts): either way the opened file's.
        checks['opened: focus is the Editor input in the accessibility tree'] =
          opened.layout.focus_accessible?.role === 'textbox' &&
          ['Editor (Cargo.toml) input', 'Cargo.toml'].includes(opened.layout.focus_accessible?.name ?? '')
        checks['opened: render matches its reference'] = opened.matches

        // A draft typed into the Editor, and the terminal attached to its session (Enter on the chooser's first row).
        await page.keyboard.type('draft-068 ', { delay: 20 })
        await page.locator('[data-code-module="editor"][data-editor-modified="true"]').waitFor({ timeout: 10_000 })
        const terminal = page.locator('[data-code-module="terminal"] textarea')
        await terminal.focus()
        await page.keyboard.press('Enter')
        await page.waitForFunction(
          () => /End process/.test(document.querySelector('[data-code-module="terminal"] [data-terminal-grid]')?.innerText ?? ''),
          null,
          { timeout: 10_000 },
        )
        const drafted = await state(page, 'drafted')
        const before = byInstance(drafted.mounts)
        checks['drafted: the Editor holds the unsaved draft'] =
          before.editor?.editor_modified === 'true' && (before.editor?.rendered_text ?? '').includes('draft-068')
        checks['drafted: the terminal is attached to its session'] = attached(before.terminal)
        checks['drafted: render matches its reference'] = drafted.matches

        // The arrangement is saved from Pages (elsewhere); the mode offers it and the person takes it.
        await page.evaluate(() => document.querySelector('[data-story-control="save-moved"]')?.click())
        await page.getByRole('button', { name: 'Show it', exact: true }).click()
        await page.waitForFunction(() => {
          const t = document.querySelector('[data-code-module="terminal"]')?.getBoundingClientRect()
          const e = document.querySelector('[data-code-module="editor"]')?.getBoundingClientRect()
          return t && e && t.y < e.y
        }, null, { timeout: 15_000 })
        await page.waitForFunction(
          () => /End process/.test(document.querySelector('[data-code-module="terminal"] [data-terminal-grid]')?.innerText ?? ''),
          null,
          { timeout: 10_000 },
        ).catch(() => {})
        const moved = await state(page, 'moved')
        const after = byInstance(moved.mounts)
        checks['moved: the panels changed region (Terminal now above the Editor)'] = after.terminal.rect.y < after.editor.rect.y && before.terminal.rect.y > before.editor.rect.y
        checks['moved: the same four view instances, the same continuity keys'] =
          instances(moved.mounts) === instances(drafted.mounts) &&
          moved.mounts.every((m) => m.continuity_key === (before[m.instance]?.continuity_key ?? null))
        checks['moved: still one runtime, the same one as before the move'] =
          oneRuntime(moved.mounts) && moved.mounts[0].runtime === drafted.mounts[0].runtime
        checks['moved: the Editor draft survived (same path, still modified, text present)'] =
          after.editor?.editor_path === 'Cargo.toml' && after.editor?.editor_modified === 'true' && (after.editor?.rendered_text ?? '').includes('draft-068')
        checks['moved: the terminal session survived (reattached, not the chooser)'] = attached(after.terminal)
        checks['moved: the composer is still reachable (hit test)'] = composerReachable(moved.layout)
        checks['moved: render matches its reference'] = moved.matches
        return checks
      },
    ],
    'code-composition-history': [
      async (page) => {
        const checks = {}
        const ack = JSON.parse((await page.locator('[data-story-reveal]').getAttribute('data-story-reveal')) || 'null')
        const snapshot = await state(page, 'snapshot')
        const editor = byInstance(snapshot.mounts).editor
        const pane = page.locator('[data-code-module="editor"]')
        const historicalBox = pane.getByRole('textbox')
        checks['snapshot: the Follow bridge acknowledged the reveal on the Editor view'] = ack?.ok === true && ack?.viewId === editor?.instance
        checks['snapshot: the Editor shows the historical snapshot (data-editor-historical)'] = editor?.editor_historical === 'true' && editor?.editor_path === 'src/main.rs'
        checks['snapshot: the snapshot text is the revision, not the working copy'] = (await historicalBox.first().inputValue().catch(() => '')).includes('println!("hi")')
        checks['snapshot: no editable textbox in the Editor (accessibility tree)'] =
          (await historicalBox.count()) > 0 && (await Promise.all((await historicalBox.all()).map((b) => b.isEditable()))).every((e) => !e)
        checks['snapshot: no write controls (save, apply, discard, revert) in the Editor'] =
          (await pane.getByRole('button', { name: /^(save|apply|discard|revert|commit|stage)\b/i }).count()) === 0
        checks['snapshot: the live Rust editor surface is not shown'] = !(await pane.locator('[data-ratzilla-panel="document"]').isVisible())
        checks['snapshot: typing changes nothing'] = await (async () => {
          await historicalBox.first().click().catch(() => {})
          await page.keyboard.type('zz-written', { delay: 10 })
          const value = await historicalBox.first().inputValue().catch(() => '')
          const still = byInstance(await mounts(page)).editor
          return !value.includes('zz-written') && still?.editor_modified === 'false'
        })()
        checks['snapshot: render matches its reference'] = snapshot.matches

        await pane.getByRole('button', { name: 'Edit current working copy', exact: true }).click()
        await page.locator('[data-code-module="editor"][data-editor-historical="false"]').waitFor({ timeout: 10_000 })
        await page.waitForFunction(
          () => /println!\("hello"\)/.test(document.querySelector('[data-code-module="editor"] [data-terminal-grid]')?.innerText ?? ''),
          null,
          { timeout: 10_000 },
        ).catch(() => {})
        const current = await state(page, 'current')
        const live = byInstance(current.mounts).editor
        checks['current: the same Editor view (instance, continuity key) now shows the live file'] =
          live?.instance === editor?.instance && live?.continuity_key === editor?.continuity_key && live?.editor_historical === 'false' && live?.editor_path === 'src/main.rs'
        checks['current: the live owner draws the working copy, not the snapshot'] =
          (live?.rendered_text ?? '').includes('println!("hello")') && !(live?.rendered_text ?? '').includes('println!("hi")')
        checks['current: focus is the live Editor input'] = current.layout.focus_target === 'code:editor' && current.layout.focus_accessible?.role === 'textbox'
        checks['current: the composer is reachable in companion placement (hit test)'] = composerReachable(current.layout)
        checks['current: render matches its reference'] = current.matches
        return checks
      },
    ],
  }
}
