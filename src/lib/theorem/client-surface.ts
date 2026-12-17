// What a send declares of this page to the turn: the operations the agent may
// ask of it, the page's revision, and the capability records it displays.
// Theorem takes one list and one revision for a run (theorem-surface-contracts
// client_operation), so the page's surfaces are put together here.
import { DISPLAYED_CAPABILITIES } from '@/lib/artifacts/capabilities/records'
import { appTurnOptions } from '@/lib/blocks/app-operations'
import { faceTurnOptions } from '@/lib/face/operations'
import { generativeTurnOptions, PRESENT } from '@/lib/generative/operations'
import { kitTurnOptions } from '@/lib/kit/operations'
import { machineTurnOptions } from '@/lib/machine/operations'
import { pythonTurnOptions } from '@/lib/python/operations'
import { workbenchTurnOptions } from '@/lib/workbench/agent/operations'

/**
 * The page's operations for a turn: checking Apps and running Python always,
 * computing on the person's machine while this browser is paired with one,
 * Kit and Theo while each is on screen, and the interface the reply may paint
 * and the views in it. Theorem admits at most twenty a send; Kit's nine, the
 * App check and control, Python's run, the machine's call, the face's three,
 * the workbench's two, present and view are twenty. The revision is Kit's
 * stage's when Kit is there, since Kit is the surface whose state a run must
 * not act on stale; a check changes nothing, a control's receipt carries the
 * value read back, the face is driven, not edited, and the workbench answers
 * with the revision the run expected (its tree has revisions of its own).
 * `capabilities` names the formats and components this page draws, so the
 * agent's search says what it can show here.
 */
export function clientSurfaceTurnOptions(guest = false) {
  if (guest) {
    // The publication embeds a conversation. Its scene sends selected values
    // through the composer. The signed-in workbench, paired machines, App
    // controls and saving a View are outside this guest surface.
    return {
      clientOperations: [
        {
          ...pythonTurnOptions().clientOperations[0],
          description:
            'Run Python in the browser to check calculations, compare alternatives, or plot data. Use values pasted into chat or shared from the study. Guest chat cannot open file uploads or local paths. Ask for the relevant rows as text when needed. The files argument creates scratch files from supplied text only. Report a result only after a successful run.',
        },
        ...generativeTurnOptions().clientOperations.filter(
          (operation) => operation.name === PRESENT,
        ),
      ],
      clientSurface: { revision: 0, capabilities: [] },
    }
  }
  const kit = kitTurnOptions()
  return {
    clientOperations: [
      ...('clientOperations' in kit ? kit.clientOperations : []),
      ...appTurnOptions().clientOperations,
      ...pythonTurnOptions().clientOperations,
      ...machineTurnOptions().clientOperations,
      ...faceTurnOptions().clientOperations,
      ...workbenchTurnOptions().clientOperations,
      ...generativeTurnOptions().clientOperations,
    ],
    clientSurface: {
      ...('clientSurface' in kit ? kit.clientSurface : { revision: 0 }),
      capabilities: [...DISPLAYED_CAPABILITIES],
    },
  }
}
