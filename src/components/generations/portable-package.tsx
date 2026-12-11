import { useRef, useState } from 'react'
import type { HarnessPackage } from '@/lib/theorem/harness-generations'

/** Check the preview shape only. The native import operation verifies the full
 * signed payload, license, trust policy, and recipient compatibility. */
function readPreview(value: unknown): HarnessPackage {
  if (!value || typeof value !== 'object')
    throw new Error('Expected a Theorem package.')
  const packageFields = value as Record<string, unknown>
  if (
    packageFields.format !== 'theorem-harness-package' ||
    typeof packageFields.package_id !== 'string' ||
    typeof packageFields.version !== 'string' ||
    typeof packageFields.publisher_id !== 'string' ||
    typeof packageFields.content_sha256 !== 'string' ||
    typeof packageFields.signature_hex !== 'string'
  )
    throw new Error('Expected a signed Theorem package.')
  return value as HarnessPackage
}

export function PortablePackage({
  onInstall,
}: {
  onInstall: (pkg: HarnessPackage) => Promise<boolean>
}) {
  const [pkg, setPackage] = useState<HarnessPackage>()
  const [error, setError] = useState(false)
  const selection = useRef(0)
  return (
    <section
      className="space-y-2 rounded-xl border p-4 text-sm"
      aria-label="Import signed package file"
    >
      <h2 className="font-semibold">Import a signed package</h2>
      <label className="grid gap-2">
        Select a Theorem package file
        <input
          type="file"
          accept="application/json,.json"
          onChange={(event) => {
            const file = event.currentTarget.files?.item(0)
            const next = ++selection.current
            setError(false)
            setPackage(undefined)
            if (!file) return
            void file
              .text()
              .then((text) => {
                if (next === selection.current)
                  setPackage(readPreview(JSON.parse(text)))
              })
              .catch(() => {
                if (next === selection.current) setError(true)
              })
          }}
        />
      </label>
      {error ? (
        <p role="alert">This file is not a signed Theorem package.</p>
      ) : null}
      {pkg ? (
        <>
          <p>
            {pkg.package_id}@{pkg.version} · claimed publisher{' '}
            {pkg.publisher_id}. Theorem verifies the signature before creating a
            candidate.
          </p>
          <button
            type="button"
            className="rounded border px-2 py-1"
            onClick={() => {
              const current = selection.current
              void onInstall(pkg).then((ok) => {
                if (ok && current === selection.current) setPackage(undefined)
              })
            }}
          >
            Verify and install as candidate
          </button>
        </>
      ) : null}
    </section>
  )
}
