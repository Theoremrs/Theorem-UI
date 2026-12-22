import { Popover } from '@base-ui/react/popover'
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react'

import type { SelectionTarget } from '../controller/types.ts'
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
  const inputId = useId()
  const errorId = useId()

  const openEditor = useCallback(
    (next: boolean) => {
      if (next) {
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
    const onEdit = () => {
      if (setLink?.enabled) openEditor(true)
    }
    root.addEventListener(EDIT_LINK_EVENT, onEdit)
    return () => root.removeEventListener(EDIT_LINK_EVENT, onEdit)
  }, [controller, openEditor, setLink?.enabled])

  if (setLink === null) return null

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const result = await run(setLink, target.current, { href })
    if (result.status === 'accepted') {
      openEditor(false)
    } else if (result.status === 'refused' || result.status === 'conflict') {
      setError(result.message)
    }
  }

  const remove = async () => {
    const result = await run('link:unset', target.current)
    if (result.status === 'accepted') openEditor(false)
    else if (result.status === 'refused' || result.status === 'conflict')
      setError(result.message)
  }

  const linked = setLink.pressed === 'on' || setLink.pressed === 'mixed'

  return (
    <Popover.Root open={open} onOpenChange={openEditor}>
      <Popover.Trigger
        disabled={!setLink.enabled}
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
            className="ec-popover ec-link-editor"
            data-editorcn-chrome=""
            aria-label={labels.linkEditor}
          >
            <form onSubmit={submit} className="ec-link-form">
              <label htmlFor={inputId} className="ec-visually-hidden">
                {labels.linkInput}
              </label>
              <input
                id={inputId}
                type="url"
                inputMode="url"
                autoComplete="url"
                className="ec-input"
                placeholder={labels.linkInputPlaceholder}
                value={href}
                aria-invalid={error !== null || undefined}
                aria-describedby={error === null ? undefined : errorId}
                onChange={(event) => {
                  setHref(event.target.value)
                  setError(null)
                }}
              />
              <button type="submit" className="ec-button" data-tone="primary">
                {labels.linkSave}
              </button>
              {linked && unsetLink?.enabled && (
                <button
                  type="button"
                  className="ec-button"
                  onClick={() => void remove()}
                >
                  {labels.linkRemove}
                </button>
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
