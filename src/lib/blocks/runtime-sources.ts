// SOURCING: Vite's `?raw` imports (the sandbox runtime's TypeScript as text).
// The block listener serves these modules to block documents; the standalone
// export bundles them. Each imports the others as `./name`.
import appBridge from './sandbox/app-bridge.ts?raw'
import cell from './sandbox/cell.ts?raw'
import cellRuntime from './sandbox/cell-runtime.ts?raw'
import connect from './sandbox/connect.ts?raw'
import controls from './sandbox/controls.ts?raw'
import db from './sandbox/db.ts?raw'
import designCollector from '../../../packages/design-feedback/collect.mjs?raw'
import display from './sandbox/display.ts?raw'
import interactions from './sandbox/interactions.ts?raw'
import notebook from './sandbox/notebook.ts?raw'
import outline from './sandbox/outline.ts?raw'
import place from './sandbox/place.ts?raw'
import presentation from './sandbox/presentation.ts?raw'
import protocol from './sandbox/protocol.ts?raw'
import restoreWrites from './sandbox/restore-writes.ts?raw'
import standalone from './sandbox/standalone.ts?raw'
import theme from './sandbox/theme.ts?raw'
import values from './sandbox/values.ts?raw'
import views from './sandbox/views.ts?raw'

/** The sandbox runtime's TypeScript sources by module name. */
export const runtimeSources: Record<string, string> = {
  'app-bridge': appBridge,
  cell,
  'cell-runtime': cellRuntime,
  connect,
  controls,
  db,
  'design-collector': designCollector,
  display,
  interactions,
  notebook,
  outline,
  place,
  presentation,
  protocol,
  'restore-writes': restoreWrites,
  standalone,
  theme,
  values,
  views,
}
