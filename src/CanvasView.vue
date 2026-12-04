<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import Konva from 'konva'
import { clamp, isPath, newShape, type Point, type Project, type Shape, type Tool } from './project'

const props = defineProps<{ project: Project; tool: Tool; selectedId: string | null }>()
const emit = defineEmits<{
  select: [id: string | null]
  insert: [shape: Shape]
  update: [shape: Shape]
  zoom: [value: number]
}>()

type TextShape = Extract<Shape, { kind: 'text' }>
type CanvasEvent = Konva.KonvaEventObject<PointerEvent>

const viewport = ref<HTMLElement>()
const surface = ref<HTMLDivElement>()
const textInput = ref<HTMLTextAreaElement>()
const editing = shallowRef<TextShape>()
const text = ref('')
const zoom = ref(1)
const origin = ref<Point>({ x: 0, y: 0 })
const space = ref(false)
const panning = ref(false)
let stage: Konva.Stage
let layer: Konva.Layer
let camera: Konva.Group
let paper: Konva.Rect
let objects: Konva.Group
let transformer: Konva.Transformer
let observer: ResizeObserver
let fitMode = true
let panStart: { pointer: Point; origin: Point } | undefined
let pending: { start: Point; shape: Shape; node: Konva.Shape } | undefined
const nodes = new Map<string, Konva.Shape>()
const minZoom = 0.08
const maxZoom = 4

const cursor = computed(() => {
  if (panning.value) return 'grabbing'
  if (space.value || props.tool === 'hand') return 'grab'
  if (props.tool === 'text') return 'text'
  return props.tool === 'select' ? 'default' : 'crosshair'
})

const editorStyle = computed(() => {
  const shape = editing.value
  if (!shape) return
  const node = nodes.get(shape.id)
  return {
    left: `${origin.value.x + shape.x * zoom.value}px`,
    top: `${origin.value.y + shape.y * zoom.value}px`,
    fontFamily: shape.fontFamily,
    fontSize: `${shape.fontSize * zoom.value}px`,
    width: `${Math.max(210, (node?.width() ?? 0) + 25) * zoom.value}px`,
    minHeight: `${Math.max(38, shape.fontSize * 1.25) * zoom.value}px`,
    color: shape.fill,
    transform: `rotate(${shape.rotation}deg) scale(${shape.scaleX}, ${shape.scaleY})`,
  }
})

function shapeAttrs(shape: Shape) {
  const { id, x, y, rotation, scaleX, scaleY, kind } = shape
  const base = { id, x, y, rotation, scaleX, scaleY, name: 'object' }
  if (kind === 'text') {
    const { text, fontFamily, fontSize, fill } = shape
    return { ...base, text, fontFamily, fontSize, fill, lineHeight: 1.25 }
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

function makeNode(shape: Shape): Konva.Shape {
  const attrs = shapeAttrs(shape)
  switch (shape.kind) {
    case 'rect': return new Konva.Rect(attrs)
    case 'ellipse': return new Konva.Ellipse(attrs)
    case 'line':
    case 'pen': return new Konva.Line(attrs)
    case 'text': return new Konva.Text(attrs)
  }
}

function syncSelection() {
  if (!stage) return
  const canSelect = props.tool === 'select' && !space.value
  for (const [id, node] of nodes) {
    node.visible(editing.value?.id !== id)
    node.listening(canSelect || props.tool === 'text')
    node.draggable(canSelect)
  }
  const node = props.selectedId ? nodes.get(props.selectedId) : undefined
  const showHandles = canSelect && node && !editing.value
  transformer.nodes(showHandles ? [node] : [])
  transformer.forceUpdate()
}

function syncProject() {
  if (!stage) return
  const { width, height, background, objects: shapes } = props.project
  paper.setAttrs({ width, height, fill: background })
  objects.clip({ x: 0, y: 0, width, height })
  const ids = new Set(shapes.map((shape) => shape.id))
  for (const [id, node] of nodes) {
    if (ids.has(id)) continue
    node.destroy()
    nodes.delete(id)
  }
  for (const shape of shapes) {
    let node = nodes.get(shape.id)
    if (!node) {
      node = makeNode(shape)
      nodes.set(shape.id, node)
      node.on('dragend transformend', () => updateTransform(node!))
      objects.add(node)
    } else {
      node.setAttrs(shapeAttrs(shape))
      node.moveToTop()
    }
  }
  syncSelection()
}

function updateTransform(node: Konva.Shape) {
  const shape = props.project.objects.find((object) => object.id === node.id())
  if (!shape) return
  emit('update', {
    ...shape,
    x: node.x(),
    y: node.y(),
    rotation: node.rotation(),
    scaleX: clamp(node.scaleX(), 0.000001, 1e6),
    scaleY: clamp(node.scaleY(), 0.000001, 1e6),
  })
}

function applyCamera() {
  camera.setAttrs({ ...origin.value, scaleX: zoom.value, scaleY: zoom.value })
  transformer.forceUpdate()
}

function centerPaper() {
  origin.value = {
    x: (stage.width() - props.project.width * zoom.value) / 2,
    y: (stage.height() - props.project.height * zoom.value) / 2,
  }
  applyCamera()
}

function fit() {
  if (!stage || !stage.width() || !stage.height()) return
  fitMode = true
  const { width, height } = props.project
  const scale = Math.min((stage.width() - 104) / width, (stage.height() - 90) / height, 1)
  zoom.value = clamp(Math.floor(scale * 100) / 100, minZoom, maxZoom)
  centerPaper()
  emit('zoom', zoom.value)
}

function setZoom(value: number, anchor?: Point) {
  if (!stage || editing.value || pending) return
  const next = clamp(value, minZoom, maxZoom)
  if (next === zoom.value) return
  fitMode = false
  const at = anchor ?? { x: stage.width() / 2, y: stage.height() / 2 }
  const ratio = next / zoom.value
  origin.value = {
    x: at.x - (at.x - origin.value.x) * ratio,
    y: at.y - (at.y - origin.value.y) * ratio,
  }
  zoom.value = next
  applyCamera()
  emit('zoom', next)
}

function canvasPoint(pointer: Point): Point {
  return { x: (pointer.x - origin.value.x) / zoom.value, y: (pointer.y - origin.value.y) / zoom.value }
}

function startEditing(shape: TextShape) {
  editing.value = shape
  text.value = shape.text
  nextTick(() => {
    textInput.value?.focus()
    resizeTextInput()
  })
}

function resizeTextInput() {
  const input = textInput.value
  if (!input) return
  input.style.height = '0'
  input.style.height = `${input.scrollHeight}px`
}

function finishEditing(commit = true) {
  const shape = editing.value
  if (!shape) return
  editing.value = undefined
  if (!commit) return
  const value = text.value.trimEnd()
  const exists = nodes.has(shape.id)
  if (exists && value && value !== shape.text) emit('update', { ...shape, text: value })
  if (!exists && value) emit('insert', { ...shape, text: value })
}

function handleTextKey(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Escape') {
    event.stopPropagation()
    finishEditing(false)
  } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    event.preventDefault()
    finishEditing()
  }
}

function pointerDown(event: CanvasEvent) {
  const pointer = stage.getPointerPosition()
  if (!pointer || pending || panStart) return
  if (event.evt.button === 1 || (event.evt.button === 0 && (space.value || props.tool === 'hand'))) {
    event.evt.preventDefault()
    panStart = { pointer, origin: origin.value }
    panning.value = true
    fitMode = false
    return
  }
  if (event.evt.button !== 0 || props.tool === 'hand') return
  if (editing.value) finishEditing()
  if (event.target.findAncestor('Transformer')) return

  const id = event.target.hasName('object') ? event.target.id() : null
  if (props.tool === 'select') {
    emit('select', id)
    return
  }
  if (props.tool === 'text') return

  const point = canvasPoint(pointer)
  const { width, height } = props.project
  if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) return
  const shape = newShape(props.tool, point)
  const node = makeNode(shape)
  node.listening(false)
  objects.add(node)
  pending = { start: point, shape, node }
}

function placeText(event: CanvasEvent) {
  if (props.tool !== 'text' || event.evt.button !== 0 || panStart || space.value) return
  const pointer = stage.getPointerPosition()
  if (!pointer) return
  const point = canvasPoint(pointer)
  const { width, height } = props.project
  if (point.x < 0 || point.y < 0 || point.x > width || point.y > height) return
  const existing = props.project.objects.find((object) => object.id === event.target.id())
  const shape = existing?.kind === 'text' ? existing : newShape('text', point)
  if (shape.kind === 'text') startEditing(shape)
}

function pointerMove() {
  const pointer = stage.getPointerPosition()
  if (!pointer) return
  if (panStart) {
    origin.value = {
      x: panStart.origin.x + pointer.x - panStart.pointer.x,
      y: panStart.origin.y + pointer.y - panStart.pointer.y,
    }
    applyCamera()
    return
  }
  if (!pending) return
  const { start, shape, node } = pending
  const point = canvasPoint(pointer)
  const x = clamp(point.x, 0, props.project.width)
  const y = clamp(point.y, 0, props.project.height)
  if (shape.kind === 'rect' || shape.kind === 'ellipse') {
    shape.x = Math.min(start.x, x)
    shape.y = Math.min(start.y, y)
    shape.width = Math.abs(x - start.x)
    shape.height = Math.abs(y - start.y)
  } else if (isPath(shape)) {
    const dx = x - start.x
    const dy = y - start.y
    if (shape.kind === 'line') {
      shape.points = [0, 0, dx, dy]
    } else {
      const previousX = shape.points.at(-2)!
      const previousY = shape.points.at(-1)!
      if (shape.points.length < 20000 && Math.hypot(dx - previousX, dy - previousY) * zoom.value >= 1) {
        shape.points = [...shape.points, dx, dy]
      }
    }
  }
  node.setAttrs(shapeAttrs(shape))
}

function cancelGesture() {
  panStart = undefined
  panning.value = false
  pending?.node.destroy()
  pending = undefined
}

function finishGesture(event: PointerEvent) {
  if (!pending && !panStart) return
  stage.setPointersPositions(event)
  pointerMove()
  const shape = pending?.shape
  cancelGesture()
  if (!shape) return
  if (isPath(shape)) {
    const hasLength = shape.points.some((value) => Math.abs(value) > 1)
    if (shape.kind === 'line' && !hasLength) return
    if (shape.kind === 'pen' && !hasLength) shape.points = [0, 0, 0.01, 0]
  } else if (shape.kind !== 'text' && (shape.width < 2 || shape.height < 2)) {
    return
  }
  emit('insert', shape)
}

function setSpace(event: KeyboardEvent, pressed: boolean) {
  if (event.code !== 'Space') return
  if (!pressed) {
    space.value = false
    return
  }
  if ((event.target as HTMLElement | null)?.closest('input, textarea, select, button')) return
  event.preventDefault()
  space.value = true
}

const onKeyDown = (event: KeyboardEvent) => setSpace(event, true)
const onKeyUp = (event: KeyboardEvent) => setSpace(event, false)
const onBlur = () => { space.value = false; cancelGesture() }

onMounted(() => {
  stage = new Konva.Stage({ container: surface.value! })
  layer = new Konva.Layer()
  camera = new Konva.Group()
  paper = new Konva.Rect({
    listening: false,
    stroke: '#CCD8D0',
    strokeWidth: 1,
    strokeScaleEnabled: false,
    shadowColor: '#173A2B',
    shadowBlur: 24,
    shadowOpacity: 0.16,
    shadowOffsetY: 7,
  })
  objects = new Konva.Group()
  transformer = new Konva.Transformer({
    rotateEnabled: true,
    flipEnabled: false,
    ignoreStroke: true,
    keepRatio: true,
    borderStroke: '#229478',
    anchorStroke: '#229478',
    anchorFill: '#FCFFFC',
    anchorSize: 8,
    rotateAnchorOffset: 22,
    padding: 3,
    boundBoxFunc: (previous, next) => {
      if ((previous.width >= 2 && next.width < 2) || (previous.height >= 2 && next.height < 2)) return previous
      return next
    },
  })
  camera.add(paper, objects, transformer)
  layer.add(camera)
  stage.add(layer)
  stage.on('pointerdown', pointerDown)
  stage.on('pointermove', pointerMove)
  stage.on('pointerclick', placeText)
  stage.on('dblclick', (event) => {
    if (props.tool !== 'select') return
    const shape = props.project.objects.find((object) => object.id === event.target.id())
    if (shape?.kind === 'text') startEditing(shape)
  })
  stage.on('wheel', (event) => {
    event.evt.preventDefault()
    const factor = event.evt.deltaY < 0 ? 1.13 : 1 / 1.13
    setZoom(Math.round(zoom.value * factor * 100) / 100, stage.getPointerPosition() ?? undefined)
  })

  observer = new ResizeObserver(([entry]) => {
    stage.size({ width: entry.contentRect.width, height: entry.contentRect.height })
    if (fitMode) fit()
  })
  observer.observe(viewport.value!)
  syncProject()
  window.addEventListener('pointerup', finishGesture)
  window.addEventListener('pointercancel', cancelGesture)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
})

onBeforeUnmount(() => {
  observer.disconnect()
  stage.destroy()
  window.removeEventListener('pointerup', finishGesture)
  window.removeEventListener('pointercancel', cancelGesture)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('blur', onBlur)
})

watch(() => props.project, syncProject)
watch(() => [props.project.width, props.project.height], () => {
  if (fitMode) fit()
})
watch(() => [props.selectedId, props.tool, editing.value, space.value], syncSelection)

defineExpose({ fit, setZoom, finishEditing })
</script>

<template>
  <section ref="viewport" class="viewport" aria-label="绘图画布" :style="{ cursor }">
    <div ref="surface" class="canvas-surface"></div>
    <textarea
      v-if="editing"
      ref="textInput"
      v-model="text"
      class="canvas-text-input"
      aria-label="编辑画布文字"
      placeholder="输入文字"
      maxlength="5000"
      :style="editorStyle"
      @input="resizeTextInput"
      @blur="finishEditing()"
      @keydown="handleTextKey"
    ></textarea>
  </section>
</template>
