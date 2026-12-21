// SOURCING: public agent-callable Customize operations (`customize.operate`)
// mirroring src/lib/blocks/app-operations.ts & src/lib/workbench/agent/operations.ts.
// Callable BOTH by the Theorem agent during a chat turn AND directly through the
// public Customize SDK without private imports or special-cased presets.
import type { ThreadMessage } from '@assistant-ui/react'
import { useEffect } from 'react'
import { mutate, theorem } from '@/lib/theorem/client'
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
import {
  BROWSER_TARGET_PROFILE,
  REVIEW_ROLE_ID,
  REVIEW_ROLE_VERSION,
} from './contracts'
import type {
  BindingSelector,
  BundleSettingSpec,
  RestoreKind,
  ScopeKey,
  SyncCursor,
} from './contracts'
import { pickReviewHandle, useCustomizeStore } from './store'
import { useBlockReuseStore } from '@/lib/blocks/reuse/store'

export const CUSTOMIZE_OPERATE = 'customize.operate'

/**
 * What an author of a Review grouping needs; the host does the drawing. The
 * engine refuses a description over 1024 bytes (client_operations.rs).
 */
const DESCRIPTION = [
  'Customizes a surface (actions as in `action`).',
  'To regroup Review: author_draft one JS/TS entry file, no index.html, with `export function groupChanges(projection, settings): { groups: [{ id?, label, files }] }`, then evaluate, preview_start, install, bind.',
  'projection: {projectId,workspaceId,repoId,worktreeId,headOid,sourceKind,attribution,files:[{path,status:added|modified|deleted|renamed,additions,deletions,hunks:[{oldStart,oldLines,newStart,newLines,lines:[{kind:context|add|del,oldLine?,newLine?,text}]}]}]}.',
  'A group\'s files are projection paths. Synchronous, pure; label 1-200 chars; max 500 groups. Ungrouped files show under "Not grouped"; an unknown path or throw keeps the original view.',
  'Example: export function groupChanges(p){return {groups:[{label:"New",files:p.files.filter(f=>f.status==="added").map(f=>f.path)}]}}',
].join(' ')

export const CUSTOMIZE_OPERATIONS = [
  {
    name: CUSTOMIZE_OPERATE,
    description: DESCRIPTION,
    effect: 'presentation',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'describe',
            'author_draft',
            'preview_start',
            'preview_stop',
            'evaluate',
            'install',
            'bind',
            'set_settings',
            'restore',
            'refresh_review',
            'extract_block',
          ],
        },
        instance: { type: 'string', minLength: 1, maxLength: 120 },
        roleId: { type: 'string', minLength: 1, maxLength: 120 },
        variantId: { type: 'string', minLength: 1, maxLength: 120 },
        draftId: { type: 'string', minLength: 1, maxLength: 120 },
        name: { type: 'string', minLength: 1, maxLength: 120 },
        requestText: { type: 'string', maxLength: 2000 },
        moduleId: { type: 'string', minLength: 1, maxLength: 120 },
        version: { type: 'string', maxLength: 40 },
        entryPoint: { type: 'string', maxLength: 120 },
        exportFunction: { type: 'string', maxLength: 120 },
        files: { type: 'object' },
        settingsSchema: { type: 'array', items: { type: 'object' } },
        declaredOperations: { type: 'array', items: { type: 'string' } },
        scopeChoice: { type: 'string', enum: ['use_here', 'my_project'] },
        settingsRef: { type: 'string', maxLength: 120 },
        settings: { type: 'object' },
        restoreKind: {
          type: 'string',
          enum: [
            'shipped_default_mask',
            'use_inherited',
            'undo_last_customization',
            'recover_session',
          ],
        },
      },
    },
  },
] as const

/**
 * Included in `clientSurfaceTurnOptions()` when the Customize workspace or
 * a customizable Review surface is active, keeping default non-customize sends
 * within Theorem's client-operation cap.
 */
export function customizeTurnOptions(): {
  clientOperations?: typeof CUSTOMIZE_OPERATIONS
} {
  const state = useCustomizeStore.getState()
  const active =
    state.drawerOpen || Object.keys(state.mountedReviewHandles).length > 0
  return active ? { clientOperations: CUSTOMIZE_OPERATIONS } : {}
}

export interface CustomizeOperationRequest {
  readonly runId: string
  readonly requestRef: string
  readonly operation: string
  readonly args: Record<string, unknown>
  readonly expectedRevision: number
}

export interface CustomizeOperationAnswer {
  readonly outcome: 'applied' | 'rejected' | 'failed'
  readonly reason?: string
  readonly result?: Record<string, unknown>
}

export async function answerCustomizeRequest(
  request: CustomizeOperationRequest,
  client: CustomizeClient = getCustomizeClient(),
): Promise<CustomizeOperationAnswer> {
  if (request.operation !== CUSTOMIZE_OPERATE) {
    return {
      outcome: 'rejected',
      reason: `Unsupported customize operation "${request.operation}".`,
    }
  }
  const args = request.args
  const action = typeof args.action === 'string' ? args.action : ''
  const store = useCustomizeStore.getState()
  const instance =
    typeof args.instance === 'string' && args.instance
      ? args.instance
      : (pickReviewHandle(
          store.mountedReviewHandles,
          document.activeElement,
          store.activeInstanceId,
        )?.instanceId ?? store.activeInstanceId)
  const roleId =
    typeof args.roleId === 'string' && args.roleId
      ? args.roleId
      : store.activeRoleId || REVIEW_ROLE_ID

  try {
    if (action === 'describe') {
      const workspaceId = store.activeWorkspaceId ?? 'workspace'
      const described = await client.targetDescribe({
        role: roleId,
        instance,
        context: {
          workspaceId,
          projectId: store.activeProjectId ?? null,
          arrangement: null,
          followsSharedProject: false,
          followsSharedWorkspace: false,
          bindingRoot: store.root,
        },
        target: BROWSER_TARGET_PROFILE,
      })
      store.setRoot(described.root)
      store.setResolution(instance, described.resolution)
      return {
        outcome: 'applied',
        result: {
          role: described.contract.roleId,
          version: described.contract.version,
          effective: described.resolution.effective,
          winningRule: described.resolution.winningRule,
          requiredOperations: described.requiredOperations.map((o) => o.actionId),
          root: described.root,
        },
      }
    }

    if (action === 'author_draft') {
      const moduleId = String(args.moduleId ?? '')
      const variantId = String(args.variantId ?? moduleId)
      const files =
        args.files && typeof args.files === 'object'
          ? (args.files as Record<string, string>)
          : {}
      const bundleInput: AuthorBundleInput = {
        moduleId,
        version: typeof args.version === 'string' ? args.version : '1.0.0',
        roleId,
        roleVersion: REVIEW_ROLE_VERSION,
        entryPoint: typeof args.entryPoint === 'string' ? args.entryPoint : 'index.js',
        exportFunction:
          typeof args.exportFunction === 'string' ? args.exportFunction : 'groupChanges',
        files,
        settingsSchema: Array.isArray(args.settingsSchema)
          ? (args.settingsSchema as BundleSettingSpec[])
          : [],
        declaredOperations: Array.isArray(args.declaredOperations)
          ? args.declaredOperations.map(String)
          : [],
      }
      const targetDraftId =
        typeof args.draftId === 'string' && args.draftId
          ? args.draftId
          : `draft-${variantId}`
      const existingDraft = store.drafts[targetDraftId]
      const authored = await authorCustomizeDraft(client, {
        owner: store.activeOwner,
        instance,
        projectId: store.activeProjectId,
        roleId,
        name: typeof args.name === 'string' ? args.name : moduleId,
        requestText:
          typeof args.requestText === 'string'
            ? args.requestText
            : `Customize ${roleId}`,
        variantId,
        draftId: targetDraftId,
        existingDraftRevision: existingDraft?.draft.draftRevision,
        skipVariantFork: Boolean(existingDraft),
        expectedRoot: store.root,
        bundleInput,
      })
      store.setRoot(authored.root)
      store.saveDraft({
        draft: authored.draft,
        bundle: authored.bundle,
        revision: authored.revision,
        updatedAt: Date.now(),
      })
      return {
        outcome: 'applied',
        result: {
          draftId: authored.draft.draftId,
          draftRevision: authored.draft.draftRevision,
          variantId: authored.variantId,
          revisionId: authored.revisionId,
          artifactDigest: authored.bundle.artifactDigest,
          sourceDigest: authored.bundle.sourceDigest,
          root: authored.root,
        },
      }
    }

    if (action === 'evaluate') {
      const draftId = String(args.draftId ?? store.activeDraftId ?? '')
      const stored = store.drafts[draftId]
      if (!stored) {
        return { outcome: 'rejected', reason: `Unknown customize draft "${draftId}".` }
      }
      const evalRes = await evaluateCustomizeDraft(client, {
        bundle: stored.bundle,
        revision: stored.revision,
      })
      store.setRoot(evalRes.root)
      store.saveDraft({
        ...stored,
        evaluation: evalRes.report,
        updatedAt: Date.now(),
      })
      return {
        outcome: evalRes.installable ? 'applied' : 'rejected',
        ...(evalRes.installable
          ? {}
          : { reason: evalRes.localEvaluation.errors.join('; ') || 'Evaluation failed.' }),
        result: {
          installable: evalRes.installable,
          report: evalRes.report,
          errors: evalRes.localEvaluation.errors,
          root: evalRes.root,
        },
      }
    }

    if (action === 'preview_start') {
      const draftId = String(args.draftId ?? store.activeDraftId ?? '')
      const stored = store.drafts[draftId]
      if (!stored) {
        return { outcome: 'rejected', reason: `Unknown customize draft "${draftId}".` }
      }
      const sessionId = `preview-${draftId}-${Date.now()}`
      const surfaceId = `compare-${instance}`
      const res = await client.previewStart({
        draftId: stored.draft.draftId,
        draftRevision: stored.draft.draftRevision,
        mode: 'live_read',
        inputRefs: stored.draft.inputRefs,
        sessionId,
        surfaceId,
      })
      store.setRoot(res.root)
      store.startComparePreview({
        sessionId: res.session.sessionId,
        surfaceId: res.session.surfaceId,
        mode: res.session.mode,
        draftId,
        bundle: stored.bundle,
        revision: stored.revision,
        journal: [],
      })
      return {
        outcome: 'applied',
        result: { session: res.session, performsRealEffects: false },
      }
    }

    if (action === 'preview_stop') {
      const preview = store.preview
      if (preview) {
        await client.previewStop({
          sessionId: preview.sessionId,
          released: [preview.surfaceId],
        })
        store.stopComparePreview()
      }
      return { outcome: 'applied', result: { stopped: true } }
    }

    if (action === 'install') {
      const draftId = String(args.draftId ?? store.activeDraftId ?? '')
      const stored = store.drafts[draftId]
      if (!stored || !stored.evaluation) {
        return {
          outcome: 'rejected',
          reason: `Draft "${draftId}" must be evaluated before installation.`,
        }
      }
      const installed = await installCustomizeVariant(client, {
        expectedRoot: store.root,
        revision: stored.revision,
        evaluation: stored.evaluation,
        fromDraft: {
          draftId: stored.draft.draftId,
          draftRevision: stored.draft.draftRevision,
        },
      })
      store.setRoot(installed.root)
      store.saveDraft({ ...stored, installed: true, updatedAt: Date.now() })
      return {
        outcome: 'applied',
        result: {
          installed: true,
          activated: false,
          revisionId: stored.revision.revisionId,
          root: installed.root,
        },
      }
    }

    if (action === 'bind') {
      const draftId = String(args.draftId ?? store.activeDraftId ?? '')
      const stored = store.drafts[draftId]
      if (!stored) {
        return { outcome: 'rejected', reason: `Unknown customize draft "${draftId}".` }
      }
      let currentRoot = store.root
      if (!stored.installed) {
        const evalRes = stored.evaluation
          ? {
              report: stored.evaluation,
              installable: stored.evaluation.failed.length === 0,
              root: currentRoot,
              localEvaluation: { ok: true, errors: [] as string[] },
            }
          : await evaluateCustomizeDraft(client, {
              bundle: stored.bundle,
              revision: stored.revision,
            })
        if (!evalRes.installable) {
          return {
            outcome: 'rejected',
            reason:
              evalRes.localEvaluation.errors.join('; ') ||
              'Draft failed evaluation.',
          }
        }
        const installed = await installCustomizeVariant(client, {
          expectedRoot: evalRes.root,
          revision: stored.revision,
          evaluation: evalRes.report,
          fromDraft: {
            draftId: stored.draft.draftId,
            draftRevision: stored.draft.draftRevision,
          },
        })
        currentRoot = installed.root
        store.setRoot(installed.root)
        store.saveDraft({
          ...stored,
          evaluation: evalRes.report,
          installed: true,
          updatedAt: Date.now(),
        })
      }
      const scopeChoice =
        args.scopeChoice === 'my_project' ? 'my_project' : 'use_here'
      const bound = await activateCustomizeBinding(client, {
        expectedRoot: currentRoot,
        owner: store.activeOwner,
        instance,
        roleId,
        projectId: store.activeProjectId,
        scopeChoice,
        revision: {
          variant: stored.revision.variantId,
          revision: stored.revision.revisionId,
        },
      })
      store.setRoot(bound.root)
      const revDelta = bound.reverse ?? bound.delta
      if (revDelta) store.recordReverseDelta(instance, revDelta)
      store.triggerResolutionRefresh()
      return {
        outcome: 'applied',
        result: {
          attemptId: bound.attemptId,
          scope: bound.scope,
          root: bound.root,
        },
      }
    }

    if (action === 'set_settings') {
      const settingsRef =
        typeof args.settingsRef === 'string' && args.settingsRef
          ? args.settingsRef
          : `settings:${instance}`
      const values =
        args.settings && typeof args.settings === 'object'
          ? (args.settings as Record<string, unknown>)
          : {}
      const saved = await client.putSettings(settingsRef, {
        requestId: `settings-${settingsRef}-${Date.now()}`,
        expectedRoot: store.root,
        values,
      })
      store.setRoot(saved.root)
      store.setSettingsValues(settingsRef, saved.values)
      return {
        outcome: 'applied',
        result: { settingsRef, values: saved.values, root: saved.root },
      }
    }

    if (action === 'restore') {
      const kindName = String(args.restoreKind ?? 'shipped_default_mask')
      if (kindName === 'recover_session') {
        store.setSessionRecovery(true)
        return { outcome: 'applied', result: { recoveredSession: true } }
      }
      const scope: ScopeKey = {
        kind: 'instance',
        owner: store.activeOwner,
        instance,
      }
      let kind: RestoreKind
      let restoreScope: ScopeKey = scope
      let restoreSelector: BindingSelector = { kind: 'instance', instance }
      if (kindName === 'use_inherited') {
        kind = { kind: 'use_inherited' }
      } else if (kindName === 'undo_last_customization') {
        const reverse = store.lastReverseDeltaByInstance[instance]
        if (!reverse) {
          return {
            outcome: 'rejected',
            reason: 'No prior customization delta available to undo.',
          }
        }
        kind = { kind: 'undo_last_customization', reverse }
        restoreScope = reverse.scope
        restoreSelector = reverse.selector
      } else {
        kind = { kind: 'shipped_default_mask' }
      }
      const res = await restoreCustomizeRole(client, {
        expectedRoot: store.root as SyncCursor,
        kind,
        scope: restoreScope,
        selector: restoreSelector,
        roleId,
        instance,
        context: {
          workspaceId: store.activeWorkspaceId ?? 'workspace',
          projectId: store.activeProjectId ?? null,
          arrangement: null,
          followsSharedProject: false,
          followsSharedWorkspace: false,
          bindingRoot: store.root,
        },
      })
      store.setRoot(res.root)
      if (res.resolution) store.setResolution(instance, res.resolution)
      store.triggerResolutionRefresh()
      return {
        outcome: 'applied',
        result: { restored: kind.kind, root: res.root },
      }
    }

    if (action === 'refresh_review') {
      const handle = store.mountedReviewHandles[instance]
      if (!handle) {
        return {
          outcome: 'rejected',
          reason: `Review instance "${instance}" is not mounted.`,
        }
      }
      const projection = await handle.refresh()
      return {
        outcome: 'applied',
        result: {
          instance,
          activeModuleId: handle.getActiveModuleId(),
          fileCount: projection?.files.length ?? 0,
          files: projection?.files.map((f) => f.path) ?? [],
          headOid: projection?.headOid ?? '',
        },
      }
    }

    if (action === 'extract_block') {
      const draftId = String(args.draftId ?? store.activeDraftId ?? '')
      const stored = store.drafts[draftId]
      if (!stored) {
        return {
          outcome: 'rejected',
          reason: `Unknown customize draft "${draftId}".`,
        }
      }
      const extracted = await useBlockReuseStore
        .getState()
        .extractCustomizeBundle({
          bundle: stored.bundle,
          definitionId:
            typeof args.moduleId === 'string' && args.moduleId
              ? args.moduleId
              : undefined,
          settingsOverrides:
            args.settings && typeof args.settings === 'object'
              ? (args.settings as Record<string, unknown>)
              : undefined,
        })
      return {
        outcome: 'applied',
        result: {
          definitionId: extracted.definitionId,
          revisionId: extracted.revisionId,
          operations: extracted.operations.map((o) => o.name),
          defaults: extracted.defaults,
        },
      }
    }

    return {
      outcome: 'rejected',
      reason: `Unknown customize.operate action "${action}".`,
    }
  } catch (err: unknown) {
    return {
      outcome: 'failed',
      reason: err instanceof Error ? err.message : String(err),
    }
  }
}

const servedCustomizeRefs = new Set<string>()

function pendingCustomizeRequests(
  runId: string,
  content: ThreadMessage['content'],
): CustomizeOperationRequest[] {
  return content.flatMap((part) => {
    if (part.type !== 'data' || part.name !== 'theorem-client_operation') {
      return []
    }
    const data =
      part.data && typeof part.data === 'object'
        ? (part.data as Record<string, unknown>)
        : {}
    if (
      (data.state ?? 'pending') !== 'pending' ||
      typeof data.requestRef !== 'string' ||
      data.operation !== CUSTOMIZE_OPERATE
    ) {
      return []
    }
    return [
      {
        runId,
        requestRef: data.requestRef,
        operation: data.operation,
        args:
          data.args && typeof data.args === 'object'
            ? (data.args as Record<string, unknown>)
            : {},
        expectedRevision:
          typeof data.expectedRevision === 'number' ? data.expectedRevision : 0,
      },
    ]
  })
}

interface ThreadSource {
  readonly thread: {
    getState: () => {
      readonly messages: readonly ThreadMessage[]
      readonly isRunning: boolean
    }
    subscribe: (callback: () => void) => () => void
  }
}

/** Serves `customize.operate` client operations during live chat turns. */
export function useCustomizeRequests(runtime: ThreadSource) {
  useEffect(() => {
    const check = () => {
      const { messages, isRunning } = runtime.thread.getState()
      const last = messages.at(-1)
      if (!isRunning || last?.role !== 'assistant') return
      const custom =
        last.metadata.custom && typeof last.metadata.custom === 'object'
          ? (last.metadata.custom as Record<string, unknown>)
          : {}
      const runId = custom.theoremRunId
      if (typeof runId !== 'string') return
      for (const req of pendingCustomizeRequests(runId, last.content)) {
        if (servedCustomizeRefs.has(req.requestRef)) continue
        servedCustomizeRefs.add(req.requestRef)
        void answerCustomizeRequest(req).then((answer) =>
          mutate((headers) =>
            theorem().chat.runs.command({
              runId: req.runId,
              command: 'client-operation-receipt',
              requestRef: req.requestRef,
              receipt: { ...answer, revision: req.expectedRevision },
              ...headers,
            }),
          ).catch(() => {}),
        )
      }
    }
    check()
    return runtime.thread.subscribe(check)
  }, [runtime])
}
