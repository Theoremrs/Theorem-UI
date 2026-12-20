// SOURCING: PanelSurface (`kind="shell"` for `edamame <path>` / `edamame <path>#<heading>` and
// `kind="document"` for the Rust/Ratzilla Terminal IDE buffer) over WorkspaceRuntime,
// StructuredBlocksEditor (Editor.js + Editorcn over an in-memory Automerge page) for Theorem-backed
// workspace documents, PropertiesEditor for YAML frontmatter on Theorem documents, and NoteExcerpt for
// read-only previews and canvas file cards.
//
// Real `.md` source files belong in the terminal IDE (`edamame`). When no terminal runtime is available or
// `edamame` cannot start, this surface shows an explicit retry/recovery view and read-only file access —
// never a silent React CodeMirror Markdown writer.
import { basename, extname } from 'pathe'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { EDIT_ZOOM } from '@/components/canvas/zoom'
import { NoteExcerpt } from '@/components/notes/note-excerpt'
import { useActiveProject } from '@/components/shell/projects'
import { Button } from '@/components/ui/button'
import { PanelSurface } from '@/components/workbench/panel-surface'
import { openFileAt, revealDone, useRevealRequest } from '@/lib/handlers/actions'
import { useTextFile } from '@/lib/handlers/file-sync'
import type { FileCardProps, FileViewProps } from '@/lib/handlers/types'
import { useWorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import type { WorkspaceRuntime } from '@/lib/workbench/workspace-runtime'
import {
  FileMessage,
  FileStatusBar,
  TheoremEntryBar,
  textFileMessage,
} from '../file-status'
import { readProperties, splitFrontmatter, writeProperty } from './frontmatter'
import { PropertiesEditor } from './properties'
import { StructuredBlocksEditor } from './structured-blocks'

const titleOf = (path: string) => basename(path, extname(path))

/**
 * Target argument passed to `edamame`: `notes.md`, or `notes.md#heading` when a
 * heading reveal subpath is requested (`#^block` anchors open the file itself).
 */
export function edamameTarget(path: string, subpath?: string): string {
  if (!subpath) return path
  const raw = subpath.replace(/^#/, '').trim()
  if (!raw || raw.startsWith('^')) return path
  return `${path}#${raw}`
}

export function edamameArgv(path: string, subpath?: string): [string, string] {
  return ['edamame', edamameTarget(path, subpath)]
}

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

function EdamameTerminalView({
  runtime,
  path,
  subpath,
  attempt,
  onFailure,
}: {
  runtime: WorkspaceRuntime
  path: string
  subpath?: string
  attempt: number
  onFailure: (reason: string) => void
}) {
  const target = edamameTarget(path, subpath)
  const targetKey = `${runtime.workspaceId}:${target}:${String(attempt)}`
  const [opened, setOpened] = useState<{
    key: string
    sessionId: string
    backend: 'native' | 'herdr'
  }>()
  const active = opened?.key === targetKey ? opened : undefined
  const failureRef = useRef(onFailure)
  useLayoutEffect(() => {
    failureRef.current = onFailure
  })

  useEffect(() => {
    let cancelled = false
    const key = `edamame:${targetKey}:${crypto.randomUUID()}`
    void runtime.terminalHost
      .open(
        {
          cols: 100,
          rows: 32,
          argv: ['edamame', target],
          name: `edamame ${basename(path)}`,
          operation_id: key,
        },
        key,
      )
      .then(
        (reply) => {
          if (cancelled) return
          if (!reply.session) {
            failureRef.current('Terminal did not return an edamame session.')
            return
          }
          setOpened({
            key: targetKey,
            sessionId: reply.session,
            backend: reply.backend === 'herdr' ? 'herdr' : 'native',
          })
        },
        (error: unknown) => {
          if (cancelled) return
          failureRef.current(
            error instanceof Error
              ? error.message
              : 'edamame could not be started in the terminal.',
          )
        },
      )
    return () => {
      cancelled = true
    }
  }, [runtime, path, target, targetKey])

  if (!active) {
    return <FileMessage>Opening in edamame…</FileMessage>
  }

  return (
    <div
      data-markdown-surface="edamame"
      data-edamame-target={target}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-term"
    >
      <PanelSurface
        kind="shell"
        runtime={runtime}
        continuityKey={`edamame:${runtime.workspaceId}:${target}`}
        initialStateJson={JSON.stringify({
          v: 1,
          session: active.sessionId,
          workspace: runtime.workspaceId,
          backend: active.backend,
        })}
        label={`edamame ${basename(path)}`}
        shown
        focusOnMount
      />
    </div>
  )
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

export function MarkdownPanel(file: FileViewProps) {
  return (
    <MarkdownPanelInner
      key={`${file.client.workspace.id}:${file.path}`}
      {...file}
    />
  )
}

function MarkdownPanelInner(file: FileViewProps) {
  const { project } = useActiveProject()
  const { runtime } = useWorkspaceRuntime(project?.projectId)
  const reveal = useRevealRequest((s) =>
    s.request &&
    s.request.workspaceId === file.client.workspace.id &&
    s.request.path === file.path
      ? s.request.subpath
      : undefined,
  )
  const [rememberedSubpath, setRememberedSubpath] = useState<
    string | undefined
  >(reveal)
  if (reveal !== undefined && reveal !== rememberedSubpath) {
    setRememberedSubpath(reveal)
  }
  const subpath = reveal ?? rememberedSubpath
  useEffect(() => {
    if (reveal !== undefined) {
      revealDone()
    }
  }, [reveal])

  const isTheoremDocument =
    Boolean(file.client.theorem) || Boolean(file.entry.theorem)
  const text = useTextFile(file)

  const hasTerminalRuntime =
    Boolean(runtime) && runtime?.workspaceId !== ''
  const [terminalView, setTerminalView] = useState<'edamame' | 'terminal-ide'>(
    'edamame',
  )
  const [attempt, setAttempt] = useState(0)
  const [launchFailure, setLaunchFailure] = useState<string>()
  const [copied, setCopied] = useState(false)

  // Theorem-backed workspace entries are structured documents, never raw `.md` files.
  if (isTheoremDocument) {
    const message = textFileMessage(text)
    if (message !== null || text.text === undefined) {
      return <FileMessage>{message}</FileMessage>
    }
    const { head, yaml, body } = splitFrontmatter(text.text)
    return (
      <div
        data-markdown-surface="structured-document"
        className="flex h-full min-h-0 flex-col"
      >
        <FileStatusBar file={text} />
        <TheoremEntryBar file={file} />
        <div className="min-h-0 flex-1 overflow-y-auto">
          <fieldset disabled={text.readOnly} className="contents">
            <PropertiesEditor
              properties={readProperties(yaml)}
              onChange={(key, value) =>
                text.setText(writeProperty({ head, yaml }, key, value) + body)
              }
            />
          </fieldset>
          <StructuredBlocksEditor
            key={`${file.client.workspace.id}:${file.path}`}
            body={body}
            readOnly={text.readOnly}
            onBody={(next) => text.setText(head + next)}
            className="p-4"
          />
        </div>
      </div>
    )
  }

  // Real `.md` source editing in the terminal (`edamame` or the Rust/Ratzilla Terminal IDE buffer).
  if (hasTerminalRuntime && runtime && terminalView === 'terminal-ide') {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-9 shrink-0 items-center gap-2 border-b border-separator px-3">
          <span className="me-auto truncate font-mono text-xs text-ink-muted">
            Terminal IDE: {file.path}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => {
              setLaunchFailure(undefined)
              setAttempt((value) => value + 1)
              setTerminalView('edamame')
            }}
          >
            Open in edamame
          </Button>
        </div>
        <div
          data-markdown-surface="terminal-ide"
          className="flex min-h-0 flex-1 flex-col overflow-hidden bg-term"
        >
          <PanelSurface
            kind="document"
            runtime={runtime}
            continuityKey={`markdown-terminal-ide:${runtime.workspaceId}:${file.path}`}
            initialStateJson={JSON.stringify({
              workspace: runtime.workspaceId,
              path: file.path,
            })}
            label={`Editor (${basename(file.path)})`}
            shown
            focusOnMount
          />
        </div>
      </div>
    )
  }

  if (hasTerminalRuntime && runtime && !launchFailure) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex h-9 shrink-0 items-center gap-2 border-b border-separator px-3">
          <span className="me-auto truncate font-mono text-xs text-ink-muted">
            edamame {edamameTarget(file.path, subpath)}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setTerminalView('terminal-ide')}
          >
            Open in Terminal IDE
          </Button>
        </div>
        <EdamameTerminalView
          runtime={runtime}
          path={file.path}
          subpath={subpath}
          attempt={attempt}
          onFailure={(reason) => setLaunchFailure(reason)}
        />
      </div>
    )
  }

  // Explicit terminal open/retry or recovery when terminal is unavailable or edamame failed:
  // preserves read-only file access, download, and copy without any silent React CodeMirror writer.
  const fileIssue = textFileMessage(text)
  const parsed =
    text.text !== undefined ? splitFrontmatter(text.text) : undefined

  return (
    <div
      data-markdown-surface="terminal-recovery"
      className="flex h-full min-h-0 flex-col"
    >
      <div
        role={launchFailure ? 'alert' : 'status'}
        className="flex shrink-0 flex-wrap items-center gap-3 border-b border-separator bg-surface-neutral px-4 py-3 text-xs"
      >
        <div className="min-w-48 flex-1">
          <p className="font-medium text-ink">
            {launchFailure
              ? 'Could not open Markdown source in edamame'
              : 'Terminal runtime is unavailable'}
          </p>
          <p className="break-words text-ink-muted">
            {launchFailure ??
              'Markdown (.md) source files edit in the terminal IDE (edamame). A read-only preview is shown below.'}
          </p>
        </div>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setLaunchFailure(undefined)
              setAttempt((value) => value + 1)
              setTerminalView('edamame')
            }}
          >
            Retry in terminal
          </Button>
          {hasTerminalRuntime && runtime ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setTerminalView('terminal-ide')}
            >
              Open in Terminal IDE
            </Button>
          ) : (
            <a
              href={`/code?path=${encodeURIComponent(file.path)}`}
              className="inline-flex h-8 items-center rounded-md border border-separator bg-raised px-3 text-xs font-medium text-ink hover:bg-hover"
            >
              Open in Terminal IDE
            </a>
          )}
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
      {fileIssue !== null || parsed === undefined ? (
        <FileMessage>{fileIssue}</FileMessage>
      ) : (
        <div
          data-markdown-preview="readonly"
          className="min-h-0 flex-1 overflow-y-auto"
        >
          {parsed.head !== '' && <ReadOnlyFrontmatter yaml={parsed.yaml} />}
          <NoteExcerpt markdown={parsed.body} className="p-4" />
        </div>
      )}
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
