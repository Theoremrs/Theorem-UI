import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { act, useEffect, useState } from 'react'
import {
  DEFAULT_APPEARANCE,
  resolveAppearance,
  useAppearance,
  useScopedAppearance,
} from '@/lib/appearance'
import {
  CdfProfileScope,
  useCdfPortalAttributes,
  useCdfPortalScopeStyle,
  useScopedCdfIdentity,
} from '@/components/ui/cdf-profile-scope'
import { Button } from '@/components/ui/button'
import { cleanup, render } from '../../../test/blocks/render'

function inlineVariables(element: HTMLElement) {
  return [...Array.from({ length: element.style.length }, (_, i) =>
    element.style.item(i),
  )].filter((name) => name.startsWith('--'))
}

function Probe({ id }: { id: string }) {
  const appearance = useScopedAppearance()
  const identity = useScopedCdfIdentity()
  const portal = useCdfPortalAttributes()
  const portalStyle = useCdfPortalScopeStyle()
  return (
    <div
      data-testid={id}
      data-radius={appearance.corners.composerCornerRecipe.radiusPx}
      data-identity={JSON.stringify(identity)}
      data-portal-attributes={Object.keys(portal.dataAttributes).length}
      data-portal-style={portalStyle ? Object.keys(portalStyle).length : 0}
    />
  )
}

function wrapperOf(container: HTMLElement, id: string) {
  return container.querySelector<HTMLElement>(`[data-testid="${id}"]`)!
    .parentElement!
}

describe('CdfProfileScope identity-only wrappers', () => {
  beforeEach(() => {
    useAppearance.setState({
      ...useAppearance.getState(),
      activeWorkspaceId: 'project:alpha',
      safeMode: false,
      committedCustomProfiles: {},
      customProfiles: {},
      previewTransaction: null,
      previewBackup: null,
    })
    useAppearance.getState().loadSelection(DEFAULT_APPEARANCE)
  })

  afterEach(async () => {
    await cleanup()
  })

  test('a scope with no override writes no inline variables and no scope attribute', async () => {
    const { container } = await render(
      <CdfProfileScope surfaceFamily="message" instanceId="message:1">
        <Probe id="plain" />
      </CdfProfileScope>,
    )
    const wrapper = wrapperOf(container, 'plain')
    expect(wrapper.hasAttribute('data-cdf-scope')).toBe(false)
    expect(inlineVariables(wrapper)).toEqual([])
    expect(wrapper.getAttribute('style')).toBeNull()
    expect(wrapper.getAttribute('data-cdf-workspace-id')).toBe('project:alpha')
    expect(wrapper.getAttribute('data-cdf-surface-family')).toBe('message')
    expect(wrapper.getAttribute('data-cdf-instance-id')).toBe('message:1')
    // Only the identity: no resolved appearance attributes ride along.
    expect(
      wrapper.getAttributeNames().filter((name) => name.startsWith('data-')),
    ).toEqual([
      'data-cdf-workspace-id',
      'data-cdf-surface-family',
      'data-cdf-instance-id',
    ])
  })

  test('an inert scope reuses the root appearance object', async () => {
    const root = useAppearance.getState().appearance
    const seen: { appearance?: unknown } = {}
    function Capture() {
      const appearance = useScopedAppearance()
      useEffect(() => {
        seen.appearance = appearance
      })
      return null
    }
    await render(
      <CdfProfileScope surfaceFamily="message" instanceId="message:1">
        <Capture />
      </CdfProfileScope>,
    )
    expect(seen.appearance).toBe(root)
  })

  test('portals under an inert scope see no scope, but the identity is still readable', async () => {
    const { container } = await render(
      <CdfProfileScope
        workspaceId="project:alpha"
        surfaceFamily="message"
        instanceId="message:1"
      >
        <Probe id="portal" />
      </CdfProfileScope>,
    )
    const probe = container.querySelector<HTMLElement>(
      '[data-testid="portal"]',
    )!
    expect(probe.dataset.portalAttributes).toBe('0')
    expect(probe.dataset.portalStyle).toBe('0')
    expect(JSON.parse(probe.dataset.identity!)).toMatchObject({
      workspaceId: 'project:alpha',
      surfaceFamily: 'message',
      instanceId: 'message:1',
    })
  })

  test('asContents keeps display: contents without any variables', async () => {
    const { container } = await render(
      <CdfProfileScope asContents surfaceFamily="message">
        <Probe id="contents" />
      </CdfProfileScope>,
    )
    const wrapper = wrapperOf(container, 'contents')
    expect(wrapper.style.display).toBe('contents')
    expect(inlineVariables(wrapper)).toEqual([])
    expect(wrapper.hasAttribute('data-cdf-scope')).toBe(false)
  })

  test('a family override puts variables on that family only', async () => {
    await act(async () => {
      useAppearance
        .getState()
        .setOverrides(
          { corners: { composerRadiusPx: 17 } },
          { level: 'surface-family', surfaceFamily: 'composer' },
        )
    })
    const { container } = await render(
      <div>
        <CdfProfileScope surfaceFamily="composer" instanceId="composer:1">
          <Probe id="composer" />
        </CdfProfileScope>
        <CdfProfileScope surfaceFamily="message" instanceId="message:1">
          <Probe id="message" />
        </CdfProfileScope>
      </div>,
    )
    const composer = wrapperOf(container, 'composer')
    const message = wrapperOf(container, 'message')
    expect(composer.hasAttribute('data-cdf-scope')).toBe(true)
    expect(inlineVariables(composer).length).toBeGreaterThan(20)
    expect(composer.style.getPropertyValue('--composer-radius')).toBe('17px')
    expect(
      container.querySelector('[data-testid="composer"]')!.getAttribute(
        'data-radius',
      ),
    ).toBe('17')
    expect(message.hasAttribute('data-cdf-scope')).toBe(false)
    expect(inlineVariables(message)).toEqual([])
    expect(
      container.querySelector('[data-testid="message"]')!.getAttribute(
        'data-radius',
      ),
    ).toBe('30')
  })

  test('a sibling family under an overridden parent gets the full root values', async () => {
    await act(async () => {
      useAppearance
        .getState()
        .setOverrides(
          { corners: { composerRadiusPx: 17 } },
          { level: 'surface-family', surfaceFamily: 'composer' },
        )
    })
    const { container } = await render(
      <CdfProfileScope surfaceFamily="composer">
        <CdfProfileScope surfaceFamily="message" instanceId="message:1">
          <Probe id="nested" />
        </CdfProfileScope>
      </CdfProfileScope>,
    )
    const nested = wrapperOf(container, 'nested')
    // The parent adds a composer patch, so the nested wrapper must restate the root
    // values or the parent's inherited variables would leak into the message family.
    expect(nested.hasAttribute('data-cdf-scope')).toBe(true)
    expect(nested.style.getPropertyValue('--composer-radius')).toBe(
      `${useAppearance.getState().appearance.corners.composerCornerRecipe.radiusPx}px`,
    )
    expect(
      container.querySelector('[data-testid="nested"]')!.getAttribute(
        'data-radius',
      ),
    ).toBe('30')
  })

  test('a workspace patch for a different workspace is a real scope', async () => {
    await act(async () => {
      useAppearance
        .getState()
        .setOverrides(
          { corners: { composerRadiusPx: 21 } },
          { level: 'this-workspace', workspaceId: 'project:beta' },
        )
    })
    const { container } = await render(
      <div>
        <CdfProfileScope workspaceId="project:beta">
          <Probe id="beta" />
        </CdfProfileScope>
        <CdfProfileScope workspaceId="project:gamma">
          <Probe id="gamma" />
        </CdfProfileScope>
      </div>,
    )
    expect(wrapperOf(container, 'beta').hasAttribute('data-cdf-scope')).toBe(
      true,
    )
    expect(
      container.querySelector('[data-testid="beta"]')!.getAttribute(
        'data-radius',
      ),
    ).toBe('21')
    expect(wrapperOf(container, 'gamma').hasAttribute('data-cdf-scope')).toBe(
      false,
    )
  })

  test('explicit overrides keep a real scope', async () => {
    const appearance = resolveAppearance(
      { preset: 'calm', overrides: { corners: { composerRadiusPx: 12 } } },
      {},
    )
    const { container } = await render(
      <div>
        <CdfProfileScope appearance={appearance}>
          <Probe id="explicit" />
        </CdfProfileScope>
        <CdfProfileScope workspaceOverrides={{ density: 'compact' }}>
          <Probe id="workspace" />
        </CdfProfileScope>
      </div>,
    )
    for (const id of ['explicit', 'workspace']) {
      const wrapper = wrapperOf(container, id)
      expect(wrapper.hasAttribute('data-cdf-scope')).toBe(true)
      expect(inlineVariables(wrapper).length).toBeGreaterThan(10)
    }
  })

  test('turning an override on and off keeps the children mounted', async () => {
    let mounts = 0
    let unmounts = 0
    function Stateful() {
      const [count, setCount] = useState(0)
      useEffect(() => {
        mounts++
        return () => {
          unmounts++
        }
      }, [])
      return (
        <Button data-testid="count" onClick={() => setCount(count + 1)}>
          {count}
        </Button>
      )
    }
    const { container } = await render(
      <CdfProfileScope surfaceFamily="composer" instanceId="composer:1">
        <Stateful />
      </CdfProfileScope>,
    )
    const button = container.querySelector<HTMLButtonElement>(
      '[data-testid="count"]',
    )!
    await act(async () => {
      button.click()
    })
    expect(button.textContent).toBe('1')
    const wrapper = button.parentElement!
    expect(wrapper.hasAttribute('data-cdf-scope')).toBe(false)

    await act(async () => {
      useAppearance
        .getState()
        .setOverrides(
          { corners: { composerRadiusPx: 17 } },
          { level: 'surface-family', surfaceFamily: 'composer' },
        )
    })
    expect(container.querySelector('[data-testid="count"]')).toBe(button)
    expect(button.parentElement).toBe(wrapper)
    expect(wrapper.hasAttribute('data-cdf-scope')).toBe(true)
    expect(button.textContent).toBe('1')

    await act(async () => {
      useAppearance.getState().resetOverrideKey('corners.composerRadiusPx', {
        level: 'surface-family',
        surfaceFamily: 'composer',
      })
    })
    expect(container.querySelector('[data-testid="count"]')).toBe(button)
    expect(wrapper.hasAttribute('data-cdf-scope')).toBe(false)
    expect(inlineVariables(wrapper)).toEqual([])
    expect(button.textContent).toBe('1')
    expect(mounts).toBe(1)
    expect(unmounts).toBe(0)
  })

  test('a disabled scope passes the parent appearance through, not the root', async () => {
    await act(async () => {
      useAppearance
        .getState()
        .setOverrides(
          { corners: { composerRadiusPx: 17 } },
          { level: 'surface-family', surfaceFamily: 'composer' },
        )
    })
    const { container } = await render(
      <CdfProfileScope surfaceFamily="composer">
        <CdfProfileScope enabled={false}>
          <Probe id="disabled" />
        </CdfProfileScope>
      </CdfProfileScope>,
    )
    expect(
      container.querySelector('[data-testid="disabled"]')!.getAttribute(
        'data-radius',
      ),
    ).toBe('17')
  })

  test('a disabled scope with no parent falls back to the root appearance', async () => {
    const { container } = await render(
      <CdfProfileScope enabled={false}>
        <Probe id="orphan" />
      </CdfProfileScope>,
    )
    expect(
      container.querySelector('[data-testid="orphan"]')!.getAttribute(
        'data-radius',
      ),
    ).toBe(
      String(
        useAppearance.getState().appearance.corners.composerCornerRecipe
          .radiusPx,
      ),
    )
  })
})
