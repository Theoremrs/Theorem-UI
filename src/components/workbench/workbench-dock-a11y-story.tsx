// SOURCING: none — accessibility and reduced-motion verification story for WorkbenchDock, WorkbenchSurface, and WorkspaceLayoutStatus (SPEC-THEOREM-IDE-0.1 rev 0.3 / Web Interface Guidelines).
import { useCallback, useRef, useState } from 'react'
import { createFixtureHost } from './fixture-host'
import type { FixtureHost } from './fixture-host'
import { WorkspaceLayoutStatus } from './layout-status'
import { WorkbenchSurface } from './workbench'
import type { Dispatch, SurfaceHost } from './workbench'
import { WorkbenchDock } from './workbench-dock'
import { EVERY_TOOL } from './workbench-story'

export function WorkbenchDockA11yStory() {
  const [frame, setFrame] = useState<HTMLDivElement | null>(null)
  const [drawn, setDrawn] = useState(false)
  const hostRef = useRef<FixtureHost>(undefined)

  const connect = useCallback((dispatch: Dispatch, _surface: SurfaceHost) => {
    const host = createFixtureHost(dispatch, { granted: EVERY_TOOL })
    hostRef.current = host
    return host
  }, [])

  return (
    <div
      ref={setFrame}
      data-story="workbench-dock-a11y"
      data-drawn={drawn ? 'true' : undefined}
      className="relative flex h-screen w-screen bg-bg text-fg"
    >
      <div
        data-workbench-anchor=""
        className="flex min-w-0 flex-1 flex-col justify-between p-6"
      >
        <div className="space-y-2">
          <h1 className="text-base font-medium">Theorem Terminal IDE Dock</h1>
          <p className="text-sm text-fg-muted">
            Keyboard focus, ARIA live status, resize separator controls, and reduced-motion parity.
          </p>
        </div>
        <div className="max-w-md rounded-lg border border-border bg-bg-subtle p-3">
          <WorkspaceLayoutStatus
            status={{
              kind: 'device',
              diagnostic: {
                route: '/api/workbench/layouts',
                workspaceId: 'ws-a11y-fixture',
                requestId: 'req-a11y-1',
                httpStatus: 200,
              },
            }}
            recover={() => {}}
          />
        </div>
      </div>
      <WorkbenchDock placement="side" frame={frame}>
        {({ shown, companion, immersive }) => (
          <WorkbenchSurface
            connect={connect}
            shown={shown}
            companion={companion}
            immersive={immersive}
            onDrawn={() => setDrawn(true)}
          />
        )}
      </WorkbenchDock>
    </div>
  )
}
