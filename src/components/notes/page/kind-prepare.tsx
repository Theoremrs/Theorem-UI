// SOURCING: the platform file input (its `change` and `cancel` events), the project's uploads route
// (`uploadFile`, then `retainUpload` so the image outlives the upload's retention), the link prompt the
// Notes pickers already show (`LinkPrompt`), and the active project (`useActiveProject`).
//
// A block of an authored Notes kind exists only with its required attributes (an image's or a file's
// upload, an embed's or a bookmark's address), so they are asked for before the page owner inserts it.

import { useState } from 'react'
import { useActiveProject } from '@/components/shell/projects'
import { describeError } from '@/lib/theorem/client'
import { uploadFile } from '@/lib/theorem/imports'
import { MEDIA_ACCEPT, retainUpload } from '@/lib/theorem/uploads'
import { LinkPrompt } from '../kinds/pickers'
import { NEW_TABLE } from './kind-views'

/** What an insert of `kind` needs before it is made. */
export type Prepared =
  | { readonly status: 'ready'; readonly attrs: Record<string, unknown> }
  | { readonly status: 'cancelled' }
  | { readonly status: 'failed'; readonly message: string }

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'

/** One file the person picks, or null when they close the picker. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.hidden = true
    const done = (file: File | null) => {
      input.remove()
      resolve(file)
    }
    input.addEventListener('change', () => done(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => done(null), { once: true })
    document.body.append(input)
    input.click()
  })
}

export function useKindPrepare(deps?: {
  pickFile?: (accept: string) => Promise<File | null>
  upload?: (projectId: string, file: File) => Promise<string>
}) {
  const { project } = useActiveProject()
  const [uploading, setUploading] = useState<string>()
  const [asking, setAsking] = useState<((url: string | null) => void) | null>(null)

  const upload =
    deps?.upload ??
    (async (id: string, file: File) => {
      const { uploadId } = await uploadFile(id, file)
      await retainUpload(uploadId)
      return uploadId
    })

  /** The attributes a new block of `kind` starts with; `data` is what its block type carries. */
  const prepare = async (
    kind: string,
    data: Readonly<Record<string, unknown>> | undefined,
  ): Promise<Prepared> => {
    if (kind === 'image' || kind === 'attachment') {
      const image = kind === 'image'
      const file = await (deps?.pickFile ?? pickFile)(
        image ? IMAGE_ACCEPT : MEDIA_ACCEPT,
      )
      if (file === null) return { status: 'cancelled' }
      const id = project?.projectId
      if (id === undefined) return { status: 'failed', message: `Pick a project before adding ${image ? 'images' : 'files'}.` }
      setUploading(file.name)
      try {
        const upload_id = await upload(id, file)
        // The size and type are the server's to fill in: only the name is written with the file.
        return { status: 'ready', attrs: image ? { upload_id } : { upload_id, name: file.name } }
      } catch (cause) {
        return { status: 'failed', message: `${file.name}: ${describeError(cause)}` }
      } finally {
        setUploading(undefined)
      }
    }
    if (kind === 'embed' || kind === 'bookmark') {
      const url = await new Promise<string | null>((resolve) => setAsking(() => resolve))
      setAsking(null)
      return url === null ? { status: 'cancelled' } : { status: 'ready', attrs: { url } }
    }
    if (kind === 'table') return { status: 'ready', attrs: { ...NEW_TABLE, ...data } }
    return { status: 'ready', attrs: { ...data } }
  }

  return {
    prepare,
    uploading,
    element: (
      <LinkPrompt
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) asking?.(null)
        }}
        onPick={(url) => asking?.(url)}
      />
    ),
  }
}
