// SOURCING: the existing hosted App document (lib/blocks/hosted-app: the App's
// page with the bridge first) and the artifact runtime's digest, held as a blob
// URL a sandboxed BlockFrame loads. Factored out of app-revision-frame.tsx so a
// page without a signed-in session builds a pinned revision's page the same way.
import { useEffect, useRef, useState } from 'react'
import { digestBytes } from '@/lib/blocks/artifact-runtime'
import { hostedAppDocument } from '@/lib/blocks/hosted-app'
import { describeError } from '@/lib/theorem/client'

export type HostedPage = {
  /** The page's blob URL, once built. */
  src?: string
  /** The digest of the App's own source, not of the page built from it. */
  contentDigest?: string
  error?: string
}

/** What a page reports when its source is not the bytes it was told to expect. */
export const SOURCE_MISMATCH =
  'its source does not match the version that was published.'

/**
 * The frame document for `html`, as a blob URL kept alive while it is shown.
 * The previous URL is kept one build longer, so a frame swapping to the next
 * never loads a revoked address. With `expectedDigest`, the source's digest is
 * checked first and a mismatch builds nothing: bytes other than the ones
 * recorded never reach a frame.
 */
export function useHostedPage(
  html: string,
  expectedDigest?: string,
): HostedPage {
  const [page, setPage] = useState<HostedPage>({})
  const urls = useRef<Array<string>>([])
  useEffect(() => {
    let active = true
    type Built =
      | { mismatch: true; contentDigest: string }
      | { mismatch: false; contentDigest: string; document: string }
    void digestBytes(new TextEncoder().encode(html))
      .then(async (contentDigest): Promise<Built> => {
        if (expectedDigest !== undefined && contentDigest !== expectedDigest)
          return { mismatch: true, contentDigest }
        const document = await hostedAppDocument(html)
        return { mismatch: false, contentDigest, document }
      })
      .then(
        (built) => {
          if (!active) return
          if (built.mismatch) {
            setPage({
              error: SOURCE_MISMATCH,
              contentDigest: built.contentDigest,
            })
            return
          }
          const { document, contentDigest } = built
          const url = URL.createObjectURL(
            new Blob([document], { type: 'text/html' }),
          )
          urls.current.push(url)
          while (urls.current.length > 2) {
            const retired = urls.current.shift()
            if (retired) URL.revokeObjectURL(retired)
          }
          setPage({ src: url, contentDigest })
        },
        (failure) => {
          if (active) setPage({ error: describeError(failure, 'document') })
        },
      )
    return () => {
      active = false
    }
  }, [html, expectedDigest])
  useEffect(() => {
    return () => {
      for (const url of urls.current) URL.revokeObjectURL(url)
      urls.current = []
    }
  }, [])
  return page
}
