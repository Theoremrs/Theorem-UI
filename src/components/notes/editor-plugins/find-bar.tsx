// SOURCING: prosemirror-search through ./find (highlights, next, previous, replace, replace all), ui/input and ui/button; the bar is what the plugin does not draw
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useEditorView } from './editor-views'
import { countMatches, find, queryOf, setQuery, useFindBar } from './find'

/** Find, and replace, in the note of pane `paneId`; shown while its find command has it open. */
export function FindBar({ paneId }: { paneId: string }) {
  const shown = useFindBar((s) => s.paneId === paneId)
  const withReplace = useFindBar((s) => s.replace)
  const view = useEditorView(paneId)
  const [search, setSearch] = useState('')
  const [replace, setReplace] = useState('')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [regexp, setRegexp] = useState(false)
  const query = queryOf(search, replace, { caseSensitive, regexp })

  // The matches show as the query is typed, and clear when the bar goes.
  useEffect(() => {
    if (!view) return
    setQuery(view, shown ? query : queryOf('', '', { caseSensitive, regexp }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `query` is built from these
  }, [view, shown, search, replace, caseSensitive, regexp])

  if (!shown || !view) return null
  const close = () => {
    useFindBar.getState().hide()
    view.focus()
  }
  return (
    <div
      role="search"
      className="absolute end-3 top-12 z-10 flex flex-col gap-1 rounded-lg border bg-popover p-1.5 shadow-lg"
      onKeyDown={(event) => {
        if (event.key === 'Escape') close()
      }}
    >
      <div className="flex items-center gap-1">
        <Input
          autoFocus
          aria-label="Find"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter')
              event.shiftKey ? find.previous(view) : find.next(view)
          }}
          className="h-7 w-44"
        />
        <span
          aria-live="polite"
          className="w-8 text-center text-xs text-ink-muted"
        >
          {search ? countMatches(view.state, query) : ''}
        </span>
        <Button
          variant="ghost"
          size="xs"
          aria-label="Previous match"
          onClick={() => find.previous(view)}
        >
          ↑
        </Button>
        <Button
          variant="ghost"
          size="xs"
          aria-label="Next match"
          onClick={() => find.next(view)}
        >
          ↓
        </Button>
        <Button
          variant={caseSensitive ? 'secondary' : 'ghost'}
          size="xs"
          aria-label="Match case"
          aria-pressed={caseSensitive}
          onClick={() => setCaseSensitive(!caseSensitive)}
        >
          Aa
        </Button>
        <Button
          variant={regexp ? 'secondary' : 'ghost'}
          size="xs"
          aria-label="Regular expression"
          aria-pressed={regexp}
          onClick={() => setRegexp(!regexp)}
        >
          .*
        </Button>
        <Button
          variant="ghost"
          size="xs"
          aria-label="Close find"
          onClick={close}
        >
          ×
        </Button>
      </div>
      {withReplace && (
        <div className="flex items-center gap-1">
          <Input
            aria-label="Replace with"
            value={replace}
            onChange={(event) => setReplace(event.target.value)}
            className="h-7 w-44"
          />
          <Button
            variant="outline"
            size="xs"
            onClick={() => find.replaceOne(view)}
          >
            Replace
          </Button>
          <Button
            variant="outline"
            size="xs"
            onClick={() => find.replaceAll(view)}
          >
            Replace all
          </Button>
        </div>
      )}
    </div>
  )
}
