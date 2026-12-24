// SOURCING: @tanstack/react-router Link to the Index's open item and Base UI Menu in the inspector's "Move to…" pattern (shell/chrome-menu), over components/index/queries for what a rule filed and the existing filing correction
import { Menu } from '@base-ui/react/menu'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import type {
  Collection,
  FilingRuleDocument,
} from '@/components/index/contract'
import { observer } from '@/components/index/observe'
import {
  useCollections,
  useCorrectFiling,
  useFilingRuleDocuments,
} from '@/components/index/queries'
import { ChromeMenuPopup, menuItem } from '@/components/shell/chrome-menu'
import { Button } from '@/components/ui/button'
import { describeError } from '@/lib/theorem/client'
import { SignInAgain } from './sign-in'
import { day, moveFailureOf, problemOf } from './words'

/** One document a rule filed, with the way to move it somewhere else. */
function FiledDocument({
  document,
  collections,
  onMoved,
}: {
  document: FilingRuleDocument
  collections: Collection[] | undefined
  /** Reads the list again, so the row shows where the document is now. */
  onMoved: () => unknown
}) {
  const correct = useCorrectFiling()
  const [movedTo, setMovedTo] = useState('')
  const outcome = useRef<HTMLParagraphElement>(null)
  const failure = correct.error ? moveFailureOf(correct.error) : undefined
  const gone = document.status === 'no-longer-exists'
  const name = document.title || document.documentId
  const receiptId = gone ? undefined : document.currentReceiptId
  const folder = gone ? undefined : document.folder
  const elsewhere = collections?.filter(
    (c) => c.collectionId !== (folder?.id ?? document.destination),
  )

  // The menu's button is disabled while moving, so focus is put on the answer.
  const settled = correct.isSuccess || correct.isError
  useEffect(() => {
    if (settled) outcome.current?.focus()
  }, [settled])

  const move = (to: Collection) => {
    setMovedTo('')
    correct.mutate(
      { receiptId: receiptId!, destinationCollectionId: to.collectionId },
      {
        onSuccess: (receipt) => {
          setMovedTo(to.name)
          observer().record({
            kind: 'filing_corrected',
            scope: { kind: 'home' },
            subjects: [document.documentId],
            detail: {
              from: receipt.fromCollectionId,
              to: receipt.toCollectionId,
            },
          })
          void onMoved()
        },
        onError: (error) => {
          if (moveFailureOf(error).reread) void onMoved()
        },
      },
    )
  }

  return (
    <li className="flex flex-col gap-0.5 py-1">
      <div className="flex justify-between gap-3">
        {gone ? (
          <span className="text-ink-muted">
            A document that no longer exists
          </span>
        ) : (
          <Link
            to="/index"
            search={{ item: document.documentId }}
            className="min-w-0 underline underline-offset-2 wrap-anywhere focus-visible:outline-2 focus-visible:outline-focus"
          >
            {name}
          </Link>
        )}
        {typeof document.filedAtMs === 'number' && (
          <span className="shrink-0 text-ink-muted">
            {day(document.filedAtMs)}
          </span>
        )}
      </div>
      {(folder || receiptId) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-ink-muted wrap-anywhere">
            {folder &&
              (folder.name
                ? `In ${folder.name}`
                : 'In a folder that no longer exists')}
          </span>
          {receiptId && (
            <Menu.Root>
              <Menu.Trigger
                render={<Button variant="outline" size="xs" />}
                aria-label={`Move to… ${name}`}
                disabled={correct.isPending || !elsewhere?.length}
              >
                Move to…
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner
                  side="bottom"
                  align="end"
                  sideOffset={4}
                  className="z-50"
                >
                  <ChromeMenuPopup className="max-h-72 min-w-48 overflow-y-auto">
                    {elsewhere?.map((collection) => (
                      <Menu.Item
                        key={collection.collectionId}
                        className={menuItem}
                        onClick={() => move(collection)}
                      >
                        <span className="truncate">{collection.name}</span>
                      </Menu.Item>
                    ))}
                  </ChromeMenuPopup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          )}
        </div>
      )}
      {failure ? (
        <p
          ref={outcome}
          role="alert"
          tabIndex={-1}
          className="text-error-ink focus-visible:outline-2 focus-visible:outline-focus"
        >
          {failure.text} {failure.signIn && <SignInAgain />}
        </p>
      ) : (
        // Present before anything is said in it, so that it is announced.
        <p
          ref={outcome}
          role="status"
          tabIndex={-1}
          className="text-ink-muted empty:sr-only focus-visible:outline-2 focus-visible:outline-focus"
        >
          {correct.isPending ? 'Moving…' : movedTo && `Moved to ${movedTo}.`}
        </p>
      )}
    </li>
  )
}

/** What one rule filed, read when the person asks. */
export function RuleDocuments({
  ruleId,
  name,
}: {
  ruleId: string
  name: string
}) {
  const [open, setOpen] = useState(false)
  const list = useId()
  const documents = useFilingRuleDocuments(ruleId, open)
  const collections = useCollections()
  return (
    <div className="flex flex-col gap-1">
      <Button
        size="xs"
        variant="ghost"
        className="self-start"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        aria-label={`${open ? 'Hide' : 'Show'} filed documents: ${name}`}
        onClick={() => setOpen(!open)}
      >
        {open ? 'Hide' : 'Show'} filed documents
      </Button>
      {open && (
        <div id={list} className="text-sm">
          {documents.isPending ? (
            <p role="status" className="text-ink-muted">
              Reading filed documents…
            </p>
          ) : problemOf(documents.error).code === 'rule_not_found' ? (
            <p role="status" className="text-ink-muted">
              This rule is no longer there.
            </p>
          ) : !documents.data ? (
            <p
              role="alert"
              className="flex flex-wrap items-center gap-2 text-error-ink"
            >
              The filed documents could not be read.{' '}
              {describeError(documents.error)}
              <Button
                size="xs"
                variant="outline"
                onClick={() => void documents.refetch()}
              >
                Try again
              </Button>
            </p>
          ) : documents.data.length ? (
            <ul className="flex max-h-64 flex-col divide-y divide-separator overflow-auto">
              {documents.data.map((document) => (
                <FiledDocument
                  key={document.receiptId}
                  document={document}
                  collections={collections.data}
                  onMoved={() => documents.refetch()}
                />
              ))}
            </ul>
          ) : (
            <p className="text-ink-muted">No filed documents to show.</p>
          )}
        </div>
      )}
    </div>
  )
}
