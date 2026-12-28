import '@/lib/openui-devtools-off'

import {
  HeadContent,
  Link,
  Scripts,
  createRootRouteWithContext,
} from '@tanstack/react-router'
import { ThemeProvider } from 'next-themes'
import {
  PreviewThemeBridge,
  THEME_STORAGE_KEY,
} from '@/components/appearance/preview-theme-bridge'
import type { QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import type { ReactNode } from 'react'

import { SignInReturn } from '@/components/connections/sign-in-return'
import { SafeAppearanceBanner } from '@/components/appearance/safe-appearance-banner'
import { MotionRoot } from '@/components/motion'
import { getDesktopHost, isDesktopDocument } from '@/lib/desktop/host'
import { reportUnsaved } from '@/lib/desktop/unsaved'
import { registerLiveBlocks } from '@/lib/blocks'
import { registerBuiltinHandlers } from '@/lib/handlers/builtins'
import { appearanceScript } from '@/lib/appearance'
import appCss from '../styles.css?url'

// Every view that shows a workspace file asks the registry which handler opens it.
registerBuiltinHandlers()
registerLiveBlocks()

interface RouterContext {
  queryClient: QueryClient
}

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      {
        name: 'viewport',
        content: 'width=device-width, initial-scale=1, viewport-fit=cover',
      },
      { name: 'color-scheme', content: 'light dark' },
      { name: 'text-scale', content: 'scale' },
      { title: 'Theorem' },
      { name: 'description', content: 'Chat with the Theorem agent.' },
    ],
    links: [{ rel: 'stylesheet', href: appCss }],
    scripts: [{ children: appearanceScript }],
  }),
  shellComponent: RootDocument,
  notFoundComponent: NotFound,
})

function NotFound() {
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-background text-center">
      <p className="font-heading text-[20px] font-medium">
        Nothing here
      </p>
      <Link to="/" className="text-sm text-link underline underline-offset-2">
        Start a new chat
      </Link>
    </div>
  )
}

function RootDocument({ children }: { children: ReactNode }) {
  // The desktop host waits for unsaved edits before it quits.
  useEffect(() => {
    const host = getDesktopHost()
    return host ? reportUnsaved(host) : undefined
  }, [])
  // The terminal surfaces follow colours a person sets on the root; each
  // built-in palette's own are already in palettes.css for the first paint.
  useEffect(() => {
    void import('@/components/terminal/live-terminal-theme')
  }, [])
  // The paper surfaces' grain, baked once and shared (lib/paper-texture.ts).
  useEffect(() => {
    void import('@/lib/paper-texture').then(({ applyPaperTexture }) => applyPaperTexture())
  }, [])
  return (
    // next-themes sets the .dark class and appearanceScript sets data-palette before paint, so the server markup differs by design.
    // data-theorem-desktop is DESKTOP_DOCUMENT_ATTRIBUTE: getDesktopHost() reads it.
    <html
      lang="en"
      data-theorem-desktop={isDesktopDocument() ? '' : undefined}
      suppressHydrationWarning
    >
      <head>
        <HeadContent />
      </head>
      <body>
        {/* The app's theme is stored under its own key, apart from any other app on this origin. */}
        <ThemeProvider
          storageKey={THEME_STORAGE_KEY}
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <MotionRoot />
          <PreviewThemeBridge />
          <SafeAppearanceBanner />
          {/* A sign-in the person was sent back from is finished on whatever page they return to. */}
          <SignInReturn />
          {children}
        </ThemeProvider>
        <Scripts />
      </body>
    </html>
  )
}
