import { Button } from '@base-ui/react/button'
import { Input } from '@base-ui/react/input'
import { Popover } from '@base-ui/react/popover'
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react'

import type { ExecuteResult, SelectionTarget } from '../controller/types.ts'
import { useAction, useEditorcn } from './context.tsx'
import { ControlButton } from './control.tsx'

/** Event a surface dispatches on the editor root to open the link editor (Mod+K). */
export const EDIT_LINK_EVENT = 'editorcn:edit-link'

/**
 * Link editor (donor `LinkControl`).
 *
 * The target is captured when the editor opens, so moving focus into the
 * address field cannot change which text is linked. The owner validates the
 * address; a refusal is shown in place and nothing is written.
 */
export function LinkControl({ className }: { readonly className?: string }) {
  const { controller, labels, icons, container, run } = useEditorcn()
  const setLink = useAction('link:set')
  const unsetLink = useAction('link:unset')
  const [open, setOpen] = useState(false)
  const [href, setHref] = useState('')
  const [error, setError] = useState<string | null>(null)
  const target = useRef<SelectionTarget | null>(null)
  const openedFromEditor = useRef(false)
  const restoredEditorFocus = useRef(false)
  const inputId = useId()
  const errorId = useId()

  const openEditor = useCallback(
    (next: boolean, fromEditor = false) => {
      if (next) {
        openedFromEditor.current = fromEditor
        restoredEditorFocus.current = false
        const selection = controller.getState().selection
        target.current = selection
        setHref(
          selection === null ? '' : (controller.linkAt?.(selection) ?? ''),
        )
        setError(null)
      } else {
        target.current = null
      }
      setOpen(next)
    },
    [controller],
  )

  useEffect(() => {
    const root = controller.root
    if (root === null) return
    const onEdit = (event: Event) => {
      if (event.defaultPrevented || !setLink?.enabled) return
      event.preventDefault()
      openEditor(true, true)
    }
    root.addEventListener(EDIT_LINK_EVENT, onEdit)
    return () => root.removeEventListener(EDIT_LINK_EVENT, onEdit)
  }, [controller, openEditor, setLink?.enabled])

  if (setLink === null) return null

  const finish = (result: ExecuteResult, selection: SelectionTarget | null) => {
    if (target.current !== selection) return
    if (result.status === 'accepted') {
      restoredEditorFocus.current = controller.focus(result.selection ?? selection)
      openEditor(false)
    } else if (result.status === 'refused' || result.status === 'conflict') {
      setError(result.message)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const selection = target.current
    finish(await run(setLink, selection, { href }), selection)
  }

  const remove = async () => {
    const selection = target.current
    finish(await run('link:unset', selection), selection)
  }

  const linked = setLink.pressed === 'on' || setLink.pressed === 'mixed'

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && details.reason === 'escape-key' && openedFromEditor.current) {
          restoredEditorFocus.current = controller.focus(target.current)
        }
        openEditor(next)
      }}
    >
      <Popover.Trigger
        render={
          <ControlButton
            label={setLink.label}
            pressed={setLink.pressed ?? 'off'}
            unavailable={!setLink.enabled}
            reason={setLink.disabledReason}
            shortcut={setLink.shortcut}
            icon={icons[setLink.icon ?? 'link']}
            {...(className !== undefined && { className })}
          />
        }
      />
      <Popover.Portal container={container ?? undefined}>
        <Popover.Positioner
          className="ec-positioner"
          side="bottom"
          align="center"
          sideOffset={6}
          collisionPadding={8}
        >
          <Popover.Popup
            finalFocus={() => !restoredEditorFocus.current}
            className="ec-popover ec-link-editor"
            data-editorcn-chrome=""
            aria-label={labels.linkEditor}
          >
            <form noValidate onSubmit={submit} className="ec-link-form">
              <label htmlFor={inputId} className="ec-visually-hidden">
                {labels.linkInput}
              </label>
              <Input
                id={inputId}
                type="url"
                inputMode="url"
                autoComplete="url"
                className="ec-input"
                placeholder={labels.linkInputPlaceholder}
                value={href}
                aria-invalid={error !== null || undefined}
                aria-describedby={error === null ? undefined : errorId}
                onValueChange={(value) => {
                  setHref(value)
                  setError(null)
                }}
              />
              <Button type="submit" className="ec-button" data-tone="primary">
                {labels.linkSave}
              </Button>
              {linked && unsetLink?.enabled && (
                <Button
                  type="button"
                  className="ec-button"
                  onClick={() => void remove()}
                >
                  {labels.linkRemove}
                </Button>
              )}
            </form>
            {error !== null && (
              <p id={errorId} className="ec-field-error">
                {error}
              </p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
