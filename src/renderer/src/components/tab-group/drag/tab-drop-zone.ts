import type { TabDropZone } from './tab-drag-data'

/** Matches the pane tab strip height (`--split-tab-strip-height`, `--app-header-height`). */
export const TAB_GROUP_TAB_STRIP_HEIGHT_PX = 36

type PaneRect = { left: number; top: number; width: number; height: number }

export function resolveDropZone(
  rect: { left: number; top: number; width: number; height: number },
  point: { x: number; y: number }
): TabDropZone {
  const localX = point.x - rect.left
  const localY = point.y - rect.top
  const edgeWidthThreshold = rect.width * 0.1
  const edgeHeightThreshold = rect.height * 0.1
  const splitWidthThreshold = rect.width / 3

  // Keep a center merge zone and favor horizontal splits so nested layouts have stable drop targets.
  if (
    localX > edgeWidthThreshold &&
    localX < rect.width - edgeWidthThreshold &&
    localY > edgeHeightThreshold &&
    localY < rect.height - edgeHeightThreshold
  ) {
    return 'center'
  }

  if (localX < splitWidthThreshold) {
    return 'left'
  }
  if (localX > splitWidthThreshold * 2) {
    return 'right'
  }
  return localY < rect.height / 2 ? 'up' : 'down'
}

/** Outer band of a split pane panel where drags open another split. */
export function resolvePaneColumnEdgeZone(
  panelRect: PaneRect,
  point: { x: number; y: number },
  options?: {
    bodyRect?: PaneRect | null
    tabStripHeightPx?: number
  }
): Exclude<TabDropZone, 'center'> | null {
  const tabStripHeight = options?.tabStripHeightPx ?? TAB_GROUP_TAB_STRIP_HEIGHT_PX
  const bodyRect =
    options?.bodyRect ??
    ({
      left: panelRect.left,
      top: panelRect.top + tabStripHeight,
      width: panelRect.width,
      height: Math.max(0, panelRect.height - tabStripHeight)
    } satisfies PaneRect)

  // Reserve the strip for reordering; no split starts inside it, whatever the horizontal edge.
  if (bodyRect.height <= 0 || point.y < bodyRect.top) {
    return null
  }

  const localX = point.x - panelRect.left
  const horizontalEdge = panelRect.width * 0.2

  if (localX < horizontalEdge) {
    return 'left'
  }
  if (localX > panelRect.width - horizontalEdge) {
    return 'right'
  }

  const bodyLocalY = point.y - bodyRect.top
  const verticalEdge = bodyRect.height * 0.2

  if (bodyLocalY < verticalEdge) {
    return 'up'
  }
  if (bodyLocalY > bodyRect.height - verticalEdge) {
    return 'down'
  }
  return null
}

export type PaneColumnSplitTarget = {
  groupId: string
  zone: Exclude<TabDropZone, 'center'>
}
