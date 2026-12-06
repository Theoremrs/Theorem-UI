// SOURCING: none — stands in for upstream's ~/components/ui/shared-tooltip in the reference harness. The
// checkout's ui/panel-tab-close-button.tsx imports SharedTooltipTrigger but only renders it when given a
// `tooltip`, which the composition never passes; the real module pulls the app's tooltip provider and its
// window-controls-overlay lib. If anything did call it, it renders its trigger without a tooltip.
import { cloneElement } from 'react'

export function SharedTooltipTrigger({ render }) {
  return cloneElement(render)
}
