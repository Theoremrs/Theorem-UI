// SOURCING: React + native /api/generations/v1/packages/* contract (HG-TR22, HG-A47)
import type { HarnessPackageSummary } from '@/lib/theorem/harness-generations'

export type HarnessCatalogProps = {
  packages: readonly HarnessPackageSummary[]
  activeGenerationOrdinal: number
  onInstallCandidate: (pkg: HarnessPackageSummary) => void
  onForkDerivative?: (pkg: HarnessPackageSummary) => void
}

/**
 * Harness Package Marketplace & Discovery View (HG-TR22, HG-A47).
 *
 * Clearly separates installation (creates a local non-active candidate branch) from
 * explicit user adoption, displays declared capabilities, documented effects, and
 * evaluation limitations honestly, and never lets publisher supersessions overwrite
 * recipient active generations.
 */
export function HarnessCatalogView({
  packages,
  activeGenerationOrdinal,
  onInstallCandidate,
  onForkDerivative,
}: HarnessCatalogProps) {
  return (
    <section
      aria-label="Harness Package Catalog"
      data-testid="harness-catalog"
      className="space-y-4 rounded-xl border p-4"
    >
      <header className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold">Harness Package Catalog</h2>
          <p className="text-xs text-muted-foreground">
            Installing a package creates a local candidate for evaluation — your
            active Generation {activeGenerationOrdinal} stays unchanged until
            you explicitly adopt.
          </p>
        </div>
      </header>

      <ul className="space-y-3 text-xs">
        {packages.map((pkg) => (
          <li
            key={`${pkg.package_id}@${pkg.version}`}
            data-testid={`pkg-${pkg.package_id}-${pkg.version}`}
            className="rounded-lg border p-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="font-mono font-semibold">
                  {pkg.package_id}@{pkg.version}
                </h3>
                <p className="text-muted-foreground">
                  Publisher: {pkg.publisher_id} · License: {pkg.license}
                  {pkg.supersedes_version
                    ? ` · Supersedes ${pkg.supersedes_version}`
                    : ''}
                  {pkg.parent_package_digest
                    ? ` · Derivative of ${pkg.parent_package_digest.slice(0, 18)}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid={`install-${pkg.package_id}-${pkg.version}`}
                  onClick={() => onInstallCandidate(pkg)}
                  className="rounded bg-primary px-2.5 py-1 text-primary-foreground"
                >
                  Install as Candidate
                </button>
                {onForkDerivative ? (
                  <button
                    type="button"
                    data-testid={`fork-${pkg.package_id}-${pkg.version}`}
                    onClick={() => onForkDerivative(pkg)}
                    className="rounded border px-2.5 py-1"
                  >
                    Fork Derivative
                  </button>
                ) : null}
              </div>
            </div>

            <div className="mt-2 space-y-1 text-[11px]">
              <p>
                <strong>Evaluation ({pkg.evaluation_summary.task_family}):</strong>{' '}
                {pkg.evaluation_summary.verdict_summary} on{' '}
                <code>{pkg.evaluation_summary.evaluated_model_binding}</code> (
                {pkg.evaluation_summary.independent_pairs_evaluated} paired
                tasks)
              </p>
              {pkg.evaluation_summary.known_limitations.length > 0 ? (
                <p className="text-muted-foreground">
                  Limitations:{' '}
                  {pkg.evaluation_summary.known_limitations.join('; ')}
                </p>
              ) : null}
              <p className="font-mono text-muted-foreground">
                Capabilities: {pkg.declared_capabilities.join(', ') || 'none'}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
