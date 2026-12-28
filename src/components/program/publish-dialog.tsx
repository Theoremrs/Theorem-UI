// SOURCING: ui Dialog over Base UI (focus trap, Escape, focus return) and
// @tanstack/react-query over programmable_graph_apply's publish action; zustand holds
// whether the dialog is open, since the toolbar and a refused run both open it.
// What is sent is the definition on screen, so what is published is what was read.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef } from 'react'
import { create } from 'zustand'
import { Alert, AlertDescription } from '@/components/coss/alert'
import { Button } from '@/components/ui/button'
import { useAllowSettle } from '@/components/ui/use-allow-settle'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { VisibleText } from '@/components/ui/visible-text'
import {
  programKeys,
  publishedVersions,
  publishProgram,
} from '@/lib/program/api'
import type { ProgramDefinition } from '@/lib/program/contracts'
import { hostRefusal, hostSteps, startsOnItsOwn } from '@/lib/program/publish'
import type { HostStep } from '@/lib/program/publish'
import { useProgramDoc } from '@/lib/program/store'
import { describeError } from '@/lib/theorem/client'

export const usePublishDialog = create<{
  open: boolean
  setOpen: (open: boolean) => void
}>((set) => ({ open: false, setOpen: (open) => set({ open }) }))

/** Edits the saved graph does not hold yet. */
const useUnsaved = () =>
  useProgramDoc((doc) => doc.definitionRevision !== doc.savedDefinition)

/** Whether Theorem lists the version on screen among this person's publications. */
export function usePublished(): boolean {
  const contentId = useProgramDoc((doc) => doc.contentId)
  const unsaved = useUnsaved()
  const published = useQuery({
    // Under the catalog's key, so whatever refreshes the catalog refreshes this.
    queryKey: [...programKeys.catalog(), 'published'],
    queryFn: publishedVersions,
    retry: false,
  })
  return (
    !unsaved &&
    contentId !== undefined &&
    (published.data?.includes(contentId) ?? false)
  )
}

const STEP_WORDS: Record<HostStep['kind'], string> = {
  code: 'runs code',
  person: 'uses the person worker',
  worker: 'sends data to a worker address written in this graph',
  nested: 'runs another program, the version pinned in it',
}

export function Steps({ steps }: { steps: Array<HostStep> }) {
  return (
    <section aria-label="Steps that can reach the server" className="min-w-0">
      <h3 className="font-medium">Steps that can reach the server</h3>
      <p className="text-ink-muted">
        If your sign-in has host access, publishing vouches for these: when
        someone with host access runs this version, they run with that person’s
        access. Read them first.
      </p>
      <ul className="mt-1 flex flex-col gap-1">
        {steps.map((step) => (
          <li key={`${step.kind}:${step.nodeId}`} className="break-words">
            <span className="font-medium">
              <VisibleText text={step.nodeId} />
            </span>{' '}
            {STEP_WORDS[step.kind]}
            {step.address ? (
              <>
                : <VisibleText text={step.address} />
              </>
            ) : (
              ''
            )}
            {step.source && (
              <details>
                <summary className="cursor-pointer text-ink-muted">
                  Show the code
                </summary>
                <pre
                  tabIndex={0}
                  className="max-h-40 overflow-auto rounded-md border border-separator p-2 text-xs whitespace-pre-wrap"
                >
                  <VisibleText text={step.source} />
                </pre>
              </details>
            )}
            {step.kind === 'code' && !step.source && (
              <p className="text-ink-muted">Its code can’t be shown here.</p>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-ink-muted">
        Theorem does not say who wrote or last changed a graph. Someone else, or
        an agent, may have.
      </p>
    </section>
  )
}

function DialogError({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <Alert variant="error" className="px-2.5 py-2">
      <AlertDescription className="text-xs break-words">
        <VisibleText text={describeError(error)} />
      </AlertDescription>
    </Alert>
  )
}

function PublishBody({ program }: { program: ProgramDefinition }) {
  const client = useQueryClient()
  const generation = useProgramDoc((doc) => doc.generation)
  const contentId = useProgramDoc((doc) => doc.contentId)
  const definitionRevision = useProgramDoc((doc) => doc.definitionRevision)
  const unsaved = useUnsaved()
  const published = usePublished()
  const publish = useMutation({
    mutationFn: publishProgram,
    onSuccess: (_answer, sent) => {
      void client.invalidateQueries({ queryKey: programKeys.catalog() })
      void client.invalidateQueries({ queryKey: programKeys.list() })
      // The refusal on screen was about this version, which is published now.
      const doc = useProgramDoc.getState()
      if (
        doc.program === sent &&
        hostRefusal(doc.run?.failure) === 'unpublished'
      ) {
        doc.setRunFailure(undefined)
      }
    },
  })
  // isPending arrives a tick late, so a second click in the same one is stopped here.
  const sending = useRef(false)
  // An edit makes another definition, which the last answer says nothing about.
  const justPublished = publish.isSuccess && publish.variables === program
  const cannotPublish = unsaved || publish.isPending || justPublished
  // generation + contentId + definitionRevision changes on every open, edit, undo/redo, or save.
  const settleFingerprint = `${generation}:${contentId ?? ''}:${definitionRevision}`
  const { allowButtonProps } = useAllowSettle(!cannotPublish, settleFingerprint)
  const { onClick: guardClick, ...guardRest } = allowButtonProps(
    () => {},
    cannotPublish,
  )
  const steps = hostSteps(program)
  const trigger = startsOnItsOwn(program)
  return (
    <>
      <DialogHeader>
        <DialogTitle>Publish this version</DialogTitle>
        <DialogDescription>
          Publishing records “<VisibleText text={program.name} />” exactly as it
          is on screen and adds it to this workspace’s tools, so people and
          agents here can call it. After any edit, publish again. Versions
          published earlier stay.
        </DialogDescription>
      </DialogHeader>
      {steps.length > 0 && <Steps steps={steps} />}
      {program.parent_program_id && <p>This graph was forked from another.</p>}
      {trigger && (
        <p className="break-words">
          It is set to start on its own, <VisibleText text={trigger} />.
          Publishing also puts it in place as a standing program, so treat it as
          able to start without you.
        </p>
      )}
      <DialogError error={publish.error} />
      <p role="status" className="text-ink-muted empty:hidden">
        {unsaved
          ? 'Your latest edits are not saved yet. You can publish once they are.'
          : justPublished
            ? 'Published. Run the graph to use this version.'
            : published
              ? 'You have published this version.'
              : ''}
      </p>
      {/* Focusable when disabled: publishing must not drop the keyboard out of the dialog. */}
      <Button
        className="self-end data-disabled:opacity-50"
        focusableWhenDisabled
        {...guardRest}
        onClick={(event) => {
          guardClick(event)
          if (event.defaultPrevented || sending.current) return
          sending.current = true
          publish.mutate(program, {
            onSettled: () => {
              sending.current = false
            },
          })
        }}
      >
        {publish.isPending
          ? 'Publishing'
          : published && !justPublished
            ? 'Publish again'
            : 'Publish'}
      </Button>
    </>
  )
}

export function PublishDialog() {
  const open = usePublishDialog((state) => state.open)
  const setOpen = usePublishDialog((state) => state.setOpen)
  const program = useProgramDoc((doc) => doc.program)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        {program && <PublishBody program={program} />}
      </DialogContent>
    </Dialog>
  )
}

/** A refused run's reason, with what to do about it when host access was the reason. */
export function RunFailure({ failure }: { failure: string | undefined }) {
  const setOpen = usePublishDialog((state) => state.setOpen)
  const refusal = hostRefusal(failure)
  return (
    <>
      <DialogError error={failure} />
      {refusal === 'unpublished' && (
        <>
          <p>
            Nobody with host access has published this version, so its steps ran
            without yours. Review it, publish it, then run it again.
          </p>
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Publish this version
          </Button>
        </>
      )}
      {refusal === 'no-access' && (
        <p>
          A step here needs host access, which this run did not have. The owner
          of this server has to publish this version and run it, with a sign-in
          that has host access. Publishing it from here will not give this
          sign-in host access.
        </p>
      )}
    </>
  )
}
