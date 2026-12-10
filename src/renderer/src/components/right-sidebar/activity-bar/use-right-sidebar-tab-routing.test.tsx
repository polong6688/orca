// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { makeVisiblePendingWorktreeCreation } from '@/lib/workspace/creation/pending-worktree-creation.test-fixture'
import type { ActivityBarItem } from './activity-bar-buttons'
import { useRightSidebarTabRouting } from './use-right-sidebar-tab-routing'

const initial = useAppStore.getState()
afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
})

const item = (id: ActivityBarItem['id']): ActivityBarItem => ({
  id,
  title: id,
  icon: () => null,
  shortcut: ''
})
const WORKSPACE_TABS = [item('explorer'), item('ports')]
const CREATION_TABS = [item('explorer')]

function mountRouting(visibleItems: ActivityBarItem[]): (items: ActivityBarItem[]) => void {
  const { rerender } = renderHook(
    (items: ActivityBarItem[]) =>
      useRightSidebarTabRouting({
        visibleItems: items,
        activeFolderWorkspaceKey: null,
        pluginSystemEnabled: false,
        pluginFetchStatus: 'ready',
        installedPluginTabKeys: new Set(),
        isBotPage: false
      }),
    { initialProps: visibleItems }
  )
  return rerender
}

function setCreationShown(shown: boolean): void {
  act(() =>
    useAppStore.setState({
      activeView: 'terminal',
      pendingWorktreeCreations: { c1: makeVisiblePendingWorktreeCreation('c1') },
      activePendingCreationId: shown ? 'c1' : null
    })
  )
}

const published = (): string | null => useAppStore.getState().rightSidebarEffectiveTab

it('keeps the tab published before creation instead of the creation strip fallback', () => {
  useAppStore.setState({ rightSidebarTab: 'ports' })
  const rerender = mountRouting(WORKSPACE_TABS)
  expect(published()).toBe('ports')

  setCreationShown(true)
  rerender(CREATION_TABS)
  expect(published()).toBe('ports')

  setCreationShown(false)
  rerender(WORKSPACE_TABS)
  expect(published()).toBe('ports')
})

it('publishes nothing when mounted during creation, then the shown tab once it ends', () => {
  useAppStore.setState({ rightSidebarTab: 'ports' })
  setCreationShown(true)
  mountRouting(CREATION_TABS)
  expect(published()).toBeNull()

  setCreationShown(false)
  expect(published()).toBe('explorer')
})

it('keeps the published tab when the sidebar remounts during creation and it is cancelled', () => {
  useAppStore.setState({ rightSidebarTab: 'ports' })
  mountRouting(WORKSPACE_TABS)
  setCreationShown(true)

  cleanup()
  expect(published()).toBe('ports')
  const rerender = mountRouting(CREATION_TABS)
  expect(published()).toBe('ports')

  // The cancel must find the tab still published: the strip's own tabs only return with the next render.
  useAppStore.setState({ activePendingCreationId: null })
  expect(published()).toBe('ports')
  rerender(WORKSPACE_TABS)
  expect(published()).toBe('ports')
})
