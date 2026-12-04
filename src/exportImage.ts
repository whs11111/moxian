import Konva from 'konva'
import { makeNode, textLineHeight } from './drawing'
import { isPath, objectsByLayer, type Project, type Shape } from './project'

export type ImageFormat = 'png' | 'svg'
const svgNamespace = 'http://www.w3.org/2000/svg'

function svgElement(name: string, attributes: Record<string, string | number> = {}) {
  const element = document.createElementNS(svgNamespace, name)
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value))
  return element
}

function svgShape(shape: Shape) {
  const { x, y, rotation, scaleX, scaleY } = shape
  const transform = `translate(${x} ${y}) rotate(${rotation}) matrix(1 ${shape.skewY ?? 0} ${shape.skewX ?? 0} 1 0 0) scale(${scaleX} ${scaleY})`
  if (shape.kind === 'text') {
    const { fill, fontFamily, fontSize, text } = shape
    const element = svgElement('text', {
      transform, fill, 'font-family': fontFamily, 'font-size': fontSize,
    })
    element.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve')
    // Match the Canvas text baselines so the SVG stays editable at the same position.
    const context = document.createElement('canvas').getContext('2d')!
    context.font = `${fontSize}px "${fontFamily}"`
    const metrics = context.measureText('M')
    const baselineOffset = ((metrics.fontBoundingBoxAscent ?? metrics.actualBoundingBoxAscent) -
      (metrics.fontBoundingBoxDescent ?? metrics.actualBoundingBoxDescent)) / 2
    const lineHeight = fontSize * textLineHeight
    text.split(/\r?\n/).forEach((line, index) => {
      const tspan = svgElement('tspan', { x: 0, y: (index + 0.5) * lineHeight + baselineOffset })
      tspan.textContent = line.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '\uFFFD')
      element.append(tspan)
    })
    return element
  }

  const stroke = { transform, stroke: shape.stroke, 'stroke-width': shape.strokeWidth }
  if (isPath(shape)) {
    return svgElement('polyline', {
      ...stroke, fill: 'none', points: shape.points.join(' '), 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    })
  }
  const { fill, width, height } = shape
  if (shape.kind === 'ellipse') {
    return svgElement('ellipse', { ...stroke, fill, cx: width / 2, cy: height / 2, rx: width / 2, ry: height / 2 })
  }
  return svgElement('rect', { ...stroke, fill, width, height })
}

function exportSvg(project: Project) {
  const { width, height, background, layers } = project
  const root = svgElement('svg', { width, height, viewBox: `0 0 ${width} ${height}`, overflow: 'hidden' })
  root.append(svgElement('rect', { width, height, fill: background }))
  const grouped = objectsByLayer(project)
  for (const layer of layers) {
    if (!layer.visible) continue
    const group = svgElement('g', { id: `layer-${layer.id}` })
    const title = svgElement('title')
    title.textContent = layer.name
    group.append(title)
    for (const shape of grouped.get(layer.id) ?? []) group.append(svgShape(shape))
    root.append(group)
  }
  return new TextEncoder().encode(new XMLSerializer().serializeToString(root))
}

async function exportPng(project: Project) {
  const { width, height, background, layers } = project
  const grouped = objectsByLayer(project)
  const drawing = new Konva.Group()
  drawing.add(new Konva.Rect({ width, height, fill: background }))
  for (const layer of layers) {
    if (!layer.visible) continue
    for (const shape of grouped.get(layer.id) ?? []) drawing.add(makeNode(shape))
  }
  try {
    const canvas = drawing.toCanvas({ x: 0, y: 0, width, height, pixelRatio: 1 })
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result)
        else reject(new Error('PNG 图像生成失败。'))
      }, 'image/png')
    })
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    drawing.destroy()
  }
}

export function exportImage(project: Project, format: ImageFormat) {
  return format === 'svg' ? exportSvg(project) : exportPng(project)
}
