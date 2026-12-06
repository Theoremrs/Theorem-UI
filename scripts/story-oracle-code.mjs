// SOURCING: none — interaction scenarios for the Code composition stories (src/components/code/code-composition-story.tsx), in the shape story-oracle-features.mjs uses: the shared oracle hands over its helpers, Playwright's mouse and keyboard do every press, and the page is only read, through the mounted adapter's own readers (scripts/e2e/terminal-ide-adapter/mounted.mjs: module elements, focus by hit-testing and Chrome's accessibility tree). The claims are IDE-068 and TR-I04-03: one shared runtime across the panels, view identity independent of placement, a draft and a terminal session that survive a move, the composer reachable beside the panels, and a history snapshot with no mutable path whose "current file" reveal lands on the live Editor. The prepared-intelligence stories add SPEC-THEOREM-IDE-0.1 rev 0.4's claims: Search Everywhere reached by its remappable chord with maintained results beside the text hits, one refused provider failing in place while the others stay usable (IDE-015), a maintained result opening its file in the shared Editor, and Review's prepared evidence read-only with respect to Git, with an explicit Run now (IDE-072), a refusal that shows no data, and Diagnostics holding none of it.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { focusedAccessible, readLayoutInPage, readMountsInPage } from './e2e/terminal-ide-adapter/mounted.mjs'
import { upstreamReferenceScenario } from './e2e/upstream-reference/structure.mjs'
import { reviewShellScenario } from './e2e/upstream-reference/review-shell.mjs'
import { panelTabsScenario } from './e2e/upstream-reference/panel-tabs.mjs'
import { voicePillScenario } from './e2e/upstream-reference/voice-pill.mjs'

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
  async function state(page, name, read) {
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
      ...(read ? await read(page) : {}),
    }
    const dir = join(EVIDENCE, meta.evidenceDir)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'readback.json'), `${JSON.stringify(readback, null, 2)}\n`)
    await page.screenshot({ path: renderPath(meta.id), clip: { x: 0, y: 0, ...story.viewport } })
    const diffed = existsSync(join(EVIDENCE, 'refs', meta.reference)) ? await collage(meta) : undefined
    return { ...readback, ratio: diffed?.ratio, matches: diffed ? diffed.ratio <= STATE_BUDGET : false }
  }


  /** Search Everywhere as the page shows it: each provider's state line, the results, the query and the chord. */
  const pickerRead = async (page) => ({
    picker: await page.evaluate(() => {
      const d = document.querySelector('[data-search-everywhere]')
      if (!d) return null
      return {
        providers: Object.fromEntries(
          [...d.querySelectorAll('[data-provider]')].map((p) => [
            p.getAttribute('data-provider'),
            { state: p.getAttribute('data-provider-state'), role: p.getAttribute('role'), text: p.textContent },
          ]),
        ),
        results: [...d.querySelectorAll('[data-result]')].map((r) => ({
          key: r.getAttribute('data-result'),
          kind: r.getAttribute('data-result-kind'),
          highlighted: r.hasAttribute('data-highlighted'),
          text: r.textContent,
        })),
        query: d.querySelector('input[role="combobox"]')?.value ?? null,
        chord: d.querySelector('[data-search-chord]')?.getAttribute('data-search-chord') ?? null,
      }
    }),
    dialog_aria: (await page.locator('[role="dialog"]').count()) ? await page.locator('[role="dialog"]').first().ariaSnapshot() : null,
  })
  const answered = (page) =>
    page.waitForFunction(() => {
      const providers = [...document.querySelectorAll('[data-search-everywhere] [data-provider]')]
      return providers.length > 0 && providers.every((p) => p.getAttribute('data-provider-state') !== 'loading')
    }, null, { timeout: 15_000 })
  const kinds = (picker, kind) => (picker?.results ?? []).filter((r) => r.kind === kind)
  /** A chord as the picker states it (`Mod+Shift+E`), as Playwright presses it on this platform. */
  const pressable = (chord) => chord.replace(/^Mod\+/, 'ControlOrMeta+')

  /**
   * The shared driver rests focus in the conversation's composer before a scenario runs (a programmatic focus a
   * person cannot make while the modal is open); a person types into the picker, so the scenario clicks its input.
   */
  const intoPicker = async (page) => {
    await page.locator('[data-search-everywhere]').getByRole('combobox', { name: 'Search Everywhere' }).click()
    return page.evaluate(() => Boolean(document.activeElement?.closest('[data-search-everywhere]')))
  }
  /** Review's prepared evidence and the Diagnostics panel beside it, as the page shows them. */
  const evidenceRead = async (page) => ({
    evidence: await page.evaluate(() => {
      const section =
        document.querySelector('[data-code-module="review"] [data-prepared-evidence]') ?? document.querySelector('[data-prepared-evidence]')
      const diagnostics = document.querySelector('[data-code-module="diagnostics"]')
      return {
        in_review: Boolean(section?.closest('[data-code-module="review"]')),
        buttons: section ? [...section.querySelectorAll('button')].map((b) => b.textContent.trim()) : [],
        watches: section
          ? [...section.querySelectorAll('[data-watch]')].map((w) => ({
              topic: w.getAttribute('data-watch'),
              status: w.getAttribute('data-watch-status'),
              refused: w.hasAttribute('data-watch-refused'),
              role: w.getAttribute('role'),
              rows: w.querySelectorAll('[data-watch-row]').length,
              links: [...w.querySelectorAll('a')].map((a) => a.getAttribute('href')),
              receipt: w.querySelector('[data-watch-receipt]')?.textContent ?? null,
              limits: w.querySelector('[data-watch-limits]')?.textContent ?? null,
              ran: w.querySelector('[data-watch-ran]')?.textContent ?? null,
              text: w.textContent,
            }))
          : [],
        diagnostics: diagnostics
          ? {
              holds_evidence: Boolean(diagnostics.querySelector('[data-prepared-evidence], [data-watch]')),
              text: diagnostics.innerText,
            }
          : null,
      }
    }),
  })
  /** Diagnostics is on screen and holds nothing of the watch: no section, no topic, no source, no verdict wording. */
  const diagnosticsSeparate = (e) =>
    e.diagnostics !== null &&
    !e.diagnostics.holds_evidence &&
    !/deps-serde|github\.com|Prepared evidence|confidence|maintained/i.test(e.diagnostics.text)
  const GIT_ACTION = /\b(stage|unstage|commit|revert|discard|push|checkout|reset)\b/i

  const oneRuntime = (all) => {
    const runtimes = new Set(all.map((m) => m.runtime))
    const workspaces = new Set(all.map((m) => m.workspace_id))
    return runtimes.size === 1 && workspaces.size === 1 && Boolean([...runtimes][0])
  }
  const instances = (all) => all.map((m) => m.instance).sort().join(',')
  /** A terminal attached to a session shows the process and its End process control, never the chooser. */
  const attached = (m) => /End process/.test(m?.rendered_text ?? '') && !/Nothing starts until you choose/.test(m?.rendered_text ?? '')
  const composerReachable = (l) => l.composer.visible && l.composer.center_hit_target === 'composer-input'

  // Translation-lane stories with an upstream reference captured by scripts/e2e/upstream-reference/capture.mjs.
  const upstream = upstreamReferenceScenario(h)

  return {
    'code-diff-stat-label': [upstream],
    'code-voice-waveform': [voicePillScenario(h)],
    'code-review-shell': [reviewShellScenario(h)],
    'code-panel-tabs': [panelTabsScenario(h)],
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
    'code-search-everywhere': [
      async (page) => {
        const checks = {}
        await answered(page)
        checks['open: the picker input takes the typing'] = await intoPicker(page)
        const open = await state(page, 'open', pickerRead)
        checks['open: a dialog named Search Everywhere (accessibility tree)'] = /dialog "Search Everywhere"/.test(open.dialog_aria ?? '')
        checks['open: the text provider answered with the two manifest lines'] = open.picker?.providers.text?.state === 'done' && kinds(open.picker, 'text').length === 2
        checks['open: the maintained provider answered: the watch on Cargo.toml and its two evidence rows'] =
          open.picker?.providers.maintained?.state === 'done' &&
          kinds(open.picker, 'maintained').length === 1 &&
          kinds(open.picker, 'evidence').length === 2
        checks['open: render matches its reference'] = open.matches

        let escapes = 0
        while ((await page.locator('[data-search-everywhere]').count()) && escapes < 3) {
          await page.keyboard.press('Escape')
          escapes += 1
          await page.waitForTimeout(300)
        }
        const closed = await state(page, 'closed', pickerRead)
        checks['closed: Escape closed the picker'] = closed.picker === null
        checks['closed: render matches its reference'] = closed.matches

        const chord = open.picker?.chord ?? ''
        if (chord) await page.keyboard.press(pressable(chord))
        await page.locator('[data-search-everywhere]').waitFor({ timeout: 10_000 }).catch(() => {})
        await answered(page).catch(() => {})
        const reopened = await state(page, 'reopened', pickerRead)
        checks['reopened: the remappable chord (default Mod+Shift+E) opened it again'] = chord === 'Mod+Shift+E' && reopened.picker !== null
        checks['reopened: the same query and the same results'] =
          reopened.picker?.query === 'serde' &&
          JSON.stringify(reopened.picker.results.map((r) => r.key)) === JSON.stringify(open.picker.results.map((r) => r.key))
        checks['reopened: render matches its reference'] = reopened.matches

        // To the maintained result with the keyboard, then Enter.
        for (let i = 0; i < 8; i += 1) {
          const now = (await pickerRead(page)).picker
          if (now?.results.find((r) => r.highlighted)?.kind === 'maintained') break
          await page.keyboard.press('ArrowDown')
        }
        const chosen = (await pickerRead(page)).picker?.results.find((r) => r.highlighted)
        checks['reopened: the keyboard reached the maintained result'] = chosen?.kind === 'maintained'
        await page.keyboard.press('Enter')
        await page.locator('[data-code-module="editor"][data-editor-path="Cargo.toml"]').waitFor({ timeout: 20_000 }).catch(() => {})
        await page.locator('[data-search-everywhere]').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {})
        const revealed = await state(page, 'revealed', pickerRead)
        checks['revealed: the picker closed'] = revealed.picker === null
        checks['revealed: the shared Editor shows the watched file'] = byInstance(revealed.mounts).editor?.editor_path === 'Cargo.toml'
        checks['revealed: focus moved to the Editor (hit test)'] = revealed.layout.focus_target === 'code:editor'
        checks['revealed: render matches its reference'] = revealed.matches
        return checks
      },
    ],
    'code-search-everywhere-provider-failed': [
      async (page) => {
        const checks = {}
        await answered(page)
        checks['failed: the picker input takes the typing'] = await intoPicker(page)
        const failed = await state(page, 'failed', pickerRead)
        const maintained = failed.picker?.providers.maintained
        checks['failed: the maintained provider failed in place, as an alert naming the refusal'] =
          maintained?.state === 'failed' && maintained.role === 'alert' && /dependency_watch_not_in_scope/.test(maintained.text)
        checks['failed: no maintained result and no evidence is shown'] = kinds(failed.picker, 'maintained').length === 0 && kinds(failed.picker, 'evidence').length === 0
        checks['failed: the text provider is unaffected (done, two hits)'] = failed.picker?.providers.text?.state === 'done' && kinds(failed.picker, 'text').length === 2
        checks['failed: render matches its reference'] = failed.matches

        // The other provider stays usable: its first hit opens with Enter.
        const first = failed.picker?.results.find((r) => r.highlighted)
        checks['failed: a text hit is highlighted and ready'] = first?.kind === 'text'
        await page.keyboard.press('Enter')
        await page.locator('[data-code-module="editor"][data-editor-path="Cargo.toml"]').waitFor({ timeout: 20_000 }).catch(() => {})
        const opened = await state(page, 'text-opened', pickerRead)
        checks['text-opened: the text hit opened Cargo.toml in the shared Editor'] = byInstance(opened.mounts).editor?.editor_path === 'Cargo.toml' && opened.picker === null
        checks['text-opened: render matches its reference'] = opened.matches
        return checks
      },
    ],
    'code-review-prepared-evidence-fresh': [
      async (page) => {
        const checks = {}
        const fresh = await state(page, 'fresh', evidenceRead)
        const watch = fresh.evidence.watches[0]
        checks['fresh: the section is part of Review'] = fresh.evidence.in_review
        checks['fresh: the watch is current with its two rows and their sources'] = watch?.status === 'current' && watch.rows === 2 && watch.links.length === 2
        checks['fresh: the receipt names its generation and that it was an automatic run'] = /generation 4/.test(watch?.receipt ?? '') && /automatic run/.test(watch?.receipt ?? '')
        checks['fresh: limits say there is no confidence score and that these are not diagnostics'] = /no confidence score/.test(watch?.limits ?? '') && /not diagnostics/.test(watch?.limits ?? '')
        checks['fresh: the only control is Run now; no Git action'] =
          JSON.stringify(fresh.evidence.buttons) === '["Run now"]' && !fresh.evidence.buttons.some((b) => GIT_ACTION.test(b))
        checks['fresh: Run now is enabled on a current watch: no automatic decision vetoes the explicit path'] =
          await page.locator('[data-code-module="review"] [data-prepared-evidence] [data-watch-run]').isEnabled()
        checks['fresh: Diagnostics is on screen and holds none of it'] = diagnosticsSeparate(fresh.evidence)
        checks['fresh: render matches its reference'] = fresh.matches
        return checks
      },
    ],
    'code-review-prepared-evidence-stale': [
      async (page) => {
        const checks = {}
        const stale = await state(page, 'stale', evidenceRead)
        const before = stale.evidence.watches[0]
        checks['stale: the watch says it is stale'] = before?.status === 'stale' && /Stale: the inputs changed/.test(before.text)
        checks['stale: Run now is offered'] = JSON.stringify(stale.evidence.buttons) === '["Run now"]'
        checks['stale: Diagnostics holds none of it'] = diagnosticsSeparate(stale.evidence)
        checks['stale: render matches its reference'] = stale.matches

        await page.locator('[data-code-module="review"] [data-prepared-evidence] [data-watch-run]').click()
        await page.locator('[data-code-module="review"] [data-prepared-evidence] [data-watch-ran]').waitFor({ timeout: 10_000 }).catch(() => {})
        const ran = await state(page, 'ran', evidenceRead)
        const after = ran.evidence.watches[0]
        checks['ran: the owner committed a run on the explicit path'] = /stage run, commit committed/.test(after?.ran ?? '')
        checks['ran: the new receipt is generation 5 and explicit'] = /generation 5/.test(after?.receipt ?? '') && /explicit run/.test(after?.receipt ?? '')
        checks['ran: the watch is current again'] = after?.status === 'current'
        checks['ran: still no Git action, and Diagnostics still holds none of it'] =
          !ran.evidence.buttons.some((b) => GIT_ACTION.test(b)) && diagnosticsSeparate(ran.evidence)
        checks['ran: render matches its reference'] = ran.matches
        return checks
      },
    ],
    'code-review-prepared-evidence-refused': [
      async (page) => {
        const checks = {}
        const refused = await state(page, 'refused', evidenceRead)
        const watch = refused.evidence.watches[0]
        checks['refused: the refusal is an alert naming the scope'] = watch?.refused === true && watch.role === 'alert' && /Not in scope/.test(watch.text)
        checks['refused: no data: no rows, sources, receipt, limits or status'] =
          watch?.rows === 0 && watch.links.length === 0 && watch.receipt === null && watch.limits === null && watch.status === null
        checks['refused: nothing to run and no Git action'] = refused.evidence.buttons.length === 0
        checks['refused: Diagnostics holds none of it'] = diagnosticsSeparate(refused.evidence)
        checks['refused: render matches its reference'] = refused.matches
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
