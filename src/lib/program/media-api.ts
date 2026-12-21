// SOURCING: the platform's fetch against Theorem's media routes through this origin's proxy
// (cookie in, bearer added server-side), ../theorem/route for CSRF and idempotency, and
// @tanstack/react-query for the reads. An asset's bytes never change under its id.
import { useQuery } from '@tanstack/react-query'
import {
  getRoute,
  ownOrigin,
  postJson,
  postRoute,
  routeAnswer,
} from '@/lib/theorem/route'

const ASSETS = '/api/media/v1/assets'
const MIXED = '/api/artifacts/v1/mixed'

export const assetUrl = (assetId: string) =>
  `${ASSETS}/${encodeURIComponent(assetId)}`

/** The bytes of an image asset, at display size. Anything that is not an image is an error. */
export async function readImage(assetId: string, signal?: AbortSignal) {
  const response = await routeAnswer(
    await window.fetch(
      ownOrigin(`${assetUrl(assetId)}?variant=preview&maxEdge=1024`),
      { ...(signal && { signal }) },
    ),
  )
  const blob = await response.blob()
  if (!blob.type.startsWith('image/'))
    throw new Error(
      `Theorem did not answer an image (${blob.type || 'no type'}).`,
    )
  return blob
}

export function useImageAsset(assetId: string) {
  return useQuery({
    queryKey: ['theorem', 'media', assetId],
    queryFn: ({ signal }) => readImage(assetId, signal),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
}

/** Stores an image's bytes and answers the asset a graph can name. */
export const uploadImage = (file: File) =>
  postRoute<{ asset: { assetId: string; mediaType: string } }>(
    `${ASSETS}/upload?filename=${encodeURIComponent(file.name)}`,
    file,
    file.type || 'application/octet-stream',
  ).then((answer) => answer.asset)

export type MixedSlot = {
  slotId: string
  assetId: string
  generationId: string
  prompt: string
}

export type MixedArtifact = {
  artifactId: string
  title: string
  revision: number
  parameters: Record<string, unknown>
  mediaSlots: Record<string, MixedSlot>
}

export const mixedKey = (artifactId: string) =>
  ['theorem', 'mixed-artifact', artifactId] as const

export function useMixedArtifact(artifactId: string) {
  return useQuery({
    queryKey: mixedKey(artifactId),
    queryFn: ({ signal }) =>
      getRoute<{ artifact: MixedArtifact }>(
        `${MIXED}/${encodeURIComponent(artifactId)}`,
        signal,
      ).then((answer) => answer.artifact),
    retry: false,
  })
}

/** Puts a stored asset in a slot: a new revision of the artifact, and no new generation. */
export const bindSlot = (artifactId: string, slotId: string, assetId: string) =>
  postJson<{ artifact: MixedArtifact }>(
    `${MIXED}/${encodeURIComponent(artifactId)}/slots/${encodeURIComponent(slotId)}`,
    { assetId },
  ).then((answer) => answer.artifact)
