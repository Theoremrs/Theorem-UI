// SOURCING: lightweight React context supplying existing Theorem source owners
// (WorkspaceClient, AppDocument factory, ArtifactStore, authorization gate,
// separate-origin bootstrap URL) to OutputFrameView / OutputFrameArtifact.
// Holds no state or authority of its own.
import { createContext, useContext } from 'react'
import type { TheoremContextReference } from '@theoremharness/sdk'
import type { TheoremSourceOwners } from '@/lib/output-frame/source-resolver'

import type { RuntimeSurface } from './artifact-runtime'

/** The surface a hosted view is drawn on; the answer and the dock set it. */
export const RuntimeSurfaceContext = createContext<RuntimeSurface>('docked')

export interface OutputFrameHostEnvironment {
  owners?: TheoremSourceOwners
  frameUrl?: string
  threadId?: string
  messageId?: string
  canvasPlacement?: { spaceId: string; placementId: string }
  /** Optional hook for Ask / composer attachment outside a thread message. */
  onAsk?: (reference: TheoremContextReference) => void
}

const OutputFrameHostContext = createContext<OutputFrameHostEnvironment>({})

export const OutputFrameHostProvider = OutputFrameHostContext.Provider

export function useOutputFrameHostEnvironment(): OutputFrameHostEnvironment {
  return useContext(OutputFrameHostContext)
}
