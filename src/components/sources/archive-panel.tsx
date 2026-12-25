// SOURCING: SPEC §3.5 & M13 one-file portable memory export and staged restore with explicit principal remapping & collision preview
import { useMutation } from '@tanstack/react-query'
import { Copy, Download, Lock, Upload } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import {
  exportMemoryArchive,
  previewMemoryArchive,
  restoreMemoryArchive,
} from '@/lib/theorem/memory'
import type {
  ArchiveExportResponse,
  ArchivePreviewResponse,
  ArchiveRestoreResponse,
} from '@/lib/theorem/memory'

function ExportReadyCard({ exported }: { exported: ArchiveExportResponse }) {
  const [copied, setCopied] = useState(false)
  const downloadHref = `data:application/octet-stream;base64,${exported.archiveBase64}`
  const filename = `theorem-memory-${exported.manifest.formatVersion}.archive`

  const copyBase64 = async () => {
    await navigator.clipboard?.writeText(exported.archiveBase64).catch(() => {})
    setCopied(true)
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-separator bg-background p-2.5 text-ink-muted">
      <p className="font-medium text-ink">
        Archive ready ({exported.manifest.formatVersion}) · SHA-256:{' '}
        <code className="font-mono">
          {exported.manifest.sha256.slice(0, 16)}…
        </code>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={downloadHref}
          download={filename}
          className="inline-flex h-7 items-center gap-1.5 rounded-md border border-separator px-2.5 text-xs font-medium text-ink hover:bg-hover focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Download aria-hidden className="size-3" />
          Download archive
        </a>
        <Button size="xs" variant="outline" onClick={() => void copyBase64()}>
          <Copy aria-hidden className="size-3" />
          {copied ? 'Copied base64' : 'Copy base64'}
        </Button>
      </div>
      {exported.manifest.offlineUnreconstructableRefs.length > 0 && (
        <p className="text-ochre-ink">
          References-only export:{' '}
          {exported.manifest.offlineUnreconstructableRefs.length} items cannot
          be reconstructed offline without raw payloads.
        </p>
      )}
    </div>
  )
}

function ExportArchiveSection() {
  const [includeRawPayloads, setIncludeRawPayloads] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const [exported, setExported] = useState<ArchiveExportResponse | null>(null)

  const exportMut = useMutation({
    mutationFn: () =>
      exportMemoryArchive({
        includeRawPayloads,
        ...(passphrase ? { passphrase } : {}),
      }),
    onSuccess: setExported,
  })

  return (
    <div className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-ink">
        <Download aria-hidden className="size-4 text-ink-muted" />
        Export memory
      </h3>
      <p className="text-ink-muted">
        Creates one portable versioned archive with manifest, digests,
        revisions, justifications, and decisions. Credentials, tokens, active
        grants, incognito data, and hooks are always excluded.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-ink">
          <Checkbox
            checked={includeRawPayloads}
            onCheckedChange={(v) => setIncludeRawPayloads(v === true)}
          />
          Include raw source payloads
        </label>
        <Input
          type="password"
          size="sm"
          placeholder="Optional encryption passphrase"
          aria-label="Export encryption passphrase"
          className="w-56"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={exportMut.isPending}
          onClick={() => exportMut.mutate()}
        >
          <Lock aria-hidden className="size-3.5" />
          {exportMut.isPending ? 'Exporting…' : 'Export memory'}
        </Button>
      </div>
      {exported && <ExportReadyCard exported={exported} />}
      {exportMut.error && (
        <p role="alert" className="text-error-ink">
          {describeError(exportMut.error)}
        </p>
      )}
    </div>
  )
}

function RestoreArchiveSection() {
  const [archiveBase64, setArchiveBase64] = useState('')
  const [targetOwnerId, setTargetOwnerId] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [preview, setPreview] = useState<ArchivePreviewResponse | null>(null)
  const [confirmRemap, setConfirmRemap] = useState(false)
  const [restored, setRestored] = useState<ArchiveRestoreResponse | null>(null)

  const previewMut = useMutation({
    mutationFn: () =>
      previewMemoryArchive({
        archiveBase64: archiveBase64.trim(),
        targetOwnerId: targetOwnerId.trim() || 'self',
        ...(passphrase ? { passphrase } : {}),
      }),
    onSuccess: (res) => {
      setPreview(res)
      setConfirmRemap(false)
      setRestored(null)
    },
  })

  const restoreMut = useMutation({
    mutationFn: () =>
      restoreMemoryArchive({
        stagingId: preview!.stagingId,
        confirmPrincipalRemap: confirmRemap,
      }),
    onSuccess: setRestored,
  })

  const error = previewMut.error ?? restoreMut.error

  return (
    <div className="flex flex-col gap-2 border-t border-separator pt-3">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-ink">
        <Upload aria-hidden className="size-4 text-ink-muted" />
        Restore memory archive
      </h3>
      <p className="text-ink-muted">
        Stages the archive first to check integrity, preview principal remapping
        and collisions, and replay without restoring active grants or rolling
        back newer corrections.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          size="sm"
          placeholder="Archive base64 payload"
          aria-label="Archive base64 payload"
          className="min-w-52 flex-1"
          value={archiveBase64}
          onChange={(e) => setArchiveBase64(e.target.value)}
        />
        <Input
          size="sm"
          placeholder="Target owner ID"
          aria-label="Target owner ID"
          className="w-40"
          value={targetOwnerId}
          onChange={(e) => setTargetOwnerId(e.target.value)}
        />
        <Input
          type="password"
          size="sm"
          placeholder="Passphrase (if encrypted)"
          aria-label="Restore passphrase"
          className="w-44"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!archiveBase64.trim() || previewMut.isPending}
          onClick={() => previewMut.mutate()}
        >
          {previewMut.isPending ? 'Checking…' : 'Preview restore'}
        </Button>
      </div>

      {preview && (
        <ArchivePreviewSummary
          preview={preview}
          confirmRemap={confirmRemap}
          onConfirmRemapChange={setConfirmRemap}
          onRestore={() => restoreMut.mutate()}
          restoring={restoreMut.isPending}
        />
      )}

      {restored && (
        <p
          role="status"
          className="rounded-md border border-separator bg-background p-2.5 text-ink"
        >
          Restored {restored.restoredRevisions} revisions · skipped{' '}
          {restored.skippedNewerLocal} newer local edits · preserved{' '}
          {restored.preservedDeletions} deletions · active grants restored:{' '}
          {restored.grantsRestored}.
        </p>
      )}
      {error && (
        <p role="alert" className="text-error-ink">
          {describeError(error)}
        </p>
      )}
    </div>
  )
}

function ArchivePreviewSummary({
  preview,
  confirmRemap,
  onConfirmRemapChange,
  onRestore,
  restoring,
}: {
  preview: ArchivePreviewResponse
  confirmRemap: boolean
  onConfirmRemapChange: (next: boolean) => void
  onRestore: () => void
  restoring: boolean
}) {
  const remaps = Object.entries(preview.principalRemap)
  return (
    <div className="flex flex-col gap-2 rounded-md border border-separator bg-background p-3">
      <div className="flex items-center gap-2">
        <Badge variant={preview.validIntegrity ? 'success' : 'error'} size="sm">
          {preview.validIntegrity ? 'Integrity verified' : 'Integrity failed'}
        </Badge>
        <span className="text-ink-muted">Staging: {preview.stagingId}</span>
      </div>
      {remaps.length > 0 && (
        <div>
          <p className="font-medium text-ink">Principal remapping</p>
          <ul className="mt-0.5 text-ink-muted">
            {remaps.map(([from, to]) => (
              <li key={from}>
                {from} → {to}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.collisions.length > 0 && (
        <div>
          <p className="font-medium text-ink">Collision plan</p>
          <ul className="mt-0.5 text-ink-muted">
            {preview.collisions.map((c) => (
              <li key={c.id}>
                {c.id}: {c.resolution}
              </li>
            ))}
          </ul>
        </div>
      )}
      <label className="flex items-center gap-2 text-ink">
        <Checkbox
          checked={confirmRemap}
          onCheckedChange={(v) => onConfirmRemapChange(v === true)}
        />
        Confirm principal remapping and restore without conferring active grants
      </label>
      <Button
        size="sm"
        className="self-start"
        disabled={!preview.validIntegrity || !confirmRemap || restoring}
        onClick={onRestore}
      >
        {restoring ? 'Restoring…' : 'Restore archive'}
      </Button>
    </div>
  )
}

export function ArchivePanel() {
  return (
    <div className="flex flex-col gap-4 rounded-lg border border-separator bg-raised p-4 text-xs">
      <ExportArchiveSection />
      <RestoreArchiveSection />
    </div>
  )
}
