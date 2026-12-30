// SOURCING: Real Theorem product owners (`useAppearance`, `useComposer`, `useCanvasView`,
// `useShell`, `spatial-placements.ts`, `spatial-views.ts`, `spaces.ts`,
// `notes.ts`, `reviews.ts`, `artifact-store.ts`), and for parts on the unified canvas the
// native `patch` tool (lib/patch/api), the part model and its kernel runs (lib/patch/part,
// part-run), the world camera (lib/patch/world) and the model layer's drawn frames and
// fenced pick (lib/patch/models). Zero story fixture imports.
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
import { savePersistedViewport, startCanvasViewportOwner, useScopedCanvasViews } from '@/lib/canvas/scoped-views'
import { assetUrl, isStoredAsset, upload } from '@/lib/patch/assets'
import { createPatch, sendPatch } from '@/lib/patch/api'
import {
  drawnFrame,
  layerPending,
  layerRenderer,
  layerResources,
  pickFenced,
  useModelSpots,
} from '@/lib/patch/models'
import { PART_KIND, partKey, readPart } from '@/lib/patch/part'
import type { Part } from '@/lib/patch/part'
import { keptSolid, partRuns, unsettledPartRuns } from '@/lib/patch/part-run'
import { refreshOpenCanvas } from '@/lib/patch/open-canvas'
import type { Item, JsonValue, PatchEdit, PatchResponse } from '@/lib/patch/types'
import {
  FIELD_OF_VIEW_DEG,
  cameraOf,
  clipProjection,
  cssMatrix,
  forgetWorldCamera,
  groundUnder,
  lensOf,
  multiply,
  transform,
  useWorldCameras,
  worldFrame,
} from '@/lib/patch/world'
import type { WorldCamera } from '@/lib/patch/world'
import {
  ensureCadrsWasm,
  getCadrsWasmStatus,
  runCadrsSharedCoreFixture,
} from '@/lib/spatial-xanadu/cadrs-wasm'
import { canonicalJsonString, sha256Hex } from '@/lib/spatial-xanadu/sha256'
import {
  convertCoordinateBasis,
  createDefaultSpatialCamera,
} from '@/lib/spatial-xanadu/spatial-core'
import { artifactStore } from './artifact-store'
import { mutate, theorem } from './client'
import { uploadFile } from './imports'
import { createNote, fetchNote, noteKey } from './notes'
import { replacePageMarkdown } from '@/components/notes/page/page-edit'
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

/** The input operator a canvas holds items in (patch-canvas's INPUT_OPERATOR). */
const INPUT_OP = 'input'

/** A part as its canvas's owner holds it now, read from the server, never from the page. */
async function readPartOwner(patchId: string, nodeId: string) {
  const response = await sendPatch({ action: 'get', patch_id: patchId })
  if (response.result !== 'patch')
    return { patch_id: patchId, node_id: nodeId, raw: response }
  const view = response.view
  const node = view.patch.nodes.find((candidate) => candidate.id === nodeId)
  const items = (node?.params?.items ?? []) as unknown as Array<Item>
  const item = Array.isArray(items) ? items[0] : undefined
  const part = item ? readPart(item) : undefined
  const ui = (node?.ui ?? {}) as Record<string, JsonValue>
  // Stored models have a server-issued identity independent of their
  // placements. An inline part remains owned by its particular input node.
  const asset = item?.body.at === 'ref' && isStoredAsset(item.body.uri)
    ? item.body.uri
    : undefined
  const value = item?.body.at === 'inline' ? item.body.value : null
  let digest = value === null ? null : sha256Hex(canonicalJsonString(value))
  if (asset) {
    const url = assetUrl(asset)
    if (!url) throw new Error('Missing stored model URL')
    const file = await fetch(url, { cache: 'no-store' })
    if (!file.ok) throw new Error(`Model readback failed (${file.status})`)
    digest = sha256Hex(new Uint8Array(await file.arrayBuffer()))
  }
  return {
    patch_id: patchId,
    node_id: nodeId,
    object_id: asset ?? `patch:${patchId}#${nodeId}`,
    /** The canvas's revision on the server: every edit to the canvas moves it. */
    patch_revision: view.revision,
    /** The part's own revision: the kernel key of exactly this script and parameters. */
    part_revision: part ? partKey(part) : null,
    source_sha256: digest,
    source: value,
    parameters: Object.fromEntries(
      (part?.parameters ?? []).map((p) => [p.name, p.value]),
    ),
    placement: [ui.x ?? null, ui.y ?? null],
    ui,
    updated_at: view.updated_at ?? null,
  }
}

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
          aui.threadListItem().getState().remoteId,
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
      uploadFile,
      createNote: (markdown = '# Note\n') => createNote(markdown),
      getCachedNote: (docId: string) => queryClient.getQueryData(noteKey(docId)),
      openReview,
      closeReview,
      createReview: (targetThread: string, input: CreateReviewInput) =>
        createReview(queryClient, targetThread, input),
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
      // Notes, for a settled output whose head moves on
      fetchNote,
      saveNote: (documentId: string, markdown: string) =>
        replacePageMarkdown(documentId, markdown),
      // Parts on the unified canvas (lib/patch): made, read and changed through the
      // native `patch` tool, as the canvas itself does.
      parts: {
        kind: PART_KIND,
        partKey,
        sendPatch,
        upload,
        assetUrl,
        /** Place an inline part or an existing model reference on a new canvas. */
        createPartCanvas: async (params: {
          title: string
          spaceId?: string
          at: { x: number; y: number }
          width?: number
          nodeId?: string
        } & ({ part: Part } | { model: Item })) => {
          const view = await createPatch({
            title: params.title,
            ...(params.spaceId ? { space_id: params.spaceId } : {}),
          })
          const nodeId = params.nodeId ?? 'part'
          const item: Item = 'model' in params ? params.model : {
            kind: PART_KIND,
            body: {
              at: 'inline',
              value: params.part as unknown as JsonValue,
            },
            meta: { name: params.title },
          }
          const response = await sendPatch({
            action: 'edit',
            patch_id: view.patch.id,
            base_revision: view.revision,
            edits: [
              {
                edit: 'add_node',
                node: {
                  id: nodeId,
                  op: INPUT_OP,
                  params: { items: [item] as unknown as JsonValue },
                  ui: {
                    x: params.at.x,
                    y: params.at.y,
                    ...(params.width ? { w: params.width } : {}),
                  },
                },
              },
            ],
          })
          return { patchId: view.patch.id, nodeId, created: view.revision, response }
        },
        readPart: readPartOwner,
        /**
         * A command on the part's canvas against the revision the asker last saw: the
         * server answers it, or refuses it with its own code (`stale_revision`).
         */
        command: (
          patchId: string,
          edits: Array<PatchEdit>,
          baseRevision: number,
        ): Promise<PatchResponse> =>
          sendPatch({
            action: 'edit',
            patch_id: patchId,
            edits,
            base_revision: baseRevision,
          }),
        /** The part's items with one parameter set: what the dossier would write. */
        withParameter: (item: Item, name: string, value: number | boolean) => {
          const part = readPart(item)
          if (!part) throw new Error('Not a part')
          const next = {
            ...part,
            parameters: part.parameters.map((p) =>
              p.name === name ? { ...p, value } : p,
            ),
          }
          return { ...item, body: { at: 'inline', value: next as unknown as JsonValue } }
        },
        runs: partRuns,
        unsettledRuns: unsettledPartRuns,
        /** The faces, bodies and triangle owners the kernel made for a part key. */
        solid: (key: string) => {
          const solid = keptSolid(key)
          if (!solid) return null
          return {
            key: solid.key,
            bodies: solid.bodies.map((body) => ({
              faces: body.faces,
              triangleFaces: body.triangleFaces,
              min: body.min,
              max: body.max,
              volume: body.volume,
            })),
            owners: solid.owners,
          }
        },
        /** Have the open canvas take what its server holds now. */
        refreshOpenCanvas,
      },
      // The canvas as a world: its camera, the frames its model layer draws, and picks
      // answered against exactly one of those frames.
      world: {
        FIELD_OF_VIEW_DEG,
        lensOf,
        worldFrame,
        cssMatrix,
        clipProjection,
        groundUnder,
        multiply,
        transform,
        camera: (viewId: string): WorldCamera => cameraOf(viewId),
        setCamera: (viewId: string, camera: WorldCamera) =>
          useWorldCameras.getState().set(viewId, camera),
        bindCameraSetter: (viewId: string) => {
          const { epoch } = useScopedCanvasViews.getState()
          return (camera: WorldCamera) => {
            if (epoch !== useScopedCanvasViews.getState().epoch) {
              throw new Error('Canvas camera owner changed')
            }
            useWorldCameras.getState().set(viewId, camera, epoch)
          }
        },
        /** Forget a view's camera on this page and device (as a new browser would). */
        forgetCamera: forgetWorldCamera,
        seedViewport: async (canvasId: string, viewId: string, viewport: { x: number; y: number; zoom: number }) => {
          const previous = useScopedCanvasViews.getState()
          await startCanvasViewportOwner()
          const current = useScopedCanvasViews.getState()
          const expectedEpoch = previous.owner ? previous.epoch : previous.epoch + 1
          if (!current.owner || current.epoch !== expectedEpoch) {
            throw new Error('Canvas viewport owner unavailable')
          }
          savePersistedViewport(current.owner, canvasId, viewId, viewport)
        },
        drawnFrame,
        pickFenced,
        renderer: layerRenderer,
        resources: layerResources,
        pending: layerPending,
        modelsShown: () => ({ ...useModelSpots.getState().shown }),
        /** The canvas view's own state: its pan and zoom, its selection. */
        viewState: (viewId: string) => {
          const view = useScopedCanvasViews.getState().views[viewId]
          return view
            ? {
                viewport: { ...view.viewport },
                selection: [...view.selection],
                canvasId: view.canvasId,
              }
            : null
        },
      },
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
