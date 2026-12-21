// SOURCING: NotePanel (the note's own page in Editor.js) for a document of the Theorem vault, PanelSurface
// (`kind="shell"`) over WorkspaceRuntime for `edamame <absolute path>[#<heading slug>]`, the launch and
// session rules of ./edamame and ./edamame-session, the desktop host's openNativeEditor
// (lib/handlers/actions `hostActions`), and NoteExcerpt for read-only previews and canvas file cards.
//
// A document of the Theorem vault is a page and is edited as one: there is no Markdown file to write. A
// real `.md` file in a folder on this machine is edited in a terminal with edamame, which saves on Ctrl-S;
// when that cannot be, this says why and offers the native editor, a read-only preview, download and copy,
// and never a Markdown writer of its own.
import { basename, extname } from 'pathe'
import { useEffect, useState } from 'react'
import { EDIT_ZOOM } from '@/components/canvas/zoom'
import { NoteExcerpt } from '@/components/notes/note-excerpt'
import { NotePanel } from '@/components/notes/note-panel'
import { useActiveProject } from '@/components/shell/projects'
import { Button } from '@/components/ui/button'
import { PanelSurface } from '@/components/workbench/panel-surface'
import {
  absolutePath,
  hostActions,
  openFileAt,
  revealDone,
  useRevealRequest,
} from '@/lib/handlers/actions'
import { useTextFile } from '@/lib/handlers/file-sync'
import type { TextFile } from '@/lib/handlers/file-sync'
import type { FileCardProps, FileViewProps } from '@/lib/handlers/types'
import { useWorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import type {
  WorkspaceAccessError,
  WorkspaceRuntime,
} from '@/lib/workbench/workspace-runtime'
import {
  FileMessage,
  FileStatusBar,
  TheoremEntryBar,
  TheoremEntryNotice,
  textFileMessage,
} from '../file-status'
import { INSTALL_LINES, anchorFor, endingMessage } from './edamame'
import { sessionKey, useEdamameSession } from './edamame-session'
import { readProperties, splitFrontmatter } from './frontmatter'
import { StructuredBlocksEditor } from './structured-blocks'

const titleOf = (path: string) => basename(path, extname(path))

function downloadMarkdownSource(filename: string, source: string) {
  const blob = new Blob([source], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  queueMicrotask(() => URL.revokeObjectURL(url))
}

function ReadOnlyFrontmatter({ yaml }: { yaml: string }) {
  const properties = readProperties(yaml)
  if (!properties) return null
  const entries = Object.entries(properties)
  if (entries.length === 0) return null
  return (
    <dl
      data-markdown-frontmatter="readonly"
      className="grid shrink-0 grid-cols-[auto_1fr] gap-x-4 gap-y-1 border-b border-separator px-4 py-3 text-xs"
    >
      {entries.map(([key, value]) => (
        <div key={key} className="contents">
          <dt className="font-mono text-ink-faint">{key}</dt>
          <dd className="truncate text-ink-muted">
            {Array.isArray(value) ? value.join(', ') : String(value)}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** What the file's text shows read-only: its properties, then the body. */
function ReadOnlyPreview({ text }: { text: TextFile }) {
  const issue = textFileMessage(text)
  if (issue !== null || text.text === undefined)
    return <FileMessage>{issue}</FileMessage>
  const { head, yaml, body } = splitFrontmatter(text.text)
  return (
    <div
      data-markdown-preview="readonly"
      className="min-h-0 flex-1 overflow-y-auto"
    >
      {head !== '' && <ReadOnlyFrontmatter yaml={yaml} />}
      <NoteExcerpt markdown={body} className="p-4" />
    </div>
  )
}

export function MarkdownPanel(file: FileViewProps) {
  return (
    <MarkdownPanelInner
      key={`${file.client.workspace.id}:${file.path}`}
      {...file}
    />
  )
}

/** The Theorem vault is not a folder on this machine: its entries are documents, never files to edit in a terminal. */
const inVault = (file: FileViewProps) =>
  Boolean(file.client.theorem) || Boolean(file.entry.theorem)

function MarkdownPanelInner(file: FileViewProps) {
  return inVault(file) ? (
    <VaultMarkdown file={file} />
  ) : (
    <FolderMarkdown file={file} />
  )
}

/**
 * A Markdown entry of the Theorem vault. A document is the note's own page; a file the vault keeps has none (see VaultFile).
 */
function VaultMarkdown({ file }: { file: FileViewProps }) {
  const documentId = file.entry.theorem?.documentId
  if (documentId === undefined) return <VaultFile file={file} />
  return (
    <div
      data-markdown-surface="vault-page"
      className="flex h-full min-h-0 flex-col"
    >
      <NotePanel
        documentId={documentId}
        chrome="page"
        readOnlyNotice={<TheoremEntryNotice file={file} />}
        className="min-h-0 flex-1"
      />
    </div>
  )
}

/**
 * A vault entry that is a file and not a document. Where Theorem lets it be written it is edited as blocks
 * and saved as the same file, each block the person did not touch as it was written; where it does not (a
 * plan, an agent's file) it is shown as text.
 */
function VaultFile({ file }: { file: FileViewProps }) {
  const text = useTextFile(file)
  const issue = textFileMessage(text)
  return (
    <div
      data-markdown-surface={text.readOnly ? 'vault-preview' : 'vault-file'}
      className="flex h-full min-h-0 flex-col"
    >
      <FileStatusBar file={text} />
      <TheoremEntryBar file={file} />
      {text.readOnly || issue !== null || text.text === undefined ? (
        <ReadOnlyPreview text={text} />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <StructuredBlocksEditor
            key={`${file.client.workspace.id}:${file.path}`}
            body={text.text}
            onBody={text.setText}
            className="p-4"
          />
        </div>
      )}
    </div>
  )
}

/** Whether a terminal can be opened now, and if not, why not and whether it will be. */
export type TerminalGate =
  | { readonly kind: 'ready' }
  | { readonly kind: 'waiting' }
  | { readonly kind: 'blocked'; readonly message: string }

/** The decision, from what the runtime hook said. */
export function terminalGate(input: {
  hasProject: boolean
  loading: boolean
  access: WorkspaceAccessError | undefined
  hasRuntime: boolean
}): TerminalGate {
  if (input.hasRuntime) return { kind: 'ready' }
  if (!input.hasProject)
    return {
      kind: 'blocked',
      message:
        'No project is open, so there is no terminal to edit this file in.',
    }
  if (input.loading) return { kind: 'waiting' }
  if (input.access?.code === 'signed_out')
    return {
      kind: 'blocked',
      message: 'You are signed out. Sign in again to open a terminal.',
    }
  if (input.access?.code === 'forbidden')
    return {
      kind: 'blocked',
      message: 'This account is not allowed to open a terminal in this project.',
    }
  return {
    kind: 'blocked',
    message: 'The terminal for this project could not be opened.',
  }
}

/**
 * The heading a link asked this file to open at, kept after the request is taken: the launch reads it
 * when edamame starts, which may be after the request is done.
 */
function useRevealedSubpath(file: FileViewProps): string | undefined {
  const reveal = useRevealRequest((s) =>
    s.request &&
    s.request.workspaceId === file.client.workspace.id &&
    s.request.path === file.path
      ? s.request.subpath
      : undefined,
  )
  const [subpath, setSubpath] = useState<string | undefined>(reveal)
  if (reveal !== undefined && reveal !== subpath) setSubpath(reveal)
  useEffect(() => {
    if (reveal !== undefined) revealDone()
  }, [reveal])
  return subpath
}

/** A `.md` file in a folder on this machine. */
function FolderMarkdown({ file }: { file: FileViewProps }) {
  const { project } = useActiveProject()
  const { runtime, access, loading } = useWorkspaceRuntime(project?.projectId)
  const text = useTextFile(file)
  const subpath = useRevealedSubpath(file)

  const gate = terminalGate({
    hasProject: project !== undefined,
    loading,
    access,
    hasRuntime: runtime !== undefined,
  })
  if (gate.kind === 'blocked')
    return <Recovery file={file} text={text} notice={gate.message} />
  const issue = textFileMessage(text)
  if (gate.kind === 'waiting' || issue !== null || runtime === undefined)
    return <FileMessage>{issue ?? 'Opening the terminal…'}</FileMessage>
  if (text.hash === undefined || text.text === undefined)
    return <FileMessage>Reading…</FileMessage>
  return (
    <EdamameView
      file={file}
      runtime={runtime}
      text={text}
      hash={text.hash}
      source={text.text}
      subpath={subpath}
    />
  )
}

/** The file open in edamame, or what became of it. */
function EdamameView({
  file,
  runtime,
  text,
  hash,
  source,
  subpath,
}: {
  file: FileViewProps
  runtime: WorkspaceRuntime
  text: TextFile
  hash: string
  source: string
  subpath: string | undefined
}) {
  const path = absolutePath(file)
  const name = basename(file.path)
  const [attempt, setAttempt] = useState(0)
  const anchor = anchorFor(source, file.path, subpath)
  const state = useEdamameSession(
    runtime,
    {
      path,
      sha256: hash,
      ...(anchor === undefined ? {} : { anchor }),
      name: `edamame ${name}`,
    },
    attempt,
  )
  const again = (label: string) => ({
    label,
    run: () => setAttempt((count) => count + 1),
  })
  switch (state.status) {
    case 'opening':
      return <FileMessage>Opening in edamame…</FileMessage>
    case 'failed':
      return (
        <Recovery
          file={file}
          text={text}
          notice={state.reason}
          alert
          retry={again('Retry in terminal')}
        />
      )
    case 'ended':
      return (
        <Recovery
          file={file}
          text={text}
          notice={endingMessage(state.ending, name)}
          alert={state.ending.kind !== 'exited'}
          install={state.ending.kind === 'not-installed'}
          retry={again('Reopen in edamame')}
        />
      )
    case 'running':
      return (
        <div
          data-markdown-surface="edamame"
          data-edamame-target={path}
          className="flex h-full min-h-0 flex-col"
        >
          <div className="flex h-9 shrink-0 items-center gap-2 border-b border-separator px-3">
            <span className="me-auto truncate font-mono text-xs text-ink-muted">
              edamame {path}
            </span>
            {/* The file changes only when it is saved, and edamame saves on Ctrl-S. */}
            <span className="shrink-0 text-xs text-ink-faint">Ctrl-S saves</span>
            <NativeEditorButton file={file} />
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-term">
            <PanelSurface
              kind="shell"
              runtime={runtime}
              continuityKey={sessionKey(runtime, path)}
              initialStateJson={JSON.stringify({
                v: 1,
                session: state.session,
                workspace: runtime.workspaceId,
                backend: state.backend,
              })}
              label={`edamame ${name}`}
              shown
              focusOnMount
            />
          </div>
        </div>
      )
  }
}

function NativeEditorButton({ file }: { file: FileViewProps }) {
  const host = hostActions(file)
  if (host === null) return null
  return (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      onClick={() => void host.openInNativeEditor()}
    >
      Open in native editor
    </Button>
  )
}

/**
 * Why the file is not open in edamame, with what can still be done: try again, open it in the desktop's
 * own editor, download or copy it, and read it here without editing.
 */
function Recovery({
  file,
  text,
  notice,
  alert = false,
  install = false,
  retry,
}: {
  file: FileViewProps
  text: TextFile
  notice: string
  alert?: boolean
  install?: boolean
  retry?: { label: string; run: () => void }
}) {
  const [copied, setCopied] = useState(false)
  return (
    <div
      data-markdown-surface="terminal-recovery"
      className="flex h-full min-h-0 flex-col"
    >
      <div
        role={alert ? 'alert' : 'status'}
        className="flex shrink-0 flex-wrap items-center gap-3 border-b border-separator bg-surface-neutral px-4 py-3 text-xs"
      >
        <div className="min-w-48 flex-1">
          <p className="font-medium text-ink">Markdown source is edited in edamame</p>
          <p className="break-words text-ink-muted">{notice}</p>
          {install && (
            <ul className="mt-1 font-mono text-ink-muted">
              {INSTALL_LINES.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {retry && (
            <Button type="button" variant="outline" size="sm" onClick={retry.run}>
              {retry.label}
            </Button>
          )}
          <NativeEditorButton file={file} />
          {text.text !== undefined && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  downloadMarkdownSource(basename(file.path), text.text ?? '')
                }
              >
                Download
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(text.text ?? '')
                    .then(() => setCopied(true))
                    .catch(() => {
                      // Clipboard write can be refused in non-secure contexts; Download remains available.
                    })
                }}
              >
                {copied ? 'Copied' : 'Copy source'}
              </Button>
            </>
          )}
        </div>
      </div>
      <ReadOnlyPreview text={text} />
    </div>
  )
}

/**
 * A `.md` file card on a workspace `.canvas`: read-only formatted preview with an explicit
 * button to open the source file in the terminal (`edamame`) when zoomed in — never a
 * silent React CodeMirror Markdown writer.
 */
export function MarkdownCard({ zoom, ...file }: FileCardProps) {
  const text = useTextFile(file)
  const message = textFileMessage(text)
  if (message !== null || text.text === undefined)
    return <FileMessage className="text-xs">{message}</FileMessage>

  const { body } = splitFrontmatter(text.text)
  return (
    <div
      data-markdown-card="preview"
      className="flex h-full min-h-0 flex-col gap-1 overflow-hidden p-3"
    >
      <div className="flex shrink-0 items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
          {titleOf(file.path)}
        </span>
        {zoom >= EDIT_ZOOM && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="nodrag shrink-0"
            onClick={() => openFileAt({ client: file.client, path: file.path })}
          >
            Edit in terminal
          </Button>
        )}
      </div>
      <NoteExcerpt
        markdown={body}
        className="min-h-0 flex-1 overflow-hidden text-ink-muted"
      />
    </div>
  )
}
