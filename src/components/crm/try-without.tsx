// SOURCING: a person record's menu (record page and preview): the way to see what would still hold without them; coss Menu, the app's Button, lucide-react
import { MoreHorizontal } from 'lucide-react'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
} from '@/components/coss/menu'
import { recordTitle } from '@/components/records/model'
import type { ObjectType } from '@/components/records/contract'
import { Button } from '@/components/ui/button'
import type { CrmRecord } from './api'
import { builtInName } from './model'
import { useMemoryNavigate } from './navigation'

/** Nothing for a record that is not a person. */
export function PersonMenu({
  type,
  record,
}: {
  type: ObjectType
  record: CrmRecord
}) {
  const { tryWithout } = useMemoryNavigate()
  if (builtInName(type) !== 'person') return null
  const name = recordTitle(type, record)
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="icon-xs" variant="ghost" aria-label={`More for ${name}`}>
            <MoreHorizontal aria-hidden />
          </Button>
        }
      />
      <MenuPopup align="end">
        <MenuItem
          onClick={() =>
            void tryWithout({ kind: 'person', id: record.id, name })
          }
        >
          Try without {name}…
        </MenuItem>
      </MenuPopup>
    </Menu>
  )
}
