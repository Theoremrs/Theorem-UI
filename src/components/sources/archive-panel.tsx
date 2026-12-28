// SOURCING: SPEC §3.5 & M13 one-file portable memory export and staged restore with explicit principal remapping & collision preview
import { useMutation } from '@tanstack/react-query'
import { Download, Lock, Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import { Badge } from '@/components/coss/badge'
import { Checkbox } from '@/components/coss/checkbox'
import { Input } from '@/components/coss/input'
import { hold, peek, useHeld } from '@/components/crm/held-state'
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
import { RESTORE_HELD, endRestorePreview } from './restore-preview'
import type { PreviewEnd } from './restore-preview'
import { ServerFailure, TechnicalDetail } from './technical-detail'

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
      {exported.restorableHere === false && (
        <p className="text-ochre-ink">
          This file is larger than the{' '}
          {exported.limitBytes === undefined
            ? 'limit'
            : prettyBytes(exported.limitBytes)}{' '}
          this server takes back. It can be restored on a Theorem on your own
          computer.
        </p>
      )}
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

/** Everything the two halves hold, so a change of width loses none of it. */
const HELD = {
  raw: 'archive:export:raw',
  passphrase: 'archive:export:passphrase',
  ticket: 'archive:export:ticket',
  made: 'archive:export:made',
  ...RESTORE_HELD,
  latestFile: 'archive:restore:latest',
  restorePassphrase: 'archive:restore:passphrase',
  generation: 'archive:restore:generation',
}

export function ExportArchiveSection() {
  const [includeRawPayloads, setIncludeRawPayloads] = useHeld(HELD.raw, false)
  const [passphrase, setPassphrase] = useHeld(HELD.passphrase, '')
  const [ticket, setTicket] = useHeld(HELD.ticket, 0)
  const [made, setMade] = useHeld<ArchiveExportResponse | undefined>(
    HELD.made,
    undefined,
  )
  const exportMut = useMutation({
    mutationFn: async (asked: number) => {
      const answer = await exportMemoryArchive({
        includeRawPayloads,
        ...(passphrase ? { passphrase } : {}),
      })
      // A file made for other choices is not offered, even one still on its way.
      if ((peek<number>(HELD.ticket) ?? 0) === asked) hold(HELD.made, answer)
    },
  })
  const changed = () => {
    exportMut.reset()
    setTicket((n) => n + 1)
    setMade(undefined)
  }
  const exported = made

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
              changed()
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
            changed()
            setPassphrase(e.target.value)
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={exportMut.isPending}
          onClick={() => exportMut.mutate(ticket)}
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

interface ArchiveFile {
  name: string
  base64: string
}

/** The chosen archive file, read as the base64 the restore routes take. */
function useArchiveFile(onChange: () => void) {
  const [file, setFile] = useHeld<ArchiveFile>(HELD.file, {
    name: '',
    base64: '',
  })
  const [readError, setReadError] = useState<unknown>(null)

  const chooseFile = async (chosen: File | undefined) => {
    const mine = (peek<number>(HELD.latestFile) ?? 0) + 1
    hold(HELD.latestFile, mine)
    setReadError(null)
    setFile({ name: chosen?.name ?? '', base64: '' })
    onChange()
    if (!chosen) return
    try {
      const read = toBase64(new Uint8Array(await chosen.arrayBuffer()))
      // A file read slowly is not the one chosen since.
      if (mine === peek<number>(HELD.latestFile))
        setFile({ name: chosen.name, base64: read })
    } catch (err) {
      if (mine === peek<number>(HELD.latestFile)) setReadError(err)
    }
  }

  return {
    archiveBase64: file.base64,
    fileName: file.name,
    readError,
    chooseFile,
  }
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

/** Refused as unreadable: the file, or the passphrase it was opened with. */
const UNREADABLE = new Set<unknown>([
  'invalid_archive',
  'invalid_archive_preview',
  'invalid_archive_base64',
])

const unreadable = (error: unknown) =>
  error instanceof TheoremError &&
  UNREADABLE.has((error.body as { code?: unknown } | undefined)?.code)

const codeOf = (error: unknown) =>
  error instanceof TheoremError
    ? (error.body as { code?: unknown } | undefined)?.code
    : undefined

/** A restore that got no answer may have begun writing. */
const UNANSWERED =
  'The restore may not have finished. Restore the file again: until then you may see statements you had set aside or excluded.'

function RestoreFailure({ error }: { error: unknown }) {
  // The preview is gone and the panel says so itself.
  if (codeOf(error) === 'archive_staging_not_found') return null
  if (codeOf(error) === 'archive_restore_unfinished')
    return <ServerFailure error={error} />
  if (error instanceof TheoremError && error.statusCode !== undefined)
    return <ArchiveFailure error={error} />
  return (
    <div className="flex flex-col gap-1">
      <p role="alert" className="text-error-ink">
        {UNANSWERED}
      </p>
      <TechnicalDetail text={[describeError(error)]} />
    </div>
  )
}

function ArchiveFailure({ error }: { error: unknown }) {
  if (!unreadable(error))
    return (
      <p role="alert" className="text-error-ink">
        {archiveProblem(error)}
      </p>
    )
  return (
    <div className="flex flex-col gap-1">
      <p role="alert" className="text-error-ink">
        This file could not be opened as a Theorem archive. Choose the file you
        downloaded from Export, and check the passphrase if it has one.
      </p>
      <TechnicalDetail text={[describeError(error)]} />
    </div>
  )
}

/** An answer, and the file and passphrase it was asked about. */
interface Answered<T> {
  generation: number
  answer: T
}

/** Keeps an answer unless the file or passphrase has changed since it was asked. */
const keep = <T,>(key: string, generation: number, answer: T) => {
  if ((peek<number>(HELD.generation) ?? 0) === generation)
    hold(key, { generation, answer })
}

/** The check and the restore, and only the answers for this file and passphrase. */
function useArchiveAnswers(generation: number) {
  const [checked] = useHeld<Answered<ArchivePreviewResponse> | undefined>(
    HELD.preview,
    undefined,
  )
  const [done] = useHeld<Answered<ArchiveRestoreResponse> | undefined>(
    HELD.restored,
    undefined,
  )
  const previewMut = useMutation({
    mutationFn: async (asked: {
      generation: number
      archiveBase64: string
      passphrase?: string
    }) => {
      const { generation: mine, ...body } = asked
      const answer = await previewMemoryArchive(body)
      keep(HELD.preview, mine, answer)
    },
  })
  const restoreMut = useMutation({
    mutationFn: async (asked: { generation: number; stagingId: string }) => {
      try {
        const answer = await restoreMemoryArchive({
          stagingId: asked.stagingId,
          confirmPrincipalRemap: true,
        })
        keep(HELD.restored, asked.generation, answer)
      } catch (error) {
        if (codeOf(error) === 'archive_staging_not_found') endRestorePreview('gone')
        throw error
      }
    },
  })

  const current = (asked: { generation: number } | undefined) =>
    asked?.generation === generation
  return {
    previewMut,
    restoreMut,
    checking: previewMut.isPending && current(previewMut.variables),
    preview: current(checked) ? checked?.answer : undefined,
    restored: current(done) ? done?.answer : undefined,
    checkFailed: current(previewMut.variables) ? previewMut.error : null,
    restoreFailed: current(restoreMut.variables) ? restoreMut.error : null,
  }
}

/**
 * One preview, its confirmation and its restore, all of one file and one
 * passphrase. Any change to either starts again, and an answer for the old
 * ones shows nowhere.
 */
function useRestore() {
  const [generation, setGeneration] = useHeld(HELD.generation, 0)
  const [passphrase, setPassphrase] = useHeld(HELD.restorePassphrase, '')
  const [confirmed, setConfirmed] = useHeld(HELD.confirmed, '')
  const startAgain = () => setGeneration((n) => n + 1)
  const [ended, setEnded] = useHeld<PreviewEnd | undefined>(
    HELD.ended,
    undefined,
  )
  const file = useArchiveFile(() => {
    setEnded(undefined)
    startAgain()
  })

  const answers = useArchiveAnswers(generation)
  const { previewMut, restoreMut, preview, checking } = answers
  const confirmRemap = Boolean(preview) && confirmed === preview?.stagingId

  return {
    ended,
    fileName: file.fileName,
    passphrase,
    checking,
    preview,
    restored: answers.restored,
    confirmRemap,
    restoring: restoreMut.isPending,
    checkError: file.readError ?? answers.checkFailed,
    restoreError: answers.restoreFailed,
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

/** The staged file is gone: said plainly, with the way to choose it again. */
const ENDED_WORDS: Record<PreviewEnd, string> = {
  forgot:
    'This preview is over. Forgetting something removes every archive file waiting to be restored, so choose the file again.',
  gone: 'This preview is over. Theorem keeps a chosen file for only 10 minutes, so choose it again.',
}

function PreviewEnded({
  why,
  locked,
  onChoose,
}: {
  why: PreviewEnd
  /** The file input is off while the refused restore is still settling. */
  locked: boolean
  onChoose: () => void
}) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      <p role="alert" className="text-ochre-ink">
        {ENDED_WORDS[why]}
      </p>
      <Button size="xs" variant="outline" disabled={locked} onClick={onChoose}>
        Choose the file again
      </Button>
    </div>
  )
}

export function RestoreArchiveSection() {
  const restore = useRestore()
  const section = useRef<HTMLDivElement>(null)
  const chooseAgain = () => {
    const input = section.current?.querySelector<HTMLInputElement>(
      'input[type="file"]',
    )
    if (!input) return
    // Cleared, so choosing the same file is a change.
    input.value = ''
    input.click()
  }
  return (
    <div
      ref={section}
      className="flex flex-col gap-2 border-t border-separator pt-3"
    >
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
      {restore.ended && (
        <PreviewEnded
          why={restore.ended}
          locked={restore.restoring}
          onChoose={chooseAgain}
        />
      )}
      {Boolean(restore.checkError) && (
        <ArchiveFailure error={restore.checkError} />
      )}
      {Boolean(restore.restoreError) && !restore.ended && (
        <RestoreFailure error={restore.restoreError} />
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

/** `3 claims, 1 source revision`, leaving out what there is none of. */
const countWords = (counts: Record<string, number>) =>
  Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([kind, n]) =>
      counted(n, kind.replaceAll('_', ' ').replace(/s$/, '')),
    )
    .join(', ')

/** Whose accounts the file holds, and how many of each thing. */
function InTheFile({ preview }: { preview: ArchivePreviewResponse }) {
  const { accounts } = preview
  if (accounts?.length)
    return (
      <div className="text-ink-muted">
        <p>
          {accounts.length === 1
            ? 'Account in the file that becomes yours:'
            : 'Accounts in the file that become yours:'}
        </p>
        <ul>
          {accounts.map((account) => (
            <li key={account.id}>
              <span className="text-ink">{account.label}</span>
              {`: ${countWords(account.counts)}`}
            </li>
          ))}
        </ul>
      </div>
    )
  // A server that names no account: say how many, never their keys.
  const unnamed = Object.keys(preview.principalRemap).length
  return (
    <>
      {unnamed > 0 && (
        <p className="text-ink-muted">
          {counted(unnamed, 'account')} in the file{' '}
          {unnamed === 1 ? 'becomes' : 'become'} yours.
        </p>
      )}
      <p className="text-ink-muted">In the file: {countWords(preview.counts)}</p>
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
