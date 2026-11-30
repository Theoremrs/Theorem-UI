// SOURCING: none upstream — the goal graph read view of SPEC-THEOREM-SIMULATION-STUDIO-0.1 §9 and SIM-042; the discipline mirrors src/lib/theorem/session-graph.ts (an edge exists only where a typed record says so; sharing a workspace draws nothing). A pure projection over relationship records that owners already hold (goal and task refs, `Criterion`, `EvaluationReceipt` and `DecisionRecord` of ../../blocks/artifact-runtime). It stores nothing. REAL OWNER REQUIRED: the goal/criterion/decision records and their ids come from the Apps/artifact-runtime owner; this file only refuses to display an edge without one.

export type EntityKind =
  'goal' | 'task' | 'criterion' | 'evaluation' | 'decision'

export interface EntityRef {
  kind: EntityKind
  id: string
}

export type RelationKind =
  'decomposes_into' | 'judged_by' | 'evaluated_by' | 'decided_by' | 'depends_on'

/** A relationship an owner holds. `source` is the record that says so; without it the edge is not shown. */
export interface RelationshipRecord {
  id: string
  kind: RelationKind
  from: EntityRef
  to: EntityRef
  source: { owner: string; recordId: string }
}

/** Where things happen to be shown. Input so that its irrelevance is testable: it never creates a relationship. */
export interface PaneColocation {
  pane: string
  entities: readonly EntityRef[]
}

export interface GoalNode extends EntityRef {
  label?: string
}

export interface GoalEdge {
  id: string
  kind: RelationKind
  from: EntityRef
  to: EntityRef
  source: { owner: string; recordId: string }
}

export interface Dropped {
  record: string
  reason: string
}

export interface GoalGraphView {
  nodes: readonly GoalNode[]
  edges: readonly GoalEdge[]
  /** Records not shown, each with why: unsourced, or naming an entity the view does not hold. */
  dropped: readonly Dropped[]
  /** Pairs of entities co-located in a pane that were deliberately not joined. */
  colocationsIgnored: number
}

const keyOf = (e: EntityRef) => `${e.kind}:${e.id}`

export function projectGoalGraph(input: {
  entities: readonly GoalNode[]
  relationships: readonly RelationshipRecord[]
  colocated?: readonly PaneColocation[]
}): GoalGraphView {
  const known = new Set(input.entities.map(keyOf))
  const edges: GoalEdge[] = []
  const dropped: Dropped[] = []
  const seen = new Set<string>()
  for (const r of input.relationships) {
    if (!r.source.owner || !r.source.recordId) {
      dropped.push({
        record: r.id,
        reason: 'no source record for this relationship',
      })
      continue
    }
    if (!known.has(keyOf(r.from)) || !known.has(keyOf(r.to))) {
      dropped.push({
        record: r.id,
        reason: 'names an entity that is not in the view',
      })
      continue
    }
    if (seen.has(r.id)) {
      dropped.push({ record: r.id, reason: 'duplicate relationship id' })
      continue
    }
    seen.add(r.id)
    edges.push({
      id: r.id,
      kind: r.kind,
      from: r.from,
      to: r.to,
      source: r.source,
    })
  }
  const pairs = (input.colocated ?? []).reduce(
    (n, p) => n + (p.entities.length * (p.entities.length - 1)) / 2,
    0,
  )
  return {
    nodes: input.entities,
    edges,
    dropped,
    colocationsIgnored: pairs,
  }
}
