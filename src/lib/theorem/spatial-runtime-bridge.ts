// SOURCING: Real Theorem product owners (`useAppearance`, `useComposer`, `useCanvasView`,
// `useShell`, `spatial-placements.ts`, `spatial-views.ts`, `spaces.ts`,
// `notes.ts`, `reviews.ts`, `artifact-store.ts`). Zero story fixture imports.
//
// Publishes a live signed-in semantic product runtime bridge on `window.__theoremProductRuntime`
// while `SignedInChat` is mounted in a development build (the local e2e stack runs vite dev),
// so live-stack acceptance probes can inspect and invoke real server-backed Theorem owners.
// Production builds never load this module (see `signed-in-chat.tsx`).

import { useEffect } from 'react'
import { useAui } from '@assistant-ui/react'
import { useQueryClient } from '@tanstack/react-query'
import { useCanvasView } from '@/components/canvas/canvas-view'
import { useComposer } from '@/components/canvas/composer-state'
import { useShell } from '@/components/shell/shell-state'
import { useAppearance } from '@/lib/appearance'
import {
  ensureCadrsWasm,
  getCadrsWasmStatus,
  runCadrsSharedCoreFixture,
} from '@/lib/spatial-xanadu/cadrs-wasm'
import { sha256Hex } from '@/lib/spatial-xanadu/sha256'
import {
  convertCoordinateBasis,
  createDefaultSpatialCamera,
} from '@/lib/spatial-xanadu/spatial-core'
import { artifactStore } from './artifact-store'
import { mutate, theorem } from './client'
import { createNote, noteKey } from './notes'
import { theoremJson } from './passthrough'
import { closeReview, createReview, openReview } from './reviews'
import type { CreateReviewInput } from './reviews'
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
    if (!import.meta.env.DEV || typeof window === 'undefined') return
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
      getCadrsWasmStatus,
      runCadrsSharedCoreFixture,
      convertCoordinateBasis,
      createDefaultSpatialCamera,
      sha256Hex,
      // Notes & Reviews
      createNote: (markdown = '# Note\n') => createNote(markdown),
      getCachedNote: (docId: string) => queryClient.getQueryData(noteKey(docId)),
      openReview,
      closeReview,
      createReview: (threadId: string, input: CreateReviewInput) =>
        createReview(queryClient, threadId, input),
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
      // Spatial Placements & Pinned Xanadu Seeds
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
    const host = window as unknown as { __theoremProductRuntime?: typeof api }
    host.__theoremProductRuntime = api
    return () => {
      if (host.__theoremProductRuntime === api) {
        delete host.__theoremProductRuntime
      }
    }
  }, [projectId, threadId, queryClient, aui])

  return null
}
