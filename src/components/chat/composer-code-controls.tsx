import { languages } from '@codemirror/language-data'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxTrigger,
} from '@/components/coss/combobox'
import { CdfProfileScope } from '@/components/ui/cdf-profile-scope'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { codeLanguage } from './composer-code-mirror'

const choices = [
  ...new Map(
    languages.map((language) => [
      language.name,
      {
        name: language.name,
        terms: [language.name, ...language.alias, ...language.extensions].map(
          (term) => term.toLowerCase(),
        ),
      },
    ]),
  ).values(),
]

interface CodeControlsProps {
  word: string
  toolbar: HTMLElement
  readOnly: boolean
  onPick: (name: string) => void
  onReturn: () => void
  onCopy: () => void
}

/** Chrome for the mounted CodeMirror view. The draft owns the fence word. */
export function ComposerCodeControls({
  word,
  toolbar,
  readOnly,
  onPick,
  onReturn,
  onCopy,
}: CodeControlsProps) {
  const [query, setQuery] = useState('')
  const scope = toolbar.closest<HTMLElement>(
    '[data-cdf-workspace-id], [data-cdf-surface-family], [data-cdf-instance-id]',
  )?.dataset
  const items = useMemo(() => {
    const wanted = query.trim().toLowerCase()
    return choices
      .filter(({ terms }) => terms.some((term) => term.includes(wanted)))
      .slice(0, 50)
      .map(({ name }) => name)
  }, [query])
  return (
    <CdfProfileScope
      asContents
      enabled={scope !== undefined}
      {...(scope?.cdfWorkspaceId && { workspaceId: scope.cdfWorkspaceId })}
      {...(scope?.cdfSurfaceFamily && {
        surfaceFamily: scope.cdfSurfaceFamily,
      })}
      {...(scope?.cdfInstanceId && { instanceId: scope.cdfInstanceId })}
    >
      <Combobox<string>
        items={items}
        filter={null}
        autoHighlight
        value={codeLanguage(word)?.name ?? null}
        inputValue={query}
        onInputValueChange={setQuery}
        onOpenChange={(open, { reason }) => {
          if (open) setQuery('')
          else if (reason === 'escape-key' || reason === 'item-press')
            onReturn()
        }}
        onValueChange={(name) => {
          if (name !== null) onPick(name)
        }}
      >
        {createPortal(
          <ComboboxTrigger
            render={<Button type="button" variant="ghost" size="xs" />}
            className="language-button"
            disabled={readOnly}
            aria-label={`Code language: ${word || 'text'}`}
          >
            <span className="language-button__word">{word || 'Text'}</span>
            <Icon.ChevronDown className="size-3" aria-hidden="true" />
          </ComboboxTrigger>,
          toolbar,
        )}
        <ComboboxPopup
          align="start"
          className="language-picker w-56 max-w-[calc(100vw-2rem)]"
          finalFocus={false}
        >
          <div className="border-b border-separator p-1">
            <h2 className="px-2 py-1 text-xs font-medium text-ink-muted">
              Code language
            </h2>
            <ComboboxInput
              size="sm"
              showTrigger={false}
              className="search-input"
              placeholder="Search language"
              aria-label="Search language"
            />
          </div>
          <ComboboxEmpty>No matching languages</ComboboxEmpty>
          <ComboboxList
            className="language-list max-h-56"
            aria-label="Code language"
          >
            {(name: string) => (
              <ComboboxItem
                key={name}
                value={name}
                className="language-list-item"
              >
                {name}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
      {createPortal(
        <div className="tools-button-group">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="copy-button"
            aria-label="Copy code"
            onClick={onCopy}
          >
            <Icon.Copy className="size-3" aria-hidden="true" />
            Copy
          </Button>
        </div>,
        toolbar,
      )}
    </CdfProfileScope>
  )
}
