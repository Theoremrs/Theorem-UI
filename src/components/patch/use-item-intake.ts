// SOURCING: lib/patch/assets (the one uploader) and lib/patch/kinds. How things a
// person gives a node become items: files are uploaded, an address becomes a
// reference, anything else is text. Shared by the input surface and by any other
// parameter that holds items.
import { isCadFile, partItemFrom } from '@/lib/patch/part-item'
import { useEffect, useRef, useState } from 'react'
import type { ClipboardEvent, DragEvent } from 'react'
import { upload } from '@/lib/patch/assets'
import { kindForUrl, looksLikeUrl } from '@/lib/patch/kinds'
import type { Item } from '@/lib/patch/types'

/** Typed or pasted text as an item: an address becomes a reference to it. */
export function itemForText(text: string): Item | undefined {
  const trimmed = text.trim()
  if (!trimmed) return undefined
  return looksLikeUrl(trimmed)
    ? { kind: kindForUrl(trimmed), body: { at: 'ref', uri: trimmed } }
    : { kind: 'text/plain', body: { at: 'inline', value: text } }
}

export function useItemIntake(
  items: Array<Item>,
  onChange: (next: Array<Item>) => void,
) {
  const [busy, setBusy] = useState(0)
  const [problem, setProblem] = useState<string>()
  const [over, setOver] = useState(false)
  // Uploads finish later than the edit that started them: always add to the latest list.
  const latest = useRef(items)
  useEffect(() => {
    latest.current = items
  }, [items])

  const add = (more: Array<Item>) => {
    if (more.length === 0) return
    latest.current = [...latest.current, ...more]
    onChange(latest.current)
  }

  const addText = (text: string) => {
    const item = itemForText(text)
    if (item) add([item])
  }

  const addFiles = async (files: ReadonlyArray<File>) => {
    if (files.length === 0) return
    setProblem(undefined)
    setBusy((count) => count + files.length)
    for (const file of files) {
      try {
        add([isCadFile(file.name) ? await partItemFrom(file) : await upload(file)])
      } catch (error) {
        setProblem(
          error instanceof Error ? error.message : `Could not add ${file.name}`,
        )
      } finally {
        setBusy((count) => count - 1)
      }
    }
  }

  const replace = (index: number, item: Item | undefined) => {
    const next = latest.current.flatMap((existing, at) =>
      at === index ? (item ? [item] : []) : [existing],
    )
    latest.current = next
    onChange(next)
  }

  const dropHandlers = {
    onDragOver: (event: DragEvent) => {
      event.preventDefault()
      event.stopPropagation()
      setOver(true)
    },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      event.stopPropagation()
      setOver(false)
      const files = [...event.dataTransfer.files]
      if (files.length) return void addFiles(files)
      addText(
        event.dataTransfer.getData('text/uri-list') ||
          event.dataTransfer.getData('text/plain'),
      )
    },
  }

  /** Files and addresses pasted into a text field become items; plain text stays text. */
  const onPaste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files]
    if (files.length) {
      event.preventDefault()
      return void addFiles(files)
    }
    const text = event.clipboardData.getData('text/plain')
    if (looksLikeUrl(text)) {
      event.preventDefault()
      addText(text)
    }
  }

  return {
    add,
    addText,
    addFiles,
    replace,
    busy,
    problem,
    over,
    dropHandlers,
    onPaste,
  }
}
