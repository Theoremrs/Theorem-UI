// SOURCING: Real Theorem product owners (`useAppearance`, `useComposer`, `useCanvasView`,
// `useShell`, `cad-documents.ts`, `spatial-placements.ts`, `spatial-views.ts`, `spaces.ts`,
// `notes.ts`, `reviews.ts`, `artifact-store.ts`). Zero story fixture imports.
//
// Publishes a live signed-in semantic product runtime bridge on `window.__theoremProductRuntime`
// when `SignedInChat` is mounted, enabling browser automation and live-stack acceptance probes
// to inspect and invoke real server-backed Theorem owners.

import { useEffect } from 'react'
import { useAui } from '@assistant-ui/react'
import { useQueryClient } from '@tanstack/react-query'
import { useCanvasView } from '@/components/canvas/canvas-view'
import { useComposer } from '@/components/canvas/composer-state'
import { useShell } from '@/components/shell/shell-state'
import { useAppearance } from '@/lib/appearance'
import {
  convertCoordinateBasis,
  createDefaultSpatialCamera,
  ensureCadrsWasm,
  getGlobalLiveRendererResourceCount,
  runCadrsSharedCoreFixture,
  sha256Hex,
} from '@/lib/spatial-xanadu'
import { artifactStore } from './artifact-store'
import {
  buildDefaultCadGraphForDocuments,
  createCadDocument,
  executeCadCausalGraphOnServer,
  fetchCadDocument,
  reviseCadDocumentFenced,
} from './cad-documents'
import { mutate, theorem } from './client'
import { createNote, noteKey } from './notes'
import { theoremJson } from './passthrough'
import { closeReview, openReview } from './reviews'
import type { Review } from './reviews'
import {
  createChildSpace,
  editSpace,
  loadSpace,
  projectSeed,
  settleSpace,
} from './spaces'
import {
  executePinnedSeedContinuation,
  fetchPinnedSpatialSeed,
  moveSpatialPlacementOnServer,
  placeCadDocumentOnSpace,
  placeSettledSeedOnSpace,
} from './spatial-placements'
import {
  cameraFromBookmark,
  fetchSpaceSavedViews,
  saveSpaceCameraBookmark,
} from './spatial-views'

export function SpatialRuntimeBridge({
  projectId,
  threadId,
}: {
  projectId: string
  threadId: string | undefined
}) {
  const queryClient = useQueryClient()
  const aui = useAui()

  useEffect(() => {
    if (typeof window === 'undefined') return
    const api = {
      getContext: () => ({
        projectId,
        threadId:
          threadId ??
          useShell.getState().chatThreadId ??
          aui.threadListItem?.().getState?.()?.remoteId,
      }),
      queryClient,
      aui,
      useAppearance,
      useComposer,
      useCanvasView,
      useShell,
      theorem,
      mutate,
      theoremJson,
      artifactStore,
      ensureCadrsWasm,
      runCadrsSharedCoreFixture,
      convertCoordinateBasis,
      createDefaultSpatialCamera,
      getGlobalLiveRendererResourceCount,
      sha256Hex,
      // Notes & Reviews
      createNote: (markdown = '# Note\n') => createNote(markdown),
      getCachedNote: (docId: string) => queryClient.getQueryData(noteKey(docId)),
      openReview,
      closeReview,
      seedLocalReviewForPane: (review: Review) => {
        queryClient.setQueryData(
          ['theorem', 'reviews', 'one', review.reviewId],
          review,
        )
        openReview(review.reviewId)
      },
      // Spaces
      projectSeed,
      loadSpace: (seed: Parameters<typeof loadSpace>[1]) =>
        loadSpace(queryClient, seed),
      editSpace: (
        spaceId: string,
        op: Parameters<typeof editSpace>[2],
      ) => editSpace(queryClient, spaceId, op),
      settleSpace: (spaceId: string) => settleSpace(queryClient, spaceId),
      createChildSpace: async (
        parentSpaceId: string,
        title = 'Child Space',
      ) => {
        const spaceId = await createChildSpace(
          queryClient,
          parentSpaceId,
          title,
        )
        return { spaceId, title }
      },
      // CAD Documents v2 & Graph Execution
      createCadDocument: (
        params: Omit<Parameters<typeof createCadDocument>[0], 'queryClient'>,
      ) => createCadDocument({ ...params, queryClient }),
      fetchCadDocument,
      reviseCadDocumentFenced: (
        params: Omit<
          Parameters<typeof reviseCadDocumentFenced>[0],
          'queryClient'
        >,
      ) => reviseCadDocumentFenced({ ...params, queryClient }),
      buildDefaultCadGraphForDocuments,
      executeCadCausalGraphOnServer: (
        params: Omit<
          Parameters<typeof executeCadCausalGraphOnServer>[0],
          'queryClient'
        >,
      ) => executeCadCausalGraphOnServer({ ...params, queryClient }),
      // Spatial Placements & Pinned Xanadu Seeds
      placeCadDocumentOnSpace: (
        params: Omit<
          Parameters<typeof placeCadDocumentOnSpace>[0],
          'queryClient'
        >,
      ) => placeCadDocumentOnSpace({ ...params, queryClient }),
      moveSpatialPlacementOnServer: (
        params: Omit<
          Parameters<typeof moveSpatialPlacementOnServer>[0],
          'queryClient'
        >,
      ) => moveSpatialPlacementOnServer({ ...params, queryClient }),
      placeSettledSeedOnSpace: (
        params: Omit<
          Parameters<typeof placeSettledSeedOnSpace>[0],
          'queryClient'
        >,
      ) => placeSettledSeedOnSpace({ ...params, queryClient }),
      fetchPinnedSpatialSeed,
      executePinnedSeedContinuation,
      // Saved Camera Bookmarks
      fetchSpaceSavedViews,
      saveSpaceCameraBookmark: (
        params: Omit<
          Parameters<typeof saveSpaceCameraBookmark>[0],
          'queryClient'
        >,
      ) => saveSpaceCameraBookmark({ ...params, queryClient }),
      cameraFromBookmark,
    }
    ;(
      window as unknown as { __theoremProductRuntime?: typeof api }
    ).__theoremProductRuntime = api
  }, [projectId, threadId, queryClient, aui])

  return null
}
