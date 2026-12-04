import Konva from 'konva'
import { isPath, type Shape } from './project'

export const textLineHeight = 1.25

export function shapeAttrs(shape: Shape) {
  const { id, x, y, rotation, scaleX, scaleY, kind } = shape
  const base = { id, x, y, rotation, scaleX, scaleY, skewX: shape.skewX ?? 0, skewY: shape.skewY ?? 0, name: 'object' }
  if (kind === 'text') {
    const { text, fontFamily, fontSize, fill } = shape
    return { ...base, text, fontFamily, fontSize, fill, lineHeight: textLineHeight }
  }
  if (isPath(shape)) {
    const { points, stroke, strokeWidth } = shape
    return { ...base, points, stroke, strokeWidth, lineCap: 'round' as const, lineJoin: 'round' as const, hitStrokeWidth: Math.max(8, strokeWidth) }
  }
  const { width, height, fill, stroke, strokeWidth } = shape
  const geometry = kind === 'ellipse'
    ? { radiusX: width / 2, radiusY: height / 2, offsetX: -width / 2, offsetY: -height / 2 }
    : { width, height }
  return { ...base, ...geometry, fill, stroke, strokeWidth }
}

export function makeNode(shape: Shape): Konva.Shape {
  const attrs = shapeAttrs(shape)
  switch (shape.kind) {
    case 'rect': return new Konva.Rect(attrs)
    case 'ellipse': return new Konva.Ellipse(attrs)
    case 'line':
    case 'pen': return new Konva.Line(attrs)
    case 'text': return new Konva.Text(attrs)
  }
}
