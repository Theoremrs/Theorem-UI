// SOURCING: SPEC §3.5 & M13 one-file portable memory export and staged restore with explicit principal remapping & collision preview
import { useMutation } from '@tanstack/react-query'
import { Download, Lock, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { TheoremError } from '@theoremharness/sdk'
import prettyBytes from 'pretty-bytes'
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
  const latest = useRef(0)

  const chooseFile = async (file: File | undefined) => {
    latest.current += 1
    const mine = latest.current
    setReadError(null)
    setArchiveBase64('')
    setFileName(file?.name ?? '')
    onChange()
    if (!file) return
    try {
      const read = toBase64(new Uint8Array(await file.arrayBuffer()))
      // A file read slowly is not the one chosen since.
      if (mine === latest.current) setArchiveBase64(read)
    } catch (err) {
      if (mine === latest.current) setReadError(err)
    }
  }

  return { archiveBase64, fileName, readError, chooseFile }
}

/** The server's limit, when the archive was over it. */
function archiveProblem(error: unknown): string {
  const limit =
    error instanceof TheoremError && error.statusCode === 413
      ? (error.body as { limitBytes?: unknown } | undefined)?.limitBytes
      : undefined
  return typeof limit === 'number'
    ? `This archive is larger than the ${prettyBytes(limit)} this server takes. Choose a smaller one, such as an export made without original files.`
    : describeError(error)
}

/** The check and the restore, and only the answers for this file and passphrase. */
function useArchiveAnswers(generation: number) {
  const previewMut = useMutation({
    mutationFn: (asked: {
      generation: number
      archiveBase64: string
      passphrase?: string
    }) => {
      const { generation: _mine, ...body } = asked
      return previewMemoryArchive(body)
    },
  })
  const restoreMut = useMutation({
    mutationFn: (asked: { generation: number; stagingId: string }) =>
      restoreMemoryArchive({
        stagingId: asked.stagingId,
        confirmPrincipalRemap: true,
      }),
  })

  const current = (asked: { generation: number } | undefined) =>
    asked?.generation === generation
  return {
    previewMut,
    restoreMut,
    checking: previewMut.isPending && current(previewMut.variables),
    preview: current(previewMut.variables) ? previewMut.data : undefined,
    restored: current(restoreMut.variables) ? restoreMut.data : undefined,
    failed:
      (current(previewMut.variables) ? previewMut.error : null) ??
      (current(restoreMut.variables) ? restoreMut.error : null),
  }
}

/**
 * One preview, its confirmation and its restore, all of one file and one
 * passphrase. Any change to either starts again, and an answer for the old
 * ones shows nowhere.
 */
function useRestore() {
  const [generation, setGeneration] = useState(0)
  const [passphrase, setPassphrase] = useState('')
  const [confirmed, setConfirmed] = useState('')
  const startAgain = () => setGeneration((n) => n + 1)
  const file = useArchiveFile(startAgain)

  const answers = useArchiveAnswers(generation)
  const { previewMut, restoreMut, preview, checking } = answers
  const confirmRemap = Boolean(preview) && confirmed === preview?.stagingId

  return {
    fileName: file.fileName,
    passphrase,
    checking,
    preview,
    restored: answers.restored,
    confirmRemap,
    restoring: restoreMut.isPending,
    error: file.readError ?? answers.failed,
    canPreview: file.archiveBase64 !== '' && !checking && !restoreMut.isPending,
    chooseFile: file.chooseFile,
    changePassphrase: (next: string) => {
      setPassphrase(next)
      startAgain()
    },
    check: () => {
      setConfirmed('')
      previewMut.mutate({
        generation,
        archiveBase64: file.archiveBase64,
        ...(passphrase ? { passphrase } : {}),
      })
    },
    confirm: (on: boolean) =>
      setConfirmed(on ? (preview?.stagingId ?? '') : ''),
    restore: () => {
      if (preview && confirmRemap)
        restoreMut.mutate({ generation, stagingId: preview.stagingId })
    },
  }
}

function RestoredSummary({
  restored,
}: {
  restored: ArchiveRestoreResponse | undefined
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
  locked,
  onFile,
  onPassphraseChange,
  onPreview,
}: {
  fileName: string
  passphrase: string
  canPreview: boolean
  checking: boolean
  /** While a restore runs, what it is restoring stays as it is. */
  locked: boolean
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
          disabled={locked}
          aria-label="Archive file"
          className="min-w-52 flex-1"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <Input
          type="password"
          size="sm"
          disabled={locked}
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
  const restore = useRestore()
  return (
    <div className="flex flex-col gap-2 border-t border-separator pt-3">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-ink">
        <Upload aria-hidden className="size-4 text-ink-muted" />
        Restore memory archive
      </h3>
      <RestoreInputs
        fileName={restore.fileName}
        passphrase={restore.passphrase}
        canPreview={restore.canPreview}
        checking={restore.checking}
        locked={restore.restoring}
        onFile={(file) => void restore.chooseFile(file)}
        onPassphraseChange={restore.changePassphrase}
        onPreview={restore.check}
      />

      {restore.preview && !restore.restored && (
        <ArchivePreviewSummary
          preview={restore.preview}
          confirmRemap={restore.confirmRemap}
          onConfirmRemapChange={restore.confirm}
          onRestore={restore.restore}
          restoring={restore.restoring}
        />
      )}

      <RestoredSummary restored={restore.restored} />
      {Boolean(restore.error) && (
        <p role="alert" className="text-error-ink">
          {archiveProblem(restore.error)}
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
