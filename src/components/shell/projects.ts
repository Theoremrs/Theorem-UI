// SOURCING: @tanstack/react-query (server state for Theorem projects and the session tenant via @theoremharness/sdk)
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  bootstrap,
  hasStatus,
  isSignedOut,
  mutate,
  theorem,
} from '@/lib/theorem/client'
import type { Theorem } from '@/lib/theorem/client'
import { inboxOf, organizationKey } from '@/lib/theorem/organization'
import type { OrganizationRead } from '@/lib/theorem/organization'
import { useShell } from './shell-state'

const PROJECTS = ['theorem', 'projects'] as const

/**
 * Pages read before giving up on the rest. A record missing from them is
 * treated as unknown, never as empty (the project page refuses to overwrite
 * instructions it could not read).
 */
const MAX_PROJECT_PAGES = 20

/** Default home for chats when a tenant has no projects yet. */
const DEFAULT_PROJECT = 'Chats'

/** How soon to ask a server that is not answering yet again. */
const STARTING_RETRY_MS = 3_000

export function useProjects() {
  return useQuery({
    queryKey: PROJECTS,
    queryFn: async (): Promise<Theorem.Project[]> => {
      const items: Theorem.Project[] = []
      let cursor: string | undefined
      for (let read = 0; read < MAX_PROJECT_PAGES; read++) {
        const page = await theorem().chat.projects.list({ limit: 100, cursor })
        items.push(...page.items)
        cursor = page.nextCursor
        if (!cursor) break
      }
      if (items.length) return items
      const { record } = await mutate((headers) =>
        theorem().chat.projects.create({ title: DEFAULT_PROJECT, ...headers }),
      )
      return [record]
    },
    staleTime: 60_000,
    // Signed out is an answer, not a failure: the layout shows the sign-in.
    retry: (failures, error) => !isSignedOut(error) && failures < 1,
    // The whole layout waits on this, and a server that is starting answers soon.
    refetchInterval: ({ state }) =>
      hasStatus(state.error, 502, 503, 504) ? STARTING_RETRY_MS : false,
  })
}

/**
 * The remembered project, or the inbox: a chat nobody placed starts unsorted, so
 * the Librarian can file it. A project it starts in counts as chosen.
 */
export function useActiveProject() {
  const query = useProjects()
  const projectId = useShell((s) => s.projectId)
  const projects = query.data ?? []
  const project =
    projects.find((p) => p.projectId === projectId) ?? inboxOf(projects)
  return { ...query, projects, project }
}

export function useCreateProject() {
  const queryClient = useQueryClient()
  const setProjectId = useShell((s) => s.setProjectId)
  return useMutation({
    mutationFn: (title: string) =>
      mutate((headers) =>
        theorem().chat.projects.create({ title, ...headers }),
      ),
    onSuccess: ({ record }) => {
      queryClient.setQueryData<Theorem.Project[]>(PROJECTS, (prev = []) => [
        ...prev,
        record,
      ])
      // The sidebar's tree reads the organization, so the project shows there at once.
      queryClient.setQueryData<OrganizationRead>(organizationKey, (prev) =>
        prev && !prev.projects.some((p) => p.projectId === record.projectId)
          ? {
              ...prev,
              projects: [
                ...prev.projects,
                {
                  projectId: record.projectId,
                  title: record.title,
                  isInbox: false,
                  createdBy: 'user' as const,
                  threadCount: 0,
                  outputCount: 0,
                  brief: false,
                },
              ].sort((a, b) =>
                a.title.localeCompare(b.title, undefined, {
                  sensitivity: 'base',
                }),
              ),
            }
          : prev,
      )
      void queryClient.invalidateQueries({ queryKey: organizationKey })
      setProjectId(record.projectId)
    },
  })
}

const useBootstrap = () =>
  useQuery({
    queryKey: ['theorem', 'bootstrap'],
    queryFn: () => bootstrap(),
    staleTime: Infinity,
  })
/** The signed-in tenant, from the session bootstrap the client already holds. */
export function useTenant() {
  return useBootstrap().data?.tenantId
}

/**
 * Whether the session is still being read, and whether Theorem answered that
 * no one is signed in. Any other failure says neither.
 */
export function useSessionState() {
  const { isPending, error } = useBootstrap()
  return { isPending, signedOut: isSignedOut(error) }
}
