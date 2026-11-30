// SOURCING: context-actions' registerContextAction (the one menu every surface shares; Duplicate and Export register the same way), the templates lib (notes-index/templates saveAsTemplate). NP-TMPL-03
import type { QueryClient } from '@tanstack/react-query'
import { registerContextAction } from '@/components/context-actions/context-actions'
import { Icon } from '@/components/icons'
import { saveAsTemplate } from '@/lib/theorem/notes-index/templates'

/** Right-click on a page or a record: Save as template. Returns its uninstall. */
export const installSaveAsTemplate = (client: QueryClient) =>
  registerContextAction({
    id: 'notes.save-as-template',
    group: 'edit',
    label: 'Save as template',
    icon: Icon.Layout,
    order: 46,
    applies: (t) =>
      !!t.entry &&
      (t.entry.cls.native === 'page' ||
        (!!t.entry.record && !t.entry.cls.native && !t.entry.cls.system)),
    run: async ({ target }) => {
      await saveAsTemplate(target.entry!, client)
    },
  })
