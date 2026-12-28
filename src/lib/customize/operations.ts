// SOURCING: public agent-callable Customize operations (`customize.operate`)
// mirroring src/lib/blocks/app-operations.ts & src/lib/workbench/agent/operations.ts.
// Callable BOTH by the Theorem agent during a chat turn AND directly through the
// public Customize SDK without private imports or special-cased presets.
import { useClientOperation } from '@/lib/theorem/client-operations'
import type {
  ClientOperationAnswer,
  ClientOperationRequest,
  ThreadSource,
} from '@/lib/theorem/client-operations'
import { useBlockReuseStore } from '@/lib/blocks/reuse/store'
import { CustomizeNotReady, customizeActions } from './actions'
import type { CustomizeTarget, RestoreName } from './actions'
import { getCustomizeClient } from './client'
import type { CustomizeClient } from './client'
import type { BundleSettingSpec } from './contracts'
import { pickReviewHandle, useCustomizeStore } from './store'
import type { StoredCustomizeDraft } from './store'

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

interface ActionInput {
  readonly args: Record<string, unknown>
  readonly target: CustomizeTarget
  readonly actions: ReturnType<typeof customizeActions>
}

type ActionResult = Record<string, unknown>

/** The engine checks argument types; these read what a caller may leave out. */
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value ? value : undefined

const record = <T = unknown>(value: unknown): Record<string, T> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, T>)
    : undefined

/** The draft the caller names, else the one last worked on. */
function namedDraft({
  draftId,
}: Record<string, unknown>): StoredCustomizeDraft {
  const { drafts, activeDraftId } = useCustomizeStore.getState()
  const id = text(draftId) ?? activeDraftId ?? ''
  const stored = drafts[id]
  if (!stored) throw new CustomizeNotReady(`Unknown customize draft "${id}".`)
  return stored
}

const currentRoot = () => useCustomizeStore.getState().root

type CustomizeAction =
  (typeof CUSTOMIZE_OPERATIONS)[0]['inputSchema']['properties']['action']['enum'][number]

const ACTIONS: Record<
  CustomizeAction,
  (input: ActionInput) => Promise<ActionResult>
> = {
  describe: async ({ actions }) => {
    const { contract, resolution, requiredOperations, root } =
      await actions.describe()
    return {
      role: contract.roleId,
      version: contract.version,
      effective: resolution.effective,
      winningRule: resolution.winningRule,
      requiredOperations: requiredOperations.map((o) => o.actionId),
      root,
    }
  },

  author_draft: async ({ args, target, actions }) => {
    const moduleId = text(args.moduleId) ?? ''
    const { draft, revision, bundle } = await actions.author({
      variantId: text(args.variantId) ?? moduleId,
      draftId: text(args.draftId),
      name: text(args.name) ?? moduleId,
      requestText: text(args.requestText) ?? `Customize ${target.roleId}`,
      bundle: {
        moduleId,
        version: text(args.version),
        entryPoint: text(args.entryPoint),
        exportFunction: text(args.exportFunction) ?? 'groupChanges',
        files: record<string>(args.files) ?? {},
        settingsSchema: args.settingsSchema as BundleSettingSpec[] | undefined,
        declaredOperations: args.declaredOperations as string[] | undefined,
      },
    })
    return {
      draftId: draft.draftId,
      draftRevision: draft.draftRevision,
      variantId: revision.variantId,
      revisionId: revision.revisionId,
      artifactDigest: bundle.artifactDigest,
      sourceDigest: bundle.sourceDigest,
      root: currentRoot(),
    }
  },

  evaluate: async ({ args, actions }) => {
    const { installable, report, errors } = await actions.evaluate(
      namedDraft(args),
    )
    if (!installable) {
      throw new CustomizeNotReady(errors.join('; ') || 'Evaluation failed.')
    }
    return { installable, report, errors, root: currentRoot() }
  },

  preview_start: async ({ args, actions }) => ({
    session: await actions.startPreview(namedDraft(args)),
    performsRealEffects: false,
  }),

  preview_stop: async ({ actions }) => {
    await actions.stopPreview()
    return { stopped: true }
  },

  install: async ({ args, actions }) => {
    const stored = namedDraft(args)
    if (!stored.evaluation) {
      throw new CustomizeNotReady(
        `Draft "${stored.draft.draftId}" must be evaluated before installation.`,
      )
    }
    await actions.install(stored)
    return {
      installed: true,
      activated: false,
      revisionId: stored.revision.revisionId,
      root: currentRoot(),
    }
  },

  bind: async ({ args, actions }) => {
    const { attemptId, scope, root } = await actions.select(
      namedDraft(args),
      args.scopeChoice === 'my_project' ? 'my_project' : 'use_here',
    )
    return { attemptId, scope, root }
  },

  set_settings: async ({ args, target, actions }) => {
    const settingsRef = text(args.settingsRef) ?? `settings:${target.instance}`
    const values = await actions.saveSettings(
      settingsRef,
      record(args.settings) ?? {},
    )
    return { settingsRef, values, root: currentRoot() }
  },

  restore: async ({ args, actions }) => {
    const kind = (args.restoreKind ?? 'shipped_default_mask') as
      RestoreName | 'recover_session'
    if (kind === 'recover_session') {
      actions.recoverSession()
      return { recoveredSession: true }
    }
    await actions.restore(kind)
    return { restored: kind, root: currentRoot() }
  },

  refresh_review: async ({ target: { instance } }) => {
    const handle = useCustomizeStore.getState().mountedReviewHandles[instance]
    if (!handle) {
      throw new CustomizeNotReady(
        `Review instance "${instance}" is not mounted.`,
      )
    }
    const projection = await handle.refresh()
    if (!projection) throw new Error('Review could not be refreshed.')
    return {
      instance,
      activeModuleId: handle.getActiveModuleId(),
      fileCount: projection.files.length,
      files: projection.files.map((f) => f.path),
      headOid: projection.headOid,
    }
  },

  extract_block: async ({ args }) => {
    const extracted = await useBlockReuseStore
      .getState()
      .extractCustomizeBundle({
        bundle: namedDraft(args).bundle,
        definitionId: text(args.moduleId),
        settingsOverrides: record(args.settings),
      })
    return {
      definitionId: extracted.definitionId,
      revisionId: extracted.revisionId,
      operations: extracted.operations.map((o) => o.name),
      defaults: extracted.defaults,
    }
  },
}

/** The view named by the caller, else the one on screen a person is using. */
function requestedTarget(args: Record<string, unknown>): CustomizeTarget {
  const store = useCustomizeStore.getState()
  const handles = store.mountedReviewHandles
  const named = text(args.instance)
  const handle = named
    ? handles[named]
    : pickReviewHandle(handles, document.activeElement, store.activeInstanceId)
  return {
    instance: named ?? handle?.instanceId ?? store.activeInstanceId,
    roleId: text(args.roleId) ?? handle?.roleId ?? store.activeRoleId,
    projectId: handle ? handle.projectId : store.activeProjectId,
    workspaceId: handle ? handle.workspaceId : store.activeWorkspaceId,
  }
}

export async function answerCustomizeRequest(
  request: ClientOperationRequest,
  client: CustomizeClient = getCustomizeClient(),
): Promise<ClientOperationAnswer> {
  const { operation, args } = request
  if (operation !== CUSTOMIZE_OPERATE) {
    return {
      outcome: 'rejected',
      reason: `Unsupported customize operation "${operation}".`,
    }
  }
  const action = String(args.action)
  if (!Object.hasOwn(ACTIONS, action)) {
    return {
      outcome: 'rejected',
      reason: `Unknown customize.operate action "${action}".`,
    }
  }
  try {
    const target = requestedTarget(args)
    const result = await ACTIONS[action as CustomizeAction]({
      args,
      target,
      actions: customizeActions(target, client),
    })
    return { outcome: 'applied', result }
  } catch (err: unknown) {
    return {
      outcome: err instanceof CustomizeNotReady ? 'rejected' : 'failed',
      reason: err instanceof Error ? err.message : String(err),
    }
  }
}

/** Serves `customize.operate` client operations during live chat turns. */
export function useCustomizeRequests(runtime: ThreadSource) {
  useClientOperation(runtime, CUSTOMIZE_OPERATE, answerCustomizeRequest)
}
