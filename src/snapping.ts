import type { Point } from './project'

type Bounds = Point & { width: number; height: number }
export type SnapTargets = Record<'x' | 'y', number[]>

export function anchors(bounds: Bounds): SnapTargets {
  const { x, y, width, height } = bounds
  return {
    x: [x, x + width / 2, x + width],
    y: [y, y + height / 2, y + height],
  }
}

export function nearestGuide(values: number[], targets: number[], tolerance: number) {
  let closest: { stop: number; shift: number } | undefined
  let distance = tolerance
  for (const value of values) {
    for (const stop of targets) {
      const shift = stop - value
      if (Math.abs(shift) > distance) continue
      closest = { stop, shift }
      distance = Math.abs(shift)
    }
  }
  return closest
}
