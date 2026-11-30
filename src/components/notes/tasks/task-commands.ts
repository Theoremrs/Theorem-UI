// SOURCING: the commands registry (registerNotesCommand), the active pane's editor from the bookmarks' `here` (the editor views registry), and the task-live plugin's convertTodoIn. The command and its Mod-Alt-Enter key reach the same convertTodoCommand. NP-TASK-02
import { here } from '../bookmarks/bookmarks'
import { registerNotesCommand } from '../commands/registry'
import { convertTodoIn } from './task-live-plugin'

let installed = false
/** Convert to task, for the to-do at the cursor of the active note; once. */
export function installTaskCommands() {
  if (installed) return
  installed = true
  registerNotesCommand({
    id: 'notes.convert-todo',
    label: 'Convert to task',
    keywords: 'to-do todo checkbox',
    run: () => {
      const { view } = here()
      return !!view && convertTodoIn(view)
    },
  })
}
