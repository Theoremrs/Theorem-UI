// What a scenario does to a thread: read and write as the signed-in browser, pick
// a model, send a message, and read which model its run recorded.
import { randomUUID } from 'node:crypto'
import { UI } from './config.mjs'
import { READ, check } from './lib.mjs'
import { composerInput } from './composer-input.mjs'

const LOOK_MS = 3_000
const LOOKS = 100

/** The record the agent writes as it starts: provider, model and why that one.
 *
 * Exported for a scenario that types its message itself (the composer oracles)
 * rather than through `send`, and still has to say which model the run used.
 */
export function actingPayload(value) {
  if (!value || typeof value !== 'object') return undefined
  if ('model_source' in value && 'model' in value) return value
  for (const inner of Object.values(value)) {
    const found = actingPayload(inner)
    if (found) return found
  }
  return undefined
}

export function turns({ context, page }) {
  const api = (path, init) =>
    context.request.fetch(`${UI}/api/chat/v1${path}`, { ...READ, ...init })
  const json = async (path) => (await api(path)).json()
  const pause = (ms) => page.waitForTimeout(ms)

  const pickerOn = (on) => on.locator('[data-model-picker-trigger]').first()
  const picker = pickerOn(page)

  /** The headers a mutation needs. */
  const writing = async (extra = {}) => ({
    'X-CSRF-Token': (await json('/bootstrap')).csrfToken,
    'Idempotency-Key': randomUUID(),
    ...extra,
  })

  async function setPreferences(starredModels, defaultModel) {
    const { revision } = await json('/preferences')
    const saved = await api('/preferences', {
      method: 'PUT',
      headers: await writing({
        'Content-Type': 'application/json',
        'If-Match': String(revision),
      }),
      data: { starredModels, defaultModel },
    })
    check(
      `Theorem saved preferences (${defaultModel ?? 'no default'})`,
      saved.ok(),
      String(saved.status()),
    )
  }

  const written = () =>
    page.waitForResponse(
      (response) =>
        response.url().endsWith('/preferences') &&
        response.request().method() === 'PUT',
      { timeout: 30_000 },
    )

  /** Choose an option in the composer's picker, and wait for Theorem to have it. */
  async function pick(name) {
    const option = page.getByRole('option', { name }).first()
    if (!(await option.isVisible())) await picker.click()
    const [saved] = await Promise.all([written(), option.click()])
    check(`Theorem took the pick of ${name}`, saved.ok())
  }

  const threadId = () =>
    decodeURIComponent(new URL(page.url()).pathname.split('/').pop())
  const lastRunOf = async () => {
    if (!new URL(page.url()).pathname.startsWith('/c/')) return undefined
    return (await json(`/threads/${encodeURIComponent(threadId())}`)).thread
      ?.lastRun
  }

  /**
   * Send a message, wait for its run to be recorded, and say which model it ran on.
   * `box` is the composer to type in and `keys` what sends from it.
   */
  async function send(
    text,
    { box = composerInput(page), keys = 'Enter' } = {},
  ) {
    const before = (await lastRunOf())?.runId
    await box.click()
    await box.fill(text)
    await page.keyboard.press(keys)
    for (let look = 0; look < LOOKS; look++) {
      const run = await lastRunOf().catch(() => undefined)
      if (run?.runId && run.runId !== before) {
        const snapshot = await json(`/runs/${encodeURIComponent(run.runId)}`)
        const acting = actingPayload(snapshot.events)
        if (acting) return { run, acting }
      }
      await pause(LOOK_MS)
    }
    return { run: await lastRunOf(), acting: {} }
  }

  /** Wait for the latest run to end, optionally excluding the previous run. */
  async function ended({ looks = LOOKS, afterRunId } = {}) {
    for (let look = 0; look < looks; look++) {
      const current = await json(
        `/threads/${encodeURIComponent(threadId())}`,
      ).catch(() => undefined)
      const run = current?.thread?.lastRun
      if (!current?.liveRun && run?.outcome && run.runId !== afterRunId)
        return run
      await pause(LOOK_MS)
    }
    return lastRunOf()
  }

  const ranOn = ({ acting }) =>
    `${acting.provider}/${acting.model} (${acting.model_source})`

  /** What a run did, in order: each program the agent wrote and each call's outcome. */
  async function steps(runId) {
    const snapshot = await json(`/runs/${encodeURIComponent(runId)}`)
    const out = []
    for (const event of snapshot.events ?? []) {
      const part = event.payload?.part
      if (event.kind === 'program' && part?.source)
        out.push(`program: ${part.source.replace(/\s+/g, ' ').slice(0, 240)}`)
      if (event.kind === 'host-call' && part?.outcome)
        out.push(
          `${part.name}: ${part.outcome.kind}${part.outcome.error_class ? ` (${part.outcome.error_class})` : ''} ${(part.outcome.reason ?? '').slice(0, 240)}`.trim(),
        )
    }
    return out
  }

  /** The text of the thread's last assistant message, as Theorem stored it. */
  async function lastReply() {
    const { messages = [] } = await json(
      `/threads/${encodeURIComponent(threadId())}`,
    )
    const last = [...messages].reverse().find((m) => m.role === 'assistant')
    return (last?.parts ?? [])
      .filter((p) => p.type === 'text' && typeof p.payload?.text === 'string')
      .map((p) => p.payload.text)
      .join('\n')
  }

  return {
    api,
    ended,
    json,
    lastReply,
    lastRunOf,
    pick,
    picker,
    pickerOn,
    ranOn,
    send,
    setPreferences,
    steps,
    threadId,
    writing,
    written,
  }
}
