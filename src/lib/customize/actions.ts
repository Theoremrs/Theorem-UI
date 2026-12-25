// SOURCING: none. What a person or an agent can do to a customizable view, once.
// The drawer, the Review host and `customize.operate` all act through here, so a
// choice made by an agent has the same checks and the same effect on screen.
import {
  activateCustomizeBinding,
  authorCustomizeDraft,
  evaluateCustomizeDraft,
  installCustomizeVariant,
  restoreCustomizeRole,
} from './authoring'
import type { AuthorBundleInput } from './authoring'
import { getCustomizeClient } from './client'
import type { CustomizeClient } from './client'
import { BROWSER_TARGET_PROFILE, CustomizeRefusalError } from './contracts'
import type {
  BindingSelector,
  ResolutionContext,
  RestoreKind,
  ScopeKey,
} from './contracts'
import { useCustomizeStore } from './store'
import type { StoredCustomizeDraft } from './store'

/** The view on screen being customized. */
export interface CustomizeTarget {
  readonly instance: string
  readonly roleId: string
  readonly projectId?: string
  readonly workspaceId?: string
}

/** The request made sense but its draft or undo step is not ready for it. */
export class CustomizeNotReady extends Error {}

export type RestoreName =
  'shipped_default_mask' | 'use_inherited' | 'undo_last_customization'

/** The values typed last for a settings record, by account and record. */
const latestSettings = new Map<string, Record<string, unknown>>()
/** Settings are saved one at a time, so an older save never lands last. */
let settingsLine: Promise<unknown> = Promise.resolve()

export function customizeActions(
  target: CustomizeTarget,
  client: CustomizeClient = getCustomizeClient(),
) {
  const { account } = useCustomizeStore.getState()
  const { instance, roleId, projectId } = target

  /** The store, unless another account signed in while this was in flight. */
  const held = () => {
    const store = useCustomizeStore.getState()
    if (store.account !== account) {
      throw new Error('Another account signed in before this finished.')
    }
    return store
  }

  const context = (): ResolutionContext => ({
    workspaceId: target.workspaceId ?? 'workspace',
    projectId: projectId ?? null,
    arrangement: null,
    followsSharedProject: false,
    followsSharedWorkspace: false,
    bindingRoot: held().root,
  })

  /** Adds to a stored draft, unless it was edited in the meantime. */
  const annotate = (
    record: StoredCustomizeDraft,
    patch: Pick<StoredCustomizeDraft, 'evaluation' | 'installed'>,
  ): StoredCustomizeDraft => {
    const store = held()
    const next = { ...record, ...patch, updatedAt: Date.now() }
    const current = store.drafts[record.draft.draftId]
    if (current?.revision.revisionId === record.revision.revisionId) {
      store.saveDraft(next)
    }
    return next
  }

  const describe = async () => {
    const described = await client.targetDescribe({
      role: roleId,
      instance,
      context: context(),
      target: BROWSER_TARGET_PROFILE,
    })
    held().setRoot(described.root)
    held().setResolution(instance, described.resolution)
    return described
  }

  const author = async (input: {
    variantId: string
    draftId?: string
    name: string
    requestText: string
    bundle: AuthorBundleInput
  }): Promise<StoredCustomizeDraft> => {
    const draftId = input.draftId ?? `draft-${input.variantId}`
    const existing = held().drafts[draftId]
    const authored = await authorCustomizeDraft(client, {
      owner: account,
      instance,
      projectId,
      roleId,
      name: input.name,
      requestText: input.requestText,
      variantId: input.variantId,
      draftId,
      existingDraftRevision: existing?.draft.draftRevision,
      skipVariantFork: Boolean(existing),
      expectedRoot: held().root,
      bundleInput: input.bundle,
    })
    const record: StoredCustomizeDraft = {
      draft: authored.draft,
      bundle: authored.bundle,
      revision: authored.revision,
      updatedAt: Date.now(),
    }
    held().setRoot(authored.root)
    held().saveDraft(record)
    return record
  }

  const evaluate = async (record: StoredCustomizeDraft) => {
    const result = await evaluateCustomizeDraft(client, {
      bundle: record.bundle,
      revision: record.revision,
    })
    held().setRoot(result.root)
    return {
      record: annotate(record, { evaluation: result.report }),
      installable: result.installable,
      report: result.report,
      errors: result.localEvaluation.errors,
    }
  }

  /** Checks the draft if nobody has, then keeps it without showing it. */
  const install = async (record: StoredCustomizeDraft): Promise<void> => {
    if (record.installed) return
    const checked = record.evaluation
      ? {
          installable: record.evaluation.failed.length === 0,
          report: record.evaluation,
          errors: [],
        }
      : await evaluate(record)
    if (!checked.installable) {
      throw new CustomizeNotReady(
        checked.errors.join('; ') || 'The draft did not pass its checks.',
      )
    }
    const installed = await installCustomizeVariant(client, {
      expectedRoot: held().root,
      revision: record.revision,
      evaluation: checked.report,
      fromDraft: {
        draftId: record.draft.draftId,
        draftRevision: record.draft.draftRevision,
      },
    })
    held().setRoot(installed.root)
    annotate(record, { evaluation: checked.report, installed: true })
  }

  /** Shows the draft here, or in the whole project, installing it first. */
  const select = async (
    record: StoredCustomizeDraft,
    scopeChoice: 'use_here' | 'my_project',
  ) => {
    await install(record)
    const bound = await activateCustomizeBinding(client, {
      expectedRoot: held().root,
      owner: account,
      instance,
      roleId,
      projectId,
      scopeChoice,
      revision: {
        variant: record.revision.variantId,
        revision: record.revision.revisionId,
      },
    })
    const store = held()
    store.setRoot(bound.root)
    store.recordReverseDelta(instance, bound.reverse ?? null)
    store.noteProjectChoice(instance, scopeChoice === 'my_project')
    store.stopComparePreview()
    store.triggerResolutionRefresh()
    return bound
  }

  const startPreview = async (record: StoredCustomizeDraft) => {
    const { draftId, draftRevision, inputRefs } = record.draft
    const { root, session } = await client.previewStart({
      draftId,
      draftRevision,
      mode: 'live_read',
      inputRefs,
      sessionId: `preview-${draftId}-${Date.now()}`,
      surfaceId: `compare-${instance}`,
    })
    held().setRoot(root)
    held().startComparePreview({
      sessionId: session.sessionId,
      surfaceId: session.surfaceId,
      mode: session.mode,
      draftId,
      bundle: record.bundle,
      revision: record.revision,
      journal: [],
    })
    return session
  }

  const stopPreview = async () => {
    const { preview, stopComparePreview } = held()
    if (!preview) return
    stopComparePreview()
    await client.previewStop({
      sessionId: preview.sessionId,
      released: [preview.surfaceId],
    })
  }

  /** The draft being previewed, as it was when the preview began. */
  const previewed = (): StoredCustomizeDraft => {
    const { preview, drafts } = held()
    const record = preview ? drafts[preview.draftId] : undefined
    if (
      !record ||
      record.revision.revisionId !== preview?.revision.revisionId
    ) {
      throw new CustomizeNotReady(
        'This draft changed after its preview began. Preview it again.',
      )
    }
    return record
  }

  const saveSettings = (
    settingsRef: string,
    values: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const key = `${account}\n${settingsRef}`
    latestSettings.set(key, values)
    const turn = settingsLine.then(async () => {
      if (latestSettings.get(key) !== values) return latestSettings.get(key)!
      // No expected root: a person's own settings are whatever was set last.
      const saved = await client.putSettings(settingsRef, {
        requestId: `settings-${settingsRef}-${crypto.randomUUID()}`,
        values,
      })
      held().setRoot(saved.root)
      if (latestSettings.get(key) === values) {
        held().setSettingsValues(settingsRef, saved.values)
      }
      return saved.values
    })
    settingsLine = turn.catch(() => {})
    return turn
  }

  /** Changes one setting on screen at once, then saves the record. */
  const changeSetting = async (
    settingsRef: string,
    name: string,
    value: unknown,
  ): Promise<void> => {
    const values = { ...held().settingsByRef[settingsRef], [name]: value }
    held().setSettingsValues(settingsRef, values)
    await saveSettings(settingsRef, values)
  }

  /** What each kind of restore undoes, and where. */
  const restoration = (
    name: RestoreName,
  ): { kind: RestoreKind; scope: ScopeKey; selector: BindingSelector } => {
    if (name === 'undo_last_customization') {
      const reverse = held().lastReverseDeltaByInstance[instance]
      if (!reverse) {
        throw new CustomizeNotReady('There is no customization to undo here.')
      }
      const { scope, selector } = reverse
      return { kind: { kind: name, reverse }, scope, selector }
    }
    return {
      kind: { kind: name },
      scope: { kind: 'instance', owner: account, instance },
      selector: { kind: 'instance', instance },
    }
  }

  const restore = async (name: RestoreName): Promise<void> => {
    const restored = await restoreCustomizeRole(client, {
      expectedRoot: held().root,
      ...restoration(name),
      roleId,
      instance,
      context: context(),
    })
    const store = held()
    store.setRoot(restored.root)
    if (restored.resolution) store.setResolution(instance, restored.resolution)
    if (name === 'undo_last_customization') {
      store.recordReverseDelta(instance, null)
    }
    store.triggerResolutionRefresh()
  }

  /** Shows the original for this session. Writes nothing (BS-011). */
  const recoverSession = () => {
    held().setSessionRecovery(true)
    held().stopComparePreview()
  }

  /**
   * Someone else changed something first. The change is refused, and the
   * current state is read so the next try starts from it.
   */
  const fenced =
    <TArgs extends Array<unknown>, TResult>(
      act: (...args: TArgs) => Promise<TResult>,
    ) =>
    async (...args: TArgs): Promise<TResult> => {
      try {
        return await act(...args)
      } catch (err: unknown) {
        if (err instanceof CustomizeRefusalError && err.code === 'stale_root') {
          await describe().catch(() => {})
        }
        throw err
      }
    }

  return {
    describe,
    author: fenced(author),
    evaluate,
    install: fenced(install),
    select: fenced(select),
    startPreview,
    stopPreview,
    previewed,
    saveSettings,
    changeSetting,
    restore: fenced(restore),
    recoverSession,
  }
}
