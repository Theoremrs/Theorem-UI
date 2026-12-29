import { useEffect, useRef, type ReactNode, type RefObject } from 'react'

import { useEditorcn, useEditorState } from './context.tsx'

const hasNativeFocusgroup = () =>
  typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype

const ITEMS = 'button:not([hidden]), [role="button"]:not([hidden])'

/**
 * One tab stop, arrow keys between controls.
 *
 * The toolbar carries `focusgroup="toolbar wrap"`; where the browser does not
 * implement focusgroup this installs the roving-tabindex equivalent (and only
 * then), following the Modern Web Guidance toolbar pattern.
 */
export function useRovingFocus(
  ref: RefObject<HTMLElement | null>,
  orientation: 'horizontal' | 'vertical' = 'horizontal',
) {
  useEffect(() => {
    const bar = ref.current
    if (bar === null || hasNativeFocusgroup()) return
    const items = () =>
      Array.from(bar.querySelectorAll<HTMLElement>(ITEMS)).filter(
        (item) => item.closest('[data-ec-roving]') === bar,
      )
    const reset = () => {
      const all = items()
      const current = all.find((item) => item.tabIndex === 0) ?? all[0]
      for (const item of all) item.tabIndex = item === current ? 0 : -1
    }
    const onFocusIn = (event: FocusEvent) => {
      const all = items()
      const target = event.target as HTMLElement
      if (!all.includes(target)) return
      for (const item of all) item.tabIndex = item === target ? 0 : -1
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const all = items()
      const index = all.indexOf(event.target as HTMLElement)
      if (index < 0) return
      const rtl = getComputedStyle(bar).direction === 'rtl'
      const steps: Record<string, number> =
        orientation === 'vertical'
          ? { ArrowDown: 1, ArrowUp: -1 }
          : { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }
      let next: number | null = null
      if (event.key in steps) {
        next = (index + steps[event.key]! + all.length) % all.length
      } else if (event.key === 'Home') {
        next = 0
      } else if (event.key === 'End') {
        next = all.length - 1
      }
      if (next === null) return
      event.preventDefault()
      all[next]!.focus()
    }
    reset()
    const observer = new MutationObserver(reset)
    observer.observe(bar, { childList: true, subtree: true })
    bar.addEventListener('focusin', onFocusIn)
    bar.addEventListener('keydown', onKeyDown)
    return () => {
      observer.disconnect()
      bar.removeEventListener('focusin', onFocusIn)
      bar.removeEventListener('keydown', onKeyDown)
    }
  }, [ref, orientation])
}

export interface ToolbarProps {
  readonly children: ReactNode
  readonly className?: string
  readonly label?: string
  /** Stick to the top of the scroll container (document profiles). */
  readonly sticky?: boolean
}

/**
 * An explicit toolbar. Optional on every profile: the composer uses only the
 * selection bubble, a page may add this where it helps.
 */
export function Toolbar({
  children,
  className,
  label,
  sticky = false,
}: ToolbarProps) {
  const { labels, variant } = useEditorcn()
  const editable = useEditorState((state) => state.editable)
  const ref = useRef<HTMLDivElement>(null)
  useRovingFocus(ref)
  if (!editable) return null
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={label ?? labels.toolbar}
      aria-orientation="horizontal"
      className={['ec-toolbar', className].filter(Boolean).join(' ')}
      data-variant={variant}
      data-sticky={sticky ? '' : undefined}
      data-editorcn-chrome=""
      data-ec-roving=""
      {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
    >
      {children}
    </div>
  )
}

export function ControlsGroup({
  children,
  label,
  className,
}: {
  readonly children: ReactNode
  readonly label: string
  readonly className?: string
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={['ec-group', className].filter(Boolean).join(' ')}
    >
      {children}
    </div>
  )
}

export function ToolbarSeparator() {
  return (
    <span
      role="separator"
      aria-orientation="vertical"
      className="ec-separator"
    />
  )
}
