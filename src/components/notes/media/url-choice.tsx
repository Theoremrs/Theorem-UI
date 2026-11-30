// SOURCING: lib/theorem/notes-index/media (the Weblink object), @tanstack/react-query for the request, and media-paste's store (which URL was just pasted, and in which editor).
import { useMutation } from '@tanstack/react-query'
import { useEffect } from 'react'
import { createWeblinkObject } from '@/lib/theorem/notes-index/media'
import { embedNode, useMediaPaste } from './media-paste'

/**
 * Beside a pasted URL: keep the link, or make a Weblink object. Mounted once
 * with the editor; it shows only while a pasted URL awaits its choice.
 */
export function UrlChoice() {
  const { choice, failure } = useMediaPaste()
  const weblink = useMutation({
    mutationFn: createWeblinkObject,
    onSuccess: (object) => {
      const current = useMediaPaste.getState().choice
      if (!current) return
      const { view, url, to } = current
      const node = embedNode(view, object)
      // The link's text stands where it was pasted; the embed replaces it.
      const from = to - url.length
      const stands = view.state.doc.textBetween(from, to) === url
      const tr = view.state.tr
      if (stands) tr.replaceWith(from, to, node)
      else tr.replaceSelectionWith(node)
      view.dispatch(tr)
      useMediaPaste.setState({ choice: undefined })
    },
    onError: (error) => useMediaPaste.setState({ failure: error.message }),
  })
  useEffect(() => {
    if (!choice) return
    const dismiss = () => useMediaPaste.setState({ choice: undefined })
    // Typing on, or leaving the page, keeps the link.
    const view = choice.view
    view.dom.addEventListener('keydown', dismiss, { once: true })
    return () => view.dom.removeEventListener('keydown', dismiss)
  }, [choice])
  if (!choice && !failure) return null
  const at = choice && choice.view.coordsAtPos(choice.to)
  return (
    <div
      role="group"
      aria-label="Pasted link"
      data-url-choice=""
      className="fixed z-50 flex items-center gap-1 rounded-md border border-separator bg-white p-1 text-xs shadow dark:bg-neutral-900"
      style={{ left: at?.left ?? 16, top: (at?.bottom ?? 16) + 4 }}
    >
      {choice && (
        <>
          <button
            type="button"
            className="rounded px-2 py-1"
            onClick={() => useMediaPaste.setState({ choice: undefined })}
          >
            Link
          </button>
          <button
            type="button"
            className="rounded px-2 py-1"
            disabled={weblink.isPending}
            onClick={() => weblink.mutate(choice.url)}
          >
            Weblink
          </button>
        </>
      )}
      {failure && (
        <span role="alert" className="px-2 text-red-600">
          {failure}
        </span>
      )}
    </div>
  )
}
