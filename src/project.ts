export const shapeNames = {
  rect: '矩形',
  ellipse: '椭圆',
  line: '直线',
  pen: '画笔',
  text: '文字',
}

export type ShapeKind = keyof typeof shapeNames
export type Tool = ShapeKind | 'select' | 'hand'
export type Point = { x: number; y: number }

interface Transform extends Point {
  id: string
  layerId: string
  rotation: number
  scaleX: number
  scaleY: number
  skewX?: number
  skewY?: number
}

export type Shape = Transform & (
  | { kind: 'rect' | 'ellipse'; width: number; height: number; fill: string; stroke: string; strokeWidth: number }
  | { kind: 'line' | 'pen'; points: number[]; stroke: string; strokeWidth: number }
  | { kind: 'text'; text: string; fill: string; fontFamily: string; fontSize: number }
)

export interface Project {
  format: 'moxian'
  version: 2
  width: number
  height: number
  background: string
  layers: Layer[]
  objects: Shape[]
}

export interface Layer {
  id: string
  name: string
  visible: boolean
  locked: boolean
}

export const fonts = ['Microsoft YaHei', 'SimSun', 'KaiTi', 'Arial', 'Georgia', 'Consolas']
export const fontNames = ['微软雅黑', '宋体', '楷体', 'Arial', 'Georgia', 'Consolas']
export const swatches = [
  { name: '黑色', value: '#000000' },
  { name: '白色', value: '#FFFFFF' },
  { name: '灰色', value: '#808080' },
  { name: '红色', value: '#FF0000' },
  { name: '橙色', value: '#FFA500' },
  { name: '黄色', value: '#FFFF00' },
  { name: '绿色', value: '#008000' },
  { name: '蓝色', value: '#0000FF' },
  { name: '紫色', value: '#800080' },
]

export function blankProject(): Project {
  return {
    format: 'moxian', version: 2, width: 960, height: 600, background: '#FFFFFF',
    layers: [newLayer('图层 1')], objects: [],
  }
}

export function newLayer(name: string): Layer {
  return { id: crypto.randomUUID(), name, visible: true, locked: false }
}

export function newShape(kind: ShapeKind, point: Point, layerId: string): Shape {
  const base = { ...point, id: crypto.randomUUID(), layerId, rotation: 0, scaleX: 1, scaleY: 1 }
  const stroke = '#27745D'
  const strokeWidth = 2
  switch (kind) {
    case 'rect':
    case 'ellipse':
      return { ...base, kind, width: 0, height: 0, stroke, strokeWidth, fill: '#E9F3EB' }
    case 'line':
    case 'pen':
      return { ...base, kind, stroke, strokeWidth, points: [0, 0, 0, 0] }
    case 'text':
      return { ...base, kind, text: '', fontFamily: fonts[0], fontSize: 28, fill: '#202D28' }
  }
}

export function objectsByLayer(project: Project) {
  const grouped = new Map(project.layers.map((layer) => [layer.id, [] as Shape[]]))
  for (const object of project.objects) grouped.get(object.layerId)?.push(object)
  return grouped
}

export function isPath(shape: Shape): shape is Extract<Shape, { points: number[] }> {
  return shape.kind === 'line' || shape.kind === 'pen'
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(value)
}

type LegacyShape<T = Shape> = T extends Shape ? Omit<T, 'layerId'> : never

function isShape(value: unknown): value is LegacyShape & { layerId?: unknown } {
  if (!isRecord(value) || !isId(value.id)) return false
  if (!isNumber(value.x, -1e7, 1e7) || !isNumber(value.y, -1e7, 1e7)) return false
  if (!isNumber(value.rotation, -1e6, 1e6) || !isNumber(value.scaleX, 0.000001, 1e6) || !isNumber(value.scaleY, 0.000001, 1e6)) return false
  if ((value.skewX !== undefined && !isNumber(value.skewX, -1e6, 1e6)) ||
      (value.skewY !== undefined && !isNumber(value.skewY, -1e6, 1e6))) return false
  if (value.kind === 'text') {
    return typeof value.text === 'string' && value.text.length <= 5000 && value.text.trim().length > 0 &&
      isColor(value.fill) && typeof value.fontFamily === 'string' && fonts.includes(value.fontFamily) &&
      isNumber(value.fontSize, 6, 200)
  }
  if (!isColor(value.stroke) || !isNumber(value.strokeWidth, 1, 40)) return false
  if (value.kind === 'rect' || value.kind === 'ellipse') {
    return isColor(value.fill) && isNumber(value.width, 1, 4096) && isNumber(value.height, 1, 4096)
  }
  if (value.kind === 'line' || value.kind === 'pen') {
    return Array.isArray(value.points) && value.points.length >= 4 && value.points.length % 2 === 0 &&
      value.points.length <= (value.kind === 'line' ? 4 : 20000) &&
      value.points.every((coordinate) => isNumber(coordinate, -4096, 4096))
  }
  return false
}

function isLayer(value: unknown): value is Layer {
  return isRecord(value) && isId(value.id) && typeof value.name === 'string' &&
    value.name.trim().length > 0 && value.name.length <= 80 &&
    typeof value.visible === 'boolean' && typeof value.locked === 'boolean'
}

export function parseProject(content: string): Project {
  const file: unknown = JSON.parse(content)
  if (!isRecord(file) || file.format !== 'moxian' || (file.version !== 1 && file.version !== 2) ||
      !isNumber(file.width, 200, 4096) || !isNumber(file.height, 200, 4096) ||
      !Number.isInteger(file.width) || !Number.isInteger(file.height) ||
      !isColor(file.background) || !Array.isArray(file.objects) || !file.objects.every(isShape) ||
      new Set(file.objects.map((object) => object.id)).size !== file.objects.length) {
    throw new Error('工程文件格式不受支持。')
  }
  const layers: unknown = file.version === 1 ? [newLayer('图层 1')] : file.layers
  if (!Array.isArray(layers) || layers.length === 0 || !layers.every(isLayer)) {
    throw new Error('图层数据不完整。')
  }
  const layerIds = new Set(layers.map((layer) => layer.id))
  if (layerIds.size !== layers.length) throw new Error('图层编号重复。')
  const objects = file.objects.map((object) => {
    const layerId = file.version === 1 ? layers[0].id : object.layerId
    if (!isId(layerId) || !layerIds.has(layerId)) throw new Error('图稿对象引用了不存在的图层。')
    return { ...object, layerId }
  })
  return {
    format: 'moxian',
    version: 2,
    width: file.width,
    height: file.height,
    background: file.background,
    layers,
    objects,
  }
}
