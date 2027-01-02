// SOURCING: the one menu of a record, on its page and beside its table: what is rare or destructive (Try without a person; Delete, which asks first in ./record-fields DeleteDialog); coss Menu, the app's Button, lucide-react
import { MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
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
import type { CrmWrites } from './queries'
import { DeleteDialog } from './record-fields'

export function RecordMenu({
  type,
  record,
  writes,
  writable,
  onDeleted,
  also,
}: {
  /** The header's own actions, where there is no room for their buttons. */
  also?: ReadonlyArray<{ label: string; run: () => void }>
  type: ObjectType
  record: CrmRecord
  writes: CrmWrites
  writable: boolean
  onDeleted: () => void
}) {
  const { tryWithout } = useMemoryNavigate()
  const [deleting, setDeleting] = useState(false)
  const name = recordTitle(type, record)
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`More for ${name}`}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          }
        />
        <MenuPopup align="end">
          {also?.map((action) => (
            <MenuItem key={action.label} onClick={action.run}>
              {action.label}
            </MenuItem>
          ))}
          {builtInName(type) === 'person' && (
            <MenuItem
              onClick={() =>
                void tryWithout({ kind: 'person', id: record.id, name })
              }
            >
              Try without {name}…
            </MenuItem>
          )}
          <MenuItem disabled={!writable} onClick={() => setDeleting(true)}>
            Delete…
          </MenuItem>
        </MenuPopup>
      </Menu>
      <DeleteDialog
        type={type}
        record={record}
        writes={writes}
        open={deleting}
        onOpenChange={setDeleting}
        onDeleted={onDeleted}
      />
    </>
  )
}
