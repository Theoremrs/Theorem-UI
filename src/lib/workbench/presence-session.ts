// SOURCING: hand-roll, an extension of ./presence-roster (one representation per agent, `representation:<agent>`). SPEC-THEOREM-APPLICATION-SDK-0.1 §11 ("a presence belongs to an agent/session, not to each pane that happens to show that agent") and SPEC-THEOREM-IDE-0.1 §1.3 (following is opt-in; direct human input suspends it locally). A session keeps its context and jobs above the surface it is shown on, so moving it changes only where it is drawn; following is a per-view state that only a person's explicit act turns on and only a person's own input turns off, and it moves no focus. Pure state: the owners of jobs, documents and runs are not here, and nothing is drawn.
import { representationId } from './presence-roster'
import type { Resolution, TaskRefs } from './presence-target'

/** Where a session is shown. `compact` is the roster's small mark with no surface of its own. */
export type Surface = 'ide' | 'studio' | 'compact'

/** Work a session owns, as the work's owner reports it. Moving the session never touches these. */
export interface SessionJob {
  id: string
  status: 'running' | 'waiting' | 'finished' | 'failed'
}

export interface AgentSession {
  id: string
  agentId: string
  surface: Surface
  /** The view it is attached to on that surface; compact has none. */
  view?: string
  /** What it is working on: the owner's references, not inferred. */
  context: { refs?: TaskRefs; resource?: { type: string; id: string } }
  jobs: readonly SessionJob[]
}

/** What a person is doing to a view: `person` input suspends following there; `follow` is our own reveal and does not. */
export type InputOrigin = 'person' | 'follow'

export interface ViewFollow {
  session: string
  status: 'following' | 'suspended'
}

export interface PresenceSessions {
  /** By session id. */
  sessions: Readonly<Record<string, AgentSession>>
  /** By view id: following is per view, so what happens in one view says nothing of another. */
  follows: Readonly<Record<string, ViewFollow>>
}

export const emptySessions = (): PresenceSessions => ({
  sessions: {},
  follows: {},
})

/**
 * A session for an agent shown on a surface. An agent has one session: asking again for one that
 * has a session moves that session (its id, context and jobs are kept) instead of adding another.
 */
export function attachSession(
  state: PresenceSessions,
  input: {
    id: string
    agentId: string
    surface: Surface
    view?: string
    context?: AgentSession['context']
    jobs?: readonly SessionJob[]
  },
): PresenceSessions {
  const existing = Object.values(state.sessions).find(
    (s) => s.agentId === input.agentId,
  )
  if (existing)
    return moveSession(state, existing.id, input.surface, input.view)
  const session: AgentSession = {
    id: input.id,
    agentId: input.agentId,
    surface: input.surface,
    ...(input.view ? { view: input.view } : {}),
    context: input.context ?? {},
    jobs: input.jobs ?? [],
  }
  return { ...state, sessions: { ...state.sessions, [session.id]: session } }
}

/**
 * Shows the same session somewhere else. Only `surface` and `view` change; the context and the jobs
 * are the same values (so a job is not restarted and a plan is not forgotten), and a view the
 * session left is no longer being followed.
 */
export function moveSession(
  state: PresenceSessions,
  id: string,
  surface: Surface,
  view?: string,
): PresenceSessions {
  const session = state.sessions[id]
  if (!session) return state
  const { view: _left, ...rest } = session
  const moved: AgentSession = { ...rest, surface, ...(view ? { view } : {}) }
  const follows = Object.fromEntries(
    Object.entries(state.follows).filter(
      ([followed, f]) => f.session !== id || followed === view,
    ),
  )
  return { sessions: { ...state.sessions, [id]: moved }, follows }
}

/** What is shown: one presence per agent, under the id the roster gives its representation. */
export function presencesOf(state: PresenceSessions): Array<{
  id: string
  agentId: string
  session: string
  surface: Surface
  view?: string
}> {
  const seen = new Set<string>()
  const out: ReturnType<typeof presencesOf> = []
  for (const s of Object.values(state.sessions)) {
    if (seen.has(s.agentId)) continue
    seen.add(s.agentId)
    out.push({
      id: representationId(s.agentId),
      agentId: s.agentId,
      session: s.id,
      surface: s.surface,
      ...(s.view ? { view: s.view } : {}),
    })
  }
  return out
}

/** What following reveals: the target's place in the view's content, and how. It never takes focus. */
export interface Reveal {
  view: string
  contentBox: { left: number; top: number; right: number; bottom: number }
  /** Scrolls or pans the view so the box is visible; the caret, selection and focus stay where they are. */
  action: 'scroll-into-view'
  focus: false
}

const revealOf = (view: string, resolution: Resolution): Reveal | undefined =>
  resolution.status === 'placed' || resolution.status === 'offscreen'
    ? {
        view,
        contentBox: resolution.contentBox,
        action: 'scroll-into-view',
        focus: false,
      }
    : undefined

/**
 * The person asks to follow a session in a view. This is the only way following starts, and the
 * only time a target that is off screen is revealed on request.
 */
export function startFollow(
  state: PresenceSessions,
  view: string,
  session: string,
  resolution?: Resolution,
): { state: PresenceSessions; reveal?: Reveal } {
  if (!state.sessions[session]) return { state }
  const next: PresenceSessions = {
    ...state,
    follows: { ...state.follows, [view]: { session, status: 'following' } },
  }
  const reveal = resolution ? revealOf(view, resolution) : undefined
  return { state: next, ...(reveal ? { reveal } : {}) }
}

/**
 * A person's input in a view: navigating, typing, scrolling, panning, selecting. It suspends
 * following in that view and no other, leaves a route to resume, and does not touch any session or
 * its jobs. The view's own reveal is `follow`-origin and is not input.
 */
export function viewInput(
  state: PresenceSessions,
  view: string,
  origin: InputOrigin = 'person',
): PresenceSessions {
  const held = state.follows[view]
  if (origin !== 'person' || !held || held.status !== 'following') return state
  return {
    ...state,
    follows: { ...state.follows, [view]: { ...held, status: 'suspended' } },
  }
}

/** The route back: the person resumes following in a suspended view, revealing where the agent is. */
export function resumeFollow(
  state: PresenceSessions,
  view: string,
  resolution?: Resolution,
): { state: PresenceSessions; reveal?: Reveal } {
  const held = state.follows[view]
  if (!held || held.status !== 'suspended') return { state }
  return startFollow(state, view, held.session, resolution)
}

export function stopFollow(
  state: PresenceSessions,
  view: string,
): PresenceSessions {
  if (!state.follows[view]) return state
  const { [view]: _gone, ...follows } = state.follows
  return { ...state, follows }
}

/**
 * Whether the agent's own movement reveals its target in this view: only while that view is being
 * followed, and only for the session being followed. Otherwise an agent's target off screen, or in
 * another view, stays a reference and nothing pans, scrolls or focuses.
 */
export function revealFor(
  state: PresenceSessions,
  view: string,
  session: string,
  resolution: Resolution,
): Reveal | undefined {
  const held = state.follows[view]
  if (!held || held.status !== 'following' || held.session !== session)
    return undefined
  return revealOf(view, resolution)
}
