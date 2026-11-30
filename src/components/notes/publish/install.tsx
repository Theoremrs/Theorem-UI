// SOURCING: the context-action registry (context-actions/context-actions) and the Notes tool registry (../notes-tools), filled from this module so the lanes that own their defaults need one line to take Share and Publish in.
import { Icon } from '@/components/icons'
import { registerContextAction } from '@/components/context-actions/context-actions'
import type { ContextTarget } from '@/components/context-actions/context-actions'
import { registerNotesTool, useClosedTools } from '../notes-tools'
import type { NotesTool } from '../notes-tools'
import { openShare } from '../share/open-share'
import { PublishPane } from './publish-pane'
import { noteEntryId } from '@/lib/theorem/notes-index/publish'

/** The Publish pane as a Notes tool; the integration step registers it (installPublishing does). */
export const PUBLISH_TOOL: NotesTool = {
  id: 'publish',
  label: 'Publish',
  order: 60,
  applies: () => true,
  component: () => <PublishPane />,
}

const notes = (t: ContextTarget) =>
  t.sources.map((s) => ({
    entryId: noteEntryId(s.documentId),
    title: s.title,
  }))

let installed = false

/** Adds the Share and Publish actions and the Publish tool; once. */
export function installPublishing() {
  if (installed) return
  installed = true
  registerContextAction({
    id: 'connect.share',
    group: 'connect',
    label: 'Share',
    icon: Icon.Share,
    order: 90,
    applies: (t) => t.sources.length > 0,
    run: ({ target }) => void openShare(notes(target)),
  })
  registerContextAction({
    id: 'connect.publish',
    group: 'connect',
    label: 'Publish',
    icon: Icon.Web,
    order: 91,
    applies: (t) => t.sources.length > 0,
    run: () => useClosedTools.getState().show(PUBLISH_TOOL.id),
  })
  registerNotesTool(PUBLISH_TOOL)
}
