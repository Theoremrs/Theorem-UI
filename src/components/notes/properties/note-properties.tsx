// SOURCING: ui/input and ui/button, the platform's date, datetime-local, number and checkbox inputs (labelled and keyboard complete, as views/controls does for the filter builder), the Markdown handler's splitFrontmatter and readProperties (the note's YAML head), the vault's property catalog for each name's type (lib/theorem/notes-index/properties), useNote's cache entry for the server's Markdown projection. Hand-rolled controls for list, tags, aliases and link: they are Obsidian's frontmatter types, which the register's FieldKinds (and so records/fields FieldEditor) do not model. NP-PROP-01, NP-PROP-02
import { useMemo, useState } from 'react'
import {
  readProperties,
  splitFrontmatter,
} from '@/components/handlers/markdown/frontmatter'
import { Icon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useNote } from '@/lib/theorem/notes'
import {
  controlText,
  PROPERTIES_ON_A_PAGE,
  inferType,
  useCatalog,
  valueOfControl,
} from '@/lib/theorem/notes-index/properties'
import type { PropertyType } from '@/lib/theorem/notes-index/properties'

/** One property's control, typed as the property is; every change commits at once. */
export function PropertyControl({
  name,
  type,
  value,
  onCommit,
}: {
  name: string
  type: PropertyType
  value: unknown
  onCommit: (value: unknown) => void
}) {
  if (type === 'checkbox')
    return (
      <input
        type="checkbox"
        aria-label={name}
        checked={value === true}
        onChange={(event) => onCommit(event.target.checked)}
        className="size-4 accent-(--color-focus)"
      />
    )
  const shown = controlText(type, value)
  const inputType =
    type === 'number'
      ? 'number'
      : type === 'date'
        ? 'date'
        : type === 'datetime'
          ? 'datetime-local'
          : 'text'
  // Dates, numbers and the rest commit when changed or left, so typing is never rewritten under the caret.
  return (
    <Input
      key={shown}
      aria-label={name}
      type={inputType}
      defaultValue={shown}
      placeholder={
        type === 'list' || type === 'tags' || type === 'aliases'
          ? 'a, b, c'
          : undefined
      }
      onBlur={(event) => {
        if (event.target.value !== shown)
          onCommit(valueOfControl(type, event.target.value))
      }}
      onChange={
        type === 'date' || type === 'datetime'
          ? (event) => onCommit(valueOfControl(type, event.target.value))
          : undefined
      }
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      className="h-7 min-w-0 flex-1"
    />
  )
}

/**
 * A note's properties above its body: each key of its YAML head as a row with
 * the control its type calls for. They are shown, but a page has no place yet
 * to keep them, so a change is refused in words and the control goes back to
 * the value it showed.
 */
export function NoteProperties({ documentId }: { documentId: string }) {
  const note = useNote(documentId)
  // A change cannot be saved on a page: say so, and draw the controls again from the stored values.
  const [refusals, setRefusals] = useState(0)
  const refuse = () => setRefusals((count) => count + 1)
  const markdown = note.data?.markdown
  const editable = note.data?.editable === true
  const values = useMemo(
    () =>
      markdown === undefined
        ? {}
        : (readProperties(splitFrontmatter(markdown).yaml) ?? {}),
    [markdown],
  )
  const keys = Object.keys(values)
  const catalog = useCatalog(keys.length > 0)
  const typeOf = (key: string): PropertyType =>
    catalog.data?.find((p) => p.name === key)?.type ??
    inferType(key, values[key])
  if (!note.data || (!keys.length && !editable)) return null
  return (
    <section
      aria-label="Properties"
      data-note-properties=""
      className="notes-page-aside flex flex-col gap-1"
    >
      {keys.map((key) => (
        <div
          key={`${key}:${refusals}`}
          className="flex items-center gap-2"
          data-property={key}
        >
          <span className="w-28 shrink-0 truncate text-xs text-ink-muted">
            {key}
          </span>
          {editable ? (
            <PropertyControl
              name={key}
              type={typeOf(key)}
              value={values[key]}
              onCommit={refuse}
            />
          ) : (
            <span className="min-w-0 flex-1 truncate text-sm">
              {controlText(typeOf(key), values[key])}
            </span>
          )}
          {editable && (
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Remove ${key}`}
              onClick={refuse}
            >
              <Icon.Close aria-hidden />
            </Button>
          )}
        </div>
      ))}
      {refusals > 0 && (
        <p role="status" data-properties-refusal="" className="text-xs text-ink-muted">
          {PROPERTIES_ON_A_PAGE}
        </p>
      )}
      {editable && (
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={refuse}
        >
          <Icon.Add aria-hidden />
          Add property
        </Button>
      )}
    </section>
  )
}
