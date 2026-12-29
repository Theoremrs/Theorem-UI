// SOURCING: zustand + zustand/middleware persist (account defaults, project overrides, and per-conversation overrides mirroring lib/theorem/generation), zod (validating wire access policy objects), lib/theorem/client mutateThread / mutateProject
import type {
  AccessPolicyOverride,
  AccessSource,
  PermissionMode,
  WebMode,
} from '@theoremharness/sdk'
import { z } from 'zod'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { toastManager } from '@/components/coss/toast'
import { describeError, mutateProject, mutateThread, theorem } from './client'

export type { AccessPolicyOverride, AccessSource, PermissionMode, WebMode }

export const WEB_MODES = ['auto', 'research', 'off'] as const
export const PERMISSION_MODES = ['ask', 'auto', 'full_access'] as const

export const WEB_MODE_INFO: Readonly<
  Record<WebMode, { label: string; description: string }>
> = {
  auto: {
    label: 'Auto',
    description: 'Read supplied URLs and search when useful',
  },
  research: {
    label: 'Research',
    description: 'Investigate and cross-reference sources',
  },
  off: {
    label: 'Off',
    description: 'Block external web access',
  },
}

export const PERMISSION_MODE_INFO: Readonly<
  Record<PermissionMode, { label: string; description: string }>
> = {
  ask: {
    label: 'Ask',
    description: 'Ask before edits or commands',
  },
  auto: {
    label: 'Auto',
    description: 'Run scoped workspace edits; ask for consequential actions',
  },
  full_access: {
    label: 'Full access',
    description: 'Run edits and commands here without asking',
  },
}

export const ACCESS_SOURCE_LABELS: Readonly<Record<AccessSource, string>> = {
  request: 'This message',
  conversation: 'Conversation override',
  project: 'Project default',
  preference: 'Account default',
  default: 'Theorem default',
}

const accessPolicySchema = z.object({
  webMode: z.enum(WEB_MODES).optional(),
  permissionMode: z.enum(PERMISSION_MODES).optional(),
})

/** Parse an access policy override from an untrusted wire payload. */
export const readAccessPolicy = (
  value: unknown,
): AccessPolicyOverride | undefined => accessPolicySchema.safeParse(value).data

function pruned(policy: AccessPolicyOverride): AccessPolicyOverride {
  return {
    ...(policy.webMode !== undefined ? { webMode: policy.webMode } : {}),
    ...(policy.permissionMode !== undefined
      ? { permissionMode: policy.permissionMode }
      : {}),
  }
}

export type AccessPolicyChange = {
  webMode?: WebMode | undefined
  permissionMode?: PermissionMode | undefined
}

function changed(
  current: AccessPolicyOverride,
  change: AccessPolicyChange,
): AccessPolicyOverride {
  return pruned({ ...current, ...change })
}

function same(
  a: AccessPolicyOverride = {},
  b: AccessPolicyOverride = {},
): boolean {
  const pa = pruned(a)
  const pb = pruned(b)
  return pa.webMode === pb.webMode && pa.permissionMode === pb.permissionMode
}

function without<T>(map: Readonly<Record<string, T>>, key: string) {
  const { [key]: _dropped, ...rest } = map
  return rest
}

function withOverride(
  map: Readonly<Record<string, AccessPolicyOverride>>,
  key: string,
  next: AccessPolicyOverride,
) {
  return Object.keys(next).length
    ? { ...without(map, key), [key]: next }
    : without(map, key)
}

type AccessDefaultsState = {
  defaults: AccessPolicyOverride
  onServer: boolean | undefined
  saved: AccessPolicyOverride | undefined
  change: (change: AccessPolicyChange) => void
}

/** Account-wide default access policy, kept in step with `/api/chat/v1/preferences`. */
export const useAccessDefaults = create<AccessDefaultsState>()(
  persist(
    (set) => ({
      defaults: {},
      onServer: undefined,
      saved: undefined,
      change: (change) =>
        set(({ defaults }) => ({ defaults: changed(defaults, change) })),
    }),
    {
      name: 'theorem-ui:access-defaults',
      partialize: ({ defaults }) => ({ defaults }),
    },
  ),
)

type ProjectAccessState = {
  byProject: Readonly<Record<string, AccessPolicyOverride>>
  take: (projectId: string, access: AccessPolicyOverride | undefined) => void
  change: (projectId: string, change: AccessPolicyChange) => void
  reset: (projectId: string) => void
}

/** Per-project access overrides read from project queries and saved via `PATCH /api/chat/v1/projects/:projectId`. */
export const useProjectAccess = create<ProjectAccessState>()((set) => ({
  byProject: {},
  take: (projectId, access) =>
    set(({ byProject }) => {
      const next = pruned(access ?? {})
      return same(byProject[projectId], next)
        ? {}
        : { byProject: withOverride(byProject, projectId, next) }
    }),
  change: (projectId, change) =>
    set(({ byProject }) => ({
      byProject: withOverride(
        byProject,
        projectId,
        changed(byProject[projectId] ?? {}, change),
      ),
    })),
  reset: (projectId) =>
    set(({ byProject }) => ({ byProject: without(byProject, projectId) })),
}))

export function takeProjectsAccess(
  projects: readonly { projectId: string; access?: unknown }[],
) {
  const { take } = useProjectAccess.getState()
  for (const project of projects) {
    if ('access' in project) {
      take(project.projectId, readAccessPolicy(project.access))
    }
  }
}

/**
 * Saves a project's access. It shows at once; one that Theorem did not take
 * is put back and said, so a default never looks kept when it was not.
 */
export async function saveProjectAccess(
  projectId: string,
  change: AccessPolicyChange,
) {
  const { byProject, change: apply, take } = useProjectAccess.getState()
  const before = byProject[projectId]
  apply(projectId, change)
  const access = useProjectAccess.getState().byProject[projectId] ?? {}
  try {
    await mutateProject(projectId, (headers) =>
      theorem().chat.projects.update({
        ...headers,
        projectId,
        access,
      }),
    )
  } catch (error) {
    // A later choice is its own write's to answer for.
    if (same(useProjectAccess.getState().byProject[projectId], access))
      take(projectId, before)
    toastManager.add({
      type: 'error',
      title: 'Could not save the project’s access',
      description: describeError(error),
    })
  }
}

type AccessOverridesState = {
  byThread: Readonly<Record<string, AccessPolicyOverride>>
  unsaved: Readonly<Record<string, true>>
  change: (thread: string, change: AccessPolicyChange) => void
  reset: (thread: string) => void
  /** Moves what was chosen before the conversation had its durable id. */
  adopt: (thread: string, from: string) => void
  take: (thread: string, access: AccessPolicyOverride | undefined) => void
  markSaved: (thread: string, saved: AccessPolicyOverride) => void
}

/** Per-conversation access overrides, persisted locally and synced to `thread.access`. */
export const useAccessOverrides = create<AccessOverridesState>()(
  persist(
    (set) => ({
      byThread: {},
      unsaved: {},
      change: (thread, change) =>
        set(({ byThread, unsaved }) => ({
          byThread: withOverride(
            byThread,
            thread,
            changed(byThread[thread] ?? {}, change),
          ),
          unsaved: { ...unsaved, [thread]: true },
        })),
      reset: (thread) =>
        set(({ byThread, unsaved }) => ({
          byThread: without(byThread, thread),
          unsaved: { ...unsaved, [thread]: true },
        })),
      adopt: (thread, from) =>
        set(({ byThread, unsaved }) => {
          const draft = byThread[from]
          if (thread === from || (!draft && !unsaved[from])) return {}
          if (!draft || byThread[thread] || unsaved[thread]) {
            // A pending reset is a choice too. Retire only the local draft.
            return {
              byThread: without(byThread, from),
              unsaved: without(unsaved, from),
            }
          }
          return {
            byThread: { ...without(byThread, from), [thread]: draft },
            unsaved: { ...without(unsaved, from), [thread]: true },
          }
        }),
      take: (thread, access) =>
        set(({ byThread, unsaved }) =>
          unsaved[thread] || same(byThread[thread], access)
            ? {}
            : {
                byThread: withOverride(byThread, thread, pruned(access ?? {})),
              },
        ),
      markSaved: (thread, saved) =>
        set(({ byThread, unsaved }) =>
          same(byThread[thread], saved)
            ? { unsaved: without(unsaved, thread) }
            : {},
        ),
    }),
    {
      name: 'theorem-ui:access',
      version: 1,
      partialize: ({ byThread, unsaved }) => ({ byThread, unsaved }),
    },
  ),
)

export function takeThreadAccess(thread: {
  threadId: string
  access?: unknown
}) {
  if (!('access' in thread)) return
  useAccessOverrides
    .getState()
    .take(thread.threadId, readAccessPolicy(thread.access))
}

export async function saveThreadAccess(threadId: string) {
  const { byThread, unsaved, markSaved } = useAccessOverrides.getState()
  if (!unsaved[threadId]) return
  const access = byThread[threadId] ?? {}
  try {
    await mutateThread(threadId, (headers) =>
      theorem().chat.threads.update({
        ...headers,
        threadId,
        access,
      }),
    )
    markSaved(threadId, access)
  } catch {
    // Still unsaved; `accessTurnOptions` continues sending it on the turn.
  }
}

export interface EffectiveAccessResolution {
  webMode: WebMode
  webModeSource: AccessSource
  permissionMode: PermissionMode
  permissionModeSource: AccessSource
}

function resolveWithLayers(
  threadOverride: AccessPolicyOverride | undefined,
  projectOverride: AccessPolicyOverride | undefined,
  accountDefaults: AccessPolicyOverride,
): EffectiveAccessResolution {
  const webMode: WebMode =
    threadOverride?.webMode ??
    projectOverride?.webMode ??
    accountDefaults.webMode ??
    'auto'
  const webModeSource: AccessSource =
    threadOverride?.webMode !== undefined
      ? 'conversation'
      : projectOverride?.webMode !== undefined
        ? 'project'
        : accountDefaults.webMode !== undefined
          ? 'preference'
          : 'default'

  const permissionMode: PermissionMode =
    threadOverride?.permissionMode ??
    projectOverride?.permissionMode ??
    accountDefaults.permissionMode ??
    'auto'
  const permissionModeSource: AccessSource =
    threadOverride?.permissionMode !== undefined
      ? 'conversation'
      : projectOverride?.permissionMode !== undefined
        ? 'project'
        : accountDefaults.permissionMode !== undefined
          ? 'preference'
          : 'default'

  return {
    webMode,
    webModeSource,
    permissionMode,
    permissionModeSource,
  }
}

/**
 * Resolve effective Web and Permission modes using Theorem's layered precedence:
 * `Thread override -> Project override -> Account default -> Theorem default ('auto')`.
 * What another conversation chose, sent or not, is never one of them.
 */
export function resolveEffectiveAccess({
  threadKey,
  projectId,
}: {
  threadKey: string
  projectId?: string | undefined
}): EffectiveAccessResolution {
  const threadOverride = useAccessOverrides.getState().byThread[threadKey]
  const projectOverride = projectId
    ? useProjectAccess.getState().byProject[projectId]
    : undefined
  const accountDefaults = useAccessDefaults.getState().defaults
  return resolveWithLayers(threadOverride, projectOverride, accountDefaults)
}

/** Reactive hook returning effective access, inherited defaults, and conversation override. */
export function useEffectiveAccess(
  threadKey: string,
  projectId?: string,
) {
  const threadOverride = useAccessOverrides((s) => s.byThread[threadKey])
  const projectOverride = useProjectAccess((s) =>
    projectId ? s.byProject[projectId] : undefined,
  )
  const accountDefaults = useAccessDefaults((s) => s.defaults)
  const effective = resolveWithLayers(
    threadOverride,
    projectOverride,
    accountDefaults,
  )
  const inherited = resolveWithLayers(
    undefined,
    projectOverride,
    accountDefaults,
  )
  return {
    ...effective,
    inheritedWebMode: inherited.webMode,
    inheritedPermissionMode: inherited.permissionMode,
    threadOverride: threadOverride ?? {},
    projectOverride: projectOverride ?? {},
    accountDefaults,
  }
}

/** Wire turn options for `webMode`, `permissionMode`, and backward-compatible `webResearch`. */
export function accessTurnOptions(
  threadKey: string,
  projectId?: string,
): {
  webMode: WebMode
  permissionMode: PermissionMode
  webResearch?: true
} {
  const { webMode, permissionMode } = resolveEffectiveAccess({
    threadKey,
    projectId,
  })
  return {
    webMode,
    permissionMode,
    ...(webMode === 'research' ? { webResearch: true } : {}),
  }
}

/** Immediately revert whichever scope is granting `full_access` back to `auto`. */
export function revokeFullAccess(
  threadKey: string,
  projectId?: string,
) {
  const resolved = resolveEffectiveAccess({ threadKey, projectId })
  if (resolved.permissionMode !== 'full_access') return
  if (resolved.permissionModeSource === 'conversation') {
    const inherited = resolveWithLayers(
      undefined,
      projectId ? useProjectAccess.getState().byProject[projectId] : undefined,
      useAccessDefaults.getState().defaults,
    )
    const nextMode: PermissionMode | undefined =
      inherited.permissionMode === 'full_access' ? 'auto' : undefined
    useAccessOverrides
      .getState()
      .change(threadKey, { permissionMode: nextMode })
    // Saved now rather than with the next send. A conversation with no
    // durable id yet has nothing to save to, and stays unsaved.
    void saveThreadAccess(threadKey)
    return
  }
  if (resolved.permissionModeSource === 'project' && projectId) {
    void saveProjectAccess(projectId, { permissionMode: 'auto' })
    return
  }
  if (resolved.permissionModeSource === 'preference') {
    useAccessDefaults.getState().change({ permissionMode: 'auto' })
  }
}
