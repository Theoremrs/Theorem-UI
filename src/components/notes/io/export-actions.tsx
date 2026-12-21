// SOURCING: ui/button, the Markdown export route in lib/theorem/notes-index/io, context-actions registry (registerContextAction) for the per-note action, the vault's tree (workspaceClient over getTheoremVault) read through buildPathIndex for a note's Files path
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { registerContextAction } from '@/components/context-actions/context-actions'
import {
  downloadMarkdownExport,
  useMarkdownExport,
} from '@/lib/theorem/notes-index/io'
import type { ExportScope } from '@/lib/theorem/notes-index/io'
import { buildPathIndex } from '@/lib/theorem/notes-index/paths'
import { getTheoremVault } from '@/lib/workspace/theorem-client'
import { workspaceClient } from '@/lib/workspace/workspaces'

/** Where a note the vault's tree does not list yet would be filed: its title at the top. */
export const notePath = (title: string) =>
  `${title.trim() || 'Untitled note'}.md`

/** The note's Files path (`<folder>/<title>.md`), read from the vault's tree, so an export keeps its folder. */
export async function noteFilesPath(documentId: string, title: string) {
  const vault = await getTheoremVault()
  if (typeof vault === 'string') return notePath(title)
  const tree = await workspaceClient(vault).tree()
  return (
    buildPathIndex(tree).byDocument.get(documentId)?.path ?? notePath(title)
  )
}

/** Export as Markdown for one note, a selection (paths) or everything. */
export function ExportMarkdownButton({
  scope,
  scopeError,
  label = 'Export as Markdown',
  filename,
}: {
  /** What to export; off until it is known. */
  scope: ExportScope | undefined
  /** Why it could not be worked out. */
  scopeError?: Error | null
  label?: string
  filename?: string
}) {
  const exporting = useMarkdownExport()
  const error = exporting.error ?? scopeError
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        disabled={!scope || exporting.isPending}
        onClick={() => scope && exporting.mutate({ scope, filename })}
      >
        <Download aria-hidden="true" />
        {label}
      </Button>
      {error && (
        <span role="alert" className="truncate text-xs text-error-ink">
          {describeError(error, 'document')}
        </span>
      )}
    </>
  )
}

/** Right-click on a note: Export as Markdown. Returns its uninstall. */
export const installExportContextAction = () =>
  registerContextAction({
    id: 'notes.export-markdown',
    group: 'edit',
    label: 'Export as Markdown',
    icon: Download,
    order: 93,
    applies: (target) => target.sources.length === 1,
    run: async ({ target }) => {
      const [source] = target.sources
      if (!source) return
      return downloadMarkdownExport(
        { paths: [await noteFilesPath(source.documentId, source.title)] },
        `${source.title.trim() || 'note'}.zip`,
      )
    },
  })
