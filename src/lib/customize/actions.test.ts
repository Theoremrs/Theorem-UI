import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { customizeActions } from './actions'
import type { CustomizeClient } from './client'
import { CustomizeRefusalError, GENESIS_CURSOR } from './contracts'
import type { SyncCursor } from './contracts'
import { CUSTOMIZE_OPERATE, answerCustomizeRequest } from './operations'
import { useCustomizeStore } from './store'

const ALL_FILES = `export function groupChanges(projection) {
  return { groups: [{ label: 'All', files: projection.files.map((f) => f.path) }] }
}`

const target = { instance: 'review.a', roleId: 'theorem.code.review' }
const store = () => useCustomizeStore.getState()
const root = (txnId: number): SyncCursor => ({ ...GENESIS_CURSOR, txnId })

/** A service that says yes, one root further each time; tests replace parts. */
function service(parts: Partial<CustomizeClient> = {}) {
  let txnId = 0
  const next = () => ({ root: root(++txnId) })
  return {
    putBundle: async () => next(),
    variantFork: async () => next(),
    draftUpdate: async (input: { expectedDraftRevision: number }) => ({
      ...next(),
      draftRevision: input.expectedDraftRevision + 1,
    }),
    evaluate: async () => ({
      ...next(),
      installable: true,
      report: { revision: 'r', passed: ['fixture'], failed: [] },
    }),
    variantInstall: async () => next(),
    bindingSet: async () => next(),
    previewStart: async (session: object) => ({ ...next(), session }),
    previewStop: async () => next(),
    ...parts,
  } as unknown as CustomizeClient
}

const authorDraft = (client: CustomizeClient, source = ALL_FILES) =>
  customizeActions(target, client).author({
    variantId: 'review.all',
    name: 'All',
    requestText: 'All',
    bundle: { moduleId: 'review.all', files: { 'index.js': source } },
  })

beforeEach(() => store().reset())
afterEach(() => store().reset())

describe('one way to customize, for people and agents', () => {
  test('an agent choosing a view ends the preview and reaches the project on screen', async () => {
    const scopes: unknown[] = []
    const client = service({
      bindingSet: (async (input: { scope: unknown }) => {
        scopes.push(input.scope)
        return { root: root(50) }
      }) as never,
    })
    const record = await authorDraft(client)
    await customizeActions(target, client).startPreview(record)
    // The drawer never opened, so only the mounted Review knows its project.
    store().registerMountedReview({
      ...target,
      instanceId: target.instance,
      workspaceId: 'ws',
      projectId: 'proj-a',
      getActiveModuleId: () => target.roleId,
      refresh: async () => null,
    })

    const answer = await answerCustomizeRequest(
      {
        runId: 'r',
        requestRef: 'q',
        operation: CUSTOMIZE_OPERATE,
        args: {
          action: 'bind',
          instance: target.instance,
          scopeChoice: 'my_project',
        },
        expectedRevision: 0,
      },
      client,
    )

    expect(answer.reason).toBeUndefined()
    expect(scopes).toEqual([
      { kind: 'project', owner: 'local', projectId: 'proj-a' },
    ])
    expect(store().preview).toBeNull()
    expect(store().projectChoiceByInstance).toEqual({ 'review.a': true })
  })

  test('a Review that cannot be read is a failed refresh, not an empty one', async () => {
    store().registerMountedReview({
      ...target,
      instanceId: target.instance,
      workspaceId: 'ws',
      getActiveModuleId: () => target.roleId,
      refresh: async () => null,
    })
    const answer = await answerCustomizeRequest(
      {
        runId: 'r',
        requestRef: 'q',
        operation: CUSTOMIZE_OPERATE,
        args: { action: 'refresh_review' },
        expectedRevision: 0,
      },
      service(),
    )
    expect(answer).toEqual({
      outcome: 'failed',
      reason: 'Review could not be refreshed.',
    })
  })

  test('what is chosen from a preview is what was previewed', async () => {
    const client = service()
    const act = customizeActions(target, client)
    const first = await authorDraft(client)
    await act.startPreview(first)
    expect(act.previewed().revision).toEqual(first.revision)
    await authorDraft(client, `${ALL_FILES}\n// edited since`)
    expect(() => act.previewed()).toThrow('Preview it again')
  })

  test('checking an older draft never writes over a newer edit', async () => {
    const client = service()
    let forks = 0
    client.variantFork = (async () => ({ root: root(++forks) })) as never
    const older = await authorDraft(client)
    const newer = await authorDraft(client, `${ALL_FILES}\n// newer`)
    await customizeActions(target, client).evaluate(older)
    expect(store().drafts[newer.draft.draftId]).toEqual(newer)
    // Editing a draft continues it; it never starts a second variant.
    expect(forks).toBe(1)
  })
})

describe('another account signs in while a request is in flight', () => {
  test('nothing of the first account reaches the second', async () => {
    store().adoptAccount('ada')
    let release = () => {}
    const waiting = new Promise<void>((resolve) => (release = resolve))
    const authored = authorDraft(
      service({
        draftUpdate: (async () => {
          await waiting
          return { root: root(9), draftRevision: 1 }
        }) as never,
      }),
    )
    store().adoptAccount('bob')
    release()
    await expect(authored).rejects.toThrow('Another account signed in')
    expect(store().drafts).toEqual({})
    expect(store().root).toEqual(GENESIS_CURSOR)
  })
})

describe('settings', () => {
  test('typing while a save is under way ends on the last value', async () => {
    const saves: { value: unknown; answer: () => void }[] = []
    const client = service({
      putSettings: (_ref: string, input: { values: { label: string } }) =>
        new Promise((resolve) => {
          saves.push({
            value: input.values.label,
            answer: () => resolve({ values: input.values, root: root(1) }),
          })
        }),
    } as never)
    const act = customizeActions(target, client)
    const shown = () => store().settingsByRef['settings:a']?.label
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

    const typed = [act.changeSetting('settings:a', 'label', 'L')]
    await settle()
    for (const value of ['Lo', 'Loo', 'Loose']) {
      typed.push(act.changeSetting('settings:a', 'label', value))
      // Shown at once, before any save has answered.
      expect(shown()).toBe(value)
    }
    await settle()
    // One at a time: the rest wait for the first answer.
    expect(saves.map((save) => save.value)).toEqual(['L'])
    saves[0]!.answer()
    await settle()
    // The late answer to "L" does not undo the typing, and what was typed
    // over is never sent.
    expect(shown()).toBe('Loose')
    expect(saves.map((save) => save.value)).toEqual(['L', 'Loose'])
    saves[1]!.answer()
    await Promise.all(typed)
    expect(shown()).toBe('Loose')
  })

  test('a refused save is reported and does not hold up the next one', async () => {
    let refuse = true
    const client = service({
      putSettings: (async (_ref: string, input: { values: object }) => {
        if (refuse) throw new Error('storage is down')
        return { values: input.values, root: root(1) }
      }) as never,
    })
    const act = customizeActions(target, client)
    await expect(act.changeSetting('settings:a', 'x', 1)).rejects.toThrow(
      'storage is down',
    )
    refuse = false
    await act.changeSetting('settings:a', 'x', 2)
    expect(store().settingsByRef['settings:a']).toEqual({ x: 2 })
  })
})

describe('someone else changed something first', () => {
  test('the choice is refused once, and the next try can succeed', async () => {
    const client = service({
      bindingSet: (async (input: { expectedRoot: SyncCursor }) => {
        if (input.expectedRoot.txnId !== 99) {
          throw new CustomizeRefusalError(409, {
            error: 'customize_refused',
            code: 'stale_root',
            message: 'Stale root conflict',
          })
        }
        return { root: root(100) }
      }) as never,
      targetDescribe: (async () => ({
        root: root(99),
        resolution: { role: target.roleId },
      })) as never,
    })
    const act = customizeActions(target, client)
    const record = await authorDraft(client)
    await expect(act.select(record, 'use_here')).rejects.toThrow('Stale root')
    const installed = store().drafts[record.draft.draftId]!
    expect(installed.installed).toBe(true)
    await act.select(installed, 'use_here')
    expect(store().root).toEqual(root(100))
  })
})

describe('undo', () => {
  test('is offered once for each choice', async () => {
    const reverse = {
      scope: { kind: 'instance', owner: 'local', instance: 'review.a' },
      selector: { kind: 'instance', instance: 'review.a' },
      previous: null,
      next: { kind: 'builtin' },
    }
    const client = service({
      bindingSet: (async () => ({ root: root(5), reverse })) as never,
      restore: (async () => ({
        root: root(6),
        resolution: { role: 'restored' },
      })) as never,
    })
    const act = customizeActions(target, client)
    await act.select(await authorDraft(client), 'use_here')
    // Each change tells the Review on screen to look again.
    expect(store().resolutionVersion).toBe(1)
    await act.restore('undo_last_customization')
    expect(store().resolutionVersion).toBe(2)
    expect(store().resolutions['review.a']).toMatchObject({ role: 'restored' })
    await expect(act.restore('undo_last_customization')).rejects.toThrow(
      'no customization to undo',
    )
  })
})
