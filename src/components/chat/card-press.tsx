// SOURCING: @assistant-ui/generative-ui/react Button definition wrapped for
// presented cards only so each mounted undoable button tracks its own trusted
// click without modifying the shared library or adding a wrapper DOM element.
import {
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useRef,
} from 'react'
import type { ComponentProps } from 'react'
import type {
  GenerativeUIAction,
  GenerativeUILibrary,
} from '@assistant-ui/generative-ui/react'
import { createPressGate } from '@/lib/theorem/person-press'
import type { PressGate } from '@/lib/theorem/person-press'

interface CardPressContextValue {
  readonly press: PressGate
  readonly allowUndo: (run: () => void) => void
}

interface CardPressController extends CardPressContextValue {
  readonly consumeAction: () => boolean
}

export function createCardPress(): CardPressController {
  const press = createPressGate()
  let undoPermit = false
  return {
    press,
    allowUndo: (run: () => void) => {
      undoPermit = true
      try {
        run()
      } finally {
        undoPermit = false
      }
    },
    consumeAction: () => {
      if (undoPermit) {
        undoPermit = false
        return true
      }
      return press.consume()
    },
  }
}

export const CardPressContext = createContext<CardPressContextValue | null>(
  null,
)

/**
 * Wraps a generative UI library's `Button` for presented cards so each mounted
 * undoable button accepts only trusted clicks and Escape keys, remembers
 * whether the person started its active countdown, and lets only its own
 * delayed `$dispatch` through once.
 */
export function withCardButtonGate(
  base: GenerativeUILibrary,
): GenerativeUILibrary {
  const baseButton = base.Button
  if (!baseButton) return base
  const baseRender = baseButton.render
  return {
    ...base,
    Button: {
      ...baseButton,
      render: function CardButton(props) {
        const ctx = useContext(CardPressContext)
        const trustedClick = useRef(false)
        const undoable =
          ctx !== null &&
          Boolean(props.undoable) &&
          !props.submit &&
          typeof props.$dispatch === 'function'
        useEffect(() => {
          if (!undoable) trustedClick.current = false
        }, [undoable])
        const baseDispatch = props.$dispatch as
          ((action: GenerativeUIAction) => void) | undefined
        const nextProps =
          undoable && baseDispatch
            ? {
                ...props,
                $dispatch: (action: GenerativeUIAction) => {
                  if (!trustedClick.current) return
                  trustedClick.current = false
                  ctx.allowUndo(() => baseDispatch(action))
                },
              }
            : props
        const element = baseRender(nextProps)
        if (!undoable || !isValidElement<ComponentProps<'button'>>(element)) {
          return element
        }
        const innerOnClick = element.props.onClick
        const innerOnKeyDown = element.props.onKeyDown
        return cloneElement(element, {
          onClick: (event) => {
            if (!ctx.press.consume()) return
            // Clicking while counting down cancels the countdown rather than starting one.
            trustedClick.current = !trustedClick.current
            innerOnClick?.(event)
          },
          onKeyDown: (event) => {
            if (event.key === 'Escape') {
              if (!event.nativeEvent.isTrusted) return
              trustedClick.current = false
            }
            innerOnKeyDown?.(event)
          },
        })
      },
    },
  }
}
