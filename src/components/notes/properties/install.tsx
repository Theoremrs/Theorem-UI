// SOURCING: the notes tools registry (notes-tools registerNotesTool): Properties is a vault-wide pane in the tools group, offered beside any note
import { registerNotesTool } from '../notes-tools'
import type { NotesTool } from '../notes-tools'
import { PropertiesPane } from './properties-pane'

export const PROPERTIES_TOOL: NotesTool = {
  id: 'properties',
  label: 'Properties',
  order: 60,
  applies: (s) => s.kind === 'note',
  component: () => <PropertiesPane />,
}

let installed = false
/** Adds the Properties pane to the tools group; once. */
export function installProperties() {
  if (installed) return
  installed = true
  registerNotesTool(PROPERTIES_TOOL)
}
