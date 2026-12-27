// SOURCING: SPEC §3.5 & M13 one-file portable memory export and staged restore with explicit principal remapping & collision preview
import { useMutation } from '@tanstack/react-query'
import { Download, Lock, Upload } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { fromBase64, toBase64 } from '@/lib/sync/base64'
import {
  exportMemoryArchive,
  previewMemoryArchive,
  restoreMemoryArchive,
} from '@/lib/theorem/memory'
import type {
  ArchiveCollision,
  ArchiveExportResponse,
  ArchivePreviewResponse,
  ArchiveRestoreResponse,
} from '@/lib/theorem/memory'

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Hands the person the archive as a file; a large archive never travels in a link. */
function saveArchive(exported: ArchiveExportResponse) {
  const blob = new Blob([new Uint8Array(fromBase64(exported.archiveBase64))], {
    type: 'application/octet-stream',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  const { formatVersion, includeRawPayloads, encrypted } = exported.manifest
  link.download = `theorem-${formatVersion}-${
    includeRawPayloads ? 'originals' : 'references'
  }-${encrypted ? 'encrypted' : 'unencrypted'}.archive`
  link.click()
  // Revoked at once, some browsers cancel the download it has just started.
  setTimeout(() => URL.revokeObjectURL(url), 1_000)
}

function ExportReadyCard({ exported }: { exported: ArchiveExportResponse }) {
  return (
    <div className="flex flex-col gap-2 rounded-md border border-separator bg-background p-2.5 text-ink-muted">
      <p className="font-medium text-ink">
        Archive ready ({exported.manifest.formatVersion}) · SHA-256:{' '}
        <code className="font-mono">
          {exported.manifest.sha256.slice(0, 16)}…
        </code>
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="xs"
          variant="outline"
          onClick={() => saveArchive(exported)}
        >
          <Download aria-hidden className="size-3" />
          Download archive
        </Button>
        <Badge
          variant={exported.manifest.encrypted ? 'success' : 'warning'}
          size="sm"
        >
          {exported.manifest.encrypted ? 'Encrypted' : 'Unencrypted'}
        </Badge>
        <Badge variant="secondary" size="sm">
          {exported.manifest.includeRawPayloads
            ? 'Includes originals'
            : 'References only'}
        </Badge>
      </div>
      {exported.manifest.offlineUnreconstructableRefs.length > 0 && (
        <p className="text-ochre-ink">
          {counted(
            exported.manifest.offlineUnreconstructableRefs.length,
            'item',
          )}{' '}
          cannot be rebuilt without the originals.
        </p>
      )}
    </div>
  )
}

export function ExportArchiveSection() {
  const [includeRawPayloads, setIncludeRawPayloads] = useState(false)
  const [passphrase, setPassphrase] = useState('')
  const exportMut = useMutation({
    mutationFn: () =>
      exportMemoryArchive({
        includeRawPayloads,
        ...(passphrase ? { passphrase } : {}),
      }),
  })
  // A file made for other choices is not offered, even one still on its way.
  const exported = exportMut.data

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
            onCheckedChange={(v) => {
              exportMut.reset()
              setIncludeRawPayloads(v === true)
            }}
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
          onChange={(e) => {
            exportMut.reset()
            setPassphrase(e.target.value)
          }}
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

/** The chosen archive file, read as the base64 the restore routes take. */
function useArchiveFile(onChange: () => void) {
  const [archiveBase64, setArchiveBase64] = useState('')
  const [fileName, setFileName] = useState('')
  const [readError, setReadError] = useState<unknown>(null)

  const chooseFile = async (file: File | undefined) => {
    setReadError(null)
    onChange()
    if (!file) {
      setArchiveBase64('')
      setFileName('')
      return
    }
    try {
      setArchiveBase64(toBase64(new Uint8Array(await file.arrayBuffer())))
      setFileName(file.name)
    } catch (err) {
      setArchiveBase64('')
      setFileName('')
      setReadError(err)
    }
  }

  return { archiveBase64, fileName, readError, chooseFile }
}

function RestoredSummary({
  restored,
}: {
  restored: ArchiveRestoreResponse | null
}) {
  if (!restored) return null
  return (
    <p
      role="status"
      className="rounded-md border border-separator bg-background p-2.5 text-ink"
    >
      Restored {counted(restored.restoredRevisions, 'revision')} · skipped{' '}
      {counted(restored.skippedNewerLocal, 'newer local edit')} · kept{' '}
      {counted(restored.preservedDeletions, 'deletion')}. No sharing permissions
      were restored.
    </p>
  )
}

function RestoreInputs({
  fileName,
  passphrase,
  canPreview,
  checking,
  onFile,
  onPassphraseChange,
  onPreview,
}: {
  fileName: string
  passphrase: string
  canPreview: boolean
  checking: boolean
  onFile: (file: File | undefined) => void
  onPassphraseChange: (next: string) => void
  onPreview: () => void
}) {
  return (
    <>
      {fileName && <p className="text-ink-muted">{fileName}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="file"
          size="sm"
          aria-label="Archive file"
          className="min-w-52 flex-1"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <Input
          type="password"
          size="sm"
          placeholder="Passphrase (if encrypted)"
          aria-label="Restore passphrase"
          className="w-44"
          value={passphrase}
          onChange={(e) => onPassphraseChange(e.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={!canPreview}
          onClick={onPreview}
        >
          {checking ? 'Checking…' : 'Preview restore'}
        </Button>
      </div>
    </>
  )
}

export function RestoreArchiveSection() {
  const [passphrase, setPassphrase] = useState('')
  const [preview, setPreview] = useState<ArchivePreviewResponse | null>(null)
  const [confirmRemap, setConfirmRemap] = useState(false)
  const [restored, setRestored] = useState<ArchiveRestoreResponse | null>(null)
  const { archiveBase64, fileName, readError, chooseFile } = useArchiveFile(
    () => {
      setPreview(null)
      setRestored(null)
    },
  )

  const previewMut = useMutation({
    mutationFn: () =>
      previewMemoryArchive({
        archiveBase64,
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

  const error = readError ?? previewMut.error ?? restoreMut.error

  return (
    <div className="flex flex-col gap-2 border-t border-separator pt-3">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-ink">
        <Upload aria-hidden className="size-4 text-ink-muted" />
        Restore memory archive
      </h3>
      <RestoreInputs
        fileName={fileName}
        passphrase={passphrase}
        canPreview={archiveBase64 !== '' && !previewMut.isPending}
        checking={previewMut.isPending}
        onFile={(file) => void chooseFile(file)}
        onPassphraseChange={setPassphrase}
        onPreview={() => previewMut.mutate()}
      />

      {preview && !restored && (
        <ArchivePreviewSummary
          preview={preview}
          confirmRemap={confirmRemap}
          onConfirmRemapChange={setConfirmRemap}
          onRestore={() => restoreMut.mutate()}
          restoring={restoreMut.isPending}
        />
      )}

      <RestoredSummary restored={restored} />
      {error && (
        <p role="alert" className="text-error-ink">
          {describeError(error)}
        </p>
      )}
    </div>
  )
}

const COLLISION_WORDS: Record<
  ArchiveCollision['resolution'],
  [one: string, many: string]
> = {
  keep_newer_local: [
    'stays as it is now, because yours is newer',
    'stay as they are now, because yours are newer',
  ],
  keep_deletion: ['stays deleted', 'stay deleted'],
  import_history_only: ['goes into history only', 'go into history only'],
}

function collisionLines(collisions: readonly ArchiveCollision[]): string[] {
  const counts = new Map<ArchiveCollision['resolution'], number>()
  for (const { resolution } of collisions) {
    counts.set(resolution, (counts.get(resolution) ?? 0) + 1)
  }
  return [...counts].map(
    ([resolution, n]) =>
      `${counted(n, 'item')} ${COLLISION_WORDS[resolution][n === 1 ? 0 : 1]}`,
  )
}

/** Whose accounts the file holds, and how many of each thing. */
function InTheFile({ preview }: { preview: ArchivePreviewResponse }) {
  const accounts = Object.keys(preview.principalRemap)
  const counts = Object.entries(preview.counts)
  return (
    <>
      {accounts.length > 0 && (
        <p className="text-ink-muted">
          {accounts.length === 1
            ? 'Account in the file that becomes yours:'
            : 'Accounts in the file that become yours:'}{' '}
          <span className="text-ink">{accounts.join(', ')}</span>
        </p>
      )}
      {counts.length > 0 && (
        <p className="text-ink-muted">
          In the file:{' '}
          {counts
            .map(([kind, n]) =>
              counted(n, kind.replaceAll('_', ' ').replace(/s$/, '')),
            )
            .join(', ')}
        </p>
      )}
    </>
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
  return (
    <div className="flex flex-col gap-2 border-t border-separator pt-3">
      <Badge
        variant={preview.validIntegrity ? 'success' : 'error'}
        size="sm"
        className="self-start"
      >
        {preview.validIntegrity ? 'Integrity verified' : 'Integrity failed'}
      </Badge>
      <InTheFile preview={preview} />
      {preview.collisions.length > 0 && (
        <ul className="text-ink-muted">
          {collisionLines(preview.collisions).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2 text-ink">
        <Checkbox
          aria-label="Confirm the account mapping and restore without sharing permissions"
          checked={confirmRemap}
          onCheckedChange={(v) => onConfirmRemapChange(v === true)}
        />
        <span>
          Confirm the account mapping and restore without sharing permissions
        </span>
      </div>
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
