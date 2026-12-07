import { describe, expect, it } from 'vitest'
import { resolvePaneColumnEdgeZone } from './tab-drop-zone'

// Panel 1000x800 at (0,100); the 36px tab strip sits on top, so the pane body starts at y=136.
const panel = { left: 0, top: 100, width: 1000, height: 800 }
const body = { left: 0, top: 136, width: 1000, height: 764 }

describe('resolvePaneColumnEdgeZone', () => {
  it('opens no split from inside the tab strip, even on a horizontal edge', () => {
    for (const point of [
      { x: 50, y: 110 },
      { x: 950, y: 110 },
      { x: 500, y: 110 },
      // Inside the 36px strip, past the old 32px guard.
      { x: 500, y: 134 }
    ]) {
      expect(
        resolvePaneColumnEdgeZone(panel, point, { bodyRect: body }),
        JSON.stringify(point)
      ).toBeNull()
      expect(resolvePaneColumnEdgeZone(panel, point), JSON.stringify(point)).toBeNull()
    }
  })

  it('splits on the pane body edges below the strip', () => {
    expect(resolvePaneColumnEdgeZone(panel, { x: 50, y: 200 }, { bodyRect: body })).toBe('left')
    expect(resolvePaneColumnEdgeZone(panel, { x: 950, y: 200 }, { bodyRect: body })).toBe('right')
    expect(resolvePaneColumnEdgeZone(panel, { x: 500, y: 200 }, { bodyRect: body })).toBe('up')
    expect(resolvePaneColumnEdgeZone(panel, { x: 500, y: 830 }, { bodyRect: body })).toBe('down')
    expect(resolvePaneColumnEdgeZone(panel, { x: 500, y: 500 }, { bodyRect: body })).toBeNull()
  })

  it('takes the strip height from the measured body, not the fallback constant', () => {
    const tallerStrip = { ...body, top: 140, height: 760 }
    expect(
      resolvePaneColumnEdgeZone(panel, { x: 500, y: 138 }, { bodyRect: tallerStrip })
    ).toBeNull()
    expect(resolvePaneColumnEdgeZone(panel, { x: 500, y: 140 }, { bodyRect: tallerStrip })).toBe(
      'up'
    )
  })
})
