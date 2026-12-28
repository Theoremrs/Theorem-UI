// SOURCING: ui/input and ui/button, the platform's date, datetime-local, number and checkbox inputs (labelled and keyboard complete, as views/controls does for the filter builder), the Markdown handler's splitFrontmatter and readProperties (the note's YAML head), the vault's property catalog for each name's type (lib/theorem/notes-index/properties), useNote's cache entry for the Markdown. Hand-rolled controls for list, tags, aliases and link: they are Obsidian's frontmatter types, which the register's FieldKinds (and so records/fields FieldEditor) do not model. NP-PROP-01, NP-PROP-02
import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  readProperties,
  splitFrontmatter,
} from '@/components/handlers/markdown/frontmatter'
import { Icon } from '@/components/icons'
import { Pick } from '@/components/objects/views/controls'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useNote } from '@/lib/theorem/notes'
import {
  PROPERTY_TYPES,
  controlText,
  editProperty,
  inferType,
  useCatalog,
  useSetCatalogType,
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
 * the control its type calls for. A change rewrites that key of the head and
 * leaves the body, and the rest of the head, as they were.
 */
export function NoteProperties({ documentId }: { documentId: string }) {
  const client = useQueryClient()
  const note = useNote(documentId)
  const retype = useSetCatalogType()
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [type, setType] = useState<PropertyType>('text')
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
  const add = () => {
    const key = name.trim()
    if (!key || key in values) return
    // The empty value of each type, so the row exists in the YAML at once.
    const empty = type === 'checkbox' ? false : type === 'number' ? 0 : ''
    editProperty(client, documentId, key, empty === '' ? null : empty)
    // A new name takes the type chosen for it across the vault; a plain value reads as text.
    if (type !== inferType(key, empty === '' ? null : empty))
      retype.mutate({ name: key, type })
    setName('')
    setAdding(false)
  }
  return (
    <section
      aria-label="Properties"
      data-note-properties=""
      className="notes-page-aside flex flex-col gap-1"
    >
      {keys.map((key) => (
        <div key={key} className="flex items-center gap-2" data-property={key}>
          <span className="w-28 shrink-0 truncate text-xs text-ink-muted">
            {key}
          </span>
          {editable ? (
            <PropertyControl
              name={key}
              type={typeOf(key)}
              value={values[key]}
              onCommit={(next) => editProperty(client, documentId, key, next)}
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
              onClick={() => editProperty(client, documentId, key, undefined)}
            >
              <Icon.Close aria-hidden />
            </Button>
          )}
        </div>
      ))}
      {editable &&
        (adding ? (
          <form
            className="flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              add()
            }}
          >
            <Input
              autoFocus
              aria-label="Property name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="h-7 w-28"
            />
            <Pick
              label="Property type"
              value={type}
              onChange={(next) => setType(next as PropertyType)}
            >
              {PROPERTY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </Pick>
            <Button size="xs" type="submit" disabled={!name.trim()}>
              Add
            </Button>
          </form>
        ) : (
          <Button
            size="xs"
            variant="ghost"
            className="self-start"
            onClick={() => setAdding(true)}
          >
            <Icon.Add aria-hidden />
            Add property
          </Button>
        ))}
    </section>
  )
}
