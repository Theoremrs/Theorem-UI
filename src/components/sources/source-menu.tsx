// SOURCING: the one menu of a source, in its row and in its side panel: coss Menu and the app's Dialog; everything that takes something away says what it will do and asks first
import { MoreHorizontal } from 'lucide-react'
import { useState } from 'react'
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from '@/components/coss/menu'
import { useMemoryNavigate } from '@/components/crm/navigation'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type {
  SourceConnectionView,
  SourceControlCommand,
} from '@/lib/theorem/memory'
import { describeControlOutcome, describeSource } from './model'
import { sourceKey } from './source-actions'
import type { useSourceActions } from './source-actions'
import { COMMANDS } from './source-status'

export interface SourceOutcome {
  words: string
  surviving: readonly string[]
  sourceKey: string
  paired: boolean
}

type Asked = 'disconnect' | 'stop_using' | 'remove_imported_data'

const QUESTIONS: Record<Asked, { title: string; says: string }> = {
  disconnect: {
    title: 'Disconnect',
    says: 'Nothing more is read. What should happen to history already allowed?',
  },
  stop_using: {
    title: 'Stop using',
    says: 'Theorem stops using everything from this source, including what was derived from it.',
  },
  remove_imported_data: {
    title: 'Remove imported data',
    says: 'The imported data is removed and scheduled for erasure.',
  },
}

function AskDialog({
  asked,
  label,
  onCancel,
  onSend,
}: {
  asked: Asked | undefined
  label: string
  onCancel: () => void
  onSend: (command: SourceControlCommand, retain?: boolean) => void
}) {
  return (
    <Dialog open={Boolean(asked)} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {asked && `${QUESTIONS[asked].title}: ${label}`}
          </DialogTitle>
          <DialogDescription>
            {asked && QUESTIONS[asked].says}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          {asked === 'disconnect' ? (
            <>
              <Button variant="outline" onClick={() => onSend(asked, true)}>
                Retain allowed history
              </Button>
              <Button
                variant="destructive"
                onClick={() => onSend(asked, false)}
              >
                Remove its contributions
              </Button>
            </>
          ) : (
            <Button variant="destructive" onClick={() => onSend(asked!)}>
              {asked === 'stop_using' ? 'Yes, stop using it' : 'Yes, remove it'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function SourceMenu({
  source,
  label,
  fileOnly,
  actions,
  onOutcome,
}: {
  source: SourceConnectionView
  /** The adapter's name as the server lists it. */
  label: string
  fileOnly: boolean
  actions: ReturnType<typeof useSourceActions>
  /** What a change to the source did, in words, and what it could not take. */
  onOutcome: (outcome: SourceOutcome) => void
}) {
  const { openSources, openReview, tryWithout } = useMemoryNavigate()
  const [asked, setAsked] = useState<Asked>()
  const busy = actions.sync.isPending || actions.control.isPending
  const can = COMMANDS[source.status]
  const send = async (command: SourceControlCommand, retain?: boolean) => {
    setAsked(undefined)
    // A refusal is shown by the view that owns `actions`.
    const res = await actions.control
      .mutateAsync({ source, command, retainAllowedHistory: retain })
      .catch(() => undefined)
    if (res)
      onOutcome({
        words: describeControlOutcome(command, res),
        surviving: res.survivingIndependentRecords ?? [],
        sourceKey: sourceKey(source),
        paired: Boolean(source.pairedNode),
      })
  }
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={`Actions for ${describeSource(label, source.accountRef)}`}
            >
              <MoreHorizontal aria-hidden />
            </Button>
          }
        />
        <MenuPopup align="end">
          {can.has('sync') && (
            <MenuItem disabled={busy} onClick={() => actions.sync.mutate(source)}>
              Sync now
            </MenuItem>
          )}
          {fileOnly && (
            <MenuItem onClick={() => openSources(`newer:${sourceKey(source)}`)}>
              Import a newer export
            </MenuItem>
          )}
          {source.pairedNode ? (
            <MenuItem disabled>Review local records in Platinum</MenuItem>
          ) : (
            <>
              <MenuItem onClick={openReview}>Review all questions</MenuItem>
              <MenuItem
                onClick={() =>
                  void tryWithout({
                    kind: 'source',
                    id: source.id,
                    name: describeSource(label, source.accountRef),
                  })
                }
              >
                Try without this source…
              </MenuItem>
            </>
          )}
          {can.size > 0 && <MenuSeparator />}
          {can.has('resume') && (
            <MenuItem disabled={busy} onClick={() => void send('resume')}>
              Resume
            </MenuItem>
          )}
          {can.has('pause') && (
            <MenuItem disabled={busy} onClick={() => void send('pause')}>
              Pause
            </MenuItem>
          )}
          {(Object.keys(QUESTIONS) as Asked[])
            .filter((key) => can.has(key))
            .map((key) => (
              <MenuItem key={key} disabled={busy} onClick={() => setAsked(key)}>
                {QUESTIONS[key].title}…
              </MenuItem>
            ))}
        </MenuPopup>
      </Menu>
      <AskDialog
        asked={asked}
        label={label}
        onCancel={() => setAsked(undefined)}
        onSend={(command, retain) => void send(command, retain)}
      />
    </>
  )
}
