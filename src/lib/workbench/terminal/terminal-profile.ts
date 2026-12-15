// SOURCING: none — pure logic, copied verbatim from ide/theia-extensions/theorem-workspace/src/browser/terminal-profile.ts (the Theia extension is a separate package and is retired at Gate 6); the host's `terminal.open` arguments (`backend`, `argv`, `name`) and its
// workspace capabilities reply, as apps/theorem-ide-host defines them. Free of Theia imports so its
// tests run outside the workbench.
// *****************************************************************************
// Copyright (C) 2026 Theorem UI contributors.
//
// SPDX-License-Identifier: EPL-2.0 OR GPL-2.0-only WITH Classpath-exception-2.0
// *****************************************************************************

import type { TerminalOpenRequest } from '@theoremharness/sdk'
import { herdrIdentity } from './protocol'

/** Which host terminal backend runs the program. `native` is the host's own PTY. */
export type TerminalBackend = 'native' | 'herdr'

/**
 * A terminal the workspace host can start: what runs, and which backend owns its process. Theia's
 * profile picker shows the id, so the id is also the title.
 */
export interface TheoremTerminalProfile {
  id: string
  backend: TerminalBackend
  /** The program and its arguments. Absent: the host machine's shell. */
  argv?: readonly string[]
}

/**
 * The terminals the IDE offers. Herdr-backed terminals live in herdr-core on the host, so they
 * survive a host restart and show in `hc ls` there; native terminals end with the host.
 */
export const TERMINAL_PROFILES: readonly TheoremTerminalProfile[] = [
  { id: 'Shell', backend: 'native' },
  { id: 'Herdr shell', backend: 'herdr' },
  { id: 'Claude Code (Herdr)', backend: 'herdr', argv: ['claude'] },
  { id: 'Codex (Herdr)', backend: 'herdr', argv: ['codex'] },
  // Optional and opt-in (IDE-039, SDK 4.1): `Shell` stays the default and no login shell changes.
  // Herdr-backed on purpose: the host now accepts native argv, but this profile owner still routes
  // Nu via Herdr pending browser-terminal evidence, so a native open never runs bash under a Nu
  // label. The host does not advertise whether `nu` is installed,
  // so availability means "Herdr can start a program", never "Nu is installed"; a missing binary
  // surfaces as the host's own failure when the terminal opens.
  { id: 'Nushell', backend: 'herdr', argv: ['nu'] },
]

export const DEFAULT_PROFILE_ID = 'Shell'

/**
 * Whether a workspace capabilities reply says the host can start Herdr terminals now. The host
 * reports `backends.herdr.ready` only for a core it can reach, and this client uses only the core it
 * is pinned to (./protocol); older hosts report no backends, and would silently start a native shell
 * for a Herdr request, so absence, or a core it was not built for, means not ready.
 */
export function herdrReady(capabilities: unknown): boolean {
  const backends = (
    capabilities as { backends?: { herdr?: unknown } } | undefined
  )?.backends
  return herdrIdentity(backends?.herdr).supported
}

/**
 * Whether the host can honour a profile now, and why not. A Herdr profile the host cannot start is
 * unavailable and labelled; it is never opened as the native shell, which would run bash under its name.
 * Whether `nu` is installed is not advertised, so "available" means only that Herdr can start a program.
 */
export function profileAvailability(
  profile: TheoremTerminalProfile,
  capabilities: unknown,
): { available: true } | { available: false; label: string } {
  if (profile.backend === 'native') return { available: true }
  return herdrReady(capabilities)
    ? { available: true }
    : {
        available: false,
        label: `${profile.id} (unavailable: the host has no Herdr terminals)`,
      }
}

/** Native profiles first, then the Herdr ones, which wait for the host to report Herdr ready. */
export function partitionProfiles(
  profiles: readonly TheoremTerminalProfile[],
): [TheoremTerminalProfile[], TheoremTerminalProfile[]] {
  return [
    profiles.filter((profile) => profile.backend === 'native'),
    profiles.filter((profile) => profile.backend === 'herdr'),
  ]
}

export function profileById(
  id: string | undefined,
): TheoremTerminalProfile | undefined {
  return TERMINAL_PROFILES.find((profile) => profile.id === id)
}

/**
 * The `terminal.open` body for a profile. A native terminal sends only its size, which every host
 * accepts; a Herdr terminal names its backend and program.
 */
export function openBody(
  profile: TheoremTerminalProfile | undefined,
  cols: number,
  rows: number,
): TerminalOpenRequest {
  if (!profile || profile.backend === 'native') {
    return { cols, rows }
  }
  return {
    cols,
    rows,
    backend: profile.backend,
    ...(profile.argv ? { argv: [...profile.argv] } : {}),
  }
}
