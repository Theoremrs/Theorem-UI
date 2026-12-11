import { useRef, useState } from 'react'
import { describeError } from '@/lib/theorem/client'
import type {
  HarnessPackage,
  PackageCatalogEntry,
  PackageExportInput,
  ReviewedPackage,
} from '@/lib/theorem/harness-generations'
import { downloadJson } from './share'

function Include({
  label,
  choices,
}: {
  label: string
  choices: readonly string[]
}) {
  return (
    <fieldset className="space-y-1">
      <legend className="font-medium">{label}</legend>
      {choices.length ? (
        choices.map((choice) => (
          <label key={choice} className="flex items-center gap-2">
            <input type="checkbox" name={label} value={choice} /> {choice}
          </label>
        ))
      ) : (
        <p>None in the active generation.</p>
      )}
    </fieldset>
  )
}

export function PackageReview({
  componentIds,
  configKeys,
  onExport,
  onPublish,
}: {
  componentIds: readonly string[]
  configKeys: readonly string[]
  onExport: (input: PackageExportInput) => Promise<ReviewedPackage>
  onPublish: (pkg: HarnessPackage) => Promise<PackageCatalogEntry>
}) {
  const [review, setReview] = useState<ReviewedPackage>()
  const [published, setPublished] = useState<PackageCatalogEntry>()
  const [error, setError] = useState<unknown>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)

  const run = async (action: () => Promise<void>) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(undefined)
    try {
      await action()
    } catch (cause) {
      setError(cause)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <section
      aria-label="Export and publish a package"
      className="space-y-3 rounded-xl border p-4 text-sm"
    >
      <h2 className="font-semibold">Export and publish</h2>
      <p>
        Review what may leave the active generation. Theorem signs approved
        content and records derivative ancestry when it can verify it.
      </p>
      {error ? <p role="alert">{describeError(error)}</p> : null}
      {published ? (
        <p role="status">
          Listed {published.package_id}@{published.version}.
        </p>
      ) : null}
      {review ? (
        <div className="space-y-2">
          <p>
            Signed package {review.package.package_id}@{review.package.version}{' '}
            · {review.package.license}
          </p>
          <p>
            Publisher {review.package.publisher_id} ·{' '}
            {review.package.content_sha256}
          </p>
          {review.package.parent_package_digest ? (
            <p>Verified derivative of {review.package.parent_package_digest}</p>
          ) : null}
          <p>Evaluation: {review.package.evaluation_summary.verdict_summary}</p>
          {review.package.evaluation_summary.known_limitations.length > 0 ? (
            <p>
              Limitations:{' '}
              {review.package.evaluation_summary.known_limitations.join('; ')}
            </p>
          ) : null}
          <p>
            Included components:{' '}
            {Object.keys(review.package.components).join(', ') || 'none'}
          </p>
          <p>
            Included configurations:{' '}
            {Object.keys(review.package.config_refs).join(', ') || 'none'}
          </p>
          {review.excluded.length ? (
            <ul aria-label="Excluded content">
              {review.excluded.map(({ key, reason }) => (
                <li key={`${key}:${reason}`}>
                  {key}: {reason}
                </li>
              ))}
            </ul>
          ) : null}
          <details>
            <summary>Inspect exact signed package</summary>
            <pre className="max-h-80 overflow-auto rounded border p-2 text-xs">
              {JSON.stringify(review.package, null, 2)}
            </pre>
          </details>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded border px-2 py-1"
              onClick={() =>
                downloadJson(review.package, 'theorem-harness-package.json')
              }
            >
              Download signed package
            </button>
            <button
              type="button"
              disabled={busy || !!published}
              className="rounded border px-2 py-1"
              onClick={() => {
                void run(async () =>
                  setPublished(await onPublish(review.package)),
                )
              }}
            >
              Publish signed package
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded border px-2 py-1"
              onClick={() => {
                setReview(undefined)
                setPublished(undefined)
                setError(undefined)
              }}
            >
              Start new review
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const form = new window.FormData(event.currentTarget)
            const supersedes = String(form.get('supersedes') ?? '').trim()
            void run(async () =>
              setReview(
                await onExport({
                  package_id: String(form.get('package') ?? '').trim(),
                  version: String(form.get('version') ?? '').trim(),
                  license: String(form.get('license') ?? '').trim(),
                  documented_effects: String(form.get('effects') ?? '')
                    .split('\n')
                    .map((effect) => effect.trim())
                    .filter(Boolean),
                  ...(supersedes ? { supersedes_version: supersedes } : {}),
                  allowlist: {
                    exportable_component_ids: form
                      .getAll('Components')
                      .map(String),
                    exportable_config_keys: form
                      .getAll('Configuration keys')
                      .map(String),
                    share_review_approved: form.has('review'),
                  },
                }),
              ),
            )
          }}
        >
          <fieldset disabled={busy} className="grid gap-3">
            <label>
              Package ID{' '}
              <input
                required
                name="package"
                className="rounded border px-2 py-1"
              />
            </label>
            <label>
              Version{' '}
              <input
                required
                name="version"
                className="rounded border px-2 py-1"
              />
            </label>
            <label>
              License{' '}
              <input
                required
                name="license"
                className="rounded border px-2 py-1"
              />
            </label>
            <label>
              Supersedes version (optional){' '}
              <input name="supersedes" className="rounded border px-2 py-1" />
            </label>
            <label className="grid">
              Documented effects (one per line)
              <textarea name="effects" className="rounded border px-2 py-1" />
            </label>
            <Include label="Components" choices={componentIds} />
            <Include label="Configuration keys" choices={configKeys} />
            <label className="flex items-center gap-2">
              <input type="checkbox" required name="review" />I approve sending
              this allowlist to Theorem for share review.
            </label>
            <button type="submit" className="w-fit rounded border px-2 py-1">
              Review signed package
            </button>
          </fieldset>
        </form>
      )}
    </section>
  )
}
