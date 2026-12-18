// SOURCING: harness code, not upstream source. Ledger row C04's attributed shell (DiffPanelShell.tsx) is drawn
// whole, embedded, with an empty header row; what upstream puts in it is DiffPanel.tsx at the same pin (blob
// fc048ce70dc52089a2f03e8b5ff30dd1bff4aa50), and only one file header of that is re-stated here:
//   - the collapse toggle is DiffFileCollapseToggle by class (Button size="icon-micro" variant="ghost"
//     className="-ms-0.5", aria-label Expand/Collapse <path>, aria-expanded, ChevronRight/ChevronDown size-4
//     text-muted-foreground/80) on the checkout's own ui/button.tsx, without its SharedTooltipTrigger;
//   - the row geometry is DiffPanelShell.tsx's own DiffFileHeaderSkeleton (h-8 gap-2 px-2 pr-3, a size-5 toggle
//     slot first, the stats pushed right with ml-auto), without the skeleton's file-icon slot;
//   - the stat is the checkout's own DiffStatLabel, aligned, as DiffPanel's renderHeaderMetadata draws it.
// The path span and the body lines stand in for what @pierre/diffs (AnnotatableCodeView) draws: they carry the
// fixture's text so the fold has something to hide, and nothing about them is gated beyond presence and order.
// The fold is the composition's own state, as upstream's is the panel's (collapsedDiffFileKeys), not a prop.
import { useState } from 'react'
import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react'
import { Button } from '~upstream/ui/button'
import { DiffStatLabel } from '~upstream/chat/DiffStatLabel'

const count = (lines, sign) => lines.filter((l) => l.startsWith(sign)).length

export default function compose({ DiffPanelShell }) {
  return function ReviewShell({ compare, files }) {
    const file = files.find((f) => f.path === compare)
    const [collapsed, setCollapsed] = useState(false)
    return (
      <div
        data-review-shell-case=""
        data-compare={compare}
        className="h-full w-full"
      >
        <DiffPanelShell mode="embedded" header={null}>
          <div className="min-h-0 flex-1 overflow-auto">
            <div data-diff-file={file.path}>
              <div className="flex h-8 items-center gap-2 px-2 pr-3">
                <Button
                  size="icon-micro"
                  variant="ghost"
                  className="-ms-0.5"
                  aria-label={
                    collapsed ? `Expand ${file.path}` : `Collapse ${file.path}`
                  }
                  aria-expanded={!collapsed}
                  onClick={(event) => {
                    event.stopPropagation()
                    setCollapsed((c) => !c)
                  }}
                >
                  {collapsed ? (
                    <ChevronRightIcon className="size-4 text-muted-foreground/80" />
                  ) : (
                    <ChevronDownIcon className="size-4 text-muted-foreground/80" />
                  )}
                </Button>
                <span className="min-w-0 truncate font-mono text-xs">
                  {file.path}
                </span>
                <div className="ml-auto flex shrink-0 items-center gap-2">
                  <DiffStatLabel
                    additions={count(file.lines, '+')}
                    deletions={count(file.lines, '-')}
                  />
                </div>
              </div>
              {!collapsed && (
                <div className="font-mono text-xs leading-5">
                  {file.lines.map((line, i) => (
                    <div key={i} className="whitespace-pre px-2">
                      {line}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </DiffPanelShell>
      </div>
    )
  }
}
