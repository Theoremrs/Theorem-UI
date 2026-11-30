// SOURCING: ui/button, the Markdown export route in lib/theorem/notes-index/io, context-actions registry (registerContextAction) for the per-note action
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { registerContextAction } from '@/components/context-actions/context-actions'
import {
  downloadMarkdownExport,
  useMarkdownExport,
} from '@/lib/theorem/notes-index/io'
import type { ExportScope } from '@/lib/theorem/notes-index/io'

/** The vault path Theorem files a note under: its title in the vault's top folder. */
export const notePath = (title: string) =>
  `${title.trim() || 'Untitled note'}.md`

/** Export as Markdown for one note, a selection (paths) or everything. */
export function ExportMarkdownButton({
  scope,
  label = 'Export as Markdown',
  filename,
}: {
  scope: ExportScope
  label?: string
  filename?: string
}) {
  const exporting = useMarkdownExport()
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        disabled={exporting.isPending}
        onClick={() => exporting.mutate({ scope, filename })}
      >
        <Download aria-hidden="true" />
        {label}
      </Button>
      {exporting.error && (
        <span role="alert" className="truncate text-xs text-error-ink">
          {describeError(exporting.error, 'document')}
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
    order: 90,
    applies: (target) => target.sources.length === 1,
    run: ({ target }) => {
      const [source] = target.sources
      if (!source) return
      return downloadMarkdownExport(
        { paths: [notePath(source.title)] },
        `${source.title.trim() || 'note'}.zip`,
      )
    },
  })
