// SOURCING: React + native GenesisCard projection from /api/generations/v1/harnesses/:id/card (HG-TR21, HG-A44, HG-A45, HG-P08)
import * as React from 'react'
import type {
  GenesisCard,
  LineageGraphNode,
  ProjectionAudience,
} from '@/lib/theorem/harness-generations'

export type GenesisCardProps = {
  privateCard: GenesisCard
  publicCard: GenesisCard
  initialAudience?: ProjectionAudience
  onSharePublic?: (publicCard: GenesisCard) => void
  onSelectNode?: (node: LineageGraphNode) => void
}

/**
 * Deterministic Genesis Card with front procedural emblem and flippable reverse
 * navigable lineage graph. Strictly separates Genesis cohort, Theorem platform
 * release, and personal adopted generation ordinal, and guarantees public mode
 * emits zero private labels, harness IDs, or workspace paths.
 */
export function GenesisCardView({
  privateCard,
  publicCard,
  initialAudience = 'private',
  onSharePublic,
  onSelectNode,
}: GenesisCardProps) {
  const [audience, setAudience] =
    React.useState<ProjectionAudience>(initialAudience)
  const [flipped, setFlipped] = React.useState(false)
  const [showCollapsedRejected, setShowCollapsedRejected] =
    React.useState(false)
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(
    null,
  )

  const card = audience === 'public_redacted' ? publicCard : privateCard
  const { front, lineage } = card

  const visibleNodes = lineage.nodes.filter((node) => {
    if (
      node.node_kind.kind === 'candidate_branch' &&
      node.node_kind.collapsed &&
      !showCollapsedRejected
    ) {
      return false
    }
    return true
  })

  const selected = visibleNodes.find((node) => node.node_id === selectedNodeId)
  const follow = (node: LineageGraphNode) => {
    setSelectedNodeId(node.node_id)
    onSelectNode?.(node)
  }
  const connections = selected
    ? lineage.edges.flatMap((edge) => {
        const neighbourId =
          edge.from_node_id === selected.node_id
            ? edge.to_node_id
            : edge.to_node_id === selected.node_id
              ? edge.from_node_id
              : undefined
        const neighbour = visibleNodes.find(
          (node) => node.node_id === neighbourId,
        )
        return neighbour ? [{ edge, neighbour }] : []
      })
    : []

  const collapsedCount = lineage.nodes.filter(
    (node) =>
      node.node_kind.kind === 'candidate_branch' && node.node_kind.collapsed,
  ).length

  return (
    <section
      aria-label="Harness Genesis Card"
      data-testid="genesis-card"
      data-audience={audience}
      data-face={flipped ? 'lineage' : 'front'}
      className="rounded-2xl border border-border bg-card p-5 shadow-sm"
    >
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold tracking-tight">Genesis Card</h2>
          <p
            className="text-xs text-muted-foreground"
            data-testid="accessible-summary"
          >
            {front.accessible_summary}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="toggle-audience"
            onClick={() =>
              setAudience((prev) =>
                prev === 'private' ? 'public_redacted' : 'private',
              )
            }
            className="rounded-md border px-2.5 py-1 text-xs font-medium"
          >
            {audience === 'private'
              ? 'Switch to Public Redacted'
              : 'Switch to Private View'}
          </button>
          <button
            type="button"
            data-testid="flip-card"
            onClick={() => setFlipped((prev) => !prev)}
            className="rounded-md border px-2.5 py-1 text-xs font-medium"
          >
            {flipped ? 'Show Emblem Front' : 'Flip to Lineage Graph'}
          </button>
          {audience === 'public_redacted' && onSharePublic ? (
            <button
              type="button"
              data-testid="share-public-card"
              onClick={() => onSharePublic(publicCard)}
              className="rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
            >
              Share Redacted Card
            </button>
          ) : null}
        </div>
      </header>

      {!flipped ? (
        <div data-testid="genesis-front" className="space-y-4">
          <div
            data-testid="genesis-svg"
            data-seed-hex={front.visual.seed_hex}
            className="overflow-hidden rounded-xl border"
          >
            <img
              className="w-full"
              alt=""
              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(front.visual.svg_markup)}`}
            />
          </div>
          <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div className="rounded-lg border p-2.5">
              <dt className="text-muted-foreground">Genesis Cohort</dt>
              <dd
                className="mt-1 font-mono font-semibold"
                data-testid="cohort-label"
              >
                {front.genesis_cohort_id}
              </dd>
              <span className="text-[11px] text-muted-foreground">
                Founding: {front.founding_release_label}
              </span>
            </div>
            <div className="rounded-lg border p-2.5">
              <dt className="text-muted-foreground">Personal Generation</dt>
              <dd
                className="mt-1 font-mono font-semibold"
                data-testid="generation-ordinal"
              >
                Gen {front.generation_ordinal}
              </dd>
            </div>
            <div className="rounded-lg border p-2.5">
              <dt className="text-muted-foreground">Theorem Release</dt>
              <dd
                className="mt-1 font-mono font-semibold"
                data-testid="platform-release"
              >
                {front.platform_release}
              </dd>
            </div>
            <div className="rounded-lg border p-2.5">
              <dt className="text-muted-foreground">Presentation ID</dt>
              <dd
                className="mt-1 truncate font-mono"
                data-testid="presentation-id"
              >
                {front.presentation_id}
              </dd>
              {audience === 'private' && front.private_harness_id ? (
                <span
                  className="block truncate text-[11px] text-muted-foreground"
                  data-testid="private-harness-id"
                >
                  Internal: {front.private_harness_id}
                </span>
              ) : null}
            </div>
          </dl>
        </div>
      ) : (
        <div data-testid="genesis-lineage" className="space-y-3">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>
              Adopted Pointer:{' '}
              <code data-testid="current-pointer">
                {lineage.current_node_id}
              </code>
            </span>
            {collapsedCount > 0 ? (
              <button
                type="button"
                data-testid="toggle-rejected-branches"
                onClick={() => setShowCollapsedRejected((prev) => !prev)}
                className="underline"
              >
                {showCollapsedRejected
                  ? `Hide ${collapsedCount} rejected branch(es)`
                  : `Show ${collapsedCount} collapsed rejected branch(es)`}
              </button>
            ) : null}
          </div>

          <ul
            className="space-y-2"
            role="list"
            aria-label="Generation lineage nodes"
          >
            {visibleNodes.map((node) => {
              const isSelected = selectedNodeId === node.node_id
              return (
                <li key={node.node_id}>
                  <button
                    type="button"
                    data-testid={`lineage-node-${node.node_id}`}
                    data-current={node.is_current ? 'true' : 'false'}
                    aria-pressed={isSelected}
                    onClick={() => follow(node)}
                    className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs ${
                      isSelected ? 'border-primary bg-accent/30' : ''
                    }`}
                  >
                    <div>
                      <span className="font-mono font-semibold">
                        {node.node_kind.kind === 'adopted_generation'
                          ? `Generation ${node.node_kind.ordinal} (${node.node_kind.adoption_kind.kind})`
                          : `Candidate (${node.node_kind.selection_status})`}
                      </span>
                      {audience === 'private' && node.private_label ? (
                        <span className="ml-2 text-muted-foreground">
                          · {node.private_label}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2 font-mono">
                      <span>{node.composition_fingerprint}</span>
                      {node.is_current ? (
                        <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold">
                          CURRENT
                        </span>
                      ) : null}
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>

          {selected ? (
            <section
              aria-label="Selected lineage node"
              className="rounded-lg border p-2.5 text-xs"
            >
              <p className="font-medium">
                Connected to {selected.composition_fingerprint}
              </p>
              {connections.length ? (
                <ul>
                  {connections.map(({ edge, neighbour }) => (
                    <li
                      key={`${edge.from_node_id}:${edge.to_node_id}:${edge.edge_kind}`}
                    >
                      <button
                        className="underline"
                        type="button"
                        onClick={() => follow(neighbour)}
                      >
                        {edge.edge_kind.replaceAll('_', ' ')} ·{' '}
                        {neighbour.composition_fingerprint}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No visible connections.</p>
              )}
            </section>
          ) : null}
          <div className="rounded-lg border p-2.5 text-xs">
            <p className="mb-1 font-medium">
              Lineage Edges ({lineage.edges.length})
            </p>
            <ul className="space-y-1 font-mono text-[11px] text-muted-foreground">
              {lineage.edges.map((edge) => (
                <li
                  key={`${edge.from_node_id}->${edge.to_node_id}:${edge.edge_kind}`}
                  data-edge-kind={edge.edge_kind}
                >
                  {edge.from_node_id} —[{edge.edge_kind}]→ {edge.to_node_id}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  )
}
